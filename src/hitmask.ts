// Máscara de pixels não transparentes de um quadro: para o teste de clique por pixel e para saber que linhas ele ocupa.
// Pura: recebe os bytes RGBA já lidos da imagem (quem lê o canvas é o sprite.ts).

import type { Rows } from "./bubbleSpot";
import type { SheetFrame } from "./skin";

export class FrameMask {
  constructor(
    readonly width: number,
    readonly height: number,
    private readonly opaque: Uint8Array,
    /** As linhas do quadro que têm desenho; null se ele está vazio. */
    readonly rows: Rows | null,
  ) {}

  /** true se o pixel (x, y) do quadro não é transparente. Fora do quadro vale false. */
  hit(x: number, y: number): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.opaque[y * this.width + x] === 1;
  }
}

/** Recorta o quadro da planilha (RGBA, 4 bytes por pixel) e marca os pixels com alfa acima de zero. */
export function buildFrameMask(rgba: ArrayLike<number>, sheetWidth: number, frame: SheetFrame): FrameMask {
  const opaque = new Uint8Array(frame.w * frame.h);
  let top = frame.h;
  let bottom = 0;
  // Um quadro que passa da borda direita da planilha não pode ler a linha de baixo.
  const columns = Math.max(0, Math.min(frame.w, sheetWidth - frame.x));
  for (let y = 0; y < frame.h; y++) {
    for (let x = 0; x < columns; x++) {
      const alpha = rgba[((frame.y + y) * sheetWidth + frame.x + x) * 4 + 3];
      if (alpha === undefined || alpha === 0) continue;
      opaque[y * frame.w + x] = 1;
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  return new FrameMask(frame.w, frame.h, opaque, bottom === 0 ? null : { top, bottom });
}

/** Uma máscara por quadro único das animações, calculada uma vez por skin. */
export function buildMasks(
  rgba: ArrayLike<number>,
  sheetWidth: number,
  animations: ReadonlyMap<string, readonly SheetFrame[]>,
): Map<SheetFrame, FrameMask> {
  const masks = new Map<SheetFrame, FrameMask>();
  for (const frames of animations.values()) {
    for (const frame of frames) {
      if (!masks.has(frame)) masks.set(frame, buildFrameMask(rgba, sheetWidth, frame));
    }
  }
  return masks;
}
