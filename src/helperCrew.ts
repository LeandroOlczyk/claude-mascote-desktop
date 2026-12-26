// Os pets pequenos em cena: chegam andando de trás do mascote, trabalham, acenam e voltam.
// Sem DOM: quem desenha é o Sprite. Um timer só para todos, e nenhum quando não há ajudantes.

import type { Helper, HelperActivity } from "./helpers";
import type { Rect } from "./overlays";
import type { SheetFrame } from "./skin";
import type { Scheduler } from "./sprite";

/** Onde os ajudantes ficam e a arte deles (`_comum/sheet.json`). */
export interface CrewStage {
  /** Os lugares no canvas, do mais perto ao mais longe do mascote. */
  slots: readonly Rect[];
  /** O x atrás do mascote, de onde eles saem e para onde voltam. */
  home: number;
  framesOf: (tag: string) => readonly SheetFrame[] | undefined;
}

export interface PlacedFrame {
  frame: SheetFrame;
  x: number;
  y: number;
}

const ACTIVITY_TAGS: Readonly<Record<HelperActivity, string>> = {
  escrevendo: "ajudante_escrevendo",
  comando: "ajudante_comando",
  procurando: "ajudante_procurando",
  pensando: "ajudante_pensando",
};
const OPENING_TAG = "ajudante_abrindo";
const WAVING_TAG = "ajudante_acenando";
const WALKING_TAGS = { left: "ajudante_indo_esquerda", right: "ajudante_indo_direita" } as const;
const EXTRA_TAG = "ajudantes_extras";
/** Tudo que a arte precisa ter. */
export const HELPER_TAGS: readonly string[] = [
  ...Object.values(ACTIVITY_TAGS),
  OPENING_TAG,
  WAVING_TAG,
  ...Object.values(WALKING_TAGS),
  EXTRA_TAG,
];

/** Andar: um pixel da arte a cada tanto (de 1 a 2 s até o lugar). */
const MS_PER_PIXEL = 24;
/** Agentes chamados juntos saem em fila: o próximo espera o anterior abrir esta distância. */
const QUEUE_GAP_MS = 28 * MS_PER_PIXEL;
const WAVE_MS = 1_300;
/** Um agente troca de ferramenta a toda hora; o ajudante fica pelo menos isto em cada atividade, para não distrair. */
export const MIN_ACTIVITY_MS = 3_000;
/** Cada lugar começa num ponto da animação, para não se mexerem todos juntos. */
const STAGGER_MS = 1_230;
const DEFAULT_FRAME_MS = 200;
/** O selo "+N" fica acima do último lugar, sem encostar no pensamento nem na lupa. */
const EXTRA_LIFT = 4;

type Phase = "arriving" | "working" | "waving" | "leaving" | "gone";

interface Actor {
  id: string;
  slot: number;
  phase: Phase;
  /** Quando a fase começou. */
  since: number;
  activity: HelperActivity;
  activitySince: number;
  /** A atividade começou abrindo o notebook. */
  opens: boolean;
}

const usesNotebook = (activity: HelperActivity): boolean => activity === "escrevendo" || activity === "comando";
const frameMs = (frame: SheetFrame): number => frame.duration ?? DEFAULT_FRAME_MS;
const totalMs = (frames: readonly SheetFrame[]): number => frames.reduce((sum, frame) => sum + frameMs(frame), 0);

/** O quadro de uma animação em loop e quanto falta para o próximo. */
function frameAt(frames: readonly SheetFrame[], elapsed: number): { frame: SheetFrame; remaining: number } | null {
  let rest = elapsed % totalMs(frames);
  for (const frame of frames) {
    if (rest < frameMs(frame)) return { frame, remaining: frameMs(frame) - rest };
    rest -= frameMs(frame);
  }
  return null;
}

export class HelperCrew {
  private stage: CrewStage | null = null;
  /** Quem está trabalhando de verdade, por ordem de chegada. */
  private wanted: ReadonlyMap<string, HelperActivity> = new Map();
  /** Quem está em cena (inclusive quem já se despede). */
  private actors: Actor[] = [];
  private animated = true;
  private reducedMotion = false;
  private timer: number | null = null;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly now: () => number,
    private readonly onChange: () => void,
  ) {}

  /** null: a skin não tem a arte dos ajudantes, e eles não aparecem. */
  setStage(stage: CrewStage | null): void {
    this.stage = stage;
    this.advance();
  }

  /** `animated: false` (o "Não perturbe"): eles aparecem e somem no lugar, sem andar nem acenar. */
  setHelpers(helpers: readonly Helper[], animated: boolean): void {
    const unchanged =
      animated === this.animated &&
      helpers.length === this.wanted.size &&
      helpers.every(({ id, activity }) => this.wanted.get(id) === activity);
    if (unchanged) return;
    this.wanted = new Map(helpers.map(({ id, activity }) => [id, activity]));
    this.animated = animated;
    this.advance();
    this.onChange();
  }

  /** Com movimento reduzido, além de não andar, cada um mostra só o primeiro quadro do que faz. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.advance();
  }

  /** O que desenhar agora, de trás para a frente. */
  placed(): PlacedFrame[] {
    const { stage } = this;
    if (stage === null) return [];
    const t = this.now();
    const walking = ({ phase }: Actor): number => (phase === "arriving" || phase === "leaving" ? 1 : 0);
    const actors = [...this.actors].sort((a, b) => walking(a) - walking(b) || b.slot - a.slot);
    const placed = actors.flatMap((actor) => {
      const slot = stage.slots[actor.slot];
      const frame = this.frameOf(stage, actor, t)?.frame;
      return slot === undefined || frame === undefined ? [] : [{ frame, x: this.actorX(stage, slot, actor, t), y: slot.y + slot.h - frame.h }];
    });
    return [...placed, ...this.extraBadge(stage)];
  }

  /** "+N": os agentes que não couberam nos lugares. */
  private extraBadge(stage: CrewStage): PlacedFrame[] {
    const extra = this.wanted.size - stage.slots.length;
    const slot = stage.slots[stage.slots.length - 1];
    const frames = stage.framesOf(EXTRA_TAG) ?? [];
    const frame = frames[Math.min(extra, frames.length) - 1];
    if (slot === undefined || frame === undefined) return [];
    return [{ frame, x: slot.x + Math.floor((slot.w - frame.w) / 2), y: slot.y - EXTRA_LIFT }];
  }

  private get instant(): boolean {
    return this.reducedMotion || !this.animated;
  }

  /** Atualiza a cena até agora e agenda a próxima mudança. */
  private advance(): void {
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
    const { stage } = this;
    if (stage === null) {
      this.actors = [];
      return;
    }
    const t = this.now();
    // Sem andar nem acenar, uma despedida inteira cabe no mesmo instante: repete até ninguém mudar de fase.
    while (this.actors.some((actor) => this.step(stage, actor, t)) || this.seat(stage, t));
    const delay = Math.min(...this.actors.map((actor) => this.nextChange(stage, actor, t)));
    if (delay === Number.POSITIVE_INFINITY) return;
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      this.advance();
      this.onChange();
    }, Math.max(1, Math.ceil(delay)));
  }

  /** Passa o ajudante para a fase seguinte, se for a hora. true se ele mudou. */
  private step(stage: CrewStage, actor: Actor, t: number): boolean {
    const wanted = this.wanted.get(actor.id);
    const finished = t - actor.since >= this.phaseMs(stage, actor);
    switch (actor.phase) {
      case "arriving":
        if (!finished) return false;
        if (wanted === undefined) return this.enter(actor, "waving", t);
        this.begin(actor, wanted, t, true);
        return this.enter(actor, "working", t);
      case "working":
        if (wanted === undefined) return this.enter(actor, "waving", t);
        if (wanted === actor.activity || t - actor.activitySince < MIN_ACTIVITY_MS) return false;
        this.begin(actor, wanted, t, !usesNotebook(actor.activity));
        return true;
      case "waving":
        if (wanted !== undefined) return this.enter(actor, "working", t);
        return finished && this.enter(actor, "leaving", t);
      case "leaving":
        if (!finished) return false;
        this.actors = this.actors.filter((other) => other !== actor);
        return this.enter(actor, "gone", t);
      case "gone":
        return false;
    }
  }

  private enter(actor: Actor, phase: Phase, t: number): true {
    actor.phase = phase;
    actor.since = t;
    return true;
  }

  /** Começa uma atividade; `closed`: o notebook ainda não estava aberto. */
  private begin(actor: Actor, activity: HelperActivity, t: number, closed: boolean): void {
    actor.activity = activity;
    actor.activitySince = t;
    actor.opens = closed && usesNotebook(activity) && !this.instant;
  }

  /** Põe o próximo que espera num lugar vago. true se pôs alguém. */
  private seat(stage: CrewStage, t: number): boolean {
    // Quem sai na frente anda a cada poucos ms, então a vez do próximo é conferida logo.
    const blocked = this.actors.some(({ phase, since }) => phase === "arriving" && t - since < QUEUE_GAP_MS);
    if (blocked && !this.instant) return false;
    const slot = stage.slots.findIndex((_rect, index) => this.actors.every((actor) => actor.slot !== index));
    if (slot < 0) return false;
    for (const [id, activity] of this.wanted) {
      if (this.actors.some((actor) => actor.id === id)) continue;
      this.actors.push({ id, slot, phase: "arriving", since: t, activity, activitySince: t, opens: false });
      return true;
    }
    return false;
  }

  /** Quanto dura a fase em que ele está (trabalhar dura até o agente acabar). */
  private phaseMs(stage: CrewStage, { phase, slot }: Actor): number {
    if (phase === "working") return Number.POSITIVE_INFINITY;
    if (this.instant) return 0;
    if (phase === "waving") return WAVE_MS;
    return Math.abs((stage.slots[slot]?.x ?? stage.home) - stage.home) * MS_PER_PIXEL;
  }

  /** Daqui a quanto tempo algo muda neste ajudante. */
  private nextChange(stage: CrewStage, actor: Actor, t: number): number {
    const nextFrame = this.reducedMotion ? Number.POSITIVE_INFINITY : (this.frameOf(stage, actor, t)?.remaining ?? Number.POSITIVE_INFINITY);
    if (actor.phase === "working") {
      const waits = this.wanted.get(actor.id) !== actor.activity;
      return Math.min(nextFrame, waits ? MIN_ACTIVITY_MS - (t - actor.activitySince) : Number.POSITIVE_INFINITY);
    }
    const age = t - actor.since;
    const nextPixel = actor.phase === "waving" ? Number.POSITIVE_INFINITY : MS_PER_PIXEL - (age % MS_PER_PIXEL);
    return Math.min(nextFrame, nextPixel, this.phaseMs(stage, actor) - age);
  }

  private actorX(stage: CrewStage, slot: Rect, { phase, since }: Actor, t: number): number {
    if (phase !== "arriving" && phase !== "leaving") return slot.x;
    const [from, to] = phase === "arriving" ? [stage.home, slot.x] : [slot.x, stage.home];
    const walked = Math.min(Math.abs(to - from), Math.floor((t - since) / MS_PER_PIXEL));
    return from + Math.sign(to - from) * walked;
  }

  private frameOf(stage: CrewStage, actor: Actor, t: number): { frame: SheetFrame; remaining: number } | null {
    if (actor.phase !== "working") {
      return this.play(stage, this.movingTag(stage, actor), t - actor.since);
    }
    const age = t - actor.activitySince;
    const opening = actor.opens && !this.reducedMotion ? (stage.framesOf(OPENING_TAG) ?? []) : [];
    const openingMs = totalMs(opening);
    if (age < openingMs) return frameAt(opening, age);
    return this.play(stage, ACTIVITY_TAGS[actor.activity], age - openingMs + actor.slot * STAGGER_MS);
  }

  private movingTag(stage: CrewStage, { phase, slot }: Actor): string {
    if (phase === "waving") return WAVING_TAG;
    const outward = (stage.slots[slot]?.x ?? stage.home) < stage.home ? "left" : "right";
    const back = outward === "left" ? "right" : "left";
    return WALKING_TAGS[phase === "arriving" ? outward : back];
  }

  private play(stage: CrewStage, tag: string, elapsed: number): { frame: SheetFrame; remaining: number } | null {
    return frameAt(stage.framesOf(tag) ?? [], this.reducedMotion ? 0 : elapsed);
  }
}
