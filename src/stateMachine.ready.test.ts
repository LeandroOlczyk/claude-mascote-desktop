// Quem está chamando (o nome do projeto e quantas conversas esperam) e a tarefa longa que ficou pronta.

import { beforeEach, describe, expect, it } from "vitest";
import { type ClaudeEvent, type Output, PetMachine } from "./stateMachine";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

let clock: number;
let machine: PetMachine;

const pass = (ms: number): Output | null => {
  clock += ms;
  return machine.tick();
};

function handle(event: string, sessionId = "a", extra: Partial<ClaudeEvent> = {}): Output | null {
  const base = { toolName: null, detail: null, notificationType: null, receivedAt: clock };
  return machine.handle({ ...base, event, sessionId, project: `app-${sessionId}`, ...extra });
}

const ask = (sessionId = "a", extra: Partial<ClaudeEvent> = {}) => handle("PermissionRequest", sessionId, { toolName: "Bash", ...extra });
const idleReminder = (sessionId = "a") => handle("Notification", sessionId, { notificationType: "idle_prompt" });

/** Um pedido do usuário que leva `ms`. */
function work(ms: number, sessionId = "a"): Output | null {
  handle("UserPromptSubmit", sessionId);
  clock += ms;
  return handle("Stop", sessionId);
}

beforeEach(() => {
  clock = 1_000_000;
  machine = new PetMachine({}, () => clock);
});

describe("o nome do projeto no pedido", () => {
  it("diz de quem é o pedido, e só o pedido diz", () => {
    expect(handle("PreToolUse", "a", { toolName: "Bash" })?.title).toBeUndefined();
    expect(ask()).toMatchObject({ title: "app-a", message: "Preciso da sua aprovação para rodar um comando" });
    expect(handle("PostToolUse")?.title).toBeUndefined();
  });

  it("sem projeto conhecido fica só a frase", () => {
    expect(ask("a", { project: null })?.title).toBeUndefined();
  });

  it("vale a pasta em que a conversa começou, mesmo depois de meia hora parada", () => {
    handle("SessionStart", "a", { project: "loja" });
    handle("PreToolUse", "a", { toolName: "Bash", project: "src" });
    expect(ask("a", { project: "src" })?.title).toBe("loja");
    expect(machine.waitingProject()).toBe("loja");
    pass(45 * MINUTE);
    handle("UserPromptSubmit", "a", { project: "src" });
    expect(ask("a", { project: "src" })?.title).toBe("loja");
  });

  it("a conversa que acabou pode recomeçar em outra pasta", () => {
    handle("SessionStart", "a", { project: "loja" });
    handle("SessionEnd", "a", { project: "loja" });
    handle("SessionStart", "a", { project: "blog" });
    expect(ask("a", { project: "blog" })?.title).toBe("blog");
  });

  it("um lembrete de um pedido que o mascote não viu também diz o projeto", () => {
    handle("UserPromptSubmit");
    expect(handle("Notification", "a", { notificationType: "permission_prompt", project: "src" })?.title).toBe("app-a");
  });
});

describe("quantas conversas esperam", () => {
  it("uma só não mostra a contagem; mais de uma, sim, e a conta acompanha", () => {
    expect(ask("a")?.note).toBeUndefined();
    expect(ask("b")).toMatchObject({ title: "app-b", note: "E mais 1 conversa esperando" });
    expect(ask("c")).toMatchObject({ title: "app-c", note: "E mais 2 conversas esperando" });
    expect(handle("PostToolUse", "a")).toMatchObject({ title: "app-c", note: "E mais 1 conversa esperando", intro: null });
    expect(handle("PostToolUse", "c")).toMatchObject({ state: "lampada", title: "app-b" });
    expect(machine.current().note).toBeUndefined();
  });

  it("o clique resolve uma conversa por vez, e as já vistas não contam", () => {
    for (const id of ["a", "b", "c"]) ask(id);
    expect(machine.acknowledge()).toMatchObject({ title: "app-b", note: "E mais 1 conversa esperando" });
    const last = machine.acknowledge();
    expect(last).toMatchObject({ title: "app-a" });
    expect(last?.note).toBeUndefined();
    expect(machine.acknowledge()).toEqual({ state: "ocioso", anim: "ocioso", intro: null, message: null });
  });

  it("os pedidos dos ajudantes contam como a conversa deles, e um clique vê todos", () => {
    ask("a");
    ask("a", { agentId: "x" });
    ask("a", { agentId: "y" });
    expect(machine.current().note).toBeUndefined();
    ask("b", { agentId: "z" });
    expect(machine.current()).toMatchObject({ title: "app-b", note: "E mais 1 conversa esperando" });
    expect(machine.acknowledge()).toMatchObject({ state: "lampada", title: "app-a" });
    expect(machine.acknowledge()?.state).not.toBe("lampada");
  });
});

describe("a tarefa longa que acabou", () => {
  it("abaixo de 5 minutos nada muda", () => {
    const end = work(5 * MINUTE - 1);
    expect(end).toMatchObject({ state: "comemorando", message: "Pronto!" });
    expect(end?.title).toBeUndefined();
    pass(3 * SECOND);
    expect(machine.hasFlag()).toBe(false);
    expect(machine.collectReady()).toBeNull();
  });

  it("de 5 minutos em diante diz o projeto e a duração, e a bandeirinha sobe depois do confete", () => {
    expect(work(12 * MINUTE)).toMatchObject({ anim: "feliz", title: "app-a", message: "Terminei! Levou 12 min" });
    expect(machine.hasFlag()).toBe(false);
    expect(pass(3 * SECOND)).toMatchObject({ state: "ocioso", title: "app-a", message: "Terminei! Levou 12 min" });
    expect(machine.hasFlag()).toBe(true);
    expect(pass(6 * SECOND)).toEqual({ state: "ocioso", anim: "ocioso", intro: null, message: null });
    expect(machine.hasFlag()).toBe(true);
  });

  it("a bandeirinha sobrevive ao sono e ao esquecimento da conversa; o clique acorda, diz o que foi e a leva embora", () => {
    work(65 * MINUTE);
    pass(3 * 60 * MINUTE);
    expect(machine.current().state).toBe("dormindo");
    expect(machine.hasFlag()).toBe(true);
    expect(machine.collectReady()).toMatchObject({
      state: "ocioso",
      intro: "espreguicar",
      title: "app-a",
      message: "Terminei! Levou 1 h 05 min",
    });
    expect(machine.hasFlag()).toBe(false);
    expect(machine.tick()).toBeNull();
    expect(machine.poke()).toMatchObject({ title: "app-a", message: "Terminei! Levou 1 h 05 min" });
  });

  it("com várias prontas, uma por clique, da mais recente para a mais antiga", () => {
    work(10 * MINUTE, "a");
    expect(work(20 * MINUTE, "b")).toMatchObject({ title: "app-b", note: "E mais 1 tarefa pronta" });
    work(30 * MINUTE, "c");
    pass(10 * SECOND);
    expect(machine.collectReady()).toMatchObject({ title: "app-c", note: "E mais 2 tarefas prontas", intro: null });
    expect(machine.collectReady()).toMatchObject({ title: "app-b", note: "E mais 1 tarefa pronta" });
    expect(machine.hasFlag()).toBe(true);
    expect(machine.collectReady()?.note).toBeUndefined();
    expect(machine.hasFlag()).toBe(false);
  });

  it("o trabalho de outra conversa não a tira da tela nem a repete no balão", () => {
    work(10 * MINUTE, "a");
    pass(10 * SECOND);
    handle("UserPromptSubmit", "b");
    expect(machine.hasFlag()).toBe(true);
    expect(handle("Stop", "b")).toMatchObject({ message: "Pronto!" });
    expect(pass(3 * SECOND)).toMatchObject({ state: "ocioso", message: null });
    expect(machine.hasFlag()).toBe(true);
  });

  it.each<[string, () => unknown]>([
    ["um pedido novo do usuário", () => handle("UserPromptSubmit")],
    ["o Claude voltar a trabalhar", () => handle("PreToolUse", "a", { toolName: "Bash" })],
    ["um pedido de aprovação", () => ask()],
    ["um pedido de um ajudante", () => ask("a", { agentId: "x" })],
    ["uma pergunta", () => handle("Notification", "a", { notificationType: "elicitation_dialog" })],
    ["uma interrupção", () => handle("Interrupt")],
    ["o fim da conversa", () => handle("SessionEnd")],
    ["perder a ligação", () => machine.setConnection("Estou desligado")],
  ])("%s a leva embora", (_name, act) => {
    work(10 * MINUTE);
    pass(10 * SECOND);
    act();
    expect(machine.hasFlag()).toBe(false);
    expect(machine.collectReady()).toBeNull();
  });

  it("um evento atrasado do turno que acabou não a derruba", () => {
    work(10 * MINUTE);
    clock += SECOND;
    handle("PostToolUse");
    pass(3 * SECOND);
    expect(machine.hasFlag()).toBe(true);
  });

  it("o lembrete de que o Claude espera a resposta não acende a lâmpada, com a bandeirinha à mostra ou já vista", () => {
    work(10 * MINUTE);
    pass(MINUTE);
    expect(idleReminder()).toBeNull();
    machine.collectReady();
    expect(idleReminder()).toBeNull();
    expect(machine.current().state).toBe("ocioso");
    work(MINUTE);
    pass(MINUTE);
    expect(idleReminder()).toMatchObject({ state: "lampada", title: "app-a" });
  });

  it("a lâmpada de outra conversa fala mais alto, e a bandeirinha continua", () => {
    work(10 * MINUTE, "a");
    pass(10 * SECOND);
    expect(ask("b")).toMatchObject({ state: "lampada", title: "app-b" });
    expect(machine.hasFlag()).toBe(true);
    machine.acknowledge();
    expect(machine.collectReady()).toMatchObject({ title: "app-a" });
  });
});

describe("a tarefa que continua sem um pedido novo", () => {
  it("soma o que o Claude trabalhou, sem o tempo parado", () => {
    work(4 * MINUTE);
    clock += 30 * SECOND;
    handle("PreToolUse", "a", { toolName: "Bash" });
    clock += 2 * MINUTE;
    expect(handle("Stop")).toMatchObject({ anim: "feliz", message: "Terminei! Levou 6 min" });
  });

  it("depois de vista, só conta o que vier a mais", () => {
    work(12 * MINUTE);
    pass(10 * SECOND);
    machine.collectReady();
    handle("PreToolUse", "a", { toolName: "Bash" });
    clock += 10 * SECOND;
    expect(handle("Stop")).toMatchObject({ message: "Pronto!" });
    expect(pass(3 * SECOND)).toMatchObject({ message: null });
    expect(machine.hasFlag()).toBe(false);
  });

  it("com ajudantes ainda trabalhando ela não acabou, e a espera por eles conta", () => {
    handle("UserPromptSubmit");
    handle("SubagentStart", "a", { agentId: "x" });
    clock += 6 * MINUTE;
    expect(handle("Stop")).toMatchObject({ message: "Pronto!" });
    pass(4 * SECOND);
    expect(machine.hasFlag()).toBe(false);
    clock += 5 * MINUTE;
    handle("SubagentStop", "a", { agentId: "x" });
    handle("PreToolUse", "a", { toolName: "Bash" });
    clock += MINUTE;
    expect(handle("Stop")).toMatchObject({ message: "Terminei! Levou 12 min" });
  });

  it("um comando longo ou uma aprovação que demorou mais de meia hora não zera a conta", () => {
    handle("UserPromptSubmit");
    clock += 10 * MINUTE;
    ask();
    pass(31 * MINUTE);
    handle("PostToolUse");
    clock += 4 * MINUTE;
    expect(handle("Stop")).toMatchObject({ message: "Terminei! Levou 45 min" });
  });

  it("a conta guardada não passa para um pedido novo, nem sobrevive ao fim da conversa ou à perda da ligação", () => {
    const abandon = () => {
      handle("UserPromptSubmit");
      clock += 10 * MINUTE;
      ask();
      pass(31 * MINUTE);
    };
    abandon();
    expect(work(MINUTE)).toMatchObject({ message: "Pronto!" });
    for (const reset of [() => handle("SessionEnd"), () => (machine.setConnection("Estou desligado"), machine.setConnection(null))]) {
      abandon();
      reset();
      clock += 10 * SECOND;
      handle("PreToolUse", "a", { toolName: "Bash" });
      expect(handle("Stop")).toMatchObject({ message: "Pronto!" });
    }
  });

  it.each(["Interrupt", "StopFailure"])("%s zera a conta", (event) => {
    handle("UserPromptSubmit");
    clock += 4 * MINUTE;
    handle(event);
    clock += 10 * SECOND;
    handle("PreToolUse", "a", { toolName: "Bash" });
    clock += 2 * MINUTE;
    expect(handle("Stop")).toMatchObject({ message: "Pronto!" });
  });
});
