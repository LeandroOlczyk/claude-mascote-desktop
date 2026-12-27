import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  isConnectionPayload,
  isDragPayload,
  isHooksReinstalledPayload,
  isMenuActionPayload,
  isPointerPayload,
  parseSettings,
  parseTokenCount,
} from "./contracts";
import { BODY_COLORS } from "./palette";

describe("parseSettings", () => {
  it("aceita o contrato do Rust", () => {
    expect(parseSettings({ ...DEFAULT_SETTINGS, canto: "superior-esquerdo", escala: 4, minutosParaDormir: 30 })).toEqual({
      ...DEFAULT_SETTINGS,
      canto: "superior-esquerdo",
      escala: 4,
      minutosParaDormir: 30,
    });
  });

  it.each(BODY_COLORS)("aceita a cor %s", (cor) => {
    expect(parseSettings({ ...DEFAULT_SETTINGS, cor }).cor).toBe(cor);
  });

  it("canto null (posição livre) vale; ausente também", () => {
    expect(parseSettings({ ...DEFAULT_SETTINGS, canto: null }).canto).toBeNull();
    const { canto: _canto, ...semCanto } = DEFAULT_SETTINGS;
    expect(parseSettings(semCanto).canto).toBeNull();
  });

  it("aniversário: a data ou nada", () => {
    const aniversario = { dia: 29, mes: 2 };
    expect(parseSettings({ ...DEFAULT_SETTINGS, aniversario }).aniversario).toEqual(aniversario);
    expect(parseSettings({ ...DEFAULT_SETTINGS, aniversario: null }).aniversario).toBeNull();
  });

  it.each([
    ["não é objeto", "x", /configurações/],
    ["andamento desconhecido", { ...DEFAULT_SETTINGS, andamento: "barra" }, /andamento/],
    ["andamento ausente", { ...DEFAULT_SETTINGS, andamento: undefined }, /andamento/],
    ["aniversário em texto", { ...DEFAULT_SETTINGS, aniversario: "15/03" }, /aniversario/],
    ["aniversário no mês 13", { ...DEFAULT_SETTINGS, aniversario: { dia: 1, mes: 13 } }, /mes/],
    ["aniversário no dia 0", { ...DEFAULT_SETTINGS, aniversario: { dia: 0, mes: 1 } }, /dia/],
    ["personagem com caminho", { ...DEFAULT_SETTINGS, personagem: "../claude" }, /personagem/],
    ["personagem vazio", { ...DEFAULT_SETTINGS, personagem: "" }, /personagem/],
    ["cor desconhecida", { ...DEFAULT_SETTINGS, cor: "dourado" }, /cor/],
    ["cor ausente", { ...DEFAULT_SETTINGS, cor: undefined }, /cor/],
    ["escala fracionária", { ...DEFAULT_SETTINGS, escala: 2.5 }, /escala/],
    ["escala enorme", { ...DEFAULT_SETTINGS, escala: 50 }, /escala/],
    ["canto desconhecido", { ...DEFAULT_SETTINGS, canto: "centro" }, /canto/],
    ["minutos zero", { ...DEFAULT_SETTINGS, minutosParaDormir: 0 }, /minutosParaDormir/],
    ["minutos acima de 30", { ...DEFAULT_SETTINGS, minutosParaDormir: 31 }, /minutosParaDormir/],
    ["balão em texto", { ...DEFAULT_SETTINGS, balao: "sim" }, /balao/],
    ["não perturbe ausente", { ...DEFAULT_SETTINGS, naoPerturbe: undefined }, /naoPerturbe/],
  ])("rejeita: %s", (_nome, raw, mensagem) => {
    expect(() => parseSettings(raw)).toThrow(mensagem);
  });
});

describe("payloads de eventos", () => {
  it("pointer", () => {
    expect(isPointerPayload({ x: 1.5, y: -2, near: true, pressed: false })).toBe(true);
    expect(isPointerPayload({ x: Number.NaN, y: 0, near: true, pressed: false })).toBe(false);
    expect(isPointerPayload({ x: 1.5, y: -2, near: true })).toBe(false);
    expect(isPointerPayload({ x: 1, y: 2 })).toBe(false);
    expect(isPointerPayload(null)).toBe(false);
  });

  it("drag", () => {
    expect(isDragPayload({ dragging: false })).toBe(true);
    expect(isDragPayload({ dragging: "sim" })).toBe(false);
  });

  it("menu-action só aceita o catálogo", () => {
    expect(isMenuActionPayload({ action: "catalogo" })).toBe(true);
    expect(isMenuActionPayload({ action: "outra" })).toBe(false);
  });

  it("connection: motivo em texto, ou null quando há ligação", () => {
    expect(isConnectionPayload({ message: null })).toBe(true);
    expect(isConnectionPayload({ message: "Desligado" })).toBe(true);
    expect(isConnectionPayload({ message: "" })).toBe(false);
    expect(isConnectionPayload({})).toBe(false);
    expect(isConnectionPayload(null)).toBe(false);
  });

  it("hooks-reinstalled", () => {
    expect(isHooksReinstalledPayload({ ok: true, message: "Pronto" })).toBe(true);
    expect(isHooksReinstalledPayload({ ok: true })).toBe(false);
    expect(isHooksReinstalledPayload({ ok: 1, message: "x" })).toBe(false);
  });
});

describe("contagem de tokens", () => {
  it("aceita um número ou null, e nada mais", () => {
    expect(parseTokenCount(null)).toBeNull();
    expect(parseTokenCount(0)).toBe(0);
    expect(parseTokenCount(85_300)).toBe(85_300);
    for (const bad of [undefined, "85", -1, Number.NaN, 1.8e19, {}]) expect(() => parseTokenCount(bad)).toThrow(/tokens/);
  });
});
