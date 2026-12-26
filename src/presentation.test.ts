import { describe, expect, it } from "vitest";
import {
  BubbleThrottle,
  bubbleFor,
  bubbleForClick,
  bubbleForHover,
  canSpeak,
  DEFAULT_PREFS,
  displayAnim,
  enjoysPetting,
  introFor,
  isUrgent,
  OFFLINE_BUBBLE_MS,
  type Surroundings,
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
    for (const state of ["comemorando", "ocioso", "erro", "lampada", "dormindo"] as const) {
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

describe("bubbleFor desconectado", () => {
  it.each([
    ["ligado", ON, true],
    ["balão desligado", NO_BUBBLE, true],
    ["não perturbe", DND, false],
  ])("é um aviso do app: aparece sempre e some sozinho (%s)", (_nome, prefs, announce) => {
    expect(bubbleFor(out({ state: "desconectado", anim: "desconectado", message: "Desligado" }), prefs)).toEqual({
      message: "Desligado",
      sticky: false,
      announce,
      ttlMs: OFFLINE_BUBBLE_MS,
      throttled: false,
    });
  });
});

describe("bubbleForClick", () => {
  it("mostra a frase, sem ficar nem anunciar", () => {
    expect(bubbleForClick({ message: "Pronto!" }, ON)).toEqual({ message: "Pronto!", sticky: false, announce: false, throttled: false });
  });

  it("vale com o balão desligado (o clique é um pedido do usuário)", () => {
    expect(bubbleForClick({ message: "Pronto!" }, NO_BUBBLE).message).toBe("Pronto!");
  });

  it("o não perturbe a cala", () => {
    expect(bubbleForClick({ message: "Pronto!" }, DND)).toEqual(SILENT);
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

describe("bubbleForHover", () => {
  const speech = { message: "Pensando, há 5 s", title: "loja", note: "Conversa: 85 mil tokens" };

  it("fica enquanto o cursor estiver em cima, sem ser anunciado", () => {
    expect(bubbleForHover(speech, ON)).toMatchObject({ ...speech, sticky: true, announce: false, throttled: false });
  });

  it("vale com o balão desligado, e não no não perturbe", () => {
    expect(bubbleForHover(speech, NO_BUBBLE).message).toBe(speech.message);
    expect(bubbleForHover(speech, DND).message).toBeNull();
  });
});

describe("estados que não se distraem", () => {
  it("avisos são urgentes; dormindo ele também não quer carinho", () => {
    const states = ["lampada", "erro", "trabalhando", "pensando", "comemorando", "ocioso", "dormindo", "desconectado"] as const;
    expect(states.filter(isUrgent)).toEqual(["lampada", "erro", "desconectado"]);
    expect(states.filter(enjoysPetting)).toEqual(["trabalhando", "pensando", "comemorando", "ocioso"]);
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
  const asleep = out({ state: "dormindo", anim: "dormindo", message: null });
  const around = (extra: Partial<Surroundings> = {}): Surroundings => ({ gaze: null, dragging: false, scene: null, night: false, ...extra });

  it("olhar só vale em ocioso", () => {
    expect(displayAnim(idle, around({ gaze: "olhar_direita" }))).toBe("olhar_direita");
    expect(displayAnim(out(), around({ gaze: "olhar_direita" }))).toBe("martelando");
    expect(displayAnim(out({ state: "dormindo", anim: "dormindo" }), around({ gaze: "olhar_esquerda" }))).toBe("dormindo");
  });

  it("ocioso sem olhar continua ocioso", () => {
    expect(displayAnim(idle, around())).toBe("ocioso");
  });

  it("desconectado não reage ao cursor nem ao arrasto", () => {
    const offline = out({ state: "desconectado", anim: "desconectado" });
    expect(displayAnim(offline, around({ gaze: "olhar_direita" }))).toBe("desconectado");
    expect(displayAnim(offline, around({ dragging: true }))).toBe("desconectado");
  });

  it("arrastar vence o resto", () => {
    expect(displayAnim(idle, around({ gaze: "olhar_esquerda", dragging: true }))).toBe("pendurado");
    expect(displayAnim(out({ state: "lampada", anim: "alerta" }), around({ dragging: true }))).toBe("pendurado");
  });

  it("a cena vence o olhar, e só parado", () => {
    expect(displayAnim(idle, around({ scene: "cafe", gaze: "olhar_direita" }))).toBe("cafe");
    expect(displayAnim(idle, around({ scene: "lendo", dragging: true }))).toBe("pendurado");
    expect(displayAnim(out(), around({ scene: "lendo" }))).toBe("martelando");
    expect(displayAnim(out({ state: "ocioso", anim: "organizando" }), around({ scene: "lendo" }))).toBe("organizando");
  });

  it("a touca é só para dormir à noite", () => {
    expect(displayAnim(asleep, around({ night: true }))).toBe("dormindo_noite");
    expect(displayAnim(asleep, around())).toBe("dormindo");
    expect(displayAnim(idle, around({ night: true }))).toBe("ocioso");
    expect(displayAnim(asleep, around({ night: true, dragging: true }))).toBe("pendurado");
  });
});
