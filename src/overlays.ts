// Objetos compartilhados (skins/_comum): notebook, lâmpada, Zzz... e os ajudantes.
// Tudo aqui é cálculo puro: quais objetos entram em cada animação e onde ficam.
//
// Sistema de coordenadas: pixels da skin (antes da escala), com a origem no canto
// superior esquerdo do quadro do corpo. A âncora de um objeto é o centro da base do seu quadro.

import { asPoint, asRecord, asText, type Point } from "./json";
import type { SheetFrame, SkinConfig } from "./skin";
import { type AnimName, isAnimName } from "./stateMachine";

export interface Size {
  w: number;
  h: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export type AnchorPoint = "cabeca" | "mao";

export interface OverlayObject {
  /** Tag do objeto em `_comum/sheet.json`. */
  tag: string;
  ponto: AnchorPoint;
  /** Deslocamento em relação ao ponto, em pixels da skin. */
  deslocamento: Point;
  /** Tag que toca quando o objeto entra em cena e, ao contrário, quando sai (o notebook abrindo e fechando). */
  abertura?: string;
}

/** animação lógica → objetos a desenhar. */
export type OverlayTable = ReadonlyMap<AnimName, readonly OverlayObject[]>;

/** Limite do deslocamento de um objeto, em pixels da skin, para cada lado. */
export const MAX_OFFSET = 256;

/** Máximo de ajudantes (cópias do corpo em metade da escala). */
export const MAX_HELPERS = 3;
/** Em que animação os ajudantes aparecem. */
export const HELPERS_ANIM: AnimName = "ajudantes";

function parseAnchor(value: unknown, where: string): AnchorPoint {
  if (value === "cabeca" || value === "mao") return value;
  throw new Error(`${where}: o ponto deve ser "cabeca" ou "mao".`);
}

function parseObject(raw: unknown, where: string): OverlayObject {
  const item = asRecord(raw, where);
  return {
    tag: asText(item.tag, `${where}.tag`),
    ponto: parseAnchor(item.ponto, `${where}.ponto`),
    deslocamento: asPoint(item.deslocamento, `${where}.deslocamento`, -MAX_OFFSET, MAX_OFFSET),
    ...(item.abertura === undefined ? {} : { abertura: asText(item.abertura, `${where}.abertura`) }),
  };
}

/** Lê o objetos.json. Animações que o catálogo não conhece são ignoradas. */
export function parseOverlayTable(json: unknown): OverlayTable {
  const root = asRecord(json, "objetos.json");
  const table = new Map<AnimName, readonly OverlayObject[]>();
  for (const [anim, list] of Object.entries(root)) {
    if (!isAnimName(anim)) continue;
    if (!Array.isArray(list)) throw new Error(`objetos.json > ${anim}: esperava uma lista de objetos.`);
    table.set(
      anim,
      list.map((raw: unknown, index: number) => parseObject(raw, `objetos.json > ${anim}[${index}]`)),
    );
  }
  return table;
}

export function anchorPoint(skin: Pick<SkinConfig, "cabeca" | "mao">, ponto: AnchorPoint): Point {
  return skin[ponto];
}

/** Retângulo do objeto: a base do quadro, centralizada, fica em `anchor + deslocamento`. */
export function objectRect(anchor: Point, deslocamento: Point, size: Size): Rect {
  return {
    x: Math.floor(anchor[0] + deslocamento[0] - size.w / 2),
    y: Math.round(anchor[1] + deslocamento[1] - size.h),
    w: size.w,
    h: size.h,
  };
}

/** Maior quadro de uma tag (os quadros de um objeto podem ter tamanhos diferentes). */
export function largestFrame(frames: readonly SheetFrame[]): Size {
  return {
    w: Math.max(...frames.map((frame) => frame.w)),
    h: Math.max(...frames.map((frame) => frame.h)),
  };
}

export type HelperSide = "left" | "right";

/** Quadro dos ajudantes: metade do quadro do corpo. */
export function helperSize(body: Size): Size {
  return { w: Math.floor(body.w / 2), h: Math.floor(body.h / 2) };
}

/** Retângulos dos ajudantes ao lado do corpo, que ocupa (0, 0, body.w, body.h), com os pés na mesma linha. */
export function helperRects(body: Size, count: number, side: HelperSide): Rect[] {
  const size = helperSize(body);
  const total = Math.max(0, Math.min(MAX_HELPERS, Math.floor(count)));
  return Array.from({ length: total }, (_unused, index) => ({
    ...size,
    x: side === "left" ? -(index + 1) * size.w : body.w + index * size.w,
    y: body.h - size.h,
  }));
}

/** Objetos de uma animação com o retângulo de cada um, usando o maior quadro da tag. */
export function overlayRects(
  skin: Pick<SkinConfig, "cabeca" | "mao">,
  objects: readonly OverlayObject[],
  sizeOf: (tag: string) => Size | null,
): Rect[] {
  return objects.flatMap((object) => {
    const size = sizeOf(object.tag);
    return size === null ? [] : [objectRect(anchorPoint(skin, object.ponto), object.deslocamento, size)];
  });
}

/** Menor retângulo que contém todos os retângulos. */
export function boundingBox(rects: readonly Rect[]): Rect {
  if (rects.length === 0) throw new RangeError("boundingBox precisa de pelo menos um retângulo.");
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}
