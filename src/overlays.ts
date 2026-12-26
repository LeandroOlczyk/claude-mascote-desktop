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

/** Quantos ajudantes cabem ao lado do mascote. */
export const MAX_HELPERS = 3;
/** Quadro de um ajudante na arte de `_comum`. */
const HELPER_SIZE: Size = { w: 24, h: 24 };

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

/** Os lugares dos ajudantes ao lado do corpo, que ocupa (0, 0, body.w, body.h), com os pés na mesma linha. */
export function helperRects(body: Size, side: HelperSide): Rect[] {
  const { w, h } = HELPER_SIZE;
  return Array.from({ length: MAX_HELPERS }, (_unused, index) => ({
    w,
    h,
    x: side === "left" ? -(index + 1) * w : body.w + index * w,
    y: body.h - h,
  }));
}

/** A bandeirinha fica à esquerda do corpo, ainda no quadro dele: do outro lado, a lupa e o "Zzz" a cobririam. */
export const flagRect = (body: Size, size: Size): Rect => ({ ...size, x: 0, y: body.h - size.h });

/** O x em que um ajudante fica escondido atrás do meio do corpo. */
export const helperHome = (bodyX: number, bodyWidth: number): number => bodyX + Math.floor((bodyWidth - HELPER_SIZE.w) / 2);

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
