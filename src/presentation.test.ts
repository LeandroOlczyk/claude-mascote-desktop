import { describe, expect, it } from "vitest";
import {
  BubbleThrottle,
  bubbleFor,
  bubbleForClick,
  canSpeak,
  DEFAULT_PREFS,
  displayAnim,
  introFor,
  WORK_BUBBLE_GAP_MS,
  WORK_BUBBLE_MS,
} from "./presentation";
import type { Output } from "./stateMachine";

const out = (extra: Partial<Output> = {}): Output => ({
  state: "trabalhando",
  anim: "martelando",
  intro: null,
  message: "Rodando ls",
  ...extra,
});

const ON = DEFAULT_PREFS;
const NO_BUBBLE = { balao: false, naoPerturbe: false };
const DND = { balao: true, naoPerturbe: true };
const SILENT = { message: null, sticky: false, announce: false, throttled: false };

describe("bubbleFor", () => {
  it("estado comum: mostra a mensagem, some sozinho e não é anunciado", () => {
    expect(bubbleFor(out(), ON)).toEqual({
      message: "Rodando ls",
      sticky: false,
      announce: false,
      ttlMs: WORK_BUBBLE_MS,
      throttled: true,
    });
  });

  it("lâmpada fica até a próxima mensagem e é anunciada", () => {
    expect(bubbleFor(out({ state: "lampada", anim: "alerta", message: "Preciso de você" }), ON)).toEqual({
      message: "Preciso de você",
      sticky: true,
      announce: true,
      throttled: false,
    });
  });

  it("pensando também é de trabalho; comemorando, ocioso e erro não são limitados", () => {
    expect(bubbleFor(out({ state: "pensando", anim: "pensando" }), ON)).toMatchObject({ ttlMs: WORK_BUBBLE_MS, throttled: true });
    for (const state of ["comemorando", "ocioso", "erro", "lampada", "sonolento"] as const) {
      const plan = bubbleFor(out({ state, anim: "ocioso" }), ON);
      expect(plan.throttled).toBe(false);
      expect(plan.ttlMs).toBeUndefined();
    }
  });

  it("erro é anunciado", () => {
    expect(bubbleFor(out({ state: "erro", anim: "erro", message: "Deu erro" }), ON)).toMatchObject({
      sticky: false,
      announce: true,
    });
  });

  it.each([
    ["balão desligado", NO_BUBBLE],
    ["não perturbe", DND],
  ])("%s: nenhum balão nem anúncio, nem para a lâmpada", (_nome, prefs) => {
    expect(bubbleFor(out(), prefs)).toEqual(SILENT);
    expect(bubbleFor(out({ state: "lampada", anim: "alerta", message: "Preciso de você" }), prefs)).toEqual(SILENT);
    expect(bubbleFor(out({ state: "erro", anim: "erro" }), prefs)).toEqual(SILENT);
  });
});

describe("bubbleForClick", () => {
  it("mostra a frase, sem ficar nem anunciar", () => {
    expect(bubbleForClick("Pronto!", ON)).toEqual({ message: "Pronto!", sticky: false, announce: false, throttled: false });
  });

  it("vale com o balão desligado (o clique é um pedido do usuário)", () => {
    expect(bubbleForClick("Pronto!", NO_BUBBLE).message).toBe("Pronto!");
  });

  it("o não perturbe a cala", () => {
    expect(bubbleForClick("Pronto!", DND)).toEqual(SILENT);
  });
});

describe("BubbleThrottle", () => {
  it("deixa passar o primeiro e bloqueia até completar o intervalo, com o relógio injetado", () => {
    let clock = 5_000;
    const throttle = new BubbleThrottle(() => clock);
    expect(throttle.allow()).toBe(true);
    clock += WORK_BUBBLE_GAP_MS - 1;
    expect(throttle.allow()).toBe(false);
    clock += 1;
    expect(throttle.allow()).toBe(true);
    clock += 1;
    expect(throttle.allow()).toBe(false);
  });

  it("só o balão que passou conta: os bloqueados não adiam o próximo", () => {
    let clock = 0;
    const throttle = new BubbleThrottle(() => clock);
    throttle.allow();
    clock = 9_000;
    throttle.allow();
    clock = WORK_BUBBLE_GAP_MS;
    expect(throttle.allow()).toBe(true);
  });
});

describe("introFor", () => {
  it("não perturbe corta as intros; o balão desligado, não", () => {
    expect(introFor(out({ intro: "acenar" }), ON)).toBe("acenar");
    expect(introFor(out({ intro: "acenar" }), NO_BUBBLE)).toBe("acenar");
    expect(introFor(out({ intro: "acenar" }), DND)).toBeNull();
  });
});

describe("canSpeak", () => {
  it("só com o balão ligado e fora do não perturbe", () => {
    expect(canSpeak(ON)).toBe(true);
    expect(canSpeak(NO_BUBBLE)).toBe(false);
    expect(canSpeak(DND)).toBe(false);
  });
});

describe("displayAnim", () => {
  const idle = out({ state: "ocioso", anim: "ocioso", message: null });

  it("olhar só vale em ocioso", () => {
    expect(displayAnim(idle, "olhar_direita", false)).toBe("olhar_direita");
    expect(displayAnim(out(), "olhar_direita", false)).toBe("martelando");
    expect(displayAnim(out({ state: "sonolento", anim: "sonolento" }), "olhar_esquerda", false)).toBe("sonolento");
  });

  it("ocioso sem olhar continua ocioso", () => {
    expect(displayAnim(idle, null, false)).toBe("ocioso");
  });

  it("arrastar vence tudo", () => {
    expect(displayAnim(idle, "olhar_esquerda", true)).toBe("pendurado");
    expect(displayAnim(out({ state: "lampada", anim: "alerta" }), null, true)).toBe("pendurado");
  });
});
