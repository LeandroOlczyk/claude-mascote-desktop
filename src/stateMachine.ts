// Máquina de estados do mascote: pura, sem DOM nem Tauri. O relógio é injetado.

export interface ClaudeEvent {
  sessionId: string;
  event: string;
  toolName: string | null;
  detail: string | null;
  notificationType: string | null;
  receivedAt: number;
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

export type AnimName =
  | "ocioso"
  | "acenar"
  | "pensando"
  | "martelando"
  | "escrevendo"
  | "investigando"
  | "internet"
  | "ajudantes"
  | "organizando"
  | "alerta"
  | "feliz"
  | "tropeco"
  | "erro"
  | "susto"
  | "sonolento"
  | "dormindo"
  | "espreguicar"
  | "tchau"
  | "trabalhando";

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

const DEFAULT_OPTIONS: PetOptions = {
  sleepAfterMs: 5 * 60_000,
  drowsyToSleepMs: 60_000,
  celebrateMs: 3_000,
  errorMs: 5_000,
  staleLampMs: 30 * 60_000,
};

const DEFAULT_SESSION = "default";
/** Sessão sem eventos por mais que isso é descartada do mapa. */
const SESSION_TTL_MS = 30 * 60_000;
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
  /** Quando o estado atual começou (usado por comemorando e erro). */
  since: number;
  lastEventAt: number;
  /** Ordem do último evento, para desempatar "o mais recente". */
  seq: number;
  errosSeguidos: number;
}

type View = Pick<Output, "state" | "anim" | "message">;

interface SetEffect {
  kind: "set";
  state: SessionState;
  /** null: mantém a animação atual (se estava trabalhando). */
  anim: AnimName | null;
  intro: AnimName | null;
  /** undefined: mantém a mensagem atual. */
  message: string | null | undefined;
  errors: "add" | "reset" | "keep";
}

type Effect = SetEffect | { kind: "touch" } | { kind: "end" };

const IDLE: View = { state: "ocioso", anim: "ocioso", message: null };

function set(
  state: SessionState,
  anim: AnimName | null,
  message: string | null | undefined,
  extra: Partial<Pick<SetEffect, "intro" | "errors">> = {},
): SetEffect {
  return { kind: "set", state, anim, message, intro: null, errors: "keep", ...extra };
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
        errors: "add",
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
      return set("comemorando", "feliz", "Pronto!", { errors: "reset" });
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
    typeof v.receivedAt === "number"
  );
}

export class PetMachine {
  private readonly options: PetOptions;
  private readonly sessions = new Map<string, Session>();
  private seq = 0;
  /** A contagem do sono parte daqui (último evento de qualquer sessão). */
  private restBase: number;
  /** Mensagem exibida enquanto não há sessões ("Tchau!"). */
  private restMessage: string | null = null;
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
    const intro = this.apply(key, effect, t);
    this.pruneSessions(t);

    const next = this.view();
    const shownIntro = wasAsleep ? "espreguicar" : intro;
    const unchanged = shownIntro === null && sameView(next, this.shown);
    this.shown = next;
    return unchanged ? null : { ...next, intro: shownIntro };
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

  sessionCount(): number {
    return this.sessions.size;
  }

  errosSeguidos(sessionId: string): number {
    return this.sessions.get(sessionId || DEFAULT_SESSION)?.errosSeguidos ?? 0;
  }

  private apply(key: string, effect: Effect, t: number): AnimName | null {
    const prev = this.sessions.get(key);
    switch (effect.kind) {
      case "end":
        return this.endSession(key, t);
      case "touch":
        this.sessions.set(key, {
          ...(prev ?? newSession(t)),
          lastEventAt: t,
          seq: ++this.seq,
        });
        return null;
      case "set":
        this.sessions.set(key, {
          state: effect.state,
          anim: effect.anim ?? (prev?.state === "trabalhando" ? prev.anim : "trabalhando"),
          message: effect.message === undefined ? (prev?.message ?? null) : effect.message,
          since: t,
          lastEventAt: t,
          seq: ++this.seq,
          errosSeguidos: nextErrors(prev?.errosSeguidos ?? 0, effect.errors),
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

  private view(): View {
    const t = this.now();
    let best: { view: View; seq: number } | null = null;
    for (const session of this.sessions.values()) {
      const view = this.effective(session, t);
      if (best === null || outranks(view, session.seq, best)) best = { view, seq: session.seq };
    }
    const top = best?.view ?? { ...IDLE, message: this.restMessage };
    return top.state === "ocioso" ? this.withSleep(top, t) : top;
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
    since: t,
    lastEventAt: t,
    seq: 0,
    errosSeguidos: 0,
  };
}

function nextErrors(current: number, mode: SetEffect["errors"]): number {
  if (mode === "add") return current + 1;
  return mode === "reset" ? 0 : current;
}

function outranks(view: View, seq: number, best: { view: View; seq: number }): boolean {
  const diff = PRIORITY[view.state] - PRIORITY[best.view.state];
  return diff > 0 || (diff === 0 && seq > best.seq);
}

function isAsleep(state: PetState): boolean {
  return state === "sonolento" || state === "dormindo";
}

function sameView(a: View, b: View): boolean {
  return a.state === b.state && a.anim === b.anim && a.message === b.message;
}
