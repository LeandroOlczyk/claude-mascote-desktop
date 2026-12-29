// Máquina de estados do mascote: pura, sem DOM nem Tauri. O relógio é injetado.

import { type Helper, HelperRoster } from "./helpers";
import {
  asleepFor,
  failureMessage,
  finishedAgo,
  HELPERS_MESSAGE,
  helloMessage,
  notificationMessage,
  othersWaitingMessage,
  permissionMessage,
  readySpeech,
  restingFor,
  type Speech,
  STUMBLE_MESSAGE,
  THINKING,
  toolMessage,
  WAITING_FOR_YOU,
  withHelpers,
  WORKING,
  workingFor,
} from "./messages";
import { type ReadyTask, ReadyTasks } from "./readyTasks";
import { isStepChange, type Progress, type StepChange, TaskSteps } from "./taskSteps";

export interface ClaudeEvent {
  sessionId: string;
  event: string;
  toolName: string | null;
  detail: string | null;
  notificationType: string | null;
  receivedAt: number;
  /** Nome da pasta do projeto. Payload antigo, sem o campo, vale null. */
  project?: string | null;
  /** Só no PreCompact: "manual" (/compact) ou "auto". */
  trigger?: string | null;
  /** O agente (ajudante) que causou o evento; null: a conversa principal. */
  agentId?: string | null;
  /** O que mudou na lista de passos da tarefa; null: nada. */
  steps?: StepChange | null;
}

export type PetState =
  | "lampada"
  | "erro"
  | "trabalhando"
  | "pensando"
  | "comemorando"
  | "ocioso"
  | "dormindo"
  /** Não há como receber eventos do Claude Code. */
  | "desconectado";

/** O catálogo de animações lógicas, na ordem em que "Ver todas as animações" as toca. */
export const ANIM_CATALOG = [
  "ocioso",
  "olhar_esquerda",
  "olhar_direita",
  "acenar",
  "pensando",
  "trabalhando",
  "martelando",
  "escrevendo",
  "investigando",
  "internet",
  "ajudantes",
  "organizando",
  "acender",
  "alerta",
  "sorrir",
  "feliz",
  "tropeco",
  "erro",
  "susto",
  "dormindo",
  "espreguicar",
  "cafe",
  "lendo",
  "tchau",
  "pendurado",
  "pulo",
  "carinho",
  "carinho_dormindo",
  "plantinha",
  "fones",
  "borboleta",
  "aniversario",
  "meia_noite",
  "desconectado",
] as const;

export type AnimName = (typeof ANIM_CATALOG)[number];

export function isAnimName(value: string): value is AnimName {
  return (ANIM_CATALOG as readonly string[]).includes(value);
}

export interface Output extends Speech {
  state: PetState;
  anim: AnimName;
  /** Animação tocada uma vez antes de `anim`. */
  intro: AnimName | null;
}

/** O que o mascote conta a quem para o cursor em cima dele. */
export interface Detail extends Speech {
  /** A conversa de que ele fala, para dizer o tamanho dela; null: nenhuma. */
  session: string | null;
  /** Em que passo da tarefa ele está, se a barra mostra essa mesma conversa. */
  progress?: Progress | null;
}

export interface PetOptions {
  sleepAfterMs: number;
  /** Por quanto tempo o "Tchau!" vale depois da última sessão. */
  goodbyeMs: number;
  celebrateMs: number;
  errorMs: number;
  staleLampMs: number;
  /** Sem eventos por este tempo, o trabalho é dado como interrompido (pensar ou um comando longo não mandam eventos). */
  staleWorkMs: number;
  /** A partir desta duração, o fim do turno merece confete; antes, só um sorriso. */
  longTurnMs: number;
  /** A partir desta duração, a tarefa que acaba deixa a bandeirinha, até o usuário ver. */
  readyTurnMs: number;
  /** A tarefa que passa desta duração é complexa. */
  hardTurnMs: number;
  /** Sem eventos por este tempo, o ajudante é dado como encerrado. */
  staleHelperMs: number;
}

const MINUTE_MS = 60_000;

const DEFAULT_OPTIONS: PetOptions = {
  sleepAfterMs: 5 * MINUTE_MS,
  goodbyeMs: MINUTE_MS,
  celebrateMs: 3_000,
  errorMs: 5_000,
  staleLampMs: 30 * MINUTE_MS,
  staleWorkMs: 15 * MINUTE_MS,
  longTurnMs: MINUTE_MS,
  readyTurnMs: 5 * MINUTE_MS,
  hardTurnMs: 15 * MINUTE_MS,
  staleHelperMs: 10 * MINUTE_MS,
};

/** Com tantos ajudantes ao mesmo tempo, a tarefa é complexa. */
const HARD_TASK_HELPERS = 3;

const DEFAULT_SESSION = "default";
/** Sessão sem eventos por mais que isso é descartada do mapa. */
const SESSION_TTL_MS = 30 * MINUTE_MS;
const MAX_SESSIONS = 32;
/** De quantas conversas o mascote guarda o projeto e a conta do tempo. */
const MAX_CONVERSATIONS = 256;
/** Por quanto tempo o mascote diz que uma tarefa longa acabou; depois, fica só a bandeirinha. */
const READY_SPEECH_MS = 9_000;

type SessionState = Exclude<PetState, "dormindo" | "desconectado">;

const PRIORITY: Record<SessionState, number> = {
  lampada: 6,
  erro: 5,
  trabalhando: 4,
  pensando: 3,
  comemorando: 2,
  ocioso: 1,
};

/** Lembretes que repetem, segundos depois, um pedido já feito (os outros tipos são sempre pedidos novos). */
const REMINDERS: ReadonlySet<string | null> = new Set([null, "permission_prompt", "idle_prompt"]);

// Map (e não objeto) porque o nome da ferramenta vem de fora: "constructor" não pode casar.
const TOOL_ANIMS: ReadonlyMap<string, AnimName> = new Map([
  ["Bash", "martelando"],
  ["PowerShell", "martelando"],
  ["Edit", "escrevendo"],
  ["Write", "escrevendo"],
  ["MultiEdit", "escrevendo"],
  ["NotebookEdit", "escrevendo"],
  ["Read", "investigando"],
  ["Grep", "investigando"],
  ["Glob", "investigando"],
  ["LS", "investigando"],
  ["WebSearch", "internet"],
  ["WebFetch", "internet"],
  ["Task", "ajudantes"],
  ["Agent", "ajudantes"],
]);

interface Session {
  state: SessionState;
  anim: AnimName;
  message: string | null;
  /** Pasta do projeto da sessão (a clicar na lâmpada, é a janela a trazer). */
  project: string | null;
  /** Quando o estado atual começou (duração de comemorando e erro, e eventos atrasados). */
  since: number;
  lastEventAt: number;
  /** Ordem do último evento, para desempatar "o mais recente". */
  seq: number;
  /** Compactando a memória no meio de um trabalho, que continua depois. */
  resumesAfterCompact: boolean;
  /** Quando o turno (do pedido ao fim da resposta) começou; null fora de um turno. */
  turnStartedAt: number | null;
  /** Quanto o Claude já trabalhou, em turnos que acabaram, desde o último pedido (ele pode continuar sozinho). */
  workedMs: number;
  /** Quando a tarefa (o primeiro desses turnos) começou; null: nenhuma. */
  taskStartedAt: number | null;
  /** O fim da tarefa já teve a bandeirinha: o lembrete de que ele espera a resposta seria um segundo aviso. */
  endAnnounced: boolean;
  /** Ferramentas que falharam em seguida, sem nenhuma dar certo no meio. */
  failures: number;
  /** O usuário clicou na lâmpada: ela se apaga e só volta com um pedido novo. */
  acknowledged: boolean;
  /** No pedido de um ajudante, a ferramenta que espera a aprovação do usuário; null: ele não a disse. */
  askedTool: string | null;
}

/** A conta do tempo de uma tarefa. */
type Turn = Pick<Session, "turnStartedAt" | "workedMs" | "taskStartedAt">;
const NO_TURN: Turn = { turnStartedAt: null, workedMs: 0, taskStartedAt: null };

type View = Omit<Output, "intro">;
type SessionView = View & { state: SessionState };

interface Ranked {
  key: string;
  view: SessionView;
  seq: number;
  session: Session;
}

/** A tarefa que a barra de andamento mostra. */
interface Followed {
  conversation: string;
  startedAt: number;
  progress: Progress;
}

interface SetEffect {
  kind: "set";
  state: SessionState;
  /** null: mantém a animação atual (se estava trabalhando). */
  anim: AnimName | null;
  intro: AnimName | null;
  /** undefined: mantém a mensagem atual. */
  message: string | null | undefined;
  resumesAfterCompact?: boolean;
  /** undefined: mantém a contagem de falhas seguidas. */
  failures?: number;
  /** Um pedido do usuário: o turno começa agora, mesmo que o anterior não tenha avisado o fim. */
  startsTurn?: boolean;
  /** O Claude parou, mas a tarefa não acabou: o turno continua contando. */
  keepsTurn?: boolean;
  /** undefined: mantém, ou zera se o turno acabou ou começou. */
  workedMs?: number;
  endAnnounced?: boolean;
}

type Effect = SetEffect | { kind: "touch"; failures?: number } | { kind: "end" };

const IDLE: SessionView = { state: "ocioso", anim: "ocioso", message: null };

function set(
  state: SessionState,
  anim: AnimName | null,
  message: string | null | undefined,
  extra: Partial<Omit<SetEffect, "kind" | "state" | "anim" | "message">> = {},
): SetEffect {
  return { kind: "set", state, anim, message, intro: null, ...extra };
}

const attention = (message: string): SetEffect => set("lampada", "alerta", message, { intro: "acender" });

/** Mexer na lista de passos não é uma atividade: não troca o que o Claude está fazendo. */
function toolEffect({ toolName, detail, steps }: ClaudeEvent, prev: Session | undefined): Effect {
  if (steps != null && isBusy(prev) && !isCompacting(prev)) return { kind: "touch" };
  const anim = (toolName === null ? undefined : TOOL_ANIMS.get(toolName)) ?? "trabalhando";
  return set("trabalhando", anim, toolMessage(toolName, detail));
}

/** Um lembrete não troca a frase do pedido que ainda está aceso, nem reacende o que já foi visto. */
function notificationEffect(type: string | null, prev: Session | undefined): Effect | null {
  const message = notificationMessage(type);
  if (message === undefined) return null;
  if (REMINDERS.has(type) && prev?.state === "lampada") return prev.acknowledged ? null : { kind: "touch" };
  return attention(message);
}

/**
 * Lembretes de um pedido que pode ser de um ajudante, e não dizem de quem é. Se o mascote não conhece o pedido,
 * a lâmpada fica sem dono: o próximo evento do Claude ou de um ajudante mostra que ele foi respondido.
 */
const UNOWNED_NOTIFICATIONS: ReadonlySet<string | null> = new Set(["permission_prompt", "agent_needs_input"]);

/** Os hooks são assíncronos: um evento do turno anterior pode chegar até este tempo depois do fim dele. */
const LATE_EVENT_MS = 3_000;
/**
 * Eventos que só fecham algo já começado: logo depois do fim do turno, são atrasados. PreToolUse e
 * SubagentStart ficam de fora: uma tarefa em segundo plano pode abrir outro turno logo após o Stop, sem prompt.
 */
const CLOSING_EVENTS: ReadonlySet<string> = new Set([
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionDenied",
  "SubagentStop",
]);
const TURN_ENDED: ReadonlySet<SessionState> = new Set<SessionState>(["comemorando", "ocioso", "erro"]);

const isBusy = (session: Session | undefined): boolean =>
  session?.state === "trabalhando" || session?.state === "pensando";

const isLate = (event: string, prev: Session | undefined, t: number): boolean =>
  prev !== undefined && CLOSING_EVENTS.has(event) && TURN_ENDED.has(prev.state) && t - prev.since < LATE_EVENT_MS;

/**
 * Fim de uma ferramenta. Numa sessão parada (ou que o mascote ainda não conhecia, porque abriu no
 * meio dela), prova que o Claude está trabalhando.
 */
function toolEndEffect(prev: Session | undefined): Effect {
  if (prev?.state === "lampada") return set("trabalhando", "trabalhando", null, { failures: 0 });
  return isBusy(prev) ? { kind: "touch", failures: 0 } : set("pensando", "pensando", null);
}

/** Falhar uma vez é rotina (o Claude corrige e segue). O tropeço fica para cada tantas falhas seguidas. */
const FAILURES_TO_STUMBLE = 3;

function toolFailureEffect(prev: Session | undefined): Effect {
  const failures = (prev?.failures ?? 0) + 1;
  if (failures % FAILURES_TO_STUMBLE !== 0) {
    return isBusy(prev) ? { kind: "touch", failures } : set("trabalhando", null, null, { failures });
  }
  return set("trabalhando", null, STUMBLE_MESSAGE, { intro: "tropeco", failures });
}

/** Início do turno depois do efeito: o trabalho o abre, a espera pelo usuário o mantém e o fim o fecha. */
function turnStart({ state, startsTurn, keepsTurn }: SetEffect, prev: Turn | undefined, t: number): number | null {
  if (startsTurn) return t;
  if (keepsTurn) return prev?.turnStartedAt ?? null;
  if (TURN_ENDED.has(state)) return null;
  return prev?.turnStartedAt ?? (state === "lampada" ? null : t);
}

/** A conta do tempo depois do efeito. A tarefa vai de um pedido do usuário ao outro, com os turnos que o Claude abrir sozinho. */
function nextTurn(effect: SetEffect, prev: Turn | undefined, t: number): Turn {
  const turnStartedAt = turnStart(effect, prev, t);
  const restarts = effect.startsTurn === true || (effect.workedMs === undefined && TURN_ENDED.has(effect.state));
  return {
    turnStartedAt,
    workedMs: effect.workedMs ?? (restarts ? 0 : (prev?.workedMs ?? 0)),
    taskStartedAt: (restarts ? null : prev?.taskStartedAt) ?? turnStartedAt,
  };
}

const isCompacting = (session: Session | undefined): boolean => session?.anim === "organizando";

function compactEffect(trigger: string | null | undefined, prev: Session | undefined): Effect {
  const working = isCompacting(prev) ? prev?.resumesAfterCompact === true : isBusy(prev);
  return set("trabalhando", "organizando", "Organizando a memória...", {
    resumesAfterCompact: working && trigger !== "manual",
  });
}

/** Além de abrir a sessão, o SessionStart marca o fim da compactação e pode chegar depois do primeiro pedido. */
function sessionStartEffect(folder: string | null, prev: Session | undefined, t: number): Effect {
  if (isCompacting(prev)) {
    return prev?.resumesAfterCompact
      ? set("pensando", "pensando", null)
      : set("ocioso", "ocioso", "Memória organizada!");
  }
  if (prev !== undefined && isBusy(prev) && t - prev.since < LATE_EVENT_MS) return { kind: "touch" };
  return set("ocioso", "ocioso", helloMessage(folder), { intro: "acenar" });
}

/** Traduz um evento na tabela da ficha (menos o Stop: `turnEnd`). null = evento ignorado. */
function effectFor(ev: ClaudeEvent, prev: Session | undefined, t: number): Effect | null {
  if (isLate(ev.event, prev, t)) return { kind: "touch" };
  // O que acaba durante a compactação não a interrompe.
  if (isCompacting(prev) && CLOSING_EVENTS.has(ev.event)) return { kind: "touch" };
  switch (ev.event) {
    case "SessionStart":
      return sessionStartEffect(ev.detail, prev, t);
    case "UserPromptSubmit":
      return set("pensando", "pensando", "Lendo seu pedido...", { startsTurn: true, failures: 0 });
    case "PreToolUse":
      return toolEffect(ev, prev);
    case "SubagentStart":
      return set("trabalhando", "ajudantes", HELPERS_MESSAGE);
    case "SubagentStop":
      // Um ajudante em segundo plano pode acabar com o Claude já parado.
      if (prev === undefined || TURN_ENDED.has(prev.state)) return null;
      return set("trabalhando", "trabalhando", prev.state === "lampada" ? null : undefined);
    case "PostToolUse":
    case "PermissionDenied":
      return toolEndEffect(prev);
    case "PostToolUseFailure":
      return toolFailureEffect(prev);
    case "PermissionRequest":
      return attention(permissionMessage(ev.toolName, ev.detail));
    case "Notification":
      return notificationEffect(ev.notificationType, prev);
    case "PreCompact":
      return compactEffect(ev.trigger, prev);
    case "StopFailure":
      return set("erro", "erro", failureMessage(ev.detail));
    case "Interrupt":
      return set("ocioso", "ocioso", "Opa!", { intro: "susto" });
    case "SessionEnd":
      return { kind: "end" };
    default:
      return null;
  }
}

/**
 * O que o evento de um ajudante muda no mascote principal, que só mostra o que ele mesmo faz.
 * `relevant`: o ajudante é conhecido ou esperava o usuário. Os agentes internos do Claude Code não são,
 * e por isso não acordam o mascote nem o põem para trabalhar depois do fim do turno.
 */
function helperEffect(event: string, prev: Session | undefined, relevant: boolean, othersWorking: boolean): Effect | null {
  if (event === "SubagentStart" && relevant && (prev === undefined || (isBusy(prev) && !isCompacting(prev)))) {
    return set("trabalhando", "ajudantes", HELPERS_MESSAGE);
  }
  if (event === "SubagentStop" && relevant && prev?.anim === "ajudantes" && !othersWorking) {
    return set("trabalhando", "trabalhando", undefined);
  }
  return relevant || isBusy(prev) ? { kind: "touch" } : null;
}

/** Valida o payload do evento `claude-event` (vem de fora do WebView). */
export function isClaudeEvent(value: unknown): value is ClaudeEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const nullableText = (x: unknown): boolean => x === null || typeof x === "string";
  return (
    typeof v.sessionId === "string" &&
    typeof v.event === "string" &&
    nullableText(v.toolName) &&
    nullableText(v.detail) &&
    nullableText(v.notificationType) &&
    typeof v.receivedAt === "number" &&
    (v.project === undefined || nullableText(v.project)) &&
    (v.trigger === undefined || nullableText(v.trigger)) &&
    (v.agentId === undefined || nullableText(v.agentId)) &&
    (v.steps === undefined || v.steps === null || isStepChange(v.steps))
  );
}

/** O que um evento muda, e em que sessão. */
interface Change {
  key: string;
  effect: Effect;
  project: string | null;
  askedTool?: string | null;
}

/**
 * O evento mostra que o pedido do próprio ajudante foi respondido? Enquanto espera, ainda chegam o fim das outras
 * ferramentas que ele usava em paralelo e o começo, atrasado, da que pediu a aprovação.
 */
function isAnswer({ event, toolName }: ClaudeEvent, request: Session, t: number): boolean {
  if (event === "PreToolUse") return t - request.since >= LATE_EVENT_MS;
  return toolName === null || request.askedTool === null || toolName === request.askedTool;
}

/** O ajudante de uma sessão. O Rust tira as quebras de linha dos nomes: não há como confundir com outra sessão. */
const helperKey = (session: string, agentId: string): string => `${session}\n${agentId}`;
/** A chave do pedido sem dono de uma sessão. */
const unownedKey = (session: string): string => helperKey(session, "");
/** A conversa de uma chave, seja a dela ou a do pedido de um ajudante. */
const conversationOf = (key: string): string => key.split("\n", 1)[0] ?? key;

export class PetMachine {
  private options: PetOptions;
  /** As sessões do Claude Code e, com a chave do ajudante, os pedidos que os ajudantes fizeram ao usuário. */
  private readonly sessions = new Map<string, Session>();
  private readonly roster: HelperRoster;
  private readonly ready = new ReadyTasks();
  private readonly steps = new TaskSteps();
  /** A pasta em que cada conversa começou: a dos eventos muda quando o Claude entra em outra. */
  private readonly projects = new Map<string, string>();
  /** A conta das conversas esquecidas no meio de uma tarefa (um comando longo, uma aprovação que demorou). */
  private readonly pausedTurns = new Map<string, Turn>();
  private seq = 0;
  /** Quando cada sessão encerrada há pouco acabou: um evento atrasado não pode recriá-la. */
  private readonly endedAt = new Map<string, number>();
  /** A contagem do sono parte daqui (último evento de qualquer sessão). */
  private restBase: number;
  /** Mensagem exibida enquanto não há sessões ("Tchau!"). */
  private restMessage: string | null = null;
  /** O que foi dito por último por causa de um evento; o clique no mascote o repete. */
  private lastSpeech: Speech = { message: null };
  /** Por que não há ligação com o Claude Code, para o balão; null: há. */
  private offlineReason: string | null = null;
  private shown: View;

  constructor(
    options: Partial<PetOptions>,
    private readonly now: () => number,
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.roster = new HelperRoster({
      staleMs: this.options.staleHelperMs,
      lateMs: LATE_EVENT_MS,
      isWaiting: (id) => this.sessions.get(id)?.state === "lampada",
    });
    this.restBase = now();
    this.shown = this.view();
  }

  /** Aplica o evento. Devolve null quando é ignorado ou quando nada muda na exibição. */
  handle(ev: ClaudeEvent): Output | null {
    const session = ev.sessionId || DEFAULT_SESSION;
    const agentId = ev.agentId ?? null;
    const t = this.now();
    this.forgetEnded(t);
    if (this.endedAt.has(session) && (agentId !== null || CLOSING_EVENTS.has(ev.event))) return null;

    const wasAsleep = isAsleep(this.view().state);
    const change = agentId === null ? this.mainChange(ev, session, t) : this.helperChange(ev, session, agentId, t);
    if (change === null) return null;
    this.restMessage = null;
    this.restBase = t;
    const intro = this.apply(change, t);
    this.pruneSessions(t);

    const next = this.view();
    // Era a última sessão, e continua sem ligação: não há tchau nem frase a repetir depois.
    const offline = next.state === "desconectado";
    if (next.message !== null && !offline) this.lastSpeech = { message: next.message, title: next.title };
    // Com a lâmpada já acesa, nenhuma intro (nem de outra sessão) a apaga e acende de novo.
    const staysLit = this.shown.state === "lampada" && next.state === "lampada";
    const shownIntro = offline ? null : wasAsleep ? "espreguicar" : staysLit ? null : intro;
    const unchanged = shownIntro === null && sameView(next, this.shown);
    this.shown = next;
    return unchanged ? null : { ...next, intro: shownIntro };
  }

  /** Os agentes que estão trabalhando, em todas as sessões, por ordem de chegada. */
  helpers(): Helper[] {
    return this.roster.working(this.now());
  }

  /**
   * Clique simples no mascote: pulo e a última mensagem. null quando é ignorado:
   * dormindo (só o duplo clique acorda), com a lâmpada acesa (o clique a apaga: `acknowledge`) e desconectado.
   */
  poke(): Output | null {
    const view = this.view();
    if (isAsleep(view.state) || view.state === "lampada" || view.state === "desconectado") return null;
    return { ...view, ...(view.message === null ? this.lastSpeech : {}), intro: "pulo" };
  }

  /** Duplo clique: acorda com espreguicar e zera o descanso. null quando já está acordado. */
  wake(): Output | null {
    if (!isAsleep(this.view().state)) return null;
    this.restBase = this.now();
    this.restMessage = null;
    this.shown = this.view();
    return { ...this.shown, intro: "espreguicar" };
  }

  /** O usuário viu os pedidos da conversa que manda na exibição: a lâmpada dela se apaga. null sem lâmpada acesa. */
  acknowledge(): Output | null {
    const top = this.top();
    if (top?.view.state !== "lampada") return null;
    for (const [key, request] of this.sessions) {
      if (request.state === "lampada" && conversationOf(key) === conversationOf(top.key)) request.acknowledged = true;
    }
    this.restBase = this.now();
    this.shown = this.view();
    const { state, anim } = this.shown;
    // Parado depois do clique, o mascote não repete no balão uma saudação antiga.
    return state === "ocioso" ? { state, anim, message: null, intro: null } : { ...this.shown, intro: null };
  }

  /** Há uma tarefa longa pronta que o usuário ainda não viu? A bandeirinha só sobe depois do confete. */
  hasFlag(): boolean {
    return this.ready.hasOlderThan(this.options.celebrateMs, this.now());
  }

  /** O usuário viu a tarefa pronta mais recente: o mascote diz qual era, e acorda se dormia. null sem nenhuma. */
  collectReady(): Output | null {
    const task = this.ready.newest();
    if (task === null) return null;
    this.ready.drop(task.session);
    const session = this.sessions.get(task.session);
    if (session !== undefined) Object.assign(session, { workedMs: 0, taskStartedAt: session.turnStartedAt });
    this.pausedTurns.delete(task.session);
    const intro = isAsleep(this.view().state) ? "espreguicar" : null;
    this.restBase = this.now();
    this.restMessage = null;
    this.shown = this.view();
    const speech = readySpeech(task.project, task.tookMs, task.tokens, this.ready.size);
    this.lastSpeech = { message: speech.message, title: speech.title };
    return { ...this.shown, ...speech, intro };
  }

  /** A tarefa que acabou de ficar pronta, para contar os tokens dela. Só na primeira chamada. */
  takeFreshTask(): ReadyTask | null {
    return this.ready.takeFresh();
  }

  /** Quanto a tarefa pronta gastou. null quando nada muda na exibição (o usuário já a viu, ou há algo mais urgente). */
  setTaskTokens(task: ReadyTask, tokens: number): Output | null {
    return this.ready.setTokens(task, tokens) ? this.tick() : null;
  }

  /**
   * Quanto falta na tarefa que o usuário pediu por último, entre as que andam e têm uma lista de passos.
   * Não alterna entre as conversas a cada evento. null: não há o que mostrar.
   */
  progress(): Progress | null {
    const followed = this.followed();
    return followed && { done: followed.progress.done, total: followed.progress.total };
  }

  /** As tarefas em andamento que já se mostraram complexas: as longas e as que ocupam vários ajudantes. */
  hardTasks(): string[] {
    const t = this.now();
    const isHard = ([conversation, session]: [string, Session]): boolean => {
      if (session.turnStartedAt === null || !this.isUnderway(conversation, session, false, t)) return false;
      const workedMs = session.workedMs + t - session.turnStartedAt;
      return workedMs > this.options.hardTurnMs || this.roster.working(t, conversation).length >= HARD_TASK_HELPERS;
    };
    return [...this.sessions].filter(isHard).map(([conversation, { taskStartedAt }]) => `${conversation} ${taskStartedAt}`);
  }

  /** O que o mascote está fazendo e há quanto tempo, para quem quer saber. null durante um erro, que tem o próprio aviso. */
  detail(): Detail | null {
    const t = this.now();
    const { state, message, title, note } = this.view();
    if (state === "erro") return null;
    if (state === "lampada" || state === "desconectado") return { message, title, note, session: null };
    const top = this.top();
    if (top !== null && (state === "trabalhando" || state === "pensando")) {
      return this.detailOf(top, workingFor(this.activity(top), t - top.session.since));
    }
    const task = this.ready.newest();
    if (task !== null) {
      return { message: finishedAgo(t - task.endedAt), title: task.project ?? undefined, session: task.session };
    }
    if (top?.session.state === "lampada") return this.detailOf(top, workingFor(WAITING_FOR_YOU, t - top.session.since));
    if (state === "dormindo") {
      return { message: asleepFor(t - this.restBase - this.options.sleepAfterMs), session: null };
    }
    if (top === null) return { message: restingFor(t - this.restBase), session: null };
    const ago = t - top.session.lastEventAt;
    return this.detailOf(top, state === "comemorando" ? finishedAgo(ago) : restingFor(ago));
  }

  /**
   * O app conferiu a ligação com o Claude Code: `reason` diz por que não há (null: há). Sem ela, o que se
   * sabia das sessões não vale mais; um evento que chegue mesmo assim a comprova, enquanto a sessão dele durar.
   * null quando nada muda na exibição.
   */
  setConnection(reason: string | null): Output | null {
    if (reason === this.offlineReason) return null;
    const isBack = reason === null && this.view().state === "desconectado";
    this.offlineReason = reason;
    if (reason !== null) {
      this.sessions.clear();
      this.pausedTurns.clear();
      this.roster.clear();
      this.ready.clear();
      this.steps.clear();
      this.lastSpeech = { message: null };
    }
    if (isBack) {
      this.restBase = this.now();
      this.restMessage = null;
    }
    const output = this.tick();
    return output && isBack ? { ...output, intro: "acenar" } : output;
  }

  /** Pasta do projeto da sessão que está com a lâmpada acesa; null sem lâmpada ou sem projeto. */
  waitingProject(): string | null {
    const top = this.top();
    return top?.view.state === "lampada" ? top.session.project : null;
  }

  /** Minutos sem eventos até dormir (a configuração do menu). */
  setSleepMinutes(minutes: number): void {
    if (!Number.isFinite(minutes) || minutes <= 0) {
      throw new RangeError(`Minutos até dormir inválidos: ${minutes}.`);
    }
    this.options = { ...this.options, sleepAfterMs: minutes * MINUTE_MS };
  }

  /** Avança os timers. Só devolve algo quando o que é exibido muda. */
  tick(): Output | null {
    this.pruneSessions(this.now());
    const next = this.view();
    if (sameView(next, this.shown)) return null;
    this.shown = next;
    return { ...next, intro: null };
  }

  current(): Output {
    return { ...this.view(), intro: null };
  }

  private detailOf({ key, session }: Ranked, message: string): Detail {
    const conversation = conversationOf(key);
    const progress = this.followed()?.conversation === conversation ? this.progress() : null;
    return { message, title: session.project ?? undefined, session: conversation, progress };
  }

  private followed(): Followed | null {
    const t = this.now();
    if (isAsleep(this.view().state)) return null;
    let newest: Followed | null = null;
    for (const [conversation, session] of this.sessions) {
      const progress = this.steps.progress(conversation);
      if (progress === null || !this.isUnderway(conversation, session, progress.finished, t)) continue;
      const startedAt = session.taskStartedAt ?? session.since;
      if (newest === null || startedAt > newest.startedAt) newest = { conversation, startedAt, progress };
    }
    return newest;
  }

  /** A tarefa anda até o fim do turno, mesmo esperando o usuário ou os ajudantes; a que acabou inteira, enquanto ele comemora. */
  private isUnderway(conversation: string, session: Session, finished: boolean, t: number): boolean {
    if (finished) return session.state === "comemorando" && t - session.since < this.options.celebrateMs;
    if (session.turnStartedAt === null) return false;
    return t - session.lastEventAt < this.staleAfter(session) || this.roster.working(t, conversation).length > 0;
  }

  /** O que o Claude faz agora, como o mascote diria. O tropeço é um aviso, não uma atividade. */
  private activity({ key, view }: Ranked): string {
    if (view.state === "pensando") return THINKING;
    const helpers = this.roster.working(this.now(), conversationOf(key)).length;
    if (view.anim === "ajudantes" && helpers > 0) return withHelpers(helpers);
    return view.message === null || view.message === STUMBLE_MESSAGE ? WORKING : view.message;
  }

  /** Evento da conversa principal. */
  private mainChange(ev: ClaudeEvent, session: string, t: number): Change | null {
    if (ev.event === "Notification") return this.notificationChange(ev, session, unownedKey(session), t);
    const prev = this.sessions.get(session);
    const project = this.projectOf(session, ev);
    const effect = ev.event === "Stop" ? this.turnEnd(session, project, t) : effectFor(ev, prev, t);
    if (effect === null) return null;
    this.sessions.delete(unownedKey(session));
    this.settleHelpers(ev.event, session, prev, t);
    if (ev.event === "UserPromptSubmit") this.steps.pause(session);
    if (ev.steps != null) this.steps.apply(session, ev.steps);
    return { key: session, effect, project };
  }

  /** O projeto de uma conversa: a primeira pasta que ela disse, até ela acabar. */
  private projectOf(session: string, { project }: ClaudeEvent): string | null {
    const known = this.projects.get(session);
    if (known !== undefined || project === null || project === undefined) return known ?? null;
    this.projects.set(session, project);
    dropOldest(this.projects);
    return project;
  }

  /**
   * Fim da resposta. Com ajudantes ainda trabalhando a tarefa não acabou: o Claude continua quando eles
   * terminarem. A que levou `readyTurnMs` ou mais deixa a bandeirinha.
   */
  private turnEnd(session: string, project: string | null, t: number): SetEffect {
    const turn = this.turnOf(session);
    const turnMs = t - (turn?.turnStartedAt ?? t);
    const keepsTurn = this.roster.working(t, session).length > 0;
    const workedMs = (turn?.workedMs ?? 0) + (keepsTurn ? 0 : turnMs);
    if (!keepsTurn) this.steps.finish(session);
    const isReady = !keepsTurn && workedMs >= this.options.readyTurnMs;
    if (isReady) {
      const startedAt = turn?.taskStartedAt ?? t - workedMs;
      this.ready.add({ session, project, tookMs: workedMs, startedAt, endedAt: t, tokens: null });
    }
    const anim = isReady || turnMs >= this.options.longTurnMs ? "feliz" : "sorrir";
    return set("comemorando", anim, "Pronto!", { keepsTurn, workedMs, endAnnounced: isReady });
  }

  private turnOf(session: string): Turn | undefined {
    return this.sessions.get(session) ?? this.pausedTurns.get(session);
  }

  /** Um aviso vale para o pedido que estiver aceso, do Claude ou de um ajudante; `requestKey`: onde acender um novo. */
  private notificationChange(ev: ClaudeEvent, session: string, requestKey: string, t: number): Change | null {
    const main = this.sessions.get(session);
    if (ev.notificationType === "idle_prompt" && main?.endAnnounced) return null;
    const effect = effectFor(ev, this.pendingRequest(session, ev.notificationType) ?? main, t);
    if (effect === null) return null;
    const isRequest = effect.kind === "set" && UNOWNED_NOTIFICATIONS.has(ev.notificationType);
    return { key: isRequest ? requestKey : session, effect, project: this.projectOf(session, ev) };
  }

  /** O que o evento principal diz dos ajudantes: um pedido novo ou uma interrupção responde ao que eles pediam. */
  private settleHelpers(event: string, session: string, prev: Session | undefined, t: number): void {
    const restarts = event === "SessionStart" && !isCompacting(prev);
    if (event === "Interrupt") this.roster.interrupt(session, t);
    else if (restarts) this.roster.forget(session);
    if (restarts || event === "Interrupt" || event === "UserPromptSubmit") this.dropRequests(session);
  }

  /** Evento de um ajudante. O pedido dele tem uma lâmpada própria, que só ele (ou o usuário) apaga. */
  private helperChange(ev: ClaudeEvent, session: string, agentId: string, t: number): Change | null {
    const key = helperKey(session, agentId);
    const prev = this.sessions.get(session);
    // O agente pode trabalhar numa cópia do projeto, em outra pasta: a janela a trazer é a da sessão.
    const project = this.projects.get(session) ?? ev.project ?? null;
    const known = this.trackHelper(ev, session, key, t);
    if (ev.event === "Notification") {
      const change = this.notificationChange(ev, session, key, t);
      return change && { ...change, project };
    }
    if (ev.event === "PermissionRequest") {
      return { key, effect: attention(permissionMessage(ev.toolName, ev.detail)), project, askedTool: ev.toolName };
    }
    const answered = this.answerRequests(ev, session, key, t);
    const othersWorking = this.roster.working(t, session).length > 0;
    const effect = helperEffect(ev.event, prev, known || answered, othersWorking);
    return effect === null ? null : { key: session, effect, project };
  }

  /** true se o ajudante é conhecido (os agentes internos do Claude Code acabam sem ter avisado o começo). */
  private trackHelper(ev: ClaudeEvent, session: string, id: string, t: number): boolean {
    switch (ev.event) {
      case "SubagentStart":
        return this.roster.start(id, session, t);
      case "SubagentStop":
        return this.roster.stop(id, t);
      case "PreToolUse":
        return this.roster.signal(id, t, ev.toolName);
      default:
        return this.roster.signal(id, t);
    }
  }

  /** Apaga o pedido do ajudante, se o evento o responde, e o que não tem dono. true se apagou algum. */
  private answerRequests(ev: ClaudeEvent, session: string, key: string, t: number): boolean {
    const request = this.sessions.get(key);
    const unowned = this.sessions.delete(unownedKey(session));
    if (request === undefined || !isAnswer(ev, request, t)) return unowned;
    return this.sessions.delete(key);
  }

  /**
   * O pedido da sessão a que um aviso se refere: o do Claude ou o de um ajudante dela. O `idle_prompt` é sempre
   * do Claude, que terminou: o pedido de um ajudante que o usuário já viu não o silencia.
   */
  private pendingRequest(session: string, notificationType: string | null): Session | undefined {
    const main = this.sessions.get(session);
    if (main?.state === "lampada") return main;
    const isHelpers = ([key, request]: [string, Session]): boolean =>
      key.startsWith(helperKey(session, "")) && !(request.acknowledged && notificationType === "idle_prompt");
    return [...this.sessions].find(isHelpers)?.[1];
  }

  private dropRequests(session: string): void {
    for (const key of this.sessions.keys()) {
      if (key.startsWith(helperKey(session, ""))) this.sessions.delete(key);
    }
  }

  private apply({ key, effect, project, askedTool = null }: Change, t: number): AnimName | null {
    const prev = this.sessions.get(key);
    const turn = this.turnOf(key);
    this.pausedTurns.delete(key);
    switch (effect.kind) {
      case "end":
        return this.endSession(key, t);
      case "touch":
        this.sessions.set(key, {
          ...(prev ?? { ...newSession(t), ...turn }),
          project: project ?? prev?.project ?? null,
          lastEventAt: t,
          seq: ++this.seq,
          failures: effect.failures ?? prev?.failures ?? 0,
        });
        return null;
      case "set":
        this.endedAt.delete(key);
        // A conversa voltou a trabalhar, pediu algo ou foi interrompida: "terminei" não vale mais.
        if (effect.state !== "comemorando") this.ready.drop(conversationOf(key));
        this.sessions.set(key, {
          state: effect.state,
          anim: effect.anim ?? (prev?.state === "trabalhando" ? prev.anim : "trabalhando"),
          message: effect.message === undefined ? (prev?.message ?? null) : effect.message,
          project: project ?? prev?.project ?? null,
          since: t,
          lastEventAt: t,
          seq: ++this.seq,
          resumesAfterCompact: effect.resumesAfterCompact ?? false,
          ...nextTurn(effect, turn, t),
          endAnnounced: effect.endAnnounced ?? false,
          failures: effect.failures ?? (TURN_ENDED.has(effect.state) ? 0 : (prev?.failures ?? 0)),
          acknowledged: false,
          askedTool,
        });
        return effect.intro;
    }
  }

  /** Descarta sessões paradas e, passando de MAX_SESSIONS, as menos recentes. */
  private pruneSessions(t: number): void {
    for (const [key, session] of this.sessions) {
      if (t - session.lastEventAt > SESSION_TTL_MS) this.forget(key, session);
    }
    while (this.sessions.size > MAX_SESSIONS) {
      const oldest = [...this.sessions].reduce((a, b) => (b[1].seq < a[1].seq ? b : a));
      this.forget(...oldest);
    }
  }

  /** Tira a sessão da tela. Se ela voltar no meio da tarefa, a conta do tempo continua. */
  private forget(key: string, { turnStartedAt, workedMs, taskStartedAt }: Session): void {
    this.sessions.delete(key);
    if (turnStartedAt === null && workedMs === 0) return;
    this.pausedTurns.set(key, { turnStartedAt, workedMs, taskStartedAt });
    dropOldest(this.pausedTurns);
  }

  private forgetEnded(t: number): void {
    for (const [key, at] of this.endedAt) {
      if (t - at >= LATE_EVENT_MS) this.endedAt.delete(key);
    }
  }

  private endSession(key: string, t: number): AnimName | null {
    this.endedAt.set(key, t);
    this.sessions.delete(key);
    this.dropRequests(key);
    this.roster.forget(key);
    this.ready.drop(key);
    this.steps.drop(key);
    this.projects.delete(key);
    if (this.sessions.size > 0) return null;
    // Sem sessões: dorme na hora, com o "Tchau!" no balão por `goodbyeMs`.
    this.restBase = t - this.options.sleepAfterMs;
    this.restMessage = "Tchau!";
    return "tchau";
  }

  /** A sessão que manda na exibição: maior prioridade, e a mais recente no empate. */
  private top(): Ranked | null {
    const t = this.now();
    let best: Ranked | null = null;
    for (const [key, session] of this.sessions) {
      const view = this.effective(session, t);
      if (best === null || outranks(view, session.seq, best)) best = { key, view, seq: session.seq, session };
    }
    return best;
  }

  private view(): View {
    const t = this.now();
    const top = this.top();
    if (top?.view.state === "lampada") {
      return { ...top.view, title: top.session.project ?? undefined, note: this.othersWaiting(t) };
    }
    const view = top?.view ?? this.resting();
    const shown = view.state === "ocioso" ? this.withSleep(view, t) : view;
    if (shown.state !== "ocioso" && shown.state !== "comemorando") return shown;
    const task = this.ready.newest();
    if (task === null || t - task.endedAt >= READY_SPEECH_MS) return shown;
    return { ...shown, ...readySpeech(task.project, task.tookMs, task.tokens, this.ready.size - 1) };
  }

  /** Quantas conversas esperam o usuário além da que está no balão; os pedidos de uma mesma conversa contam uma vez. */
  private othersWaiting(t: number): string | undefined {
    const waiting = new Set<string>();
    for (const [key, session] of this.sessions) {
      if (this.effective(session, t).state === "lampada") waiting.add(conversationOf(key));
    }
    return waiting.size > 1 ? othersWaitingMessage(waiting.size - 1) : undefined;
  }

  /** Sem sessões: desconectado, se não há ligação; senão, ocioso (e depois dormindo). */
  private resting(): View {
    if (this.offlineReason === null) return { ...IDLE, message: this.restMessage };
    return { state: "desconectado", anim: "desconectado", message: this.offlineReason };
  }

  /** Estado da sessão considerando expiração (comemorando/erro), lâmpada já vista e inatividade. */
  private effective(session: Session, t: number): SessionView {
    const { celebrateMs, errorMs } = this.options;
    const age = t - session.since;
    const expired =
      session.acknowledged ||
      (session.state === "comemorando" && age >= celebrateMs) ||
      (session.state === "erro" && age >= errorMs);
    if (expired || t - session.lastEventAt >= this.staleAfter(session)) return IDLE;
    return { state: session.state, anim: session.anim, message: session.message };
  }

  /** Sem eventos por este tempo, o que a sessão fazia não vale mais. */
  private staleAfter(session: Session): number {
    const { sleepAfterMs, staleLampMs, staleWorkMs } = this.options;
    if (isBusy(session)) return staleWorkMs;
    return session.state === "lampada" ? staleLampMs : sleepAfterMs;
  }

  private withSleep(idle: View, t: number): View {
    const { sleepAfterMs, goodbyeMs } = this.options;
    const resting = t - this.restBase;
    if (resting < sleepAfterMs || this.roster.working(t).length > 0) return idle;
    const goodbye = this.sessions.size === 0 && resting < sleepAfterMs + goodbyeMs;
    return { state: "dormindo", anim: "dormindo", message: goodbye ? this.restMessage : null };
  }
}

function dropOldest(conversations: Map<string, unknown>): void {
  for (const oldest of conversations.keys()) {
    if (conversations.size <= MAX_CONVERSATIONS) return;
    conversations.delete(oldest);
  }
}

function newSession(t: number): Session {
  return {
    state: "ocioso",
    anim: "ocioso",
    message: null,
    project: null,
    since: t,
    lastEventAt: t,
    seq: 0,
    resumesAfterCompact: false,
    ...NO_TURN,
    endAnnounced: false,
    failures: 0,
    acknowledged: false,
    askedTool: null,
  };
}

function outranks(view: SessionView, seq: number, best: Ranked): boolean {
  const diff = PRIORITY[view.state] - PRIORITY[best.view.state];
  return diff > 0 || (diff === 0 && seq > best.seq);
}

/** Dormindo, o clique simples não acorda. */
export function isAsleep(state: PetState): boolean {
  return state === "dormindo";
}

function sameView(a: View, b: View): boolean {
  return a.state === b.state && a.anim === b.anim && a.message === b.message && a.title === b.title && a.note === b.note;
}
