import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BubbleOptions } from "./bubble";
import { ANIM_LABELS, CATALOG, CATALOG_STEP_MS } from "./catalog";
import type { Costume } from "./costume";
import { type BubbleView, type PetActions, FOCUS_FAILED_MESSAGE, FOCUS_CLICK_COOLDOWN_MS, NOTHING_YET_MESSAGE, PetController, type PetView, FOCUS_FAILED_NOTE, REPLY_BUBBLE_MS } from "./controller";
import { OFFLINE_BUBBLE_MS, SLEEPING_HINT, WORK_BUBBLE_GAP_MS, WORK_BUBBLE_MS } from "./presentation";
import type { Scheduler } from "./sprite";
import { type AnimName, ANIM_CATALOG, type ClaudeEvent, PetMachine } from "./stateMachine";
import type { Progress } from "./taskSteps";

const SLEEP = 5 * 60_000;

class FakeScheduler implements Scheduler {
  private next = 1;
  private readonly pending = new Map<number, () => void>();

  setTimeout(callback: () => void): number {
    const handle = this.next++;
    this.pending.set(handle, callback);
    return handle;
  }

  clearTimeout(handle: number): void {
    this.pending.delete(handle);
  }

  get count(): number {
    return this.pending.size;
  }

  fire(): void {
    const [handle, callback] = [...this.pending][0] ?? [];
    if (handle === undefined || callback === undefined) throw new Error("Nenhum timer pendente");
    this.pending.delete(handle);
    callback();
  }
}

interface Shown {
  message: string | null;
  options: BubbleOptions;
}

let clock: number;
let calls: string[];
/** O que foi pedido por último: as atividades dos ajudantes e se eles andam. */
let helpers: { activities: string[]; animated: boolean };
/** O último enfeite pedido. */
let costume: Costume | null;
/** O último andamento pedido. */
let progress: Progress | null;
/** O último pedido para a bandeirinha. */
let flag: { up: boolean; animated: boolean };
let bubbles: Shown[];
let scheduler: FakeScheduler;
let focus: ReturnType<typeof vi.fn<(project: string | null) => Promise<boolean>>>;
let machine: PetMachine;
let pet: PetController;

const view: PetView = {
  play: (anim) => calls.push(`play:${anim}`),
  setLoop: (anim) => calls.push(`loop:${anim}`),
  playIntro: (intro, then) => calls.push(`intro:${intro}>${then}`),
  setCostume: (next) => (costume = next),
  setProgress: (next) => (progress = next),
  setFlag: (up, animated) => (flag = { up, animated }),
  setHelpers: (list, animated) => (helpers = { activities: list.map(({ activity }) => activity), animated }),
};
/** Meio da tarde de um dia comum: nem café, nem enfeite. */
const DAYTIME = new Date(2026, 11, 26, 15);
const actions: PetActions = {
  focusWaitingWindow: (project) => focus(project),
  taskTokens: () => Promise.resolve(null),
  conversationTokens: () => Promise.resolve(null),
};
const bubble: BubbleView = { show: (message, options) => bubbles.push({ message, options }) };

/** As frases que ele solta têm os próprios testes. */
const NO_QUIPS = { update: () => null };

const lastBubble = (): Shown | undefined => bubbles[bubbles.length - 1];

function event(name: string, extra: Partial<ClaudeEvent> = {}): ClaudeEvent {
  return { sessionId: "s1", event: name, toolName: null, detail: null, notificationType: null, receivedAt: clock, ...extra };
}

beforeEach(() => {
  clock = 1_000_000;
  calls = [];
  bubbles = [];
  scheduler = new FakeScheduler();
  focus = vi.fn(() => Promise.resolve(true));
  machine = new PetMachine({}, () => clock);
  pet = new PetController(machine, view, bubble, actions, scheduler, () => clock, () => DAYTIME, NO_QUIPS);
  pet.start();
  calls.length = 0;
  bubbles.length = 0;
});

describe("eventos do Claude Code", () => {
  it("toca a animação e mostra o balão", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    expect(calls).toEqual(["play:martelando"]);
    expect(lastBubble()).toEqual({ message: "Rodando um comando", options: expect.objectContaining({ sticky: false, announce: false }) });
  });

  it("intro toca uma vez e depois o loop", () => {
    pet.handleEvent(event("SessionStart", { detail: "app" }));
    expect(calls).toEqual(["intro:acenar>ocioso"]);
  });

  it("mexer na lista de passos muda só o andamento", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    calls.length = 0;
    bubbles.length = 0;
    pet.handleEvent(event("PreToolUse", { toolName: "TodoWrite", steps: { kind: "list", steps: ["completed", "pending"] } }));
    expect(progress).toEqual({ done: 1, total: 2 });
    expect([calls, bubbles]).toEqual([[], []]);
    pet.handleEvent(event("Interrupt"));
    expect(progress).toBeNull();
  });

  it("evento sem mudança não toca nem mexe no balão", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    calls.length = 0;
    bubbles.length = 0;
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    expect(calls).toEqual([]);
    expect(bubbles).toEqual([]);
  });

  it("lâmpada: balão fixo e anunciado", () => {
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", detail: "rm x" }));
    expect(calls).toEqual(["intro:acender>alerta"]);
    expect(lastBubble()?.options).toEqual(expect.objectContaining({ sticky: true, announce: true }));
  });

  it("tick avança os timers da máquina", () => {
    pet.handleEvent(event("Stop"));
    calls.length = 0;
    clock += 3_000;
    pet.tick();
    expect(calls).toEqual(["play:ocioso"]);
  });
});

describe("balão desligado e não perturbe", () => {
  it("balão desligado: a animação continua, sem balão nem anúncio", () => {
    pet.setPrefs({ balao: false, naoPerturbe: false });
    bubbles.length = 0;
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", detail: "rm x" }));
    expect(calls).toEqual(["intro:acender>alerta"]);
    expect(lastBubble()).toEqual({ message: null, options: expect.objectContaining({ sticky: false, announce: false }) });
  });

  it("não perturbe: sem balão e sem intros; a lâmpada continua acendendo", () => {
    pet.setPrefs({ balao: true, naoPerturbe: true });
    bubbles.length = 0;
    pet.handleEvent(event("SessionStart"));
    for (let i = 0; i < 3; i++) pet.handleEvent(event("PostToolUseFailure", { detail: "x" }));
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash" }));
    expect(calls.filter((call) => call.startsWith("intro"))).toEqual([]);
    expect(calls[calls.length - 1]).toBe("play:alerta");
    expect(bubbles.every((shown) => shown.message === null && !shown.options.announce)).toBe(true);
  });

  it("ligar o não perturbe esconde o balão que está na tela", () => {
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash" }));
    bubbles.length = 0;
    pet.setPrefs({ balao: true, naoPerturbe: true });
    expect(lastBubble()?.message).toBeNull();
  });

  it("desligar o não perturbe com a lâmpada acesa traz o balão da lâmpada de volta", () => {
    pet.setPrefs({ balao: true, naoPerturbe: true });
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", detail: "rm x" }));
    bubbles.length = 0;
    pet.setPrefs({ balao: true, naoPerturbe: false });
    expect(lastBubble()).toEqual({
      message: "Preciso da sua aprovação para rodar um comando",
      options: expect.objectContaining({ sticky: true, announce: false }),
    });
  });

  it("avisos do próprio app aparecem mesmo assim", () => {
    pet.setPrefs({ balao: false, naoPerturbe: true });
    pet.notice("Porta 47823 em uso.", { error: true });
    expect(lastBubble()).toEqual({ message: "Porta 47823 em uso.", options: { sticky: true, announce: false } });
    pet.notice("Hooks reinstalados.", { error: false });
    expect(lastBubble()).toEqual({ message: "Hooks reinstalados.", options: { sticky: false, announce: false } });
  });

  it("um aviso cobre o pedido por um tempo, e o pedido volta sem ser lido de novo; um erro fica", () => {
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash" }));
    const request = lastBubble()?.message;
    pet.notice("Anotado!", { error: false });
    clock += REPLY_BUBBLE_MS - 1;
    pet.tick();
    expect(lastBubble()?.message).toBe("Anotado!");
    clock += 1;
    pet.tick();
    expect(lastBubble()).toEqual({ message: request, options: expect.objectContaining({ sticky: true, announce: false }) });
    pet.notice("Porta em uso.", { error: true });
    clock += 2 * REPLY_BUBBLE_MS;
    pet.tick();
    expect(lastBubble()?.message).toBe("Porta em uso.");
  });

  it.each([true, false])("adormecer não apaga um aviso (erro: %s)", (error) => {
    clock += 5 * 60_000 - 2_000;
    pet.tick();
    pet.notice("Um aviso", { error });
    clock += 3_000;
    pet.tick();
    expect(calls.at(-1)).toBe("play:dormindo");
    expect(lastBubble()?.message).toBe("Um aviso");
  });

  it("o fim da comemoração também não apaga um aviso", () => {
    pet.handleEvent(event("Stop"));
    pet.notice("Um aviso", { error: true });
    clock += 60_000;
    pet.tick();
    expect(calls.at(-1)).toMatch(/:ocioso$/);
    expect(lastBubble()?.message).toBe("Um aviso");
  });

  it.each<[string, () => void, () => void]>([
    ["um clique, no não perturbe", () => pet.setPrefs({ balao: true, naoPerturbe: true }), () => pet.click()],
    ["o clique que apaga a lâmpada", () => pet.handleEvent(event("PermissionRequest", { toolName: "Bash" })), () => pet.click()],
    ["a volta da ligação", () => pet.setConnection("Desligado"), () => pet.setConnection(null)],
    ["um evento, com o balão desligado", () => pet.setPrefs({ balao: false, naoPerturbe: false }), () => pet.handleEvent(event("SessionStart"))],
  ])("um erro fica até %s", (_, before, action) => {
    focus.mockResolvedValue(true);
    before();
    pet.notice("Um erro", { error: true });
    clock += 10_000;
    pet.tick();
    expect(lastBubble()?.message).toBe("Um erro");
    action();
    expect(lastBubble()?.message).not.toBe("Um erro");
  });

  it("avisos de erro vão para o leitor de tela fora do não perturbe", () => {
    pet.notice("Não consegui abrir.", { error: true });
    expect(lastBubble()?.options).toEqual({ sticky: true, announce: true });
  });

  it("balão desligado: o clique ainda mostra a última mensagem (pedido do usuário)", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    pet.setPrefs({ balao: false, naoPerturbe: false });
    calls.length = 0;
    bubbles.length = 0;
    pet.click();
    expect(calls).toEqual(["intro:pulo>martelando"]);
    expect(lastBubble()).toEqual({ message: "Rodando um comando", options: expect.objectContaining({ announce: false }) });
  });

  it("não perturbe: o clique pula, mas sem balão", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    pet.setPrefs({ balao: true, naoPerturbe: true });
    calls.length = 0;
    bubbles.length = 0;
    pet.click();
    expect(calls).toEqual(["intro:pulo>martelando"]);
    expect(lastBubble()?.message).toBeNull();
  });

  it("mudar outra configuração (mesmas preferências) não reanuncia a lâmpada", () => {
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash" }));
    bubbles.length = 0;
    pet.setPrefs({ balao: true, naoPerturbe: false });
    pet.setSleepMinutes(10);
    expect(bubbles).toEqual([]);
  });
});

describe("clique", () => {
  it("pula e mostra a última mensagem", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Edit", detail: "src/app.ts" }));
    calls.length = 0;
    pet.click();
    expect(calls).toEqual(["intro:pulo>escrevendo"]);
    expect(lastBubble()?.message).toBe("Editando src/app.ts");
  });

  it("sem nada recebido ainda, explica", () => {
    pet.click();
    expect(calls).toEqual(["intro:pulo>ocioso"]);
    expect(lastBubble()?.message).toBe(NOTHING_YET_MESSAGE);
  });

  it("dormindo o clique não pula: o balão explica que só o duplo clique acorda", () => {
    clock += SLEEP;
    pet.tick();
    calls.length = 0;
    bubbles.length = 0;
    pet.click();
    expect(calls).toEqual([]);
    expect(bubbles.map((shown) => shown.message)).toContain(SLEEPING_HINT);
    expect(lastBubble()).toEqual({ message: SLEEPING_HINT, options: expect.objectContaining({ announce: false, sticky: false }) });
  });

  it("não perturbe: dormindo, o clique não fala nada", () => {
    clock += SLEEP;
    pet.setPrefs({ balao: true, naoPerturbe: true });
    bubbles.length = 0;
    pet.click();
    expect(lastBubble()?.message).toBeNull();
  });

  it("com a lâmpada traz a janela do projeto, apaga a lâmpada e o balão, e não pula", async () => {
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", project: "meu-app" }));
    calls.length = 0;
    bubbles.length = 0;
    pet.click();
    await Promise.resolve();
    expect(focus).toHaveBeenCalledWith("meu-app");
    expect(calls).toEqual(["play:ocioso"]);
    expect(bubbles.map((shown) => shown.message)).toEqual([null]);
  });

  it("lâmpada sem projeto manda null", () => {
    pet.handleEvent(event("PermissionRequest"));
    pet.click();
    expect(focus).toHaveBeenCalledWith(null);
  });

  it("janela não encontrada: a lâmpada se apaga e um aviso passageiro diz o que fazer", async () => {
    focus.mockResolvedValue(false);
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", detail: "rm x" }));
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.message).not.toBeNull());
    expect(lastBubble()).toEqual({
      message: "Preciso da sua aprovação para rodar um comando",
      options: { note: FOCUS_FAILED_NOTE, sticky: false, announce: true, ttlMs: REPLY_BUBBLE_MS },
    });
    expect(machine.current().state).toBe("ocioso");
  });

  it("janela não encontrada com outra sessão esperando: o aviso é o da clicada, e depois volta o pedido da outra", async () => {
    focus.mockResolvedValue(false);
    pet.handleEvent(event("PermissionRequest", { sessionId: "b", toolName: "Edit", detail: "b.ts", project: "loja" }));
    pet.handleEvent(event("PermissionRequest", { sessionId: "a", toolName: "Bash", detail: "rm a", project: "blog" }));
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.options.note).toBe(FOCUS_FAILED_NOTE));
    expect(lastBubble()).toMatchObject({
      message: "Preciso da sua aprovação para rodar um comando",
      options: { title: "blog", sticky: false },
    });
    clock += REPLY_BUBBLE_MS - 1;
    pet.tick();
    expect(lastBubble()?.options.title).toBe("blog");
    clock += 1;
    pet.tick();
    expect(lastBubble()).toMatchObject({
      message: "Preciso da sua aprovação para editar b.ts",
      options: { title: "loja", sticky: true },
    });
    const shown = bubbles.length;
    clock += REPLY_BUBBLE_MS;
    pet.tick();
    expect(bubbles).toHaveLength(shown);
  });

  it("duplo clique na lâmpada chama o Rust uma vez só e não vira pulo", async () => {
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", detail: "rm x" }));
    const before = bubbles.length;
    pet.click();
    clock += 300;
    pet.click();
    await Promise.resolve();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(bubbles.slice(before).some((b) => b.options.note === FOCUS_FAILED_NOTE)).toBe(false);
    expect(calls.some((call) => call.includes("pulo"))).toBe(false);
    clock += FOCUS_CLICK_COOLDOWN_MS;
    pet.click();
    expect(calls[calls.length - 1]).toBe("intro:pulo>ocioso");
  });

  it("um aviso do app que chega depois da resposta ao clique fica no balão", async () => {
    focus.mockResolvedValue(false);
    pet.handleEvent(event("PermissionRequest", { sessionId: "b", toolName: "Edit" }));
    pet.handleEvent(event("PermissionRequest", { sessionId: "a", toolName: "Bash" }));
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.options.note).toBe(FOCUS_FAILED_NOTE));
    pet.notice("Não consegui abrir o personagem", { error: true });
    clock += REPLY_BUBBLE_MS;
    pet.tick();
    expect(lastBubble()?.message).toBe("Não consegui abrir o personagem");
  });

  it("janela não encontrada no Não perturbe: diz só o que fazer, sem repetir o pedido", async () => {
    focus.mockResolvedValue(false);
    pet.setPrefs({ balao: true, naoPerturbe: true });
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", project: "loja" }));
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.message).toBe(FOCUS_FAILED_MESSAGE));
    expect(lastBubble()?.options).toEqual({ sticky: false, announce: false, ttlMs: REPLY_BUBBLE_MS });
  });

  it("falha ao chamar o Rust também avisa", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    focus.mockRejectedValue(new Error("falhou"));
    pet.handleEvent(event("PermissionRequest"));
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.options.note).toBe(FOCUS_FAILED_NOTE));
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("duplo clique", () => {
  it("dormindo: espreguiça e volta a ocioso", () => {
    clock += SLEEP;
    pet.tick();
    calls.length = 0;
    pet.doubleClick();
    expect(calls).toEqual(["intro:espreguicar>ocioso"]);
  });

  it("acordado não faz nada", () => {
    pet.doubleClick();
    expect(calls).toEqual([]);
  });
});

describe("olhar e arrastar", () => {
  it("olha para o lado do cursor só em ocioso, sem cortar a intro", () => {
    pet.setGaze("olhar_direita");
    expect(calls).toEqual(["loop:olhar_direita"]);
    pet.setGaze(null);
    expect(calls).toEqual(["loop:olhar_direita", "loop:ocioso"]);
  });

  it("repetir o mesmo olhar não toca de novo", () => {
    pet.setGaze("olhar_esquerda");
    pet.setGaze("olhar_esquerda");
    expect(calls).toEqual(["loop:olhar_esquerda"]);
  });

  it("trabalhando não olha para o cursor", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    calls.length = 0;
    pet.setGaze("olhar_direita");
    expect(calls).toEqual([]);
  });

  it("um evento em ocioso mantém o olhar", () => {
    pet.setGaze("olhar_direita");
    calls.length = 0;
    pet.handleEvent(event("Interrupt"));
    expect(calls).toEqual(["intro:susto>olhar_direita"]);
  });

  it("pendurado enquanto arrasta e volta depois", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    calls.length = 0;
    pet.setDragging(true);
    pet.setDragging(true);
    pet.setDragging(false);
    expect(calls).toEqual(["play:pendurado", "loop:martelando"]);
  });

  it("evento durante o arrasto não tira o pendurado nem toca intro", () => {
    pet.setDragging(true);
    calls.length = 0;
    pet.handleEvent(event("Interrupt"));
    expect(calls).toEqual(["play:pendurado"]);
  });

  it("olhar durante o arrasto não troca a animação", () => {
    pet.setDragging(true);
    calls.length = 0;
    pet.setGaze("olhar_direita");
    expect(calls).toEqual([]);
  });
});

describe("minutos até dormir", () => {
  it("vale na hora e já mostra o resultado", () => {
    pet.handleEvent(event("SessionStart"));
    calls.length = 0;
    clock += 60_000;
    pet.setSleepMinutes(1);
    expect(calls).toEqual(["play:dormindo"]);
  });
});

describe("ajudantes", () => {
  const start = (agentId: string) => pet.handleEvent(event("SubagentStart", { agentId }));

  it("seguem os agentes, mesmo quando o evento não muda o mascote", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Agent" }));
    start("a");
    expect(helpers).toEqual({ activities: ["pensando"], animated: true });
    calls.length = 0;
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", agentId: "a" }));
    expect(calls).toEqual([]);
    expect(helpers.activities).toEqual(["comando"]);
    pet.handleEvent(event("SubagentStop", { agentId: "a" }));
    expect(helpers.activities).toEqual([]);
  });

  it("quem some sem avisar sai no tick, e perder a ligação leva todos", () => {
    start("a");
    clock += 10 * 60_000;
    pet.tick();
    expect(helpers.activities).toEqual([]);
    start("b");
    pet.setConnection("Estou desligado");
    expect(helpers.activities).toEqual([]);
  });

  it("no Não perturbe não andam nem acenam", () => {
    pet.setPrefs({ balao: true, naoPerturbe: true });
    start("a");
    expect(helpers).toEqual({ activities: ["pensando"], animated: false });
  });

  it("na demonstração aparecem três na etapa deles, ou os de verdade se houver", () => {
    const goToHelpers = () => {
      pet.startCatalog();
      for (let i = 0; i < ANIM_CATALOG.indexOf("ajudantes"); i++) scheduler.fire();
    };
    goToHelpers();
    expect(helpers).toEqual({ activities: ["escrevendo", "procurando", "comando"], animated: false });
    scheduler.fire();
    expect(helpers).toEqual({ activities: [], animated: true });
    start("a");
    goToHelpers();
    expect(helpers.activities).toEqual(["pensando"]);
  });

  it("um clique na etapa deles leva a demonstração embora", () => {
    pet.startCatalog();
    for (let i = 0; i < ANIM_CATALOG.indexOf("ajudantes"); i++) scheduler.fire();
    pet.click();
    expect(helpers.activities).toEqual([]);
  });
});

describe("quem chama e quantas conversas esperam", () => {
  const ask = (sessionId: string) => pet.handleEvent(event("PermissionRequest", { sessionId, toolName: "Bash", project: `app-${sessionId}` }));

  it("o balão da lâmpada leva o projeto e a contagem, e cada clique traz a janela de uma conversa", () => {
    ask("a");
    ask("b");
    expect(lastBubble()?.options).toMatchObject({ title: "app-b", note: "E mais 1 conversa esperando", sticky: true });
    pet.click();
    expect(focus).toHaveBeenLastCalledWith("app-b");
    expect(lastBubble()?.options).toMatchObject({ title: "app-a", sticky: true });
    expect(lastBubble()?.options.note).toBeUndefined();
    clock += FOCUS_CLICK_COOLDOWN_MS;
    pet.click();
    expect(focus).toHaveBeenLastCalledWith("app-a");
    expect(lastBubble()?.message).toBeNull();
  });

  it("se não achar a janela, o aviso diz de que projeto ela é", async () => {
    focus.mockResolvedValue(false);
    ask("a");
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.options.note).toBe(FOCUS_FAILED_NOTE));
    expect(lastBubble()?.options).toMatchObject({ title: "app-a", sticky: false });
  });
});

describe("tarefa longa pronta", () => {
  const READY = { message: "Terminei! Levou 12 min", options: expect.objectContaining({ title: "meu-app", sticky: false }) };

  /** Uma tarefa de 12 minutos que acabou há `ms`. */
  function finish(ms: number): void {
    pet.handleEvent(event("UserPromptSubmit", { project: "meu-app" }));
    clock += 12 * 60_000;
    pet.handleEvent(event("Stop", { project: "meu-app" }));
    clock += ms;
    pet.tick();
  }

  it("o balão diz o que acabou, e a bandeirinha sobe depois do confete e fica", () => {
    finish(0);
    expect(calls.at(-1)).toBe("play:feliz");
    expect(lastBubble()).toEqual(READY);
    expect(flag.up).toBe(false);
    clock += 3_000;
    pet.tick();
    expect(lastBubble()).toEqual(READY);
    expect(flag).toEqual({ up: true, animated: true });
    clock += 6_000;
    pet.tick();
    expect(lastBubble()?.message).toBeNull();
    expect(flag.up).toBe(true);
  });

  it("o clique repete o balão, traz a janela e a leva embora, sem pulo; o clique seguinte não faz nada", async () => {
    finish(60_000);
    calls.length = 0;
    pet.click();
    clock += 300;
    pet.click();
    await Promise.resolve();
    expect(lastBubble()).toEqual(READY);
    expect(focus).toHaveBeenCalledExactlyOnceWith("meu-app");
    expect(flag.up).toBe(false);
    expect(calls).toEqual(["play:ocioso"]);
  });

  it("dormindo, o clique o acorda, e o duplo clique não apaga o balão", () => {
    finish(60 * 60_000);
    calls.length = 0;
    pet.click();
    pet.doubleClick();
    expect(calls).toEqual(["intro:espreguicar>ocioso"]);
    expect(lastBubble()).toEqual(READY);
  });

  it("com a lâmpada acesa, o primeiro clique é dela", () => {
    finish(60_000);
    pet.handleEvent(event("PermissionRequest", { sessionId: "b", toolName: "Bash", project: "loja" }));
    pet.click();
    expect(focus).toHaveBeenLastCalledWith("loja");
    expect(flag.up).toBe(true);
    clock += FOCUS_CLICK_COOLDOWN_MS;
    pet.click();
    expect(focus).toHaveBeenLastCalledWith("meu-app");
    expect(flag.up).toBe(false);
  });

  it("janela não encontrada: o balão continua, com o que fazer embaixo", async () => {
    focus.mockResolvedValue(false);
    finish(60_000);
    pet.click();
    await vi.waitFor(() => expect(lastBubble()?.options.note).toBe(FOCUS_FAILED_NOTE));
    expect(lastBubble()).toEqual(READY);
  });

  it("um pedido que chega antes da resposta do Windows não é coberto pelo aviso da janela", async () => {
    focus.mockResolvedValue(false);
    finish(60_000);
    pet.click();
    pet.handleEvent(event("PermissionRequest", { sessionId: "b", toolName: "Bash", project: "loja" }));
    await new Promise((resolve) => setTimeout(resolve));
    expect(lastBubble()?.options).toMatchObject({ title: "loja", sticky: true });
  });

  it("outra conversa trabalhando não apaga a resposta ao clique antes da hora", () => {
    finish(60_000);
    const work = (toolName: string) => pet.handleEvent(event("PreToolUse", { sessionId: "b", toolName }));
    work("Bash");
    clock += 2_000;
    pet.click();
    work("Read");
    expect(lastBubble()).toEqual(READY);
    clock += REPLY_BUBBLE_MS;
    pet.tick();
    work("Edit");
    expect(lastBubble()?.message).toBeNull();
  });

  it("no Não perturbe ela aparece já erguida, sem balão, e o clique a leva embora calado", async () => {
    pet.setPrefs({ balao: true, naoPerturbe: true });
    bubbles.length = 0;
    finish(3_000);
    expect(flag).toEqual({ up: true, animated: false });
    pet.click();
    await Promise.resolve();
    expect(flag.up).toBe(false);
    expect(bubbles.every(({ message }) => message === null)).toBe(true);
  });

  it("com o balão desligado, o clique ainda diz o que acabou", () => {
    pet.setPrefs({ balao: false, naoPerturbe: false });
    finish(3_000);
    expect(lastBubble()?.message).toBeNull();
    pet.click();
    expect(lastBubble()).toEqual(READY);
  });

  it("a demonstração interrompida não deixa o nome da animação no balão, mesmo depois de um clique", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash" }));
    pet.click();
    pet.startCatalog();
    expect(lastBubble()?.message).toBe(ANIM_LABELS.ocioso);
    pet.handleEvent(event("PreToolUse", { toolName: "Read" }));
    expect(lastBubble()?.message).toBeNull();
  });

  it("aparece no confete da demonstração e some na etapa seguinte", () => {
    pet.startCatalog();
    for (let i = 0; i < ANIM_CATALOG.indexOf("feliz"); i++) scheduler.fire();
    expect(flag).toEqual({ up: true, animated: true });
    scheduler.fire();
    expect(flag.up).toBe(false);
  });
});

describe("Ver todas as animações", () => {
  const played = (): string[] => calls.filter((call) => call.startsWith("play:"));

  it("toca cada animação do catálogo e mostra cada enfeite, com o nome no balão, e volta ao estado atual", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    calls.length = 0;
    bubbles.length = 0;
    pet.startCatalog();
    for (let i = 1; i < CATALOG.length; i++) scheduler.fire();
    clock += WORK_BUBBLE_GAP_MS;
    expect(played()).toEqual(CATALOG.map(({ anim }) => `play:${anim}`));
    expect(bubbles.map(({ message }) => message)).toEqual(CATALOG.map(({ label }) => label));
    expect(costume).toBe("chapeu");
    scheduler.fire();
    expect(costume).toBeNull();
    expect(calls[calls.length - 1]).toBe("play:martelando");
    expect(lastBubble()?.message).toBe("Rodando um comando");
    expect(scheduler.count).toBe(0);
  });

  it("um evento do Claude Code encerra a demonstração", () => {
    pet.startCatalog();
    scheduler.fire();
    expect(scheduler.count).toBe(1);
    calls.length = 0;
    pet.handleEvent(event("PreToolUse", { toolName: "Read", detail: "a.ts" }));
    expect(calls).toEqual(["play:investigando"]);
    expect(scheduler.count).toBe(0);
  });

  it("evento que não muda nada ainda assim tira o mascote da demonstração", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    pet.startCatalog();
    calls.length = 0;
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    expect(calls).toEqual(["play:martelando"]);
  });

  it("durante a demonstração tick, duplo clique e olhar não interferem", () => {
    pet.startCatalog();
    calls.length = 0;
    clock += CATALOG_STEP_MS * 100;
    pet.tick();
    pet.doubleClick();
    pet.setGaze("olhar_direita");
    expect(calls).toEqual([]);
  });

  it("um clique no corpo encerra a demonstração e volta ao estado atual", () => {
    pet.handleEvent(event("PreToolUse", { toolName: "Bash", detail: "ls" }));
    pet.startCatalog();
    scheduler.fire();
    calls.length = 0;
    clock += WORK_BUBBLE_GAP_MS;
    pet.click();
    expect(calls).toEqual(["play:martelando"]);
    expect(scheduler.count).toBe(0);
    expect(lastBubble()?.message).toBe("Rodando um comando");
  });

  it("funciona com o balão desligado: o nome da animação é o ponto da demonstração", () => {
    pet.setPrefs({ balao: false, naoPerturbe: true });
    bubbles.length = 0;
    pet.startCatalog();
    expect(bubbles[0]?.message).toBe(ANIM_LABELS.ocioso);
  });

  it("iniciar de novo recomeça sem acumular timers", () => {
    pet.startCatalog();
    scheduler.fire();
    pet.startCatalog();
    expect(scheduler.count).toBe(1);
    expect(lastBubble()?.message).toBe(ANIM_LABELS.ocioso);
  });
});

describe("ligação com o Claude Code", () => {
  const REASON = "Estou desligado";
  const NOTICE = { sticky: false, ttlMs: OFFLINE_BUBBLE_MS };

  it("sem ligação mostra o motivo uma vez, lido pelo leitor de tela, e de novo a cada clique, sem pular", () => {
    pet.setConnection(REASON);
    pet.tick();
    expect(calls).toEqual(["play:desconectado"]);
    expect(bubbles).toEqual([{ message: REASON, options: expect.objectContaining({ ...NOTICE, announce: true }) }]);
    pet.click();
    pet.doubleClick();
    expect(calls).toEqual(["play:desconectado"]);
    expect(bubbles).toHaveLength(2);
    expect(lastBubble()).toEqual({ message: REASON, options: expect.objectContaining({ ...NOTICE, announce: false }) });
  });

  it("aparece com o balão desligado e em não perturbe (aí sem leitor de tela)", () => {
    pet.setPrefs({ balao: false, naoPerturbe: true });
    pet.setConnection(REASON);
    expect(lastBubble()).toEqual({ message: REASON, options: expect.objectContaining({ announce: false }) });
    pet.click();
    expect(lastBubble()?.message).toBe(REASON);
  });

  it("não olha o cursor nem muda ao ser arrastado", () => {
    pet.setConnection(REASON);
    calls.length = 0;
    pet.setGaze("olhar_direita");
    pet.setDragging(true);
    pet.setDragging(false);
    expect(calls).toEqual([]);
  });

  it("a volta acena e tira o motivo do balão; o aviso que vem depois fica", () => {
    pet.setConnection(REASON);
    calls.length = 0;
    pet.setConnection(null);
    expect(calls).toEqual(["intro:acenar>ocioso"]);
    expect(lastBubble()?.message).toBeNull();
    pet.notice("Pronto! Reabra o Claude Code.", { error: false });
    pet.tick();
    expect(lastBubble()?.message).toBe("Pronto! Reabra o Claude Code.");
  });

  it("no meio do catálogo, só aparece quando ele termina", () => {
    pet.startCatalog();
    calls.length = 0;
    pet.setConnection(REASON);
    expect(calls).toEqual([]);
    pet.click();
    expect(calls).toEqual(["play:desconectado"]);
    expect(lastBubble()?.message).toBe(REASON);
  });
});

describe("falha ao tocar", () => {
  it("a skin sem a animação não derruba o controlador", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken: PetView = {
      ...view,
      play: (anim: AnimName) => {
        throw new Error(`sem ${anim}`);
      },
    };
    const other = new PetController(machine, broken, bubble, actions, scheduler, () => clock, () => DAYTIME, NO_QUIPS);
    expect(() => other.handleEvent(event("Stop"))).not.toThrow();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("balões de trabalho", () => {
  const work = (detail: string) => pet.handleEvent(event("PreToolUse", { toolName: "Edit", detail }));

  it("somem em 3 s", () => {
    work("a");
    expect(lastBubble()).toEqual({ message: "Editando a", options: expect.objectContaining({ ttlMs: WORK_BUBBLE_MS, sticky: false }) });
    expect(WORK_BUBBLE_MS).toBe(3_000);
  });

  it("aparecem no máximo um a cada 10 s; a animação continua mudando", () => {
    work("a");
    clock += 1_000;
    work("b");
    expect(bubbles.map((shown) => shown.message)).toEqual(["Editando a", null]);
    clock += WORK_BUBBLE_GAP_MS - 1_000;
    work("c");
    expect(lastBubble()?.message).toBe("Editando c");
  });

  it("pensando também é espaçado", () => {
    pet.handleEvent(event("UserPromptSubmit"));
    clock += 2_000;
    pet.handleEvent(event("PreToolUse", { toolName: "Read", detail: "x" }));
    expect(bubbles.map((shown) => shown.message)).toEqual(["Lendo seu pedido...", null]);
  });

  it("lâmpada, erro e comemorando não mudam: aparecem na hora, com o tempo de sempre", () => {
    work("a");
    clock += 1_000;
    pet.handleEvent(event("PermissionRequest", { toolName: "Bash", detail: "rm x" }));
    expect(lastBubble()?.message).toBe("Preciso da sua aprovação para rodar um comando");
    expect(lastBubble()?.options).toMatchObject({ sticky: true, announce: true });
    expect(lastBubble()?.options.ttlMs).toBeUndefined();
    pet.handleEvent(event("StopFailure", { detail: "rate_limit" }));
    expect(lastBubble()?.message).toBe("Cheguei ao limite de uso do Claude");
    expect(lastBubble()?.options.ttlMs).toBeUndefined();
    pet.handleEvent(event("Stop"));
    expect(lastBubble()?.message).toBe("Pronto!");
    expect(lastBubble()?.options.ttlMs).toBeUndefined();
  });

  it("o clique mostra a última mensagem mesmo dentro do intervalo", () => {
    work("a");
    clock += 1_000;
    work("b");
    pet.click();
    expect(lastBubble()?.message).toBe("Editando b");
  });
});
