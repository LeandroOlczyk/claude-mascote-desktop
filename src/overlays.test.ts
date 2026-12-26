import { describe, expect, it } from "vitest";
import { boundingBox, helperRects, MAX_OFFSET, objectRect, overlayRects, parseOverlayTable } from "./overlays";

describe("parseOverlayTable", () => {
  const lamp = { tag: "lampada", ponto: "cabeca", deslocamento: [0, -12] };

  it("lê os objetos por animação lógica e ignora animação desconhecida", () => {
    const table = parseOverlayTable({
      alerta: [lamp],
      martelando: [
        { tag: "martelo", ponto: "mao", deslocamento: [2, 0] },
        { tag: "faiscas", ponto: "mao", deslocamento: [-4, -6] },
      ],
      animacao_inventada: [lamp],
    });
    expect([...table.keys()]).toEqual(["alerta", "martelando"]);
    expect(table.get("alerta")).toEqual([lamp]);
    expect(table.get("martelando")?.[1]?.deslocamento).toEqual([-4, -6]);
  });

  it("lê a tag de abertura, que é opcional", () => {
    const table = parseOverlayTable({ trabalhando: [{ ...lamp, abertura: "abrindo" }], alerta: [lamp] });
    expect(table.get("trabalhando")?.[0]?.abertura).toBe("abrindo");
    expect(table.get("alerta")?.[0]).not.toHaveProperty("abertura");
  });

  it("aceita deslocamento até ±256 e recusa além disso", () => {
    const at = (deslocamento: number[]) => ({ alerta: [{ ...lamp, deslocamento }] });
    expect(parseOverlayTable(at([MAX_OFFSET, -MAX_OFFSET])).get("alerta")?.[0]?.deslocamento).toEqual([256, -256]);
    expect(() => parseOverlayTable(at([MAX_OFFSET + 1, 0]))).toThrow(/deslocamento/);
    expect(() => parseOverlayTable(at([0, -MAX_OFFSET - 1]))).toThrow(/deslocamento/);
  });

  it.each([
    ["não é objeto", [], /objetos\.json/],
    ["lista inválida", { alerta: "lampada" }, /alerta.*lista/],
    ["ponto desconhecido", { alerta: [{ ...lamp, ponto: "pe" }] }, /ponto/],
    ["sem tag", { alerta: [{ ...lamp, tag: "" }] }, /tag/],
    ["abertura vazia", { alerta: [{ ...lamp, abertura: "" }] }, /abertura/],
    ["deslocamento incompleto", { alerta: [{ ...lamp, deslocamento: [1] }] }, /deslocamento/],
    ["deslocamento em texto", { alerta: [{ ...lamp, deslocamento: ["a", 0] }] }, /deslocamento/],
  ])("rejeita: %s", (_nome, json, mensagem) => {
    expect(() => parseOverlayTable(json)).toThrow(mensagem);
  });
});

describe("objectRect", () => {
  it("a âncora é o centro da base do quadro do objeto", () => {
    expect(objectRect([24, 20], [0, -12], { w: 12, h: 16 })).toEqual({ x: 18, y: -8, w: 12, h: 16 });
  });

  it("soma o deslocamento, que pode ser negativo", () => {
    expect(objectRect([35, 32], [-3, 4], { w: 10, h: 10 })).toEqual({ x: 27, y: 26, w: 10, h: 10 });
  });

  it("largura ímpar arredonda para a esquerda", () => {
    expect(objectRect([10, 10], [0, 0], { w: 5, h: 5 }).x).toBe(7);
  });
});

describe("helperRects", () => {
  const body = { w: 48, h: 48 };

  it("três lugares à esquerda, com os pés na linha dos do corpo", () => {
    expect(helperRects(body, "left")).toEqual([
      { x: -24, y: 24, w: 24, h: 24 },
      { x: -48, y: 24, w: 24, h: 24 },
      { x: -72, y: 24, w: 24, h: 24 },
    ]);
  });

  it("à direita começam depois do corpo", () => {
    expect(helperRects(body, "right")[0]).toEqual({ x: 48, y: 24, w: 24, h: 24 });
  });

  it("o tamanho deles não depende do da skin", () => {
    expect(helperRects({ w: 64, h: 80 }, "right")[1]).toEqual({ x: 88, y: 56, w: 24, h: 24 });
  });
});

describe("overlayRects e boundingBox", () => {
  const skin = { cabeca: [24, 20], mao: [35, 32] } as const;

  it("usa o ponto de cada objeto e ignora tag sem tamanho", () => {
    const rects = overlayRects(
      skin,
      [
        { tag: "lampada", ponto: "cabeca", deslocamento: [0, -12] },
        { tag: "martelo", ponto: "mao", deslocamento: [0, 0] },
        { tag: "sumiu", ponto: "mao", deslocamento: [0, 0] },
      ],
      (tag) => (tag === "sumiu" ? null : { w: 10, h: 10 }),
    );
    expect(rects).toEqual([
      { x: 19, y: -2, w: 10, h: 10 },
      { x: 30, y: 22, w: 10, h: 10 },
    ]);
  });

  it("a caixa contém todos os retângulos", () => {
    expect(
      boundingBox([
        { x: 0, y: 0, w: 48, h: 48 },
        { x: -10, y: 5, w: 4, h: 4 },
        { x: 40, y: -6, w: 20, h: 10 },
      ]),
    ).toEqual({ x: -10, y: -6, w: 70, h: 54 });
  });

  it("sem retângulos é erro de programação", () => {
    expect(() => boundingBox([])).toThrow(RangeError);
  });
});
