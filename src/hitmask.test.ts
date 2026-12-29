import { describe, expect, it } from "vitest";
import { buildFrameMask, buildMasks } from "./hitmask";
import type { SheetFrame } from "./skin";

/** Planilha 4x2 com alfa dado, de cima para baixo e da esquerda para a direita. */
function sheet(alphas: number[]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(alphas.length * 4);
  alphas.forEach((alpha, index) => (rgba[index * 4 + 3] = alpha));
  return rgba;
}

const frame = (x: number, w: number): SheetFrame => ({ x, y: 0, w, h: 2, duration: null });

describe("buildFrameMask", () => {
  const rgba = sheet([0, 255, 0, 0, 7, 0, 0, 255]);

  it("marca só os pixels com alfa acima de zero, no recorte do quadro", () => {
    const mask = buildFrameMask(rgba, 4, frame(0, 2));
    expect(mask.hit(0, 0)).toBe(false);
    expect(mask.hit(1, 0)).toBe(true);
    expect(mask.hit(0, 1)).toBe(true);
    expect(mask.hit(1, 1)).toBe(false);
  });

  it("lê o segundo quadro da planilha com o deslocamento certo", () => {
    const mask = buildFrameMask(rgba, 4, frame(2, 2));
    expect(mask.hit(1, 1)).toBe(true);
    expect(mask.hit(0, 0)).toBe(false);
  });

  it("fora do quadro ou com coordenada quebrada não acerta", () => {
    const mask = buildFrameMask(rgba, 4, frame(0, 2));
    expect(mask.hit(-1, 0)).toBe(false);
    expect(mask.hit(2, 0)).toBe(false);
    expect(mask.hit(0, 2)).toBe(false);
    expect(mask.hit(0.5, 0)).toBe(false);
    expect(mask.hit(Number.NaN, 0)).toBe(false);
  });

  it("quadro além da imagem não quebra", () => {
    expect(buildFrameMask(rgba, 4, frame(3, 2)).hit(1, 0)).toBe(false);
  });
});

describe("linhas com desenho", () => {
  const rows = (...alphas: number[]) => buildFrameMask(sheet(alphas), 2, { x: 0, y: 0, w: 2, h: 4, duration: null }).rows;

  it("vão da primeira à última que não está vazia", () => {
    expect(rows(0, 0, 0, 9, 0, 0, 255, 0)).toEqual({ top: 1, bottom: 4 });
    expect(rows(0, 0, 1, 0, 0, 0, 0, 0)).toEqual({ top: 1, bottom: 2 });
  });

  it("um quadro vazio não tem nenhuma", () => expect(rows(0, 0, 0, 0, 0, 0, 0, 0)).toBeNull());
});

describe("buildMasks", () => {
  it("uma máscara por quadro único, mesmo que várias tags o usem", () => {
    const shared = frame(0, 2);
    const animations = new Map([
      ["a", [shared, frame(2, 2)]],
      ["b", [shared]],
    ]);
    const masks = buildMasks(sheet([255, 0, 0, 0, 0, 0, 0, 0]), 4, animations);
    expect(masks.size).toBe(2);
    expect(masks.get(shared)?.hit(0, 0)).toBe(true);
  });
});
