// A vida própria do mascote: parado há um tempo, de vez em quando ele toma um café, lê, rega a plantinha…
// Bem raro e curto, para não chamar a atenção. As festas (aniversário e virada do ano) são uma vez só.
// Puro: sem DOM nem Tauri; os relógios são injetados.

import { type Birthday, isBirthday, isNewYearMidnight } from "./calendar";

/** As manias do dia a dia, na ordem do rodízio. */
const HABITS = ["lendo", "plantinha", "fones", "borboleta"] as const;
/** As cenas, com o nome da animação de cada uma. */
export type IdleScene = (typeof HABITS)[number] | "cafe" | "aniversario" | "meia_noite";

const MINUTE_MS = 60_000;
/** Quanto tempo parado até uma cena. */
export const SCENE_AFTER_MS = MINUTE_MS;
/** O aniversário espera menos: tem de caber antes do sono de quem escolheu "1 minuto até dormir". */
export const BIRTHDAY_AFTER_MS = MINUTE_MS / 2;
/** Quanto dura cada cena. As que têm começo e fim acabam durante o último quadro delas. */
export const SCENE_MS: Readonly<Record<IdleScene, number>> = {
  cafe: 20_000,
  lendo: 20_000,
  fones: 20_000,
  plantinha: 9_000,
  borboleta: 10_000,
  aniversario: 8_000,
  meia_noite: 7_000,
};
/** Do fim de uma cena ao começo da outra. */
export const SCENE_GAP_MS = 30 * MINUTE_MS;

/** O descanso dele: parado, dormindo ou null (ocupado, ou sem licença para distrair). */
export type Rest = "awake" | "asleep" | null;

const isMorning = (date: Date): boolean => date.getHours() >= 5 && date.getHours() < 11;

export class IdleLife {
  private awakeSince: number | null = null;
  private running: { scene: IdleScene; until: number } | null = null;
  private lastEnd = Number.NEGATIVE_INFINITY;
  /** O dia do último café: é um por manhã. */
  private coffeeDay: string | null = null;
  /** O dia da última vez de cada festa: o relógio atrasado de propósito não a repete no mesmo dia. */
  private readonly partyDay = new Map<IdleScene, string>();
  private birthday: Birthday | null = null;
  /** Cada dia começa por uma mania diferente. */
  private turn: number;

  constructor(
    private readonly now: () => number,
    private readonly date: () => Date,
  ) {
    this.turn = date().getDate();
  }

  /** A cena que está acontecendo. */
  get scene(): IdleScene | null {
    return this.running?.scene ?? null;
  }

  /** Há quanto tempo está parado e acordado, sem que nada aconteça. */
  get restedMs(): number {
    return this.awakeSince === null ? 0 : this.now() - this.awakeSince;
  }

  setBirthday(birthday: Birthday | null): void {
    this.birthday = birthday;
  }

  /**
   * A cada segundo. Devolve a cena que começou agora, se alguma; com `canStart` false, nenhuma começa.
   * A que já começou vai até o fim, mesmo que ele adormeça no meio dela.
   */
  update(rest: Rest, canStart = true): IdleScene | null {
    const t = this.now();
    if (rest === null) {
      this.interrupt();
      return null;
    }
    if (rest === "asleep") this.awakeSince = null;
    else this.awakeSince ??= t;

    if (this.running !== null) {
      if (t >= this.running.until) this.end(t);
      return null;
    }
    const scene = canStart ? this.next(t) : null;
    if (scene !== null) this.running = { scene, until: t + SCENE_MS[scene] };
    return scene;
  }

  /** Aconteceu algo: a cena acaba, e o tempo parado recomeça. */
  interrupt(): void {
    this.awakeSince = null;
    if (this.running !== null) this.end(this.now());
  }

  private end(t: number): void {
    this.running = null;
    this.lastEnd = t;
  }

  /** A virada do ano não espera, nem se ele dorme; o aniversário só espera ele parar; as manias são raras. */
  private next(t: number): IdleScene | null {
    const date = this.date();
    if (isNewYearMidnight(date) && this.isFirstToday("meia_noite", date)) return "meia_noite";
    if (this.awakeSince === null) return null;
    const awakeFor = t - this.awakeSince;
    if (awakeFor >= BIRTHDAY_AFTER_MS && isBirthday(date, this.birthday) && this.isFirstToday("aniversario", date)) return "aniversario";
    return awakeFor >= SCENE_AFTER_MS && t - this.lastEnd >= SCENE_GAP_MS ? this.pickHabit(date) : null;
  }

  private isFirstToday(party: IdleScene, date: Date): boolean {
    const day = date.toDateString();
    if (this.partyDay.get(party) === day) return false;
    this.partyDay.set(party, day);
    return true;
  }

  /** O café é a primeira cena da manhã; no resto do dia, as manias se revezam. */
  private pickHabit(date: Date): IdleScene {
    const day = date.toDateString();
    if (isMorning(date) && this.coffeeDay !== day) {
      this.coffeeDay = day;
      return "cafe";
    }
    const habit = HABITS[this.turn % HABITS.length] ?? HABITS[0];
    this.turn += 1;
    return habit;
  }
}
