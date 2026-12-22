// Regras de interação com o mascote. Puras: sem DOM nem Tauri.
// A ligação com os eventos do navegador fica em pointerBinding.ts.

import type { Point } from "./json";

/** Movimento acima disso, com o botão pressionado, vira arrasto. */
export const DRAG_THRESHOLD_PX = 4;
/** Olhar para o cursor só até esta distância do centro do corpo. */
export const GAZE_RANGE_PX = 400;
/** Cursor a até esta distância horizontal do centro do corpo: olha para frente. */
export const GAZE_DEAD_ZONE_PX = 24;

export type GazeAnim = "olhar_esquerda" | "olhar_direita";

/** Para que lado o mascote olha. null: cursor ausente, longe demais ou na zona morta. */
export function gazeDirection(cursor: Point | null, bodyCenter: Point): GazeAnim | null {
  if (cursor === null) return null;
  const dx = cursor[0] - bodyCenter[0];
  const dy = cursor[1] - bodyCenter[1];
  if (Math.hypot(dx, dy) > GAZE_RANGE_PX) return null;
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
    if (Math.hypot(to[0] - this.origin[0], to[1] - this.origin[1]) <= DRAG_THRESHOLD_PX) return false;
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
