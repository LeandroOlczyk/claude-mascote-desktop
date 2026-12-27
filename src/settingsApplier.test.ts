import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "./contracts";
import type { Alignment, ContentSize, PetLayout } from "./layout";
import {
  RESIZE_FAILED_MESSAGE,
  SettingsApplier,
  type SettingsTarget,
  shortReason,
  SKIN_MISSING_MESSAGE,
  skinFallbackMessage,
} from "./settingsApplier";
import type { LoadedSkin } from "./skin";

const skinNamed = (nome: string): LoadedSkin => ({
  config: { nome, quadro: [48, 48], fps: 8, cabeca: [24, 20], mao: [35, 32], tags: new Map() },
  animations: new Map(),
  image: {} as HTMLImageElement,
  common: null,
});

interface Log {
  loaded: string[];
  shown: { nome: string; layout: PetLayout; scale: number; color: string; progress: string }[];
  alignments: Alignment[];
  sizes: ContentSize[];
  notices: { message: string; error: boolean }[];
  prefs: { balao: boolean; naoPerturbe: boolean }[];
  sleep: number[];
  birthdays: Settings["aniversario"][];
  progress: Settings["andamento"][];
}

let log: Log;
let failing: Set<string>;
let resizeFails: boolean;
let applier: SettingsApplier;

const settings = (extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...extra });

beforeEach(() => {
  log = { loaded: [], shown: [], alignments: [], sizes: [], notices: [], prefs: [], sleep: [], birthdays: [], progress: [] };
  failing = new Set();
  resizeFails = false;
  const target: SettingsTarget = {
    loadSkin: (nome) => {
      log.loaded.push(nome);
      return failing.has(nome) ? Promise.reject(new Error(`sem ${nome}`)) : Promise.resolve(skinNamed(nome));
    },
    showSkin: (skin, layout, scale, color, progress) => log.shown.push({ nome: skin.config.nome, layout, scale, color, progress }),
    setAlignment: (alignment) => log.alignments.push(alignment),
    resizeWindow: (size) => {
      log.sizes.push(size);
      return resizeFails ? Promise.reject(new Error("falhou")) : Promise.resolve();
    },
  };
  applier = new SettingsApplier(target, {
    setPrefs: (prefs) => log.prefs.push(prefs),
    setSleepMinutes: (minutes) => log.sleep.push(minutes),
    setBirthday: (birthday) => log.birthdays.push(birthday),
    setProgressStyle: (style) => log.progress.push(style),
    notice: (message, { error }) => log.notices.push({ message, error }),
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("SettingsApplier", () => {
  it("na partida carrega o personagem, mostra na escala, alinha e redimensiona a janela", async () => {
    await applier.apply(settings({ escala: 4, canto: "superior-esquerdo", minutosParaDormir: 10, balao: false }));
    expect(log.loaded).toEqual(["claude"]);
    expect(log.shown).toHaveLength(1);
    expect(log.shown[0]).toMatchObject({ nome: "claude", scale: 4 });
    expect(log.alignments).toEqual([{ vertical: "top", horizontal: "left" }]);
    expect(log.sizes).toHaveLength(1);
    expect(log.prefs).toEqual([{ balao: false, naoPerturbe: false }]);
    expect(log.sleep).toEqual([10]);
  });

  it("trocar a escala redimensiona sem recarregar a skin", async () => {
    await applier.apply(settings({ escala: 2 }));
    await applier.apply(settings({ escala: 4 }));
    expect(log.loaded).toEqual(["claude"]);
    expect(log.shown.map((shown) => shown.scale)).toEqual([2, 4]);
    expect(log.sizes[1]?.width).toBeGreaterThan(log.sizes[0]?.width ?? Number.POSITIVE_INFINITY);
  });

  it("trocar a cor redesenha na hora, sem recarregar a skin nem redimensionar a janela", async () => {
    await applier.apply(settings());
    await applier.apply(settings({ cor: "azul" }));
    await applier.apply(settings({ cor: "azul" }));
    expect(log.loaded).toEqual(["claude"]);
    expect(log.shown.map((shown) => shown.color)).toEqual(["terracota", "azul"]);
    expect(log.sizes).toHaveLength(1);
  });

  it("trocar o jeito de ver o andamento redesenha na hora; só 'Não mostrar' muda o tamanho da janela", async () => {
    for (const andamento of ["blocos", "contagem", "porcentagem", "nenhum", "nenhum"] as const) await applier.apply(settings({ andamento }));
    expect(log.loaded).toEqual(["claude"]);
    expect(log.progress).toEqual(["blocos", "contagem", "porcentagem", "nenhum", "nenhum"]);
    expect(log.shown.map((shown) => shown.progress)).toEqual(["blocos", "contagem", "porcentagem", "nenhum"]);
    const [withProgress, without] = log.sizes;
    expect(log.sizes).toHaveLength(2);
    expect((withProgress?.height ?? 0) - (without?.height ?? 0)).toBe(9 * DEFAULT_SETTINGS.escala);
    expect(withProgress?.width).toBe(without?.width);
  });

  it("trocar o canto refaz o layout (os ajudantes mudam de lado)", async () => {
    await applier.apply(settings({ canto: "inferior-direito" }));
    await applier.apply(settings({ canto: "inferior-esquerdo" }));
    expect(log.loaded).toEqual(["claude"]);
    expect(log.shown[0]?.layout.body).not.toEqual(log.shown[1]?.layout.body);
  });

  it("trocar o personagem carrega o novo na hora", async () => {
    await applier.apply(settings());
    await applier.apply(settings({ personagem: "pikachu" }));
    expect(log.loaded).toEqual(["claude", "pikachu"]);
    expect(log.shown.map((shown) => shown.nome)).toEqual(["claude", "pikachu"]);
  });

  it("só balão, não perturbe ou minutos mudando: nada de redesenhar nem redimensionar", async () => {
    await applier.apply(settings());
    await applier.apply(settings({ naoPerturbe: true, minutosParaDormir: 15, aniversario: { dia: 15, mes: 3 } }));
    expect(log.shown).toHaveLength(1);
    expect(log.sizes).toHaveLength(1);
    expect(log.prefs[1]).toEqual({ balao: true, naoPerturbe: true });
    expect(log.sleep).toEqual([5, 15]);
    expect(log.birthdays).toEqual([null, { dia: 15, mes: 3 }]);
  });

  it("personagem ausente ou inválido volta para o Claude e avisa", async () => {
    failing.add("fantasma");
    await applier.apply(settings({ personagem: "fantasma" }));
    expect(log.loaded).toEqual(["fantasma", "claude"]);
    expect(log.shown.map((shown) => shown.nome)).toEqual(["claude"]);
    expect(log.notices).toEqual([{ message: skinFallbackMessage("fantasma", "sem fantasma"), error: true }]);
    expect(skinFallbackMessage("fantasma")).toBe("Não consegui abrir o personagem fantasma. Voltei para o Claude.");
    expect(skinFallbackMessage("fantasma", "skin.json > fps: esperava um número entre 1 e 60")).toBe(
      "Não consegui abrir o personagem fantasma (skin.json > fps: esperava um número entre 1 e 60). Voltei para o Claude.",
    );
  });

  it("depois do fallback, mudar a escala não repete o aviso nem recarrega", async () => {
    failing.add("fantasma");
    await applier.apply(settings({ personagem: "fantasma" }));
    await applier.apply(settings({ personagem: "fantasma", escala: 2 }));
    expect(log.loaded).toEqual(["fantasma", "claude"]);
    expect(log.notices).toHaveLength(1);
    expect(log.shown).toHaveLength(2);
  });

  it("nem o Claude abre: avisa para reinstalar e mantém o que estava na tela", async () => {
    failing.add("claude");
    await applier.apply(settings());
    expect(log.shown).toEqual([]);
    expect(log.notices).toEqual([{ message: SKIN_MISSING_MESSAGE, error: true }]);
  });

  it("falha ao trocar de personagem mantém o anterior e tenta de novo na próxima mudança", async () => {
    await applier.apply(settings());
    failing.add("claude");
    failing.add("pikachu");
    await applier.apply(settings({ personagem: "pikachu" }));
    expect(log.shown.map((shown) => shown.nome)).toEqual(["claude"]);
    failing.clear();
    await applier.apply(settings({ personagem: "pikachu", escala: 2 }));
    expect(log.shown.map((shown) => shown.nome)).toEqual(["claude", "pikachu"]);
  });

  it("falha ao redimensionar a janela avisa o que fazer", async () => {
    resizeFails = true;
    await applier.apply(settings());
    expect(log.notices).toEqual([{ message: RESIZE_FAILED_MESSAGE, error: true }]);
  });

  it("aplica em ordem mesmo sem esperar: a última configuração vence", async () => {
    void applier.apply(settings({ personagem: "pikachu" }));
    void applier.apply(settings({ personagem: "agumon" }));
    await applier.apply(settings({ personagem: "claude" }));
    expect(log.shown.map((shown) => shown.nome)).toEqual(["pikachu", "agumon", "claude"]);
  });
});

describe("canto novo depois de soltar o arrasto (settings-changed do Rust)", () => {
  it("grudar num canto de cima muda o lado do balão e dos ajudantes sem recarregar nem redimensionar a janela", async () => {
    await applier.apply(settings({ canto: "inferior-direito" }));
    await applier.apply(settings({ canto: "superior-esquerdo" }));
    expect(log.loaded).toEqual(["claude"]);
    expect(log.alignments).toEqual([
      { vertical: "bottom", horizontal: "right" },
      { vertical: "top", horizontal: "left" },
    ]);
    expect(log.shown).toHaveLength(2);
    expect(log.shown[1]?.layout.body).toEqual([0, 0]); // ajudantes foram para a direita, corpo encostado à esquerda
    expect(log.sizes).toHaveLength(1); // mesmo tamanho: a janela não mexe
  });

  it("soltar longe dos cantos (canto null) equivale ao inferior direito: sem refazer nada se já estava lá", async () => {
    await applier.apply(settings({ canto: "inferior-direito" }));
    await applier.apply(settings({ canto: null }));
    expect(log.shown).toHaveLength(1);
  });

  it("do canto superior para a posição livre volta ao layout inferior direito", async () => {
    await applier.apply(settings({ canto: "superior-esquerdo" }));
    await applier.apply(settings({ canto: null }));
    expect(log.alignments[1]).toEqual({ vertical: "bottom", horizontal: "right" });
    expect(log.shown).toHaveLength(2);
  });

  it("repetir o mesmo canto não faz nada", async () => {
    await applier.apply(settings({ canto: "superior-direito" }));
    await applier.apply(settings({ canto: "superior-direito", minutosParaDormir: 10 }));
    expect(log.shown).toHaveLength(1);
  });

  it("falha ao redimensionar: a próxima configuração tenta de novo", async () => {
    resizeFails = true;
    await applier.apply(settings());
    resizeFails = false;
    await applier.apply(settings({ naoPerturbe: true }));
    expect(log.sizes).toHaveLength(2);
  });
});

describe("shortReason", () => {
  it("fica com a primeira frase, sem controle e sem ponto final", () => {
    expect(shortReason(new Error("skin.json > fps: esperava um número entre 1 e 60. Mais detalhes aqui."))).toBe(
      "skin.json > fps: esperava um número entre 1 e 60",
    );
    expect(shortReason("Nome\nfora\u0007 da lista.")).toBe("Nome fora da lista");
  });

  it("corta em 80 caracteres", () => {
    const reason = shortReason(new Error("x".repeat(200)));
    expect(reason).toHaveLength(80);
    expect(reason.endsWith("…")).toBe(true);
  });

  it("erro sem texto não deixa parênteses vazios", () => {
    expect(shortReason(42)).toBe("");
    expect(skinFallbackMessage("x", shortReason(undefined))).toBe("Não consegui abrir o personagem x. Voltei para o Claude.");
  });
});
