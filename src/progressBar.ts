// O andamento da tarefa embaixo dos pés do mascote: em blocos, em contagem ou em porcentagem.
// Puro: devolve os retângulos, em pixels da skin; quem pinta é o Sprite.

import type { Rect, Size } from "./overlays";
import { type BodyColor, bodyTone } from "./palette";
import { currentStep, type Progress } from "./taskSteps";

export const PROGRESS_STYLES = ["blocos", "contagem", "porcentagem", "nenhum"] as const;
export type ProgressStyle = (typeof PROGRESS_STYLES)[number];

type Tone = "outline" | "paper" | "empty" | "current" | "done";

export interface Paint extends Rect {
  tone: Tone;
}

/** O espaço reservado embaixo do corpo. Serve a todas as versões: trocar de uma para outra não mexe no mascote. */
export const PROGRESS_SIZE: Size = { w: 48, h: 9 };

// Algarismos de 3 por 5 pixels, uma linha por número (o bit mais alto é o da esquerda).
const DIGITS: Readonly<Record<string, readonly number[]>> = {
  "0": [7, 5, 5, 5, 7],
  "1": [2, 6, 2, 2, 7],
  "2": [7, 1, 7, 4, 7],
  "3": [7, 1, 7, 1, 7],
  "4": [5, 5, 7, 1, 1],
  "5": [7, 4, 7, 1, 7],
  "6": [7, 4, 7, 5, 7],
  "7": [7, 1, 1, 2, 2],
  "8": [7, 5, 7, 5, 7],
  "9": [7, 5, 7, 1, 7],
  "/": [1, 1, 2, 4, 4],
  "%": [5, 1, 2, 4, 5],
};
const DIGIT_WIDTH = 3;
const textWidth = (text: string): number => text.length * (DIGIT_WIDTH + 1) - 1;

/** Onde começa algo de largura `w` no meio do espaço reservado. */
const centered = (w: number): number => Math.round((PROGRESS_SIZE.w - w) / 2);

function textPaints(text: string, x: number, y: number): Paint[] {
  return [...text].flatMap((char, index) =>
    (DIGITS[char] ?? []).flatMap((row, line) =>
      Array.from({ length: DIGIT_WIDTH }, (_unused, column) => column)
        .filter((column) => (row >> (DIGIT_WIDTH - 1 - column)) & 1)
        .map((column): Paint => ({ x: x + index * (DIGIT_WIDTH + 1) + column, y: y + line, w: 1, h: 1, tone: "outline" })),
    ),
  );
}

const framed = (rect: Rect, tone: Tone): Paint[] => [
  { ...rect, tone: "outline" },
  { x: rect.x + 1, y: rect.y + 1, w: rect.w - 2, h: rect.h - 2, tone },
];

/** Uma plaquinha com o texto, da altura do espaço reservado. */
const plate = (text: string, x: number, padding: number): Paint[] => [
  ...framed({ x, y: 0, w: textWidth(text) + 2 * padding, h: PROGRESS_SIZE.h }, "paper"),
  ...textPaints(text, x + padding, 2),
];

function count(progress: Progress): Paint[] {
  const text = `${currentStep(progress)}/${progress.total}`;
  return plate(text, centered(textWidth(text) + 6), 3);
}

/** Uma barra lisa. Um passo feito aparece sempre, e ela só enche de todo no fim. */
function bar(rect: Rect, { done, total }: Progress): Paint[] {
  const inside = rect.w - 2;
  const filled = done === 0 || done === total ? (inside * done) / total : Math.min(inside - 1, Math.max(1, Math.round((inside * done) / total)));
  const fill: Paint[] = filled === 0 ? [] : [{ x: rect.x + 1, y: rect.y + 1, w: filled, h: rect.h - 2, tone: "done" }];
  return [...framed(rect, "empty"), ...fill];
}

const PERCENT_BAR = { w: 28, h: 6 };

function percent(progress: Progress): Paint[] {
  const text = `${Math.round((100 * progress.done) / progress.total)}%`;
  const x = centered(PERCENT_BAR.w + textWidth(text) + 4);
  return [...bar({ x, y: 1, ...PERCENT_BAR }, progress), ...plate(text, x + PERCENT_BAR.w, 2)];
}

const BLOCKS = { y: 1, h: 5 };
/** A largura de um bloco, conforme quantos têm de caber; null: nem o mais estreito cabe. */
const blockWidth = (total: number): number | null => (total <= 6 ? 5 : total <= 9 ? 3 : total <= 15 ? 2 : null);

function blocks(progress: Progress): Paint[] {
  const { done, total } = progress;
  const { y, h } = BLOCKS;
  const block = blockWidth(total);
  if (block === null) return bar({ x: 0, y, w: PROGRESS_SIZE.w, h }, progress);
  const width = total * (block + 1) + 1;
  const x = centered(width);
  const toneOf = (index: number): Tone => (index < done ? "done" : index === done ? "current" : "empty");
  return [
    { x, y, w: width, h, tone: "outline" },
    ...Array.from({ length: total }, (_unused, index): Paint => ({ x: x + 1 + index * (block + 1), y: y + 1, w: block, h: h - 2, tone: toneOf(index) })),
  ];
}

const DRAWINGS: Readonly<Record<ProgressStyle, (progress: Progress) => Paint[]>> = {
  blocos: blocks,
  contagem: count,
  porcentagem: percent,
  nenhum: () => [],
};

/** O desenho, na ordem em que se pinta, com a origem no canto superior esquerdo do espaço reservado. */
export const progressPaints = (style: ProgressStyle, progress: Progress): Paint[] => DRAWINGS[style](progress);

/** As cores fixas são as da arte (tools/gen-sprite.mjs): contorno, branco e cinza-claro. */
export function toneColor(tone: Tone, color: BodyColor): string {
  switch (tone) {
    case "outline":
      return "#3a1f14";
    case "paper":
      return "#ffffff";
    case "empty":
      return "#d2d6da";
    case "current":
      return bodyTone(color, 0.56);
    case "done":
      return bodyTone(color, 0);
  }
}
