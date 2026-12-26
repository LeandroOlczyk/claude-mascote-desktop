// A vida própria do mascote: parado há um tempo, de vez em quando ele toma um café ou lê um livro.
// Bem raro e curto, para não chamar a atenção. Puro: sem DOM nem Tauri; os relógios são injetados.

/** As cenas, com o nome da animação de cada uma. */
export type IdleScene = "cafe" | "lendo";

const MINUTE_MS = 60_000;
/** Quanto tempo parado até uma cena. */
export const SCENE_AFTER_MS = MINUTE_MS;
export const SCENE_MS = 20_000;
/** Do fim de uma cena ao começo da outra. */
export const SCENE_GAP_MS = 30 * MINUTE_MS;

const isMorning = (date: Date): boolean => date.getHours() >= 5 && date.getHours() < 11;

/** A hora da touca de dormir. */
export const isNight = (date: Date): boolean => date.getHours() >= 22 || date.getHours() < 6;

export class IdleLife {
  private restingSince: number | null = null;
  private running: { scene: IdleScene; until: number } | null = null;
  private lastEnd = Number.NEGATIVE_INFINITY;
  /** O dia do último café: é um por manhã. */
  private coffeeDay: string | null = null;

  constructor(
    private readonly now: () => number,
    private readonly date: () => Date,
  ) {}

  /** A cena que está acontecendo. */
  get scene(): IdleScene | null {
    return this.running?.scene ?? null;
  }

  /** A cada segundo. `resting`: o mascote está parado, sem nada para mostrar. */
  update(resting: boolean): void {
    if (!resting) {
      this.interrupt();
      return;
    }
    const t = this.now();
    this.restingSince ??= t;
    if (this.running !== null) {
      if (t >= this.running.until) this.end(t);
    } else if (t - this.restingSince >= SCENE_AFTER_MS && t - this.lastEnd >= SCENE_GAP_MS) {
      this.running = { scene: this.pick(), until: t + SCENE_MS };
    }
  }

  /** Aconteceu algo: a cena acaba, e o tempo parado recomeça. */
  interrupt(): void {
    this.restingSince = null;
    if (this.running !== null) this.end(this.now());
  }

  private end(t: number): void {
    this.running = null;
    this.lastEnd = t;
  }

  /** O café é a primeira cena da manhã; o resto do dia é do livro. */
  private pick(): IdleScene {
    const date = this.date();
    const day = date.toDateString();
    if (!isMorning(date) || this.coffeeDay === day) return "lendo";
    this.coffeeDay = day;
    return "cafe";
  }
}
