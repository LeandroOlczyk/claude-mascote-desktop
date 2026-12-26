// Regras de interação com o mascote. Puras: sem DOM nem Tauri.
// A ligação com os eventos do navegador fica em pointerBinding.ts.

import type { Point } from "./json";
import type { Scheduler } from "./sprite";

/** Movimento acima disso, com o botão pressionado, vira arrasto. */
export const DRAG_THRESHOLD_PX = 4;
/** Olhar para o cursor só até esta distância do centro do corpo. */
export const GAZE_RANGE_PX = 400;
/** Cursor a até esta distância horizontal do centro do corpo: olha para frente. */
export const GAZE_DEAD_ZONE_PX = 24;

export type GazeAnim = "olhar_esquerda" | "olhar_direita";

const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Para que lado o mascote olha. null: cursor ausente, longe demais ou na zona morta. */
export function gazeDirection(cursor: Point | null, bodyCenter: Point): GazeAnim | null {
  if (cursor === null) return null;
  const dx = cursor[0] - bodyCenter[0];
  if (distance(cursor, bodyCenter) > GAZE_RANGE_PX) return null;
  if (Math.abs(dx) <= GAZE_DEAD_ZONE_PX) return null;
  return dx < 0 ? "olhar_esquerda" : "olhar_direita";
}

/**
 * Decide se a janela deixa o clique passar. Só avisa o Rust quando o valor muda.
 * O teste de pixel é refeito com a última posição conhecida a cada `evaluate()`.
 */
export class ClickThroughGate {
  private applied: boolean | null = null;
  private cursor: Point | null = null;
  private suspended = false;

  constructor(
    private readonly isOverBody: (x: number, y: number) => boolean,
    private readonly apply: (ignore: boolean) => void,
  ) {}

  /** Nova posição do cursor (null: longe da janela). */
  moveTo(cursor: Point | null): void {
    this.cursor = cursor;
    this.evaluate();
  }

  /** Refaz o teste com a última posição (o quadro do corpo mudou). */
  evaluate(): void {
    if (this.suspended) return;
    const ignore = this.cursor === null || !this.isOverBody(this.cursor[0], this.cursor[1]);
    if (ignore === this.applied) return;
    this.applied = ignore;
    this.apply(ignore);
  }

  /** Durante o arrasto o Rust mantém o estado; ao voltar, o valor é reenviado de qualquer jeito. */
  suspend(suspended: boolean): void {
    if (suspended === this.suspended) return;
    this.suspended = suspended;
    if (suspended) return;
    this.applied = null;
    this.evaluate();
  }
}

/** Distingue clique de arrasto: botão pressionado e movimento acima do limiar. */
export class DragDetector {
  private origin: Point | null = null;
  private dragged = false;

  press(at: Point): void {
    this.origin = at;
    this.dragged = false;
  }

  /** true no movimento que passa do limiar (uma vez por arrasto). */
  move(to: Point): boolean {
    if (this.origin === null || this.dragged) return false;
    if (distance(to, this.origin) <= DRAG_THRESHOLD_PX) return false;
    this.dragged = true;
    return true;
  }

  release(): void {
    this.origin = null;
  }

  /** Onde o botão foi pressionado (o ponto em que o mascote foi pego), ou null fora de um arrasto. */
  grabPoint(): Point | null {
    return this.origin;
  }

  /** O WebView dispara `click` depois de um arrasto: true se este clique deve ser descartado. */
  discardClick(): boolean {
    const discard = this.dragged;
    this.dragged = false;
    return discard;
  }
}

/** Quanto o cursor fica parado em cima do mascote até ele contar o que está fazendo. */
export const HOVER_DWELL_MS = 450;
/** Mexer menos que isso ainda é ficar parado. */
export const HOVER_STILL_PX = 4;
/** Sair por menos tempo que isso (o vão entre as pernas) não é sair. */
export const HOVER_LEAVE_MS = 200;

/** O cursor parou em cima do mascote? Passar por ele não conta. Avisa quando para e quando sai. */
export class HoverIntent {
  private inside = false;
  private open = false;
  private dismissed = false;
  /** Onde o cursor parou; null: ele não está em cima. */
  private stoppedAt: Point | null = null;
  private dwellTimer: number | null = null;
  private leaveTimer: number | null = null;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly onChange: (hovering: boolean) => void,
  ) {}

  get isHovering(): boolean {
    return this.open;
  }

  /** Nova posição do cursor sobre o corpo; null: fora dele. */
  moveTo(at: Point | null): void {
    if (at === null) {
      this.stopWaiting();
      if (this.inside) this.leaveTimer ??= this.scheduler.setTimeout(() => this.leave(), HOVER_LEAVE_MS);
      return;
    }
    this.inside = true;
    this.leaveTimer = this.cancel(this.leaveTimer);
    if (this.open || this.dismissed || (this.stoppedAt !== null && distance(at, this.stoppedAt) <= HOVER_STILL_PX)) return;
    this.stopWaiting();
    this.stoppedAt = at;
    this.dwellTimer = this.scheduler.setTimeout(() => this.settle(), HOVER_DWELL_MS);
  }

  /** Não vale mais, até o cursor sair e voltar. Não avisa. */
  dismiss(): void {
    this.stopWaiting();
    this.open = false;
    this.dismissed = this.inside;
  }

  private settle(): void {
    this.dwellTimer = null;
    this.open = true;
    this.onChange(true);
  }

  private leave(): void {
    this.leaveTimer = null;
    this.inside = false;
    this.dismissed = false;
    if (!this.open) return;
    this.open = false;
    this.onChange(false);
  }

  private stopWaiting(): void {
    this.dwellTimer = this.cancel(this.dwellTimer);
    this.stoppedAt = null;
  }

  private cancel(timer: number | null): null {
    if (timer !== null) this.scheduler.clearTimeout(timer);
    return null;
  }
}

/** Cada passada de um carinho tem pelo menos isto, em px. */
export const STROKE_MIN_PX = 14;
/** Quantas vezes o cursor muda de lado, e em quanto tempo, para ser um carinho. */
export const TURNS_TO_PET = 3;
export const PETTING_WINDOW_MS = 2_500;
/** Quanto esperar até outro carinho valer. */
export const PETTING_PAUSE_MS = 4_000;

/** O carinho: o cursor vai e volta em cima do mascote, sem o botão apertado. */
export class PettingDetector {
  /** Para que lado o cursor vai; 0: ainda não se sabe. */
  private direction = 0;
  /** O ponto mais longe a que ele chegou nessa direção; null: sem cursor por perto. */
  private farthest: number | null = null;
  /** Esta passada tocou o corpo? Ela pode começar e acabar fora dele. */
  private touched = false;
  private turns: number[] = [];
  private pausedUntil = Number.NEGATIVE_INFINITY;

  /** Nova posição do cursor (null: longe). true quando o vai e vem vira um carinho. */
  move(cursor: Point | null, isOverBody: boolean, t: number): boolean {
    if (cursor === null || t < this.pausedUntil) {
      this.reset();
      return false;
    }
    const x = cursor[0];
    this.touched ||= isOverBody;
    this.farthest ??= x;
    const moved = x - this.farthest;
    if (moved * this.direction > 0) this.farthest = x;
    if (moved * this.direction > 0 || Math.abs(moved) < STROKE_MIN_PX) return false;
    if (this.direction !== 0 && this.touched) this.turns.push(t);
    this.direction = Math.sign(moved);
    this.farthest = x;
    this.touched = isOverBody;
    this.turns = this.turns.filter((at) => t - at <= PETTING_WINDOW_MS);
    if (this.turns.length < TURNS_TO_PET) return false;
    this.reset();
    this.pausedUntil = t + PETTING_PAUSE_MS;
    return true;
  }

  reset(): void {
    this.direction = 0;
    this.farthest = null;
    this.touched = false;
    this.turns = [];
  }
}
