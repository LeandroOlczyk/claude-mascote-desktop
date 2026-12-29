// Onde o balão encosta no mascote. O canvas reserva espaço para tudo que pode aparecer (a lâmpada, os chapéus,
// o andamento da tarefa); o balão entra na parte que está vazia agora. Puro: sem DOM.

import type { Point } from "./json";

/** De que linha a que linha há desenho; `bottom` já é a primeira vazia. */
export interface Rows {
  top: number;
  bottom: number;
}

/** Em px lógicos. */
export interface BubbleSpot {
  /** Quanto o balão pode entrar no canvas, por cima e por baixo, sem cobrir nada. */
  above: number;
  below: number;
  /** Do meio do corpo às bordas do canvas. */
  left: number;
  right: number;
}

/** O vão entre o desenho e a ponta do rabinho, em pixels da skin. */
const CLEARANCE = 2;

export const moveRows = ({ top, bottom }: Rows, y: number): Rows => ({ top: top + y, bottom: bottom + y });

/** As linhas de um conjunto de desenhos (null: um deles está vazio); null se não há nada em nenhum. */
export function joinRows(all: readonly (Rows | null)[]): Rows | null {
  const rows = all.filter((one) => one !== null);
  if (rows.length === 0) return null;
  return { top: Math.min(...rows.map(({ top }) => top)), bottom: Math.max(...rows.map(({ bottom }) => bottom)) };
}

/** `drawn`: o que está em cena, em linhas do canvas (null: não se sabe, e o balão fica fora dele); `centerX`: o meio do corpo. */
export function bubbleSpot(drawn: Rows | null, [width, height]: Point, centerX: number, scale: number): BubbleSpot {
  const { top, bottom } = drawn ?? { top: 0, bottom: height };
  return {
    above: Math.max(0, top - CLEARANCE) * scale,
    below: Math.max(0, height - bottom - CLEARANCE) * scale,
    left: centerX * scale,
    right: (width - centerX) * scale,
  };
}

/** O lugar novo de um balão que está sendo lido em `shown`: ele se afasta, se precisar, mas não volta. */
export const backAway = (next: BubbleSpot, shown: BubbleSpot): BubbleSpot => ({
  ...next,
  above: Math.min(next.above, shown.above),
  below: Math.min(next.below, shown.below),
});

export const isSameSpot = (a: BubbleSpot, b: BubbleSpot): boolean =>
  a.above === b.above && a.below === b.below && a.left === b.left && a.right === b.right;
