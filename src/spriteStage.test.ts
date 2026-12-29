// O Sprite inteiro com a arte do disco, num canvas de mentira que anota o que foi desenhado:
// o notebook abrindo e fechando e a cor do corpo.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import commonSheetJson from "../skins/_comum/sheet.json?raw";
import objectsJson from "../skins/_comum/objetos.json?raw";
import sheetJson from "../skins/claude/sheet.json?raw";
import skinJson from "../skins/claude/skin.json?raw";
import type { BubbleSpot } from "./bubbleSpot";
import { computeLayout } from "./layout";
import type { BodyColor } from "./palette";
import type { ProgressStyle } from "./progressBar";
import { assembleSkin, type LoadedSkin } from "./skin";
import { Sprite } from "./sprite";
import { ANIM_CATALOG } from "./stateMachine";

const PNG = "data:image/png;base64,AA==";
const parsed = assembleSkin({
  nome: "claude",
  manifesto: JSON.parse(skinJson),
  atlas: JSON.parse(sheetJson),
  imagem: PNG,
  comum: { atlas: JSON.parse(commonSheetJson), objetos: JSON.parse(objectsJson), imagem: PNG },
});
if (parsed.common === null) throw new Error("_comum inválido");
/** `pixels`: a planilha, de `width` colunas, que o canvas de mentira devolve; sem ela, um pixel só. */
const image = (name: string, pixels?: Uint8ClampedArray, width = 1) =>
  ({ name, naturalWidth: width, naturalHeight: 1, pixels }) as unknown as HTMLImageElement;
const skin: LoadedSkin = { ...parsed, image: image("corpo"), common: { ...parsed.common, image: image("objetos") } };
const layout = computeLayout(skin.config, skin.common, "left", false);

/** "tag:quadro" de cada retângulo da planilha de objetos. */
const objectNames = new Map<string, string>(
  [...parsed.common.animations].flatMap(([tag, frames]) => frames.map((f, i) => [`${f.x},${f.y}`, `${tag}:${i}`] as const)),
);

type Filled = { color: string; x: number; y: number; w: number; h: number };
type Drawn = { source: { name: string; color?: string; pixels?: Uint8ClampedArray; naturalWidth?: number }; at: string; to: string };
let drawn: Drawn[];
/** Os retângulos pintados no último desenho: o andamento da tarefa. */
let filled: Filled[];
let sprite: Sprite;
let paintedCanvases: number;

/** Objetos do último desenho, sem o número do quadro quando já é o objeto (e não a abertura). */
const objects = (): string[] =>
  drawn
    .filter(({ source }) => source.name === "objetos")
    .map(({ at }) => objectNames.get(at) ?? at)
    .map((name) => (name.startsWith("notebook_abrindo") ? name : (name.split(":")[0] ?? name)));

const context = (canvas: Drawn["source"]) => ({
  canvas,
  fillStyle: "",
  clearRect: () => {
    drawn = [];
    filled = [];
  },
  fillRect(x: number, y: number, w: number, h: number) {
    filled.push({ color: this.fillStyle, x, y, w, h });
  },
  drawImage: (source: Drawn["source"], x: number, y: number, _w?: number, _h?: number, toX?: number, toY?: number) => {
    // Copiar uma imagem para um canvas novo (pintar, montar a máscara): o canvas passa a ser ela.
    if (canvas.name === "novo") Object.assign(canvas, { name: source.name, pixels: source.pixels, naturalWidth: source.naturalWidth });
    else drawn.push({ source, at: `${x},${y}`, to: `${toX},${toY}` });
  },
  getImageData: () => ({ data: canvas.pixels ?? new Uint8ClampedArray([0xd9, 0x77, 0x57, 255]), width: canvas.naturalWidth ?? 1, height: 1 }),
  putImageData: ({ data }: { data: Uint8ClampedArray }) => {
    paintedCanvases++;
    Object.assign(canvas, { color: [...data.slice(0, 3)].join() });
  },
});

function fakeCanvas(name: string): HTMLCanvasElement {
  const canvas = { name, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const ctx = context(canvas);
  return canvas as unknown as HTMLCanvasElement;
}

const show = (color: BodyColor = "terracota", scale = 3) => sprite.setSkin(skin, layout, scale, color, "blocos");
const pass = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { createElement: () => fakeCanvas("novo") });
  drawn = [];
  filled = [];
  paintedCanvases = 0;
  sprite = new Sprite(fakeCanvas("tela"));
  show();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("notebook abrindo e fechando", () => {
  it("abre em três quadros e só então mostra o texto", () => {
    sprite.play("trabalhando");
    expect(objects()).toEqual(["notebook_abrindo:0"]);
    pass(120);
    expect(objects()).toEqual(["notebook_abrindo:1"]);
    pass(120);
    expect(objects()).toEqual(["notebook_abrindo:2"]);
    pass(120);
    expect(objects()).toEqual(["editor"]);
  });

  it("fecha com os mesmos quadros ao contrário e some", () => {
    sprite.play("trabalhando");
    pass(5_000);
    sprite.play("ocioso");
    const seen = [objects()];
    for (let i = 0; i < 3; i++) {
      pass(120);
      seen.push(objects());
    }
    expect(seen).toEqual([["notebook_abrindo:2"], ["notebook_abrindo:1"], ["notebook_abrindo:0"], []]);
    pass(10_000);
    expect(objects()).toEqual([]);
  });

  it("entre animações com notebook ele continua aberto", () => {
    sprite.play("pensando");
    pass(1_000);
    for (const [anim, tag] of [["martelando", "terminal"], ["escrevendo", "editor"], ["ajudantes", "editor"]] as const) {
      sprite.play(anim);
      expect(objects()).toEqual([tag]);
    }
  });

  it("trocar de ferramenta enquanto abre não reinicia nem acelera a abertura", () => {
    sprite.play("pensando");
    pass(100);
    sprite.play("martelando");
    expect(objects()).toEqual(["notebook_abrindo:0"]);
    pass(20);
    expect(objects()).toEqual(["notebook_abrindo:1"]);
    pass(240);
    expect(objects()).toEqual(["terminal"]);
  });

  it("voltar a trabalhar no meio do fechamento reabre de onde estava", () => {
    sprite.play("trabalhando");
    pass(1_000);
    sprite.play("ocioso");
    pass(120);
    expect(objects()).toEqual(["notebook_abrindo:1"]);
    sprite.play("trabalhando");
    expect(objects()).toEqual(["notebook_abrindo:2"]);
    pass(120);
    expect(objects()).toEqual(["editor"]);
  });

  it("fechando, os objetos da animação nova já aparecem, por cima", () => {
    sprite.play("trabalhando");
    pass(1_000);
    sprite.playIntro("acender", "alerta");
    expect(objects()).toEqual(["notebook_abrindo:2", "lampada_acendendo"]);
    pass(360);
    expect(objects()).toEqual(["lampada_acendendo"]);
  });

  it("no arrasto e com movimento reduzido a troca é direta", () => {
    sprite.play("trabalhando");
    pass(1_000);
    sprite.play("pendurado");
    expect(objects()).toEqual([]);
    sprite.setReducedMotion(true);
    sprite.play("trabalhando");
    expect(objects()).toEqual(["editor"]);
    sprite.play("ocioso");
    expect(objects()).toEqual([]);
  });

  it("ligar o movimento reduzido no meio conclui a transição na hora", () => {
    sprite.play("trabalhando");
    sprite.setReducedMotion(true);
    expect(objects()).toEqual(["editor"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sem os objetos compartilhados, trabalha só com o corpo", () => {
    sprite.play("trabalhando");
    sprite.setSkin({ ...skin, common: null }, layout, 3, "azul", "blocos");
    expect(drawn.map(({ source }) => source.name)).toEqual(["corpo"]);
    sprite.play("ocioso");
    sprite.play("trabalhando");
    expect(drawn.map(({ source }) => source.name)).toEqual(["corpo"]);
  });

  it("trocar a cor ou o tamanho no meio do trabalho não reabre o notebook", () => {
    sprite.play("trabalhando");
    pass(120);
    show("azul");
    expect(objects()).toEqual(["editor"]);
    show("azul", 4);
    expect(objects()).toEqual(["editor"]);
  });

  it("parado, sobra um timer só (o da animação), seja qual for o caminho", () => {
    for (const anim of ANIM_CATALOG) {
      sprite.play("trabalhando");
      pass(50);
      sprite.play(anim);
      pass(1_000);
      expect(vi.getTimerCount(), anim).toBeLessThanOrEqual(1);
    }
  });
});

describe("enfeites", () => {
  /** Onde o objeto foi desenhado, no quadro do corpo. */
  const place = (tag: string): number[] | undefined => {
    const to = drawn.find(({ source, at }) => source.name === "objetos" && objectNames.get(at)?.startsWith(tag))?.to;
    return to?.split(",").map((value, i) => Number(value) - (layout.body[i] ?? 0));
  };

  it("a touca entra e sai sem recomeçar o sono, e desce e sobe com a respiração", () => {
    sprite.play("dormindo");
    pass(1_000);
    const second = drawn.find(({ source }) => source.name === "corpo")?.at;
    sprite.setCostume("touca");
    expect(objects()).toEqual(["touca", "zzz"]);
    expect(drawn.find(({ source }) => source.name === "corpo")?.at).toBe(second);
    expect(place("touca")).toEqual([7, 26]);
    pass(800);
    expect(place("touca")).toEqual([7, 25]);
    sprite.setCostume(null);
    expect(objects()).toEqual(["zzz"]);
  });

  it("o gorro acompanha a cabeça, fica atrás dos outros objetos e sai para a lâmpada", () => {
    sprite.setCostume("gorro");
    expect(objects()).toEqual(["gorro"]);
    expect(place("gorro")).toEqual([8, 16]);
    pass(1_400); // ele se abaixa 1 px ao respirar
    expect(place("gorro")).toEqual([8, 17]);
    sprite.play("feliz");
    expect(objects()).toEqual(["gorro", "confete"]);
    sprite.play("alerta");
    expect(objects()).toEqual(["lampada"]);
    sprite.play("ocioso");
    expect(objects()).toEqual(["gorro"]);
  });

  it("carinho dormindo: o mesmo enfeite, um coração no lugar do Zzz, e volta a dormir", () => {
    sprite.setCostume("touca");
    sprite.play("dormindo");
    sprite.playIntro("carinho_dormindo", "dormindo");
    expect(objects()).toEqual(["touca", "coracao_pequeno"]);
    pass(3_100);
    expect(objects()).toEqual(["touca", "zzz"]);
  });

  it("numa skin que não diz onde está a cabeça, fica parado no ponto dela, mais baixo ao dormir", () => {
    const animations = new Map([...skin.animations].map(([tag, frames]) => [tag, frames.map(({ head: _head, ...frame }) => frame)]));
    sprite.setSkin({ ...skin, animations }, layout, 3, "terracota", "blocos");
    sprite.setCostume("gorro");
    pass(1_400);
    expect(place("gorro")).toEqual([8, 16]);
    sprite.play("dormindo");
    expect(place("gorro")).toEqual([8, 26]);
  });

  it("numa skin sem a cena, fica só o corpo (e o chapéu das festas)", () => {
    const tags = new Map([...skin.config.tags].filter(([anim]) => anim !== "borboleta" && anim !== "aniversario"));
    sprite.setSkin({ ...skin, config: { ...skin.config, tags } }, layout, 3, "terracota", "blocos");
    sprite.play("borboleta");
    expect(objects()).toEqual([]);
    sprite.play("aniversario");
    expect(objects()).toEqual(["chapeu"]);
    sprite.play("plantinha");
    expect(objects()).toEqual(["plantinha"]);
  });

  it("sem os objetos compartilhados não há enfeite", () => {
    sprite.setSkin({ ...skin, common: null }, layout, 3, "terracota", "blocos");
    sprite.setCostume("gorro");
    expect(objects()).toEqual([]);
  });
});

describe("andamento da tarefa", () => {
  const withProgress = computeLayout(skin.config, skin.common, "left", true);
  const use = (style: ProgressStyle, color: BodyColor = "terracota") =>
    sprite.setSkin(skin, style === "nenhum" ? layout : withProgress, 3, color, style);
  const DONE = "rgb(217, 119, 87)";

  it("aparece embaixo do corpo, acompanha a tarefa e some", () => {
    use("blocos");
    expect(filled).toEqual([]);
    sprite.setProgress({ done: 1, total: 3 });
    expect(filled.every(({ x, y }) => x >= withProgress.body[0] && y >= withProgress.body[1] + 48)).toBe(true);
    expect(filled.filter(({ color }) => color === DONE)).toHaveLength(1);
    sprite.setProgress({ done: 3, total: 3 });
    expect(filled.filter(({ color }) => color === DONE)).toHaveLength(3);
    sprite.setProgress(null);
    expect(filled).toEqual([]);
  });

  it("segue a animação sem um timer próprio, e só redesenha quando o número muda", () => {
    use("contagem");
    sprite.setProgress({ done: 1, total: 3 });
    const timers = vi.getTimerCount();
    drawn = [];
    sprite.setProgress({ done: 1, total: 3 });
    expect(drawn).toEqual([]);
    sprite.play("martelando");
    pass(2_000);
    expect(filled.length).toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
  });

  it("usa a cor do corpo, e trocar de versão ou de cor vale na hora", () => {
    use("blocos");
    sprite.setProgress({ done: 1, total: 3 });
    const inBlocks = filled;
    use("porcentagem", "azul");
    expect(filled).not.toEqual(inBlocks);
    expect(filled.map(({ color }) => color)).toContain("rgb(91, 155, 213)");
    expect(filled.map(({ color }) => color)).not.toContain(DONE);
  });

  it("em \"Não mostrar\" não desenha nada", () => {
    use("nenhum");
    sprite.setProgress({ done: 1, total: 3 });
    expect(filled).toEqual([]);
  });

  it("não recebe cliques", () => {
    use("blocos");
    sprite.setProgress({ done: 1, total: 3 });
    const bar = withProgress.progress;
    expect(sprite.hitTest(((bar?.x ?? 0) + 24) * 3, ((bar?.y ?? 0) + 3) * 3)).toBe(false);
  });
});

describe("onde o balão encosta", () => {
  /** Uma planilha em que cada quadro tem desenho só nas linhas que `rowsOf` diz. */
  function sheet(name: string, atlas: string, animations: LoadedSkin["animations"], rowsOf: (tag: string, h: number) => [number, number]) {
    const { w, h } = JSON.parse(atlas).meta.size as { w: number; h: number };
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (const [tag, frames] of animations) {
      for (const frame of frames) {
        const [top, bottom] = rowsOf(tag, frame.h);
        for (let y = top; y < bottom; y++) pixels[((frame.y + y) * w + frame.x) * 4 + 3] = 255;
      }
    }
    return image(name, pixels, w);
  }
  const drawnSkin: LoadedSkin = {
    ...skin,
    image: sheet("corpo", sheetJson, skin.animations, (tag) => (tag === "jump" ? [17, 46] : [26, 46])),
    common: { ...parsed.common!, image: sheet("objetos", commonSheetJson, parsed.common!.animations, (_tag, h) => [0, h]) },
  };
  const tall = computeLayout(skin.config, skin.common, "left", true);
  let spots: BubbleSpot[];
  const spot = () => spots.at(-1);

  beforeEach(() => {
    spots = [];
    sprite = new Sprite(fakeCanvas("tela"));
    sprite.onBubbleSpot((next) => spots.push(next));
    sprite.setSkin(drawnSkin, tall, 3, "terracota", "blocos");
  });

  it("sem nada na cabeça, encosta nela; o meio do corpo é o do quadro", () => {
    expect(spots).toEqual([{ above: 72, below: 27, left: 288, right: 81 }]);
  });

  it("não se mexe com os quadros da animação, nem quando a seguinte ocupa o mesmo lugar", () => {
    sprite.play("trabalhando");
    pass(5_000);
    sprite.play("pensando");
    pass(5_000);
    expect(spots).toHaveLength(1);
  });

  it("sobe para a lâmpada e para o pulo, e volta", () => {
    sprite.play("alerta");
    expect(spot()?.above).toBeLessThan(72);
    sprite.playIntro("pulo", "ocioso");
    expect(spot()?.above).toBe(45);
    pass(3_000);
    expect(spot()?.above).toBe(72);
  });

  it("respeita o enfeite, a bandeirinha e o andamento da tarefa", () => {
    sprite.setCostume("chapeu");
    expect(spot()?.above).toBeLessThan(45);
    sprite.setCostume(null);
    sprite.setFlag(true, false);
    expect(spot()?.above).toBe((tall.flag!.y - 2) * 3);
    sprite.setFlag(false, false);
    expect(spot()).toMatchObject({ above: 72, below: 27 });
    sprite.setProgress({ done: 1, total: 3 });
    expect(spot()?.below).toBe(3);
    sprite.setProgress(null);
    expect(spot()?.below).toBe(27);
  });

  it("fica acima dos ajudantes e do selo +N", () => {
    const crew = (count: number) => Array.from({ length: count }, (_unused, i) => ({ id: `${i}`, activity: "pensando" as const }));
    sprite.setHelpers(crew(4), false);
    expect(spot()?.above).toBe((tall.body[1] + 48 - 24 - 4 - 2) * 3);
    sprite.setHelpers(crew(3), false);
    expect(spot()?.above).toBe((tall.body[1] + 48 - 24 - 2) * 3);
  });

  it("sem poder ler os pixels, fica fora do canvas", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    sprite.setSkin({ ...drawnSkin }, tall, 3, "terracota", "blocos");
    expect(spot()).toMatchObject({ above: 0, below: 0 });
    vi.restoreAllMocks();
  });
});

describe("ajudantes", () => {
  const names = () => drawn.map(({ source, at }) => (source.name === "objetos" ? objectNames.get(at)?.split(":")[0] : "corpo"));

  it("são desenhados atrás do corpo, em qualquer animação, e somem sem deixar timer", () => {
    sprite.play("ocioso");
    sprite.setHelpers([{ id: "a", activity: "procurando" }], true);
    expect(names()).toEqual(["ajudante_indo_esquerda", "corpo"]);
    pass(3_000);
    expect(names()).toEqual(["ajudante_procurando", "corpo"]);
    sprite.play("alerta");
    expect(names()).toEqual(["ajudante_procurando", "corpo", "lampada"]);
    sprite.setHelpers([], true);
    pass(5_000);
    expect(names()).toEqual(["corpo", "lampada"]);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
  });

  it("trocar a cor ou o lado não os faz chegar de novo", () => {
    sprite.setHelpers([{ id: "a", activity: "pensando" }], true);
    pass(3_000);
    show("azul");
    expect(names()).toEqual(["ajudante_pensando", "corpo"]);
    sprite.setSkin(skin, computeLayout(skin.config, skin.common, "right", false), 3, "azul", "blocos");
    expect(names()).toEqual(["ajudante_pensando", "corpo"]);
  });

  it("a pose de chamar ajudantes, sozinha, não desenha nenhum", () => {
    sprite.play("ajudantes");
    pass(1_000);
    expect(names()).toEqual(["corpo", "editor"]);
  });

  it("sem os objetos compartilhados não aparecem", () => {
    sprite.setSkin({ ...skin, common: null }, layout, 3, "terracota", "blocos");
    sprite.setHelpers([{ id: "a", activity: "pensando" }], true);
    expect(names()).toEqual(["corpo"]);
  });

  it("um _comum sem a arte deles continua valendo para os objetos, e o log diz o que falta", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const animations = new Map([...skin.common!.animations].filter(([tag]) => tag !== "ajudante_acenando"));
    const incomplete = { ...skin, common: { ...skin.common!, animations } };
    sprite.setSkin(incomplete, layout, 3, "terracota", "blocos");
    sprite.setSkin(incomplete, layout, 4, "terracota", "blocos");
    sprite.setHelpers([{ id: "a", activity: "pensando" }], true);
    sprite.play("alerta");
    expect(names()).toEqual(["corpo", "lampada"]);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("ajudante_acenando"));
    log.mockRestore();
  });
});

describe("bandeirinha de tarefa pronta", () => {
  const names = () => drawn.map(({ source, at }) => (source.name === "objetos" ? objectNames.get(at) : "corpo"));

  it("sobe uma vez, em passos, e fica parada atrás do corpo, sem timer; ao sair, some", () => {
    sprite.setReducedMotion(false);
    sprite.play("ocioso");
    sprite.setFlag(true, true);
    expect(names()).toEqual(["bandeira_subindo:0", "corpo"]);
    pass(140);
    expect(names()).toEqual(["bandeira_subindo:1", "corpo"]);
    pass(140);
    expect(names()).toEqual(["bandeira:0", "corpo"]);
    expect(vi.getTimerCount()).toBe(1); // o do corpo
    sprite.setFlag(true, true);
    expect(names()).toEqual(["bandeira:0", "corpo"]);
    sprite.setFlag(false, true);
    expect(names()).toEqual(["corpo"]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("sem animação e com movimento reduzido já aparece erguida", () => {
    sprite.setFlag(true, false);
    expect(names()).toEqual(["bandeira:0", "corpo"]);
    sprite.setFlag(false, false);
    sprite.setReducedMotion(true);
    sprite.setFlag(true, true);
    expect(names()).toEqual(["bandeira:0", "corpo"]);
  });

  it("continua erguida ao dormir, trabalhar, trocar a cor ou a skin, atrás dos ajudantes", () => {
    sprite.setFlag(true, true);
    pass(1_000);
    sprite.play("dormindo");
    expect(names()[0]).toBe("bandeira:0");
    show("azul", 4);
    expect(names()[0]).toBe("bandeira:0");
    sprite.setSkin({ ...skin }, layout, 3, "azul", "blocos");
    sprite.setHelpers([{ id: "a", activity: "pensando" }], false);
    expect(names().slice(0, 3)).toEqual(["bandeira:0", "ajudante_pensando:0", "corpo"]);
  });

  it("sem a arte dela, não aparece", () => {
    sprite.setSkin({ ...skin, common: null }, layout, 3, "terracota", "blocos");
    sprite.setFlag(true, true);
    expect(names()).toEqual(["corpo"]);
    show();
    expect(names()).toEqual(["bandeira:0", "corpo"]);
  });

  it("o clique vale nela só enquanto está na tela", () => {
    // Sem poder ler os pixels, vale o quadro inteiro.
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    const side = computeLayout({ ...skin.config, quadro: [48, 48] }, skin.common, "left", false);
    const flag = { ...side.flag!, x: side.flag!.x - 20 }; // fora do quadro do corpo, para não confundir os dois
    sprite.setSkin({ ...skin }, { ...side, flag }, 3, "terracota", "blocos");
    const at = [(flag.x + 4) * 3, (flag.y + 10) * 3] as const;
    expect(sprite.hitTest(...at)).toBe(false);
    sprite.setFlag(true, false);
    expect(sprite.hitTest(...at)).toBe(true);
    expect(sprite.hitTest(at[0], (flag.y - 3) * 3)).toBe(false);
    log.mockRestore();
  });
});

describe("cor do corpo", () => {
  const colors = () => drawn.map(({ source }) => [source.name, source.color ?? "original"]);

  it("terracota usa a arte original, sem pintar", () => {
    sprite.play("trabalhando");
    expect(new Set(colors().map(([, color]) => color))).toEqual(new Set(["original"]));
    expect(paintedCanvases).toBe(0);
  });

  it("a cor vale no corpo, nos ajudantes e nos objetos", () => {
    show("verde");
    sprite.play("ajudantes");
    sprite.setHelpers([{ id: "a", activity: "pensando" }], false);
    expect(colors()).toHaveLength(3);
    expect(new Set(colors().map(([, color]) => color))).toEqual(new Set(["111,176,127"]));
  });

  it("só pinta quando a cor muda; voltar a terracota volta à arte original", () => {
    show("rosa");
    show("rosa", 4);
    expect(paintedCanvases).toBe(2);
    show("terracota");
    expect(colors()).toEqual([["corpo", "original"]]);
  });

  it("se o WebView não deixar pintar, fica a cor original e o erro vai para o log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    show("azul");
    expect(colors()).toEqual([["corpo", "original"]]);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
