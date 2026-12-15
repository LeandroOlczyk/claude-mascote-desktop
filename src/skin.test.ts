import { describe, expect, it } from "vitest";
import { parseSheet, parseSkin, resolveTag, sheetImageName } from "./skin";
import type { AnimName } from "./stateMachine";

const frame = (x: number, duration?: number) => ({
  frame: { x, y: 0, w: 48, h: 48 },
  ...(duration === undefined ? {} : { duration }),
});

const tags = [
  { name: "parado", from: 0, to: 2, direction: "forward" },
  { name: "ida-volta", from: 0, to: 2, direction: "pingpong" },
  { name: "de-tras", from: 0, to: 2, direction: "reverse" },
];

const meta = { image: "sheet.png", frameTags: tags };

const arraySheet = { frames: [frame(0, 100), frame(48, 200), frame(96)], meta };
const hashSheet = {
  frames: { "claude 0.aseprite": frame(0, 100), "claude 1.aseprite": frame(48, 200), "claude 2.aseprite": frame(96) },
  meta,
};

const xs = (frames: readonly { x: number }[] | undefined): number[] => (frames ?? []).map((f) => f.x);

describe("parseSheet", () => {
  it.each([
    ["array", arraySheet],
    ["objeto", hashSheet],
  ])("lê frames em %s", (_nome, sheet) => {
    const animations = parseSheet(sheet);
    expect(xs(animations.get("parado"))).toEqual([0, 48, 96]);
    expect(animations.get("parado")?.map((f) => f.duration)).toEqual([100, 200, null]);
    expect(animations.get("parado")?.[1]).toEqual({ x: 48, y: 0, w: 48, h: 48, duration: 200 });
  });

  it("pingpong vai e volta sem repetir as pontas", () => {
    expect(xs(parseSheet(arraySheet).get("ida-volta"))).toEqual([0, 48, 96, 48]);
  });

  it("reverse inverte a ordem", () => {
    expect(xs(parseSheet(arraySheet).get("de-tras"))).toEqual([96, 48, 0]);
  });

  it("pingpong com dois quadros não duplica", () => {
    const sheet = {
      frames: [frame(0), frame(48)],
      meta: { image: "s.png", frameTags: [{ name: "a", from: 0, to: 1, direction: "pingpong" }] },
    };
    expect(xs(parseSheet(sheet).get("a"))).toEqual([0, 48]);
  });

  it("direção ausente vale forward", () => {
    const sheet = { frames: [frame(0), frame(48)], meta: { image: "s.png", frameTags: [{ name: "a", from: 0, to: 1 }] } };
    expect(xs(parseSheet(sheet).get("a"))).toEqual([0, 48]);
  });

  it.each([
    ["não é objeto", "texto", /sheet\.json/],
    ["sem frames", { meta }, /frames/],
    ["sem tags", { frames: [frame(0)], meta: { image: "a.png", frameTags: [] } }, /frameTags/],
    ["tag fora do intervalo", { frames: [frame(0)], meta: { image: "a.png", frameTags: [{ name: "a", from: 0, to: 3 }] } }, /fora do intervalo/],
    ["direção inválida", { frames: [frame(0)], meta: { image: "a.png", frameTags: [{ name: "a", from: 0, to: 0, direction: "x" }] } }, /direção inválida/],
    ["quadro sem retângulo", { frames: [{ duration: 10 }], meta }, /frame/],
  ])("rejeita JSON inválido: %s", (_nome, sheet, mensagem) => {
    expect(() => parseSheet(sheet)).toThrow(mensagem);
  });
});

describe("sheetImageName", () => {
  it("devolve o nome da imagem", () => {
    expect(sheetImageName(arraySheet)).toBe("sheet.png");
  });

  it.each(["../x.png", "a/b.png", "C:\\x.png", "", 3])("rejeita %j", (image) => {
    expect(() => sheetImageName({ meta: { image } })).toThrow(/meta\.image/);
  });
});

describe("parseSkin", () => {
  const base = {
    nome: "teste",
    quadro: [48, 48],
    escala: 3,
    fps: 8,
    cabeca: [24, 8],
    mao: [10, 30],
    tags: { ocioso: "parado" },
  };

  it("lê uma skin válida", () => {
    const skin = parseSkin(base);
    expect(skin.quadro).toEqual([48, 48]);
    expect(skin.tags.get("ocioso")).toBe("parado");
  });

  it.each([
    ["quadro", { ...base, quadro: [48] }],
    ["escala", { ...base, escala: 0 }],
    ["fps", { ...base, fps: "8" }],
    ["tags", { ...base, tags: { ocioso: 1 } }],
    ["tags", { ...base, tags: null }],
  ])("rejeita %s inválido", (campo, json) => {
    expect(() => parseSkin(json)).toThrow(new RegExp(campo));
  });
});

describe("resolveTag", () => {
  const required = { ocioso: "t-ocioso", trabalhando: "t-trab", alerta: "t-alerta", dormindo: "t-dorm", feliz: "t-feliz" };
  const skinWith = (extra: Record<string, string> = {}) =>
    parseSkin({ nome: "t", quadro: [48, 48], escala: 2, fps: 8, cabeca: [0, 0], mao: [0, 0], tags: { ...required, ...extra } });

  it("usa a tag própria quando existe", () => {
    expect(resolveTag(skinWith({ pensando: "t-pensar" }), "pensando")).toBe("t-pensar");
  });

  it.each<[AnimName, string]>([
    ["pensando", "t-trab"],
    ["martelando", "t-trab"],
    ["escrevendo", "t-trab"],
    ["investigando", "t-trab"],
    ["internet", "t-trab"],
    ["ajudantes", "t-trab"],
    ["organizando", "t-trab"],
    ["tropeco", "t-alerta"],
    ["erro", "t-alerta"],
    ["susto", "t-alerta"],
    ["sonolento", "t-dorm"],
    ["acenar", "t-feliz"],
    ["tchau", "t-feliz"],
    ["espreguicar", "t-ocioso"],
  ])("%s cai em %s", (anim, esperado) => {
    expect(resolveTag(skinWith(), anim)).toBe(esperado);
  });

  it("obrigatórias presentes resolvem direto", () => {
    expect(resolveTag(skinWith(), "alerta")).toBe("t-alerta");
  });

  it("lança erro claro quando falta uma obrigatória", () => {
    const skin = parseSkin({ nome: "quebrada", quadro: [48, 48], escala: 2, fps: 8, cabeca: [0, 0], mao: [0, 0], tags: { ocioso: "a" } });
    expect(() => resolveTag(skin, "tchau")).toThrow(/quebrada.*tchau.*feliz/);
    expect(() => resolveTag(skin, "dormindo")).toThrow(/dormindo/);
  });
});
