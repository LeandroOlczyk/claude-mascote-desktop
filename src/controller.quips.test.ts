// As frases que o mascote solta: quando aparecem, o que não cobrem e o que as tira do balão.
// O controlador inteiro com o relógio andando, sem DOM nem Tauri.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BubbleOptions } from "./bubble";
import { NOTHING_YET_MESSAGE, PetController } from "./controller";
import { HOVER_DWELL_MS, HOVER_LEAVE_MS } from "./interaction";
import { DEFAULT_PREFS, WORK_BUBBLE_GAP_MS } from "./presentation";
import { CHEER_AFTER_MS, PHRASES, QUIP_MS, Quips } from "./quips";
import { type ClaudeEvent, PetMachine } from "./stateMachine";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

let bubble: { message: string | null; options: BubbleOptions };
let pet: PetController;

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const isCheer = (): boolean => (PHRASES.incentivo as readonly (string | null)[]).includes(bubble.message);
const isComplaint = (): boolean => (PHRASES.reclamacao as readonly (string | null)[]).includes(bubble.message);

function send(event: string, extra: Partial<ClaudeEvent> = {}): void {
  pet.handleEvent({ sessionId: "a", project: "loja", toolName: null, detail: null, notificationType: null, receivedAt: 0, event, ...extra });
}
const edit = (detail = "carrinho.ts") => send("PreToolUse", { toolName: "Edit", detail });
/** O Claude trabalhando sem parar, com uma ferramenta por minuto. */
async function work(minutes: number): Promise<void> {
  for (let i = 0; i < minutes; i++) {
    edit(`arquivo${i}.ts`);
    await pass(MINUTE);
  }
}
const callHelpers = (count: number) => {
  for (let i = 0; i < count; i++) send("SubagentStart", { agentId: `ajudante${i}` });
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 28, 15) });
  bubble = { message: null, options: { sticky: false, announce: false } };
  const now = () => performance.now();
  const date = () => new Date();
  const nothing = () => undefined;
  pet = new PetController(
    new PetMachine({}, now),
    { play: nothing, setLoop: nothing, playIntro: nothing, setCostume: nothing, setHelpers: nothing, setFlag: nothing, setProgress: nothing },
    { show: (message, options) => (bubble = { message, options }) },
    {
      focusWaitingWindow: () => Promise.resolve(true),
      taskTokens: () => Promise.resolve(null),
      conversationTokens: () => Promise.resolve(null),
    },
    { setTimeout: (callback, ms) => setTimeout(callback, ms) as unknown as number, clearTimeout: (handle) => clearTimeout(handle) },
    now,
    date,
    new Quips(date, { load: () => null, save: nothing }),
  );
  pet.start();
  setInterval(() => pet.tick(), SECOND);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("incentivo", () => {
  it("parado e acordado, solta uma frase que some sozinha, sem leitor de tela", async () => {
    await pass(CHEER_AFTER_MS);
    expect(isCheer()).toBe(false);
    await pass(2 * SECOND);
    expect(isCheer()).toBe(true);
    expect(bubble.options).toEqual({ sticky: false, announce: false, ttlMs: QUIP_MS });
  });

  it("cabe antes do sono de quem escolheu 1 minuto, e adormecer não a corta", async () => {
    pet.setSleepMinutes(1);
    pet.moveCursor([70, 100], true, false);
    await pass(HOVER_DWELL_MS + 57 * SECOND);
    pet.moveCursor([300, 100], false, false);
    await pass(HOVER_LEAVE_MS + SECOND);
    expect(isCheer()).toBe(true);
    await pass(3 * SECOND);
    expect(isCheer()).toBe(true);
  });

  it("um evento recomeça a contagem: o olá não é coberto logo em seguida", async () => {
    await pass(CHEER_AFTER_MS - 2 * SECOND);
    send("SessionStart", { detail: "loja" });
    const hello = bubble.message;
    await pass(CHEER_AFTER_MS - SECOND);
    expect(bubble.message).toBe(hello);
    await pass(3 * SECOND);
    expect(isCheer()).toBe(true);
  });

  it("dormindo ou trabalhando, não", async () => {
    send("SessionStart");
    send("SessionEnd");
    await pass(10 * MINUTE);
    expect(isCheer()).toBe(false);
    await work(5);
    expect(isCheer()).toBe(false);
  });

  it("dá lugar ao trabalho que começa e à resposta de um clique", async () => {
    await pass(CHEER_AFTER_MS + SECOND);
    expect(isCheer()).toBe(true);
    pet.click();
    expect(bubble.message).toBe(NOTHING_YET_MESSAGE);
    send("UserPromptSubmit");
    expect(bubble.message).toBe("Lendo seu pedido...");
  });
});

describe("tarefa complexa", () => {
  it("passou de 15 minutos: reclama uma vez, e não na tarefa curta", async () => {
    send("UserPromptSubmit");
    await work(15);
    expect(isComplaint()).toBe(false);
    edit("outro.ts");
    await pass(2 * SECOND);
    expect(isComplaint()).toBe(true);
    const messages = new Set<string | null>();
    await pass(QUIP_MS);
    for (let i = 0; i < 30; i++) {
      await work(1);
      if (isComplaint()) messages.add(bubble.message);
    }
    expect(messages.size).toBe(0);
  });

  it("três ajudantes ao mesmo tempo: reclama; dois, não", async () => {
    send("UserPromptSubmit");
    callHelpers(2);
    await pass(5 * SECOND);
    expect(isComplaint()).toBe(false);
    callHelpers(3);
    await pass(SECOND);
    expect(isComplaint()).toBe(true);
  });

  it.each([
    ["PermissionRequest", /^Preciso da sua aprovação/],
    ["StopFailure", /./],
    ["Stop", /^Pronto!/],
  ])("os balões de trabalho esperam ela ser lida; %s, não", async (event, expected) => {
    send("UserPromptSubmit");
    callHelpers(3);
    await pass(SECOND);
    expect(isComplaint()).toBe(true);
    await pass(QUIP_MS - 2 * SECOND);
    edit("a.ts");
    send("PostToolUse");
    expect(isComplaint()).toBe(true);
    send(event);
    expect(isComplaint()).toBe(false);
    expect(bubble.message).toMatch(expected);
  });

  it("duas ao mesmo tempo: uma reclamação só, que fica até ser lida", async () => {
    for (const sessionId of ["a", "b"]) {
      send("UserPromptSubmit", { sessionId });
      for (const id of [0, 1, 2]) send("SubagentStart", { sessionId, agentId: `${sessionId}${id}` });
    }
    await pass(SECOND);
    const first = bubble.message;
    expect(isComplaint()).toBe(true);
    await pass(QUIP_MS - SECOND);
    expect(bubble.message).toBe(first);
    await pass(5 * MINUTE);
    expect(isComplaint() && bubble.message !== first).toBe(false);
  });

  it("depois do tempo dela, os balões de trabalho voltam", async () => {
    send("UserPromptSubmit");
    callHelpers(3);
    await pass(SECOND + Math.max(QUIP_MS, WORK_BUBBLE_GAP_MS));
    edit("a.ts");
    expect(bubble.message).toBe("Editando a.ts");
  });
});

describe("quando não é hora", () => {
  it("com a lâmpada acesa ou um erro do app na tela, nenhuma frase", async () => {
    send("UserPromptSubmit");
    callHelpers(3);
    send("PermissionRequest", { toolName: "Bash" });
    await pass(MINUTE);
    expect(bubble.message).toBe("Preciso da sua aprovação para rodar um comando");
    send("Interrupt");
    pet.notice("A skin não abriu", { error: true });
    await pass(4 * MINUTE);
    expect(bubble.message).toBe("A skin não abriu");
  });

  it("desconectado, só o aviso", async () => {
    pet.setConnection("Desligado");
    await pass(4 * MINUTE);
    expect(bubble.message).toBe("Desligado");
  });

  it("não cobre os detalhes de quem está com o cursor em cima, e espera ele sair", async () => {
    pet.moveCursor([70, 100], true, false);
    await pass(CHEER_AFTER_MS + 5 * SECOND);
    expect(bubble.message).toMatch(/^Parado há/);
    pet.moveCursor([300, 100], false, false);
    await pass(HOVER_LEAVE_MS + SECOND);
    expect(isCheer()).toBe(true);
  });

  it.each([{ balao: false, naoPerturbe: false }, { balao: true, naoPerturbe: true }])("%j: muda, sem gastar a vez", async (prefs) => {
    pet.setPrefs(prefs);
    await pass(2 * MINUTE);
    expect(bubble.message).toBeNull();
    pet.setPrefs(DEFAULT_PREFS);
    await pass(CHEER_AFTER_MS + 2 * SECOND);
    expect(isCheer()).toBe(true);
  });
});
