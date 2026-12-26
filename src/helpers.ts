// Os agentes que o Claude chamou e que estão trabalhando agora: cada um vira um pet pequeno na tela.
// Puro: sem DOM nem Tauri. Quem anima e desenha é o HelperCrew.

export type HelperActivity = "escrevendo" | "comando" | "procurando" | "pensando";

export interface Helper {
  id: string;
  activity: HelperActivity;
}

// Map (e não objeto) porque o nome da ferramenta vem de fora: "constructor" não pode casar.
const ACTIVITIES: ReadonlyMap<string, HelperActivity> = new Map([
  ["Bash", "comando"],
  ["PowerShell", "comando"],
  ["Read", "procurando"],
  ["Grep", "procurando"],
  ["Glob", "procurando"],
  ["LS", "procurando"],
  ["WebSearch", "procurando"],
  ["WebFetch", "procurando"],
]);

interface Entry {
  session: string;
  activity: HelperActivity;
  lastEventAt: number;
  /** O usuário interrompeu o Claude: o ajudante saiu, e só volta se der sinal depois dos eventos atrasados. */
  leftAt: number | null;
}

/** Quem parou de mandar eventos sem avisar o fim é esquecido depois deste tempo. */
const FORGET_MS = 30 * 60_000;
const MAX_KNOWN = 64;

export interface RosterOptions {
  /** Sem eventos por este tempo, o ajudante é dado como encerrado (volta a aparecer se der sinal). */
  staleMs: number;
  /** Por quanto tempo depois de uma interrupção os eventos ainda são os de antes dela. */
  lateMs: number;
  /** O ajudante espera uma aprovação do usuário: por mais que demore, ele não foi embora. */
  isWaiting: (id: string) => boolean;
}

/** Só entra quem avisou o começo: os agentes internos do Claude Code não avisam, e não são ajudantes de ninguém. */
export class HelperRoster {
  private readonly known = new Map<string, Entry>();
  /** Fins que chegaram sem um começo: num agente muito curto, o começo pode chegar depois. */
  private readonly strayStops = new Map<string, number>();

  constructor(private readonly options: RosterOptions) {}

  /** false: o fim dele já chegou, e o começo atrasado não vale. */
  start(id: string, session: string, t: number): boolean {
    this.prune(t);
    if (this.strayStops.delete(id)) return false;
    this.known.set(id, { session, activity: "pensando", lastEventAt: t, leftAt: null });
    for (const oldest of this.known.keys()) {
      if (this.known.size <= MAX_KNOWN) break;
      this.known.delete(oldest);
    }
    return true;
  }

  /** Um evento do ajudante; `toolName` só quando ele começa a usar uma ferramenta. false: não é conhecido. */
  signal(id: string, t: number, toolName?: string | null): boolean {
    const entry = this.known.get(id);
    if (entry === undefined) return false;
    entry.lastEventAt = t;
    if (entry.leftAt !== null && t - entry.leftAt >= this.options.lateMs) entry.leftAt = null;
    if (toolName !== undefined) entry.activity = ACTIVITIES.get(toolName ?? "") ?? "escrevendo";
    return true;
  }

  /** O ajudante acabou. false: não era conhecido. */
  stop(id: string, t: number): boolean {
    this.prune(t);
    const wasKnown = this.known.delete(id);
    if (!wasKnown) this.strayStops.set(id, t);
    return wasKnown;
  }

  /** O usuário interrompeu a sessão: os ajudantes dela vão embora. */
  interrupt(session: string, t: number): void {
    for (const entry of this.known.values()) {
      if (entry.session === session) entry.leftAt = t;
    }
  }

  /** A sessão acabou ou recomeçou. */
  forget(session: string): void {
    for (const [id, entry] of this.known) {
      if (entry.session === session) this.known.delete(id);
    }
  }

  clear(): void {
    this.known.clear();
    this.strayStops.clear();
  }

  /** Os que estão trabalhando, por ordem de chegada. `session` limita a uma sessão. */
  working(t: number, session?: string): Helper[] {
    const { staleMs, isWaiting } = this.options;
    return [...this.known]
      .filter(([id, entry]) => entry.leftAt === null && (t - entry.lastEventAt < staleMs || isWaiting(id)))
      .filter(([, entry]) => session === undefined || entry.session === session)
      .map(([id, { activity }]) => ({ id, activity }));
  }

  private prune(t: number): void {
    for (const [id, entry] of this.known) {
      if (t - entry.lastEventAt >= FORGET_MS) this.known.delete(id);
    }
    for (const [id, stoppedAt] of this.strayStops) {
      if (t - stoppedAt >= this.options.lateMs) this.strayStops.delete(id);
    }
  }
}
