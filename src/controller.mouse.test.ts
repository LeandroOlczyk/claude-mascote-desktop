// O cursor em cima do mascote (detalhes e carinho), as cenas de quando ele está parado e os tokens da tarefa:
// o controlador inteiro com o relógio andando, sem DOM nem Tauri.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BubbleOptions } from "./bubble";
import type { Costume } from "./costume";
import { EXAMPLE_MESSAGE, EXAMPLE_PROGRESS, type PetActions, PetController, TASK_COUNT_DELAY_MS, REPLY_BUBBLE_MS } from "./controller";
import { BIRTHDAY_AFTER_MS, SCENE_AFTER_MS, SCENE_MS } from "./idleLife";
import { HOVER_DWELL_MS, HOVER_LEAVE_MS } from "./interaction";
import { DEFAULT_PREFS, SLEEPING_HINT } from "./presentation";
import { type AnimName, type ClaudeEvent, PetMachine } from "./stateMachine";
import type { Progress } from "./taskSteps";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const OVER = [70, 100] as const;

let calls: string[];
let costume: Costume | null;
let bubble: { message: string | null; options: BubbleOptions };
let bubbleCalls: number;
/** O último andamento pedido. */
let progress: Progress | null;
let tokens: { task: number | null; conversation: number | null };
let actions: { [K in keyof PetActions]: ReturnType<typeof vi.fn<PetActions[K]>> };
let pet: PetController;

const loop = (): string | undefined => calls.at(-1);

function send(event: string, extra: Partial<ClaudeEvent> = {}): void {
  const base = { sessionId: "a", project: "loja", toolName: null, detail: null, notificationType: null, receivedAt: 0 };
  pet.handleEvent({ ...base, event, ...extra });
}
const edit = () => send("PreToolUse", { toolName: "Edit", detail: "carrinho.ts" });

/** Passa o tempo, com o tick de segundo em segundo e as respostas do Rust. */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function hover(): Promise<void> {
  pet.moveCursor(OVER, true, false);
  await pass(HOVER_DWELL_MS);
}
async function leave(): Promise<void> {
  pet.moveCursor([300, 100], false, false);
  await pass(HOVER_LEAVE_MS);
}
/** Passadas de um lado para o outro, com o cursor lido a cada 50 ms. */
async function stroke(times: number, isOver = true, pressed = false): Promise<void> {
  for (let i = 0; i < times; i++) {
    for (const step of [0, 1, 2, 3]) {
      pet.moveCursor([i % 2 === 0 ? 40 + step * 15 : 85 - step * 15, 100], isOver, pressed);
      await pass(50);
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 26, 15) });
  calls = [];
  bubble = { message: null, options: { sticky: false, announce: false } };
  bubbleCalls = 0;
  progress = null;
  tokens = { task: 85_000, conversation: 250_000 };
  actions = {
    focusWaitingWindow: vi.fn(() => Promise.resolve(true)),
    taskTokens: vi.fn(() => Promise.resolve(tokens.task)),
    conversationTokens: vi.fn(() => Promise.resolve(tokens.conversation)),
  };
  pet = build();
  pet.start();
  setInterval(() => pet.tick(), SECOND);
});

function build(): PetController {
  const now = () => Date.now();
  const scheduler = {
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms) as unknown as number,
    clearTimeout: (handle: number) => clearTimeout(handle),
  };
  return new PetController(
    new PetMachine({}, now),
    {
      play: (anim: AnimName) => calls.push(anim),
      setLoop: (anim: AnimName) => calls.push(anim),
      playIntro: (intro: AnimName, then: AnimName) => calls.push(`${intro}>${then}`),
      setCostume: (next) => (costume = next),
      setHelpers: () => undefined,
      setFlag: () => undefined,
      setProgress: (next) => (progress = next),
    },
    {
      show: (message, options) => {
        bubble = { message, options };
        bubbleCalls++;
      },
    },
    actions,
    scheduler,
    now,
    () => new Date(),
    { update: () => null },
  );
}

afterEach(() => vi.useRealTimers());

describe("cursor parado em cima dele", () => {
  it("mostra os detalhes, com o tamanho da conversa, e some quando o cursor sai", async () => {
    edit();
    await pass(2 * MINUTE);
    await hover();
    expect(bubble).toEqual({
      message: "Editando carrinho.ts, há 2 min",
      options: expect.objectContaining({ title: "loja", note: "Conversa: 250 mil tokens", sticky: true, announce: false }),
    });
    expect(actions.conversationTokens).toHaveBeenCalledExactlyOnceWith("a");
    await pass(30 * SECOND);
    expect(bubble.message).not.toBeNull();
    await leave();
    expect(bubble.message).toBeNull();
  });

  it("passar por cima sem parar não mostra nada", async () => {
    edit();
    await pass(MINUTE);
    const before = bubbleCalls;
    for (let x = 30; x < 110; x += 8) {
      pet.moveCursor([x, 100], true, false);
      await pass(HOVER_DWELL_MS / 2);
    }
    await leave();
    expect(bubbleCalls).toBe(before);
  });

  it("acompanha o que muda, sem piscar os balões de trabalho", async () => {
    edit();
    await hover();
    send("PreToolUse", { toolName: "Bash" });
    expect(bubble.message).toBe("Rodando um comando, há 1 s");
    await pass(5.6 * SECOND);
    expect(bubble).toMatchObject({ message: "Rodando um comando, há 5 s", options: { note: "Conversa: 250 mil tokens" } });
  });

  it("sem saber o tamanho, fica sem a linha dele", async () => {
    tokens.conversation = null;
    edit();
    await hover();
    expect(bubble.message).toContain("Editando");
    expect(bubble.options.note).toBeUndefined();
  });

  it("uma falha do Rust não atrapalha", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    actions.conversationTokens.mockRejectedValue(new Error("x"));
    edit();
    await hover();
    expect(bubble.message).toContain("Editando");
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("a lâmpada toma o lugar dos detalhes e continua acesa quando o cursor sai", async () => {
    edit();
    await hover();
    send("PermissionRequest", { toolName: "Bash" });
    const request = "Preciso da sua aprovação para rodar um comando";
    expect(bubble).toMatchObject({ message: request, options: { announce: true, sticky: true } });
    await pass(5 * SECOND);
    await leave();
    expect(bubble.message).toBe(request);
    await hover();
    expect(bubble.message).toBe(request);
    await leave();
    expect(bubble).toMatchObject({ message: request, options: { sticky: true, announce: false } });
  });

  it("um erro também", async () => {
    edit();
    await hover();
    send("StopFailure", { detail: "server_error" });
    expect(bubble.message).toBe("O Claude está com problemas. Tente de novo daqui a pouco");
    await pass(SECOND);
    expect(bubble.message).toContain("problemas");
  });

  it("quem para em cima durante um erro vê os detalhes quando ele passa", async () => {
    edit();
    send("StopFailure", { detail: "server_error" });
    await hover();
    expect(bubble.message).toContain("problemas");
    await pass(6 * SECOND);
    expect(bubble.message).toMatch(/^Parado há/);
  });

  it("não cobrem o anúncio de um pedido que chega com o cursor esperando em cima", async () => {
    edit();
    send("StopFailure", { detail: "server_error" });
    await hover();
    send("PermissionRequest", { sessionId: "b", project: "blog", toolName: "Bash" });
    await pass(2 * SECOND);
    expect(bubble.options).toMatchObject({ title: "blog", sticky: true, announce: true });
    await leave();
    send("SessionEnd", { sessionId: "b" });
    await hover();
    pet.setConnection("Sem ligação");
    await pass(2 * SECOND);
    expect(bubble.options.announce).toBe(true);
  });

  it("não tira do balão um erro do próprio app", async () => {
    pet.notice("A skin não abriu", { error: true });
    await hover();
    await pass(2 * SECOND);
    expect(bubble).toMatchObject({ message: "A skin não abriu", options: { sticky: true } });
    await leave();
    expect(bubble.message).toBe("A skin não abriu");
    await hover();
    edit();
    await pass(SECOND);
    expect(bubble.message).toContain("Editando carrinho.ts, há");
  });

  it("com duas conversas se revezando, mede cada uma só uma vez", async () => {
    edit();
    await hover();
    for (let i = 0; i < 4; i++) {
      send("PreToolUse", { sessionId: "b", project: "blog", toolName: "Read", detail: "post.md" });
      await pass(4 * SECOND);
      edit();
      await pass(4 * SECOND);
      expect(bubble.options.note).toBe("Conversa: 250 mil tokens");
    }
    expect(actions.conversationTokens.mock.calls).toEqual([["a"], ["b"]]);
  });

  it("o clique responde no lugar deles, e eles só voltam depois que o cursor sair", async () => {
    edit();
    await hover();
    pet.click();
    expect(bubble.message).toBe("Editando carrinho.ts");
    pet.moveCursor([90, 100], true, false);
    await pass(2 * SECOND);
    expect(bubble.message).toBe("Editando carrinho.ts");
    await leave();
    await hover();
    expect(bubble.message).toContain("Editando carrinho.ts, há");
  });

  it("arrastar os fecha", async () => {
    edit();
    await hover();
    pet.setDragging(true);
    expect(bubble.message).toBeNull();
    await pass(2 * SECOND);
    expect(bubble.message).toBeNull();
  });

  it("vale com o balão desligado; no não perturbe, nem mede a conversa", async () => {
    edit();
    pet.setPrefs({ ...DEFAULT_PREFS, balao: false });
    await hover();
    expect(bubble.message).toContain("Editando carrinho.ts, há");
    pet.setPrefs({ balao: true, naoPerturbe: true });
    expect(bubble.message).toBeNull();
    await leave();
    actions.conversationTokens.mockClear();
    await hover();
    expect(bubble.message).toBeNull();
    expect(actions.conversationTokens).not.toHaveBeenCalled();
  });

  it("mudar as preferências com os detalhes abertos não os deixa presos", async () => {
    edit();
    await hover();
    pet.setPrefs({ balao: false, naoPerturbe: false });
    expect(bubble.message).toBeNull();
  });

  it("no catálogo, o balão é do catálogo", async () => {
    await hover();
    pet.startCatalog();
    expect(bubble.message).toBe("Esperando");
    await leave();
    await hover();
    expect(bubble.message).toBe("Esperando");
  });
});

describe("carinho", () => {
  it("o vai e vem em cima dele solta um coração, e volta ao que fazia", async () => {
    edit();
    await stroke(4);
    expect(calls.filter((call) => call.startsWith("carinho"))).toEqual(["carinho>escrevendo"]);
  });

  it("não repete sem parar", async () => {
    await stroke(12);
    expect(calls.filter((call) => call.startsWith("carinho"))).toHaveLength(1);
    await pass(5 * SECOND);
    await stroke(4);
    expect(calls.filter((call) => call.startsWith("carinho"))).toHaveLength(2);
  });

  it.each<[string, () => void]>([
    ["com a lâmpada", () => send("PermissionRequest", { toolName: "Bash" })],
    ["com um erro", () => send("StopFailure")],
    ["desconectado", () => pet.setConnection("Estou desligado")],
    ["no catálogo", () => pet.startCatalog()],
    ["sendo arrastado", () => pet.setDragging(true)],
  ])("não vale %s", async (_, prepare) => {
    prepare();
    await stroke(6);
    expect(calls.filter((call) => call.startsWith("carinho"))).toEqual([]);
  });

  it("dormindo, sorri sem acordar e volta a dormir", async () => {
    await pass(6 * MINUTE);
    expect(loop()).toBe("dormindo");
    await stroke(4);
    expect(loop()).toBe("carinho_dormindo>dormindo");
    expect(bubble.message).toBeNull();
    await pass(10 * SECOND);
    pet.click();
    expect(bubble.message).toBe(SLEEPING_HINT);
  });

  it("fecha os detalhes, e com o botão apertado não é carinho", async () => {
    edit();
    await stroke(6, true, true);
    expect(calls.some((call) => call.startsWith("carinho"))).toBe(false);
    await hover();
    expect(bubble.message).toContain("há");
    await stroke(6);
    expect(calls.some((call) => call.startsWith("carinho"))).toBe(true);
    expect(bubble.message).toBeNull();
  });

  it("do lado dele não é carinho; no não perturbe, é", async () => {
    await stroke(6, false);
    expect(calls.filter((call) => call.startsWith("carinho"))).toEqual([]);
    pet.setPrefs({ balao: true, naoPerturbe: true });
    await stroke(4);
    expect(calls.filter((call) => call.startsWith("carinho"))).toHaveLength(1);
  });
});

describe("vida própria", () => {
  /** A primeira mania do dia 24, pelo rodízio. */
  const restart = (date: Date) => {
    vi.setSystemTime(date);
    pet = build();
    pet.start();
    calls = [];
  };
  beforeEach(() => restart(new Date(2026, 10, 24, 15)));

  it("parado por um minuto, lê um livro por um tempo; o cursor não o distrai", async () => {
    await pass(SCENE_AFTER_MS + SECOND);
    expect(loop()).toBe("lendo");
    pet.setGaze("olhar_direita");
    expect(loop()).toBe("lendo");
    await pass(SCENE_MS.lendo);
    expect(loop()).toBe("olhar_direita");
  });

  it("qualquer evento encerra a cena, até um que não muda nada", async () => {
    await pass(SCENE_AFTER_MS + SECOND);
    send("EventoDesconhecido");
    expect(loop()).toBe("ocioso");
  });

  it.each<[string, () => void, string]>([
    ["clique", () => pet.click(), "pulo>ocioso"],
    ["arrasto", () => pet.setDragging(true), "pendurado"],
    ["trabalho", edit, "escrevendo"],
  ])("%s encerra a cena", async (_, act, expected) => {
    await pass(SCENE_AFTER_MS + SECOND);
    expect(loop()).toBe("lendo");
    act();
    expect(loop()).toBe(expected);
    await pass(3 * SECOND);
    expect(calls.lastIndexOf("lendo")).toBeLessThan(calls.lastIndexOf(expected));
  });

  it("no não perturbe não há cenas", async () => {
    pet.setPrefs({ balao: true, naoPerturbe: true });
    await pass(4 * MINUTE);
    expect(calls).not.toContain("lendo");
  });

  it("o enfeite troca sozinho quando a hora e o dia viram, sem mexer na animação", async () => {
    restart(new Date(2026, 10, 30, 21, 50));
    expect(costume).toBeNull();
    await pass(6 * MINUTE);
    const before = [...calls];
    await pass(5 * MINUTE);
    expect(costume).toBe("touca");
    await pass(2 * 60 * MINUTE);
    expect(costume).toBe("gorro");
    expect(calls).toEqual(before);
  });

  describe("festas", () => {
    const BIRTHDAY = { dia: 24, mes: 11 };

    it.each([1, 5])("no aniversário, parado há meio minuto: bolo e parabéns, uma vez no dia (dorme em %d min)", async (sleep) => {
      pet.setSleepMinutes(sleep);
      pet.setBirthday(BIRTHDAY);
      await pass(BIRTHDAY_AFTER_MS + SECOND);
      expect(loop()).toBe("aniversario");
      expect(bubble).toEqual({
        message: "Feliz aniversário!",
        options: { sticky: false, announce: false, ttlMs: SCENE_MS.aniversario },
      });
      await pass(SCENE_MS.aniversario);
      expect(loop()).toBe("ocioso");
      edit();
      send("Stop");
      await pass(2 * MINUTE);
      expect(calls.filter((call) => call === "aniversario")).toHaveLength(1);
    });

    it("à meia-noite, mesmo dormindo: fogos com o ano que começa, e volta a dormir", async () => {
      restart(new Date(2026, 11, 31, 23, 50));
      expect(costume).toBe("chapeu");
      await pass(10 * MINUTE - SECOND);
      expect(loop()).toBe("dormindo");
      await pass(SECOND);
      expect(loop()).toBe("meia_noite");
      expect(bubble.message).toBe("Feliz 2027!");
      await pass(SCENE_MS.meia_noite);
      expect(loop()).toBe("dormindo");
      await pass(5 * MINUTE);
      expect(calls.filter((call) => call === "meia_noite")).toHaveLength(1);
    });

    it("à meia-noite, trabalhando, ele espera terminar; com a lâmpada, também", async () => {
      restart(new Date(2026, 11, 31, 23, 59));
      edit();
      await pass(2 * MINUTE);
      send("PermissionRequest", { toolName: "Bash" });
      await pass(2 * MINUTE);
      expect(calls).not.toContain("meia_noite");
      pet.click();
      send("Stop");
      await pass(10 * SECOND);
      expect(calls).toContain("meia_noite");
    });

    it("com o balão desligado, só a cena; no não perturbe, nem ela", async () => {
      pet.setBirthday(BIRTHDAY);
      pet.setPrefs({ balao: true, naoPerturbe: true });
      await pass(3 * MINUTE);
      expect(calls).not.toContain("aniversario");
      pet.setPrefs({ balao: false, naoPerturbe: false });
      await pass(BIRTHDAY_AFTER_MS + SECOND);
      expect(loop()).toBe("aniversario");
      expect(bubble.message).toBeNull();
    });

    it("não cobre um erro do app, e com o cursor em cima toma o lugar dos detalhes", async () => {
      pet.setBirthday(BIRTHDAY);
      pet.notice("Não achei a pasta", { error: true });
      await pass(BIRTHDAY_AFTER_MS + SECOND);
      expect(loop()).toBe("aniversario");
      expect(bubble.message).toBe("Não achei a pasta");

      restart(new Date(2026, 10, 24, 15));
      pet.setBirthday(BIRTHDAY);
      send("SessionStart");
      await pass(5 * SECOND);
      await hover();
      await pass(BIRTHDAY_AFTER_MS + SECOND);
      expect(bubble.message).toBe("Feliz aniversário!");
    });

    it("adormecer no meio não corta o bolo nem os parabéns", async () => {
      pet.setSleepMinutes(1);
      pet.setBirthday(BIRTHDAY);
      await pass(24 * SECOND);
      pet.setDragging(true);
      pet.setDragging(false);
      await pass(37 * SECOND); // dormiu aos 60 s, com o bolo na tela
      expect(loop()).toBe("aniversario");
      expect(bubble.message).toBe("Feliz aniversário!");
      await pass(SCENE_MS.aniversario);
      expect(loop()).toBe("dormindo");
    });

    it("escolher a data de hoje: primeiro a confirmação, inteira, depois o bolo", async () => {
      await pass(BIRTHDAY_AFTER_MS + SECOND);
      // Na ordem em que o Rust manda: o aviso e depois as configurações, que avançam os timers.
      pet.notice("Anotado!", { error: false });
      pet.setBirthday(BIRTHDAY);
      pet.setSleepMinutes(5);
      expect(bubble.message).toBe("Anotado!");
      await pass(REPLY_BUBBLE_MS - SECOND);
      expect(bubble.message).toBe("Anotado!");
      expect(calls).not.toContain("aniversario");
      await pass(2 * SECOND);
      expect(loop()).toBe("aniversario");
      expect(bubble.message).toBe("Feliz aniversário!");
    });

    it("um clique encerra a festa", async () => {
      pet.setBirthday(BIRTHDAY);
      await pass(BIRTHDAY_AFTER_MS + SECOND);
      pet.click();
      expect(loop()).toBe("pulo>ocioso");
      expect(bubble.message).not.toBe("Feliz aniversário!");
    });
  });
});

describe("tokens da tarefa pronta", () => {
  const finish = async (ms = 12 * MINUTE) => {
    send("UserPromptSubmit");
    await pass(ms);
    send("Stop");
  };

  it("entram no balão logo depois, sem mexer na animação", async () => {
    await finish();
    expect(bubble).toMatchObject({ message: "Terminei! Levou 12 min", options: { title: "loja", note: undefined } });
    const before = [...calls];
    await pass(TASK_COUNT_DELAY_MS);
    expect(bubble).toMatchObject({ message: "Terminei! Levou 12 min", options: { note: "Usou 85 mil tokens" } });
    expect(calls).toEqual(before);
    expect(actions.taskTokens).toHaveBeenCalledExactlyOnceWith("a", 12 * MINUTE + TASK_COUNT_DELAY_MS);
  });

  it("uma tarefa curta não é contada", async () => {
    await finish(MINUTE);
    await pass(SECOND);
    expect(actions.taskTokens).not.toHaveBeenCalled();
  });

  it("sem a conta, o balão fica como estava", async () => {
    tokens.task = null;
    await finish();
    const before = bubbleCalls;
    await pass(TASK_COUNT_DELAY_MS);
    expect(bubbleCalls).toBe(before);
  });

  it("não cobrem o pedido que chegou nem a resposta a um clique", async () => {
    await finish();
    send("PermissionRequest", { sessionId: "b", project: "blog", toolName: "Bash" });
    await pass(TASK_COUNT_DELAY_MS);
    expect(bubble.options.title).toBe("blog");
  });

  it("não cobrem um aviso do próprio app", async () => {
    await finish();
    pet.notice("Não achei a pasta das skins", { error: false });
    await pass(TASK_COUNT_DELAY_MS);
    expect(bubble.message).toBe("Não achei a pasta das skins");
  });

  it("com o cursor em cima, os detalhes continuam", async () => {
    send("UserPromptSubmit");
    await pass(12 * MINUTE);
    await hover();
    send("Stop");
    await pass(TASK_COUNT_DELAY_MS);
    expect(bubble).toMatchObject({ message: "Terminei há 1 s", options: { note: "Conversa: 250 mil tokens" } });
  });
});

describe("andamento da tarefa", () => {
  const plan = (done: number, total: number, sessionId = "a") =>
    send("PreToolUse", {
      sessionId,
      toolName: "TodoWrite",
      steps: { kind: "list", steps: Array.from({ length: total }, (_unused, index) => (index < done ? "completed" : "pending")) },
    });

  it("o balão diz o passo, junto do tamanho da conversa", async () => {
    pet.setProgressStyle("blocos");
    edit();
    plan(1, 3);
    expect(progress).toEqual({ done: 1, total: 3 });
    await hover();
    expect(bubble).toMatchObject({ message: "Editando carrinho.ts, há 1 s", options: { note: "Passo 2 de 3 · 250 mil tokens" } });
    plan(2, 4);
    await pass(SECOND);
    expect(bubble.options.note).toBe("Passo 3 de 4 · 250 mil tokens");
  });

  it("em 'Não mostrar', o balão também não diz", async () => {
    pet.setProgressStyle("nenhum");
    edit();
    plan(1, 3);
    await hover();
    expect(bubble.options.note).toBe("Conversa: 250 mil tokens");
  });

  it("some sozinho depois da comemoração", async () => {
    edit();
    plan(3, 3);
    send("Stop");
    expect(progress).toEqual({ done: 3, total: 3 });
    await pass(4 * SECOND);
    expect(progress).toBeNull();
  });

  it("abrir o app não mostra o exemplo; escolher outra versão, sim, por alguns segundos", async () => {
    pet.setProgressStyle("blocos");
    pet.setProgressStyle("blocos");
    expect([progress, bubble.message]).toEqual([null, null]);
    pet.setProgressStyle("contagem");
    expect(progress).toEqual(EXAMPLE_PROGRESS);
    expect(bubble.message).toBe(EXAMPLE_MESSAGE);
    await pass(REPLY_BUBBLE_MS + SECOND);
    expect(progress).toBeNull();
  });

  it("escolher 'Não mostrar' acaba com o exemplo e o aviso dele na hora", () => {
    pet.setProgressStyle("blocos");
    pet.setProgressStyle("contagem");
    pet.setProgressStyle("nenhum");
    expect([progress, bubble.message]).toEqual([null, null]);
  });

  it("escolher 'Não mostrar' devolve o pedido que o exemplo cobriu, e não mexe em outro aviso", () => {
    pet.setProgressStyle("blocos");
    send("PermissionRequest", { toolName: "Bash" });
    pet.setProgressStyle("contagem");
    expect(bubble.message).toBe(EXAMPLE_MESSAGE);
    pet.setProgressStyle("nenhum");
    expect(bubble.message).toBe("Preciso da sua aprovação para rodar um comando");
    pet.setProgressStyle("blocos");
    pet.notice("Anotado!", { error: false });
    pet.setProgressStyle("nenhum");
    expect(bubble.message).toBe("Anotado!");
  });

  it("com uma tarefa em andamento, é ela que mostra a escolha, sem aviso", () => {
    pet.setProgressStyle("blocos");
    edit();
    plan(1, 5);
    const before = bubbleCalls;
    pet.setProgressStyle("porcentagem");
    expect(progress).toEqual({ done: 1, total: 5 });
    expect(bubbleCalls).toBe(before);
  });

  it("uma tarefa que começa toma o lugar do exemplo", () => {
    pet.setProgressStyle("blocos");
    pet.setProgressStyle("contagem");
    edit();
    plan(0, 7);
    expect(progress).toEqual({ done: 0, total: 7 });
  });

  it.each([
    ["um pedido do Claude", () => send("PermissionRequest", { toolName: "Bash" })],
    ["o catálogo de animações", () => pet.startCatalog()],
    ["outro aviso", () => (pet.notice("Anotado!", { error: false }), pet.tick())],
  ])("%s no balão acaba com o exemplo, que ficaria sem explicação", (_name, cover) => {
    pet.setProgressStyle("blocos");
    pet.setProgressStyle("contagem");
    expect(progress).toEqual(EXAMPLE_PROGRESS);
    cover();
    expect(bubble.message).not.toBe(EXAMPLE_MESSAGE);
    expect(progress).toBeNull();
  });

  it("um erro do app não é coberto pelo aviso do exemplo", () => {
    pet.setProgressStyle("blocos");
    pet.notice("Reinstale", { error: true });
    pet.setProgressStyle("contagem");
    expect(bubble.message).toBe("Reinstale");
    expect(progress).toEqual(EXAMPLE_PROGRESS);
  });
});
