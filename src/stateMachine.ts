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
}

export type PetState =
  | "lampada"
  | "erro"
  | "trabalhando"
  | "pensando"
  | "comemorando"
  | "ocioso"
  | "sonolento"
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
  "alerta",
  "feliz",
  "tropeco",
  "erro",
  "susto",
  "sonolento",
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
  drowsyToSleepMs: number;
  celebrateMs: number;
  errorMs: number;
  staleLampMs: number;
}

const MINUTE_MS = 60_000;

const DEFAULT_OPTIONS: PetOptions = {
  sleepAfterMs: 5 * MINUTE_MS,
  drowsyToSleepMs: MINUTE_MS,
  celebrateMs: 3_000,
  errorMs: 5_000,
  staleLampMs: 30 * MINUTE_MS,
};

const DEFAULT_SESSION = "default";
/** Sessão sem eventos por mais que isso é descartada do mapa. */
const SESSION_TTL_MS = 30 * MINUTE_MS;
const MAX_SESSIONS = 32;

const PRIORITY: Record<PetState, number> = {
  lampada: 7,
  erro: 6,
  trabalhando: 5,
  pensando: 4,
  comemorando: 3,
  ocioso: 2,
  sonolento: 1,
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

type SessionState = Exclude<PetState, "sonolento" | "dormindo">;

interface Session {
  state: SessionState;
  anim: AnimName;
  message: string | null;
  /** Pasta do projeto da sessão (a clicar na lâmpada, é a janela a trazer). */
  project: string | null;
  /** Quando o estado atual começou (usado por comemorando e erro). */
  since: number;
  lastEventAt: number;
  /** Ordem do último evento, para desempatar "o mais recente". */
  seq: number;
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
}

type Effect = SetEffect | { kind: "touch" } | { kind: "end" };

const IDLE: View = { state: "ocioso", anim: "ocioso", message: null };

function set(
  state: SessionState,
  anim: AnimName | null,
  message: string | null | undefined,
  extra: Partial<Pick<SetEffect, "intro">> = {},
): SetEffect {
  return { kind: "set", state, anim, message, intro: null, ...extra };
}

const attention = (message: string): SetEffect => set("lampada", "alerta", message);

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

/** Traduz um evento na tabela da ficha. null = evento ignorado. */
function effectFor(ev: ClaudeEvent, prev: Session | undefined): Effect | null {
  switch (ev.event) {
    case "SessionStart":
      return set("ocioso", "ocioso", ev.detail ? `Olá! Nova sessão em ${ev.detail}` : "Olá!", {
        intro: "acenar",
      });
    case "UserPromptSubmit":
      return set("pensando", "pensando", "Lendo seu pedido...");
    case "PreToolUse":
      return toolEffect(ev);
    case "SubagentStart":
      return set("trabalhando", "ajudantes", "Chamando ajudantes");
    case "SubagentStop":
      return set("trabalhando", "trabalhando", undefined);
    case "PostToolUse":
    case "PermissionDenied":
      return prev?.state === "lampada" ? set("trabalhando", "trabalhando", null) : { kind: "touch" };
    case "PostToolUseFailure":
      return set("trabalhando", null, ev.detail ? `Ops: ${ev.detail}` : "Ops!", {
        intro: "tropeco",
      });
    case "PermissionRequest":
      return attention(permissionMessage(ev.toolName, ev.detail));
    case "Notification": {
      const message = notificationMessage(ev.notificationType);
      return message === undefined ? null : attention(message);
    }
    case "PreCompact":
      return set("trabalhando", "organizando", "Organizando a memória...");
    case "Stop":
      return set("comemorando", "feliz", "Pronto!");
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
    (v.project === undefined || nullableText(v.project))
  );
}

export class PetMachine {
  private options: PetOptions;
  private readonly sessions = new Map<string, Session>();
  private seq = 0;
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
    const effect = effectFor(ev, this.sessions.get(key));
    if (effect === null) return null;

    const t = this.now();
    const wasAsleep = isAsleep(this.view().state);
    this.restMessage = null;
    this.restBase = t;
    const intro = this.apply(key, effect, t, ev.project ?? null);
    this.pruneSessions(t);

    const next = this.view();
    if (next.message !== null) this.lastMessage = next.message;
    const shownIntro = wasAsleep ? "espreguicar" : intro;
    const unchanged = shownIntro === null && sameView(next, this.shown);
    this.shown = next;
    return unchanged ? null : { ...next, intro: shownIntro };
  }

  /**
   * Clique simples no mascote: pulo e a última mensagem. null quando é ignorado:
   * dormindo ou sonolento (só o duplo clique acorda) e com a lâmpada acesa (o clique traz a janela).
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

  /** Pasta do projeto da sessão que está com a lâmpada acesa; null sem lâmpada ou sem projeto. */
  waitingProject(): string | null {
    const top = this.top();
    return top?.view.state === "lampada" ? top.session.project : null;
  }

  /** Minutos sem eventos até ficar sonolento (a configuração do menu). */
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
        });
        return null;
      case "set":
        this.sessions.set(key, {
          state: effect.state,
          anim: effect.anim ?? (prev?.state === "trabalhando" ? prev.anim : "trabalhando"),
          message: effect.message === undefined ? (prev?.message ?? null) : effect.message,
          project: project ?? prev?.project ?? null,
          since: t,
          lastEventAt: t,
          seq: ++this.seq,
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

  private endSession(key: string, t: number): AnimName | null {
    this.sessions.delete(key);
    if (this.sessions.size > 0) return null;
    // Sem sessões: já fica sonolento e dorme depois de `drowsyToSleepMs`.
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

  /** Estado da sessão considerando expiração (comemorando/erro) e inatividade. */
  private effective(session: Session, t: number): View {
    const { celebrateMs, errorMs, sleepAfterMs, staleLampMs } = this.options;
    const age = t - session.since;
    const expired =
      (session.state === "comemorando" && age >= celebrateMs) ||
      (session.state === "erro" && age >= errorMs);
    const staleAfter = session.state === "lampada" ? staleLampMs : sleepAfterMs;
    if (expired || t - session.lastEventAt >= staleAfter) return IDLE;
    return { state: session.state, anim: session.anim, message: session.message };
  }

  private withSleep(idle: View, t: number): View {
    const { sleepAfterMs, drowsyToSleepMs } = this.options;
    const resting = t - this.restBase;
    if (resting >= sleepAfterMs + drowsyToSleepMs) {
      return { state: "dormindo", anim: "dormindo", message: null };
    }
    if (resting >= sleepAfterMs) {
      const message = this.sessions.size === 0 ? this.restMessage : null;
      return { state: "sonolento", anim: "sonolento", message };
    }
    return idle;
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
  };
}

function outranks(view: View, seq: number, best: Ranked): boolean {
  const diff = PRIORITY[view.state] - PRIORITY[best.view.state];
  return diff > 0 || (diff === 0 && seq > best.seq);
}

/** Sonolento e dormindo: o clique simples não acorda. */
export function isAsleep(state: PetState): boolean {
  return state === "sonolento" || state === "dormindo";
}

function sameView(a: View, b: View): boolean {
  return a.state === b.state && a.anim === b.anim && a.message === b.message;
}
