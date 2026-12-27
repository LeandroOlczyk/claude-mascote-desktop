import { describe, expect, it } from "vitest";
import {
  alignmentFor,
  bodyPixel,
  computeLayout,
  contentSize,
  helperSideFor,
  MAX_CONTENT,
  MIN_CONTENT,
} from "./layout";
import { parseOverlayTable } from "./overlays";
import type { ParsedCommon, SheetFrame } from "./skin";

const config = { quadro: [48, 48], cabeca: [24, 20], mao: [35, 32] } as const;
const frame = (w: number, h: number): SheetFrame => ({ x: 0, y: 0, w, h, duration: null });

const common: ParsedCommon = {
  animations: new Map([
    ["lampada", [frame(12, 16), frame(12, 20)]],
    ["martelo", [frame(14, 14)]],
  ]),
  table: parseOverlayTable({
    alerta: [{ tag: "lampada", ponto: "cabeca", deslocamento: [0, -14] }],
    martelando: [{ tag: "martelo", ponto: "mao", deslocamento: [4, -2] }],
  }),
};

describe("computeLayout", () => {
  it("sem _comum: o corpo e os ajudantes", () => {
    const layout = computeLayout(config, null, "left", false);
    expect(layout).toMatchObject({ width: 120, height: 48, body: [72, 0], helperHome: 84 });
    expect(layout.helperSlots).toEqual([
      { x: 48, y: 24, w: 24, h: 24 },
      { x: 24, y: 24, w: 24, h: 24 },
      { x: 0, y: 24, w: 24, h: 24 },
    ]);
  });

  it("com ajudantes à direita o corpo fica encostado à esquerda", () => {
    const layout = computeLayout(config, null, "right", false);
    expect(layout).toMatchObject({ width: 120, body: [0, 0], helperHome: 12 });
    expect(layout.helperSlots[0]).toEqual({ x: 48, y: 24, w: 24, h: 24 });
  });

  it("a lâmpada, acima da cabeça, usa o maior quadro dela e aumenta a caixa para cima", () => {
    // âncora (24, 20 - 14) = (24, 6); maior quadro 12x20 -> topo em 6 - 20 = -14.
    const layout = computeLayout(config, common, "left", false);
    expect(layout.body[1]).toBe(14);
    expect(layout.height).toBe(48 + 14);
  });

  it("objeto que sai pela direita do corpo aumenta a largura", () => {
    // martelo: âncora (35 + 4, 32 - 2) = (39, 30); quadro 14 -> x de 32 a 46: dentro do corpo.
    const wide = { ...common, table: parseOverlayTable({ martelando: [{ tag: "martelo", ponto: "mao", deslocamento: [20, 0] }] }) };
    const layout = computeLayout(config, wide, "left", false);
    // x de 48 a 62 passa 14 px do corpo.
    expect(layout.width).toBe(72 + 48 + 14);
  });

  it("a bandeirinha fica no quadro do corpo, à esquerda e com o pé na linha dele, dos dois lados da tela", () => {
    const withFlag = { ...common, animations: new Map([...common.animations, ["bandeira", [frame(9, 27)]]]) };
    for (const side of ["left", "right"] as const) {
      const plain = computeLayout(config, common, side, false);
      const layout = computeLayout(config, withFlag, side, false);
      expect(layout).toMatchObject({ width: plain.width, height: plain.height, body: plain.body });
      expect(layout.flag).toEqual({ x: layout.body[0], y: layout.body[1] + 48 - 27, w: 9, h: 27 });
      expect(plain.flag).toBeNull();
    }
  });

  it("o andamento da tarefa ganha um espaço embaixo do corpo, no meio dele, sem mexer no resto", () => {
    for (const side of ["left", "right"] as const) {
      const plain = computeLayout(config, common, side, false);
      const layout = computeLayout(config, common, side, true);
      expect(layout).toEqual({ ...plain, height: plain.height + 9, progress: { x: plain.body[0], y: plain.body[1] + 48, w: 48, h: 9 } });
      expect(plain.progress).toBeNull();
    }
  });

  it("um corpo estreito não corta o andamento", () => {
    const layout = computeLayout({ ...config, quadro: [32, 32] }, null, "right", true);
    expect(layout).toMatchObject({ body: [8, 8 - 8], progress: { x: 0, y: 32, w: 48, h: 9 } });
  });

  it("objeto cuja tag não tem quadros é ignorado", () => {
    const layout = computeLayout(config, { ...common, animations: new Map() }, "left", false);
    expect(layout).toEqual(computeLayout(config, null, "left", false));
  });

  it.each([2, 3, 4])("corpo, objetos e 3 ajudantes cabem na janela em %dx", (scale) => {
    const layout = computeLayout(config, common, "left", false);
    const size = contentSize(layout, scale);
    expect(size.clipped).toBe(false);
    expect(size.width).toBeGreaterThanOrEqual(layout.width * scale);
    expect(size.height).toBeGreaterThanOrEqual(layout.height * scale);
  });
});

describe("contentSize", () => {
  it("acrescenta a faixa do balão em cima e garante a largura do balão", () => {
    expect(contentSize({ width: 48, height: 48 }, 2)).toEqual({ width: 236, height: 96 + 96, clipped: false });
  });

  it("corta nos limites e avisa", () => {
    expect(contentSize({ width: 400, height: 400 }, 4)).toEqual({ width: MAX_CONTENT, height: MAX_CONTENT, clipped: true });
  });

  it("nunca abaixo do mínimo", () => {
    const size = contentSize({ width: 1, height: 1 }, 1);
    expect(size.height).toBeGreaterThanOrEqual(MIN_CONTENT);
  });
});

describe("alignmentFor e helperSideFor", () => {
  it.each([
    ["inferior-direito", "bottom", "right", "left"],
    ["inferior-esquerdo", "bottom", "left", "right"],
    ["superior-direito", "top", "right", "left"],
    ["superior-esquerdo", "top", "left", "right"],
    [null, "bottom", "right", "left"],
  ] as const)("%s", (canto, vertical, horizontal, side) => {
    const alignment = alignmentFor(canto);
    expect(alignment).toEqual({ vertical, horizontal });
    expect(helperSideFor(alignment)).toBe(side);
  });
});

describe("bodyPixel", () => {
  it("converte a posição na janela em pixel do quadro do corpo", () => {
    // canvas em (100, 50), escala 3, corpo a (10, 4) dentro do canvas.
    expect(bodyPixel([100 + (10 + 5) * 3 + 1, 50 + (4 + 7) * 3 + 2], [100, 50], 3, [10, 4])).toEqual([5, 7]);
  });

  it("fora do quadro dá coordenadas negativas ou maiores que o quadro", () => {
    expect(bodyPixel([0, 0], [100, 50], 3, [10, 4])).toEqual([-44, -21]);
  });
});
