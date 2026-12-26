import { describe, expect, it, vi } from "vitest";
import { parseOverlayTable } from "./overlays";
import { assembleSkin, assertFramesInside, objectsFor, parseSheet, parseSkin, parseSkinPayload, resolveTag } from "./skin";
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

describe("a cabeça em cada quadro", () => {
  const sheet = (slices: unknown) => ({
    frames: [0, 1, 2, 3].map((i) => ({ frame: { x: i * 48, y: 0, w: 48, h: 48 }, duration: 100 })),
    meta: { frameTags: [{ name: "a", from: 0, to: 3, direction: "reverse" }], slices },
  });
  const key = (frame: number, bounds: object) => ({ frame, bounds });
  const heads = (slices: unknown) => parseSheet(sheet(slices)).get("a")?.map(({ head }) => head);

  it("vem do slice \"cabeca\"; uma chave vale até a próxima, e o quadro a leva na ordem de reprodução", () => {
    const keys = [key(1, { x: 24, y: 26, w: 1, h: 1 }), key(3, { x: 20, y: 30, w: 9, h: 4 })];
    expect(heads([{ name: "outro", keys: [] }, { name: "cabeca", keys }])).toEqual([[24, 30], [24, 26], [24, 26], undefined]);
  });

  it("sem o slice, ninguém sabe dela", () => {
    expect(heads(undefined)).toEqual([undefined, undefined, undefined, undefined]);
    expect(heads([{ name: "outro" }])).toEqual([undefined, undefined, undefined, undefined]);
  });

  it.each([
    ["lista", {}, /slices/],
    ["chaves", [{ name: "cabeca" }], /keys/],
    ["retângulo", [{ name: "cabeca", keys: [{ frame: 0 }] }], /bounds/],
    ["posição", [{ name: "cabeca", keys: [key(0, { x: "a", y: 0, w: 1 })] }], /bounds\.x/],
    ["posição enorme", [{ name: "cabeca", keys: [key(0, { x: 0, y: 9_999, w: 1 })] }], /bounds\.y/],
  ])("rejeita %s inválida", (_nome, slices, mensagem) => {
    expect(() => parseSheet(sheet(slices))).toThrow(mensagem);
  });
});

describe("objetos da animação", () => {
  const table = parseOverlayTable({
    cafe: [{ tag: "caneca", ponto: "mao", deslocamento: [0, 0] }],
    borboleta: [{ tag: "borboleta", ponto: "cabeca", deslocamento: [0, 0] }],
  });
  const having = (...anims: string[]) => ({
    config: parseSkin({ quadro: [48, 48], fps: 8, cabeca: [0, 0], mao: [0, 0], tags: Object.fromEntries(anims.map((anim) => [anim, "t"])) }),
    common: { table, animations: new Map(), image: {} as HTMLImageElement },
  });

  it("os que acompanham o corpo quadro a quadro só aparecem na skin que tem a animação", () => {
    expect(objectsFor(having("ocioso"), "borboleta")).toEqual([]);
    expect(objectsFor(having("borboleta"), "borboleta").map(({ tag }) => tag)).toEqual(["borboleta"]);
    expect(objectsFor(having("ocioso"), "cafe").map(({ tag }) => tag)).toEqual(["caneca"]);
  });

  it("sem o _comum não há nenhum", () => {
    expect(objectsFor({ ...having("cafe"), common: null }, "cafe")).toEqual([]);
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

  it("o skin.json não precisa de escala (vale a das configurações)", () => {
    const { escala: _escala, ...semEscala } = { ...base, escala: 3 };
    expect(parseSkin(semEscala).quadro).toEqual([48, 48]);
  });

  it("aceita os limites: quadro 256, fps 60, pontos na borda do quadro", () => {
    const skin = parseSkin({ ...base, quadro: [256, 256], fps: 60, cabeca: [256, 256], mao: [0, 0] });
    expect(skin.fps).toBe(60);
  });

  it("lê uma skin válida", () => {
    const skin = parseSkin(base);
    expect(skin.quadro).toEqual([48, 48]);
    expect(skin.tags.get("ocioso")).toBe("parado");
  });

  it.each([
    ["quadro", { ...base, quadro: [48] }],
    ["quadro", { ...base, quadro: [257, 48] }],
    ["quadro", { ...base, quadro: [0, 48] }],
    ["fps", { ...base, fps: 61 }],
    ["fps", { ...base, fps: 0 }],
    ["cabeca", { ...base, cabeca: [49, 8] }],
    ["cabeca", { ...base, cabeca: [24, -1] }],
    ["mao", { ...base, mao: [10, 49] }],
    ["fps", { ...base, fps: "8" }],
    ["tags", { ...base, tags: { ocioso: 1 } }],
    ["tags", { ...base, tags: null }],
  ])("rejeita %s inválido", (campo, json) => {
    expect(() => parseSkin(json)).toThrow(new RegExp(campo));
  });
});

describe("limites de skins de terceiros no sheet.json", () => {
  const sheet = (frameExtra: object) => ({
    frames: [{ frame: { x: 0, y: 0, w: 48, h: 48 }, ...frameExtra }],
    meta: { frameTags: [{ name: "a", from: 0, to: 0 }] },
  });

  it("duração mínima de 16 ms por quadro", () => {
    expect(parseSheet(sheet({ duration: 16 })).get("a")?.[0]?.duration).toBe(16);
    expect(() => parseSheet(sheet({ duration: 15 }))).toThrow(/duration.*16/);
    expect(() => parseSheet(sheet({ duration: 1 }))).toThrow(/duration/);
  });

  it("quadro de no máximo 256 x 256", () => {
    expect(() => parseSheet({ ...sheet({}), frames: [{ frame: { x: 0, y: 0, w: 257, h: 48 } }] })).toThrow(/frame\.w/);
    expect(() => parseSheet({ ...sheet({}), frames: [{ frame: { x: 0, y: 0, w: 48, h: 300 } }] })).toThrow(/frame\.h/);
  });
});

describe("assertFramesInside", () => {
  const animations = parseSheet({
    frames: [
      { frame: { x: 0, y: 0, w: 48, h: 48 } },
      { frame: { x: 48, y: 48, w: 48, h: 48 } },
    ],
    meta: { frameTags: [{ name: "a", from: 0, to: 0 }, { name: "b", from: 1, to: 1 }] },
  });

  it("aceita quadros que cabem na imagem, até a borda", () => {
    expect(() => assertFramesInside(animations, { width: 96, height: 96 }, "sheet.json")).not.toThrow();
  });

  it("recusa quadro que passa da borda direita ou de baixo, dizendo a tag", () => {
    expect(() => assertFramesInside(animations, { width: 95, height: 96 }, "sheet.json")).toThrow(/"b".*borda/);
    expect(() => assertFramesInside(animations, { width: 96, height: 60 }, "_comum")).toThrow(/_comum.*"b"/);
  });
});

describe("resolveTag", () => {
  const required = { ocioso: "t-ocioso", trabalhando: "t-trab", alerta: "t-alerta", dormindo: "t-dorm", feliz: "t-feliz" };
  const skinWith = (extra: Record<string, string> = {}) =>
    parseSkin({ nome: "t", quadro: [48, 48], escala: 2, fps: 8, cabeca: [0, 0], mao: [0, 0], tags: { ...required, ...extra } });

  it("usa a tag própria quando existe", () => {
    expect(resolveTag(skinWith({ pensando: "t-pensar" }), "pensando")).toBe("t-pensar");
  });

  it("pendurado cai em susto antes de cair em alerta", () => {
    expect(resolveTag(skinWith({ susto: "t-susto" }), "pendurado")).toBe("t-susto");
  });

  it.each<[AnimName, string]>([
    ["pensando", "t-trab"],
    ["martelando", "t-trab"],
    ["escrevendo", "t-trab"],
    ["investigando", "t-trab"],
    ["internet", "t-trab"],
    ["ajudantes", "t-trab"],
    ["organizando", "t-trab"],
    ["acender", "t-alerta"],
    ["tropeco", "t-alerta"],
    ["erro", "t-alerta"],
    ["susto", "t-alerta"],
    ["sorrir", "t-feliz"],
    ["acenar", "t-feliz"],
    ["tchau", "t-feliz"],
    ["espreguicar", "t-ocioso"],
    ["olhar_esquerda", "t-ocioso"],
    ["olhar_direita", "t-ocioso"],
    ["pendurado", "t-alerta"],
    ["pulo", "t-feliz"],
    ["carinho", "t-feliz"],
    ["cafe", "t-ocioso"],
    ["lendo", "t-ocioso"],
    ["carinho_dormindo", "t-dorm"],
    ["plantinha", "t-ocioso"],
    ["fones", "t-ocioso"],
    ["borboleta", "t-ocioso"],
    ["aniversario", "t-ocioso"],
    ["meia_noite", "t-ocioso"],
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

describe("parseSkinPayload", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const payload = { nome: "claude", manifesto: {}, atlas: {}, imagem: png, comum: null };

  it("aceita o retorno de load_skin com e sem _comum", () => {
    expect(parseSkinPayload(payload).comum).toBeNull();
    const withCommon = parseSkinPayload({ ...payload, comum: { atlas: {}, objetos: {}, imagem: png } });
    expect(withCommon.comum?.imagem).toBe(png);
  });

  it.each([
    ["não é objeto", "x", /load_skin/],
    ["sem nome", { ...payload, nome: "" }, /nome/],
    ["imagem que não é PNG", { ...payload, imagem: "data:image/svg+xml;base64,AAAA" }, /imagem/],
    ["imagem como URL", { ...payload, imagem: "https://exemplo.com/a.png" }, /imagem/],
    ["imagem vazia", { ...payload, imagem: "data:image/png;base64," }, /imagem/],
    ["_comum sem imagem", { ...payload, comum: { atlas: {}, objetos: {} } }, /comum/],
  ])("rejeita: %s", (_nome, raw, mensagem) => {
    expect(() => parseSkinPayload(raw)).toThrow(mensagem);
  });
});

describe("assembleSkin", () => {
  const frame = (x: number) => ({ frame: { x, y: 0, w: 48, h: 48 }, duration: 100 });
  const tagOf = (name: string, i: number) => ({ name, from: i, to: i });
  const names = ["a", "b", "c", "d", "e"];
  const atlas = { frames: names.map((_n, i) => frame(i * 48)), meta: { frameTags: names.map(tagOf) } };
  const manifesto = {
    nome: "teste",
    quadro: [48, 48],
    escala: 3,
    fps: 8,
    cabeca: [24, 8],
    mao: [10, 30],
    tags: { ocioso: "a", trabalhando: "b", alerta: "c", dormindo: "d", feliz: "e" },
  };
  const base = { nome: "teste", manifesto, atlas, imagem: "data:image/png;base64,AA==", comum: null };
  const commonAtlas = { frames: [{ frame: { x: 0, y: 0, w: 8, h: 12 } }], meta: { frameTags: [tagOf("martelo", 0)] } };

  it("monta a skin e os objetos do _comum", () => {
    const objetos = { martelando: [{ tag: "martelo", ponto: "mao", deslocamento: [0, -2] }] };
    const skin = assembleSkin({ ...base, comum: { atlas: commonAtlas, objetos, imagem: base.imagem } });
    expect(skin.config.nome).toBe("teste");
    expect(skin.common?.table.get("martelando")?.[0]?.tag).toBe("martelo");
  });

  it("tag de objeto que não existe no _comum: a skin toca sem objetos", () => {
    const objetos = { martelando: [{ tag: "marreta", ponto: "mao", deslocamento: [0, 0] }] };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const skin = assembleSkin({ ...base, comum: { atlas: commonAtlas, objetos, imagem: base.imagem } });
    expect(skin.common).toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("tag da skin que não existe no sheet.json é erro", () => {
    const quebrada = { ...manifesto, tags: { ...manifesto.tags, ocioso: "zzz" } };
    expect(() => assembleSkin({ ...base, manifesto: quebrada })).toThrow(/zzz/);
  });
});
