// Layout do mascote: o tamanho do canvas (corpo + objetos + ajudantes + andamento da tarefa), o da janela
// (canvas + balão) e o alinhamento ao canto. Puro: sem DOM nem Tauri.

import type { Corner } from "./contracts";
import { COSTUME_OBJECTS } from "./costume";
import type { Point } from "./json";
import {
  boundingBox,
  flagRect,
  type HelperSide,
  helperHome,
  helperRects,
  largestFrame,
  overlayRects,
  type Rect,
  type Size,
} from "./overlays";
import { PROGRESS_SIZE } from "./progressBar";
import type { Animations, ParsedCommon, SkinConfig } from "./skin";

/** Largura do balão (max-width 220 + margens) e altura de 4 linhas com margem e rabinho. Veja style.css. */
export const BUBBLE_WIDTH = 236;
export const BUBBLE_HEIGHT = 96;
/** Limites que o Rust aplica em `set_content_size`. */
export const MIN_CONTENT = 96;
export const MAX_CONTENT = 640;

export interface PetLayout {
  /** Tamanho do canvas em pixels da skin. */
  width: number;
  height: number;
  /** Onde fica o canto superior esquerdo do quadro do corpo dentro do canvas. */
  body: Point;
  /** Espaço de cada ajudante, já em coordenadas do canvas. */
  helperSlots: readonly Rect[];
  /** O x atrás do corpo, de onde os ajudantes saem. */
  helperHome: number;
  /** Onde fica a bandeirinha de tarefa pronta; null se o `_comum` não a tem. */
  flag: Rect | null;
  /** Onde fica o andamento da tarefa, embaixo do corpo; null se o usuário não quer vê-lo. */
  progress: Rect | null;
}

/** As tags da bandeirinha em `_comum`: erguida e subindo. */
export const FLAG_TAG = "bandeira";
export const FLAG_RISING_TAG = "bandeira_subindo";

function tagSize(animations: Animations, tag: string): Size | null {
  const frames = animations.get(tag);
  return frames === undefined || frames.length === 0 ? null : largestFrame(frames);
}

/** No meio da largura do corpo, logo abaixo dele. */
const progressRect = (body: Size): Rect => ({ ...PROGRESS_SIZE, x: Math.floor((body.w - PROGRESS_SIZE.w) / 2), y: body.h });

/**
 * Caixa que contém o corpo, os objetos de todas as animações, os enfeites, os ajudantes e, se for para
 * mostrar, o andamento da tarefa. Fixa por skin, canto e escala.
 */
export function computeLayout(
  config: Pick<SkinConfig, "quadro" | "cabeca" | "mao">,
  common: ParsedCommon | null,
  side: HelperSide,
  showsProgress: boolean,
): PetLayout {
  const [w, h] = config.quadro;
  const bodyRect: Rect = { x: 0, y: 0, w, h };
  const objects =
    common === null
      ? []
      : overlayRects(config, [...[...common.table.values()].flat(), ...COSTUME_OBJECTS], (tag) => tagSize(common.animations, tag));
  const helpers = helperRects({ w, h }, side);
  const flagSize = common === null ? null : tagSize(common.animations, FLAG_TAG);
  const flag = flagSize === null ? null : flagRect({ w, h }, flagSize);
  const progress = showsProgress ? progressRect({ w, h }) : null;
  const extras = [flag, progress].filter((rect) => rect !== null);
  const box = boundingBox([bodyRect, ...objects, ...helpers, ...extras]);
  const inCanvas = (rect: Rect): Rect => ({ ...rect, x: rect.x - box.x, y: rect.y - box.y });
  return {
    width: box.w,
    height: box.h,
    body: [0 - box.x, 0 - box.y], // 0 - x evita o -0
    helperSlots: helpers.map(inCanvas),
    helperHome: helperHome(0 - box.x, w),
    flag: flag === null ? null : inCanvas(flag),
    progress: progress === null ? null : inCanvas(progress),
  };
}

export interface ContentSize {
  width: number;
  height: number;
  /** true quando o conteúdo não cabe nos limites da janela e foi cortado. */
  clipped: boolean;
}

/** Tamanho lógico da janela: o canvas na escala, mais a faixa do balão. */
export function contentSize(layout: Pick<PetLayout, "width" | "height">, scale: number): ContentSize {
  const wanted = {
    width: Math.max(layout.width * scale, BUBBLE_WIDTH),
    height: layout.height * scale + BUBBLE_HEIGHT,
  };
  const clamp = (value: number): number => Math.min(MAX_CONTENT, Math.max(MIN_CONTENT, Math.ceil(value)));
  const width = clamp(wanted.width);
  const height = clamp(wanted.height);
  return { width, height, clipped: width < wanted.width || height < wanted.height };
}

export interface Alignment {
  vertical: "top" | "bottom";
  horizontal: "left" | "right";
}

/** Canto null (posição livre) se comporta como inferior direito. */
export function alignmentFor(canto: Corner | null): Alignment {
  return {
    vertical: canto === "superior-direito" || canto === "superior-esquerdo" ? "top" : "bottom",
    horizontal: canto === "inferior-esquerdo" || canto === "superior-esquerdo" ? "left" : "right",
  };
}

/** Os ajudantes ficam do lado de dentro da tela, longe da borda onde o mascote está encostado. */
export function helperSideFor(alignment: Alignment): HelperSide {
  return alignment.horizontal === "right" ? "left" : "right";
}

/** Pixel do quadro do corpo sob um ponto da janela; coordenadas podem cair fora do quadro. */
export function bodyPixel(point: Point, canvasOrigin: Point, scale: number, body: Point): Point {
  return [
    Math.floor((point[0] - canvasOrigin[0]) / scale - body[0]),
    Math.floor((point[1] - canvasOrigin[1]) / scale - body[1]),
  ];
}
