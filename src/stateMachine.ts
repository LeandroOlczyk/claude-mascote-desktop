// Máquina de estados do mascote: pura, sem DOM nem Tauri. O relógio é injetado.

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
}

export type PetState =
  | "lampada"
  | "erro"
  | "trabalhando"
  | "pensando"
  | "comemorando"
  | "ocioso"
  | "dormindo";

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
  "tchau",
  "pendurado",
  "pulo",
] as const;

export type AnimName = (typeof ANIM_CATALOG)[number];

export function isAnimName(value: string): value is AnimName {
  return (ANIM_CATALOG as readonly string[]).includes(value);
}

export interface Output {
  state: PetState;
  anim: AnimName;
  /** Animação tocada uma vez antes de `anim`. */
  intro: AnimName | null;
  message: string | null;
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
};

const DEFAULT_SESSION = "default";
/** Sessão sem eventos por mais que isso é descartada do mapa. */
const SESSION_TTL_MS = 30 * MINUTE_MS;
const MAX_SESSIONS = 32;

const PRIORITY: Record<PetState, number> = {
  lampada: 6,
  erro: 5,
  trabalhando: 4,
  pensando: 3,
  comemorando: 2,
  ocioso: 1,
  dormindo: 0,
};

/** Frases fixas por tipo: o texto em inglês do Claude Code não vai para o balão. */
const NOTIFICATION_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["permission_prompt", "Preciso da sua aprovação"],
  ["idle_prompt", "Estou esperando sua resposta"],
  ["agent_needs_input", "Preciso de uma informação sua"],
  ["elicitation_dialog", "Tenho uma pergunta para você"],
]);
const NOTIFICATION_DEFAULT = "Estou esperando você";
/** Lembretes que repetem, segundos depois, um pedido já feito (os outros tipos são sempre pedidos novos). */
const REMINDERS: ReadonlySet<string | null> = new Set([null, "permission_prompt", "idle_prompt"]);

const PERMISSION_VERBS: ReadonlyMap<string, string> = new Map([
  ["Bash", "rodar"],
  ["Edit", "editar"],
  ["Write", "editar"],
  ["MultiEdit", "editar"],
  ["NotebookEdit", "editar"],
  ["WebFetch", "acessar"],
  ["WebSearch", "acessar"],
]);

interface ToolRule {
  anim: AnimName;
  /** Verbo da mensagem; null quando a mensagem é fixa ("Chamando ajudantes"). */
  verb: string | null;
}

// Map (e não objeto) porque o nome da ferramenta vem de fora: "constructor" não pode casar.
const TOOL_RULES: ReadonlyMap<string, ToolRule> = new Map([
  ["Bash", { anim: "martelando", verb: "Rodando" }],
  ["Edit", { anim: "escrevendo", verb: "Editando" }],
  ["Write", { anim: "escrevendo", verb: "Editando" }],
  ["MultiEdit", { anim: "escrevendo", verb: "Editando" }],
  ["NotebookEdit", { anim: "escrevendo", verb: "Editando" }],
  ["Read", { anim: "investigando", verb: "Procurando" }],
  ["Grep", { anim: "investigando", verb: "Procurando" }],
  ["Glob", { anim: "investigando", verb: "Procurando" }],
  ["LS", { anim: "investigando", verb: "Procurando" }],
  ["WebSearch", { anim: "internet", verb: "Pesquisando" }],
  ["WebFetch", { anim: "internet", verb: "Pesquisando" }],
  ["Task", { anim: "ajudantes", verb: null }],
  ["Agent", { anim: "ajudantes", verb: null }],
]);

type SessionState = Exclude<PetState, "dormindo">;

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
  /** Ferramentas que falharam em seguida, sem nenhuma dar certo no meio. */
  failures: number;
  /** O usuário clicou na lâmpada: ela se apaga e só volta com um pedido novo. */
  acknowledged: boolean;
}

type View = Pick<Output, "state" | "anim" | "message">;

interface Ranked {
  view: View;
  seq: number;
  session: Session;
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
}

type Effect = SetEffect | { kind: "touch"; failures?: number } | { kind: "end" };

const IDLE: View = { state: "ocioso", anim: "ocioso", message: null };

function set(
  state: SessionState,
  anim: AnimName | null,
  message: string | null | undefined,
  extra: Partial<Pick<SetEffect, "intro" | "resumesAfterCompact" | "failures" | "startsTurn">> = {},
): SetEffect {
  return { kind: "set", state, anim, message, intro: null, ...extra };
}

const attention = (message: string): SetEffect => set("lampada", "alerta", message, { intro: "acender" });

function withDetail(verb: string, detail: string | null): string {
  return detail ? `${verb} ${detail}` : `${verb}...`;
}

function toolEffect(ev: ClaudeEvent): SetEffect {
  const rule = ev.toolName === null ? undefined : TOOL_RULES.get(ev.toolName);
  if (rule === undefined) {
    return set("trabalhando", "trabalhando", ev.toolName ? `Usando ${ev.toolName}` : "Trabalhando...");
  }
  const message = rule.verb === null ? "Chamando ajudantes" : withDetail(rule.verb, ev.detail);
  return set("trabalhando", rule.anim, message);
}

function permissionMessage(toolName: string | null, detail: string | null): string {
  const base = "Preciso da sua aprovação para";
  const verb = toolName === null ? undefined : PERMISSION_VERBS.get(toolName);
  if (verb !== undefined && detail) return `${base} ${verb} ${detail}`;
  return `${base} ${toolName ? `usar ${toolName}` : "continuar"}`;
}

/** Mensagem da notificação; undefined quando o tipo não pede atenção (evento ignorado). */
function notificationMessage(type: string | null): string | undefined {
  return type === null ? NOTIFICATION_DEFAULT : NOTIFICATION_MESSAGES.get(type);
}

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

function toolFailureEffect(detail: string | null, prev: Session | undefined): Effect {
  const failures = (prev?.failures ?? 0) + 1;
  if (failures % FAILURES_TO_STUMBLE !== 0) {
    return isBusy(prev) ? { kind: "touch", failures } : set("trabalhando", null, null, { failures });
  }
  return set("trabalhando", null, detail ? `Ops: ${detail}` : "Ops!", { intro: "tropeco", failures });
}

function turnEndEffect(prev: Session | undefined, t: number, longTurnMs: number): Effect {
  const startedAt = prev?.turnStartedAt ?? t;
  return set("comemorando", t - startedAt >= longTurnMs ? "feliz" : "sorrir", "Pronto!");
}

/** Início do turno depois do efeito: o trabalho o abre, a espera pelo usuário o mantém e o fim o fecha. */
function turnStart({ state, startsTurn }: SetEffect, prev: Session | undefined, t: number): number | null {
  if (startsTurn) return t;
  if (TURN_ENDED.has(state)) return null;
  return prev?.turnStartedAt ?? (state === "lampada" ? null : t);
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
  return set("ocioso", "ocioso", folder ? `Olá! Nova sessão em ${folder}` : "Olá!", { intro: "acenar" });
}

/** Traduz um evento na tabela da ficha. null = evento ignorado. */
function effectFor(ev: ClaudeEvent, prev: Session | undefined, t: number, longTurnMs: number): Effect | null {
  if (isLate(ev.event, prev, t)) return { kind: "touch" };
  // O que acaba durante a compactação não a interrompe.
  if (isCompacting(prev) && CLOSING_EVENTS.has(ev.event)) return { kind: "touch" };
  switch (ev.event) {
    case "SessionStart":
      return sessionStartEffect(ev.detail, prev, t);
    case "UserPromptSubmit":
      return set("pensando", "pensando", "Lendo seu pedido...", { startsTurn: true, failures: 0 });
    case "PreToolUse":
      return toolEffect(ev);
    case "SubagentStart":
      return set("trabalhando", "ajudantes", "Chamando ajudantes");
    case "SubagentStop":
      // Um ajudante em segundo plano pode acabar com o Claude já parado.
      if (prev === undefined || TURN_ENDED.has(prev.state)) return null;
      return set("trabalhando", "trabalhando", prev.state === "lampada" ? null : undefined);
    case "PostToolUse":
    case "PermissionDenied":
      return toolEndEffect(prev);
    case "PostToolUseFailure":
      return toolFailureEffect(ev.detail, prev);
    case "PermissionRequest":
      return attention(permissionMessage(ev.toolName, ev.detail));
    case "Notification": {
      const message = notificationMessage(ev.notificationType);
      const alreadySeen = prev?.acknowledged === true && REMINDERS.has(ev.notificationType);
      return message === undefined || alreadySeen ? null : attention(message);
    }
    case "PreCompact":
      return compactEffect(ev.trigger, prev);
    case "Stop":
      return turnEndEffect(prev, t, longTurnMs);
    case "StopFailure":
      return set("erro", "erro", ev.detail ? `Deu erro: ${ev.detail}` : "Deu erro");
    case "Interrupt":
      return set("ocioso", "ocioso", "Opa!", { intro: "susto" });
    case "SessionEnd":
      return { kind: "end" };
    default:
      return null;
  }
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
    (v.trigger === undefined || nullableText(v.trigger))
  );
}

export class PetMachine {
  private options: PetOptions;
  private readonly sessions = new Map<string, Session>();
  private seq = 0;
  /** Quando cada sessão encerrada há pouco acabou: um evento atrasado não pode recriá-la. */
  private readonly endedAt = new Map<string, number>();
  /** A contagem do sono parte daqui (último evento de qualquer sessão). */
  private restBase: number;
  /** Mensagem exibida enquanto não há sessões ("Tchau!"). */
  private restMessage: string | null = null;
  /** Última mensagem mostrada por um evento; o clique no mascote a repete. */
  private lastMessage: string | null = null;
  private shown: View;

  constructor(
    options: Partial<PetOptions>,
    private readonly now: () => number,
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.restBase = now();
    this.shown = this.view();
  }

  /** Aplica o evento. Devolve null quando é ignorado ou quando nada muda na exibição. */
  handle(ev: ClaudeEvent): Output | null {
    const key = ev.sessionId || DEFAULT_SESSION;
    const t = this.now();
    this.forgetEnded(t);
    if (CLOSING_EVENTS.has(ev.event) && this.endedAt.has(key)) return null;
    const effect = effectFor(ev, this.sessions.get(key), t, this.options.longTurnMs);
    if (effect === null) return null;

    const wasAsleep = isAsleep(this.view().state);
    this.restMessage = null;
    this.restBase = t;
    const intro = this.apply(key, effect, t, ev.project ?? null);
    this.pruneSessions(t);

    const next = this.view();
    if (next.message !== null) this.lastMessage = next.message;
    // Com a lâmpada já acesa, nenhuma intro (nem de outra sessão) a apaga e acende de novo.
    const staysLit = this.shown.state === "lampada" && next.state === "lampada";
    const shownIntro = wasAsleep ? "espreguicar" : staysLit ? null : intro;
    const unchanged = shownIntro === null && sameView(next, this.shown);
    this.shown = next;
    return unchanged ? null : { ...next, intro: shownIntro };
  }

  /**
   * Clique simples no mascote: pulo e a última mensagem. null quando é ignorado:
   * dormindo (só o duplo clique acorda) e com a lâmpada acesa (o clique a apaga: `acknowledge`).
   */
  poke(): Output | null {
    const view = this.view();
    if (isAsleep(view.state) || view.state === "lampada") return null;
    return { ...view, message: view.message ?? this.lastMessage, intro: "pulo" };
  }

  /** Duplo clique: acorda com espreguicar e zera o descanso. null quando já está acordado. */
  wake(): Output | null {
    if (!isAsleep(this.view().state)) return null;
    this.restBase = this.now();
    this.restMessage = null;
    this.shown = this.view();
    return { ...this.shown, intro: "espreguicar" };
  }

  /** O usuário viu o pedido: apaga a lâmpada da sessão que manda na exibição. null sem lâmpada acesa. */
  acknowledge(): Output | null {
    const top = this.top();
    if (top?.view.state !== "lampada") return null;
    top.session.acknowledged = true;
    this.restBase = this.now();
    this.shown = this.view();
    // Parado depois do clique, o mascote não repete no balão uma saudação antiga.
    const message = this.shown.state === "ocioso" ? null : this.shown.message;
    return { ...this.shown, message, intro: null };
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

  private apply(key: string, effect: Effect, t: number, project: string | null): AnimName | null {
    const prev = this.sessions.get(key);
    switch (effect.kind) {
      case "end":
        return this.endSession(key, t);
      case "touch":
        this.sessions.set(key, {
          ...(prev ?? newSession(t)),
          project: project ?? prev?.project ?? null,
          lastEventAt: t,
          seq: ++this.seq,
          failures: effect.failures ?? prev?.failures ?? 0,
        });
        return null;
      case "set":
        this.endedAt.delete(key);
        this.sessions.set(key, {
          state: effect.state,
          anim: effect.anim ?? (prev?.state === "trabalhando" ? prev.anim : "trabalhando"),
          message: effect.message === undefined ? (prev?.message ?? null) : effect.message,
          project: project ?? prev?.project ?? null,
          since: t,
          lastEventAt: t,
          seq: ++this.seq,
          resumesAfterCompact: effect.resumesAfterCompact ?? false,
          turnStartedAt: turnStart(effect, prev, t),
          failures: effect.failures ?? (TURN_ENDED.has(effect.state) ? 0 : (prev?.failures ?? 0)),
          acknowledged: false,
        });
        return effect.intro;
    }
  }

  /** Descarta sessões paradas e, passando de MAX_SESSIONS, as menos recentes. */
  private pruneSessions(t: number): void {
    for (const [key, session] of this.sessions) {
      if (t - session.lastEventAt > SESSION_TTL_MS) this.sessions.delete(key);
    }
    while (this.sessions.size > MAX_SESSIONS) {
      const oldest = [...this.sessions].reduce((a, b) => (b[1].seq < a[1].seq ? b : a));
      this.sessions.delete(oldest[0]);
    }
  }

  private forgetEnded(t: number): void {
    for (const [key, at] of this.endedAt) {
      if (t - at >= LATE_EVENT_MS) this.endedAt.delete(key);
    }
  }

  private endSession(key: string, t: number): AnimName | null {
    this.endedAt.set(key, t);
    this.sessions.delete(key);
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
    for (const session of this.sessions.values()) {
      const view = this.effective(session, t);
      if (best === null || outranks(view, session.seq, best)) best = { view, seq: session.seq, session };
    }
    return best;
  }

  private view(): View {
    const top = this.top()?.view ?? { ...IDLE, message: this.restMessage };
    return top.state === "ocioso" ? this.withSleep(top, this.now()) : top;
  }

  /** Estado da sessão considerando expiração (comemorando/erro), lâmpada já vista e inatividade. */
  private effective(session: Session, t: number): View {
    const { celebrateMs, errorMs, sleepAfterMs, staleLampMs, staleWorkMs } = this.options;
    const age = t - session.since;
    const expired =
      session.acknowledged ||
      (session.state === "comemorando" && age >= celebrateMs) ||
      (session.state === "erro" && age >= errorMs);
    const staleAfter = isBusy(session) ? staleWorkMs : session.state === "lampada" ? staleLampMs : sleepAfterMs;
    if (expired || t - session.lastEventAt >= staleAfter) return IDLE;
    return { state: session.state, anim: session.anim, message: session.message };
  }

  private withSleep(idle: View, t: number): View {
    const { sleepAfterMs, goodbyeMs } = this.options;
    const resting = t - this.restBase;
    if (resting < sleepAfterMs) return idle;
    const goodbye = this.sessions.size === 0 && resting < sleepAfterMs + goodbyeMs;
    return { state: "dormindo", anim: "dormindo", message: goodbye ? this.restMessage : null };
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
    turnStartedAt: null,
    failures: 0,
    acknowledged: false,
  };
}

function outranks(view: View, seq: number, best: Ranked): boolean {
  const diff = PRIORITY[view.state] - PRIORITY[best.view.state];
  return diff > 0 || (diff === 0 && seq > best.seq);
}

/** Dormindo, o clique simples não acorda. */
export function isAsleep(state: PetState): boolean {
  return state === "dormindo";
}

function sameView(a: View, b: View): boolean {
  return a.state === b.state && a.anim === b.anim && a.message === b.message;
}
