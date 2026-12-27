// O que o mascote conta a quem para o cursor em cima dele, e os tokens da tarefa pronta.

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

const edit = (sessionId = "a") => handle("PreToolUse", sessionId, { toolName: "Edit", detail: "carrinho.ts" });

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

describe("detalhes", () => {
  it("trabalhando: o projeto, o que faz e há quanto tempo", () => {
    edit();
    pass(2 * MINUTE);
    expect(machine.detail()).toEqual({ title: "app-a", message: "Editando carrinho.ts, há 2 min", session: "a", progress: null });
  });

  it("pensando não repete a frase do pedido", () => {
    handle("UserPromptSubmit");
    pass(20 * SECOND);
    expect(machine.detail()?.message).toBe("Pensando, há 20 s");
  });

  it("com ajudantes, diz quantos", () => {
    handle("PreToolUse", "a", { toolName: "Agent" });
    expect(machine.detail()?.message).toBe("Chamando ajudantes, há 1 s");
    for (const agentId of ["x", "y"]) handle("SubagentStart", "a", { agentId });
    pass(MINUTE);
    expect(machine.detail()?.message).toBe("Trabalhando com 2 ajudantes, há 1 min");
  });

  it("o tropeço não é uma atividade", () => {
    handle("UserPromptSubmit");
    for (let i = 0; i < 3; i++) handle("PostToolUseFailure", "a", { toolName: "Bash" });
    expect(machine.current().message).toBe("Ops! Isso não deu certo");
    expect(machine.detail()?.message).toBe("Trabalhando, há 1 s");
  });

  it("com a lâmpada, o próprio pedido; durante um erro, nada", () => {
    handle("PermissionRequest", "a", { toolName: "Bash" });
    expect(machine.detail()).toEqual({
      title: "app-a",
      message: "Preciso da sua aprovação para rodar um comando",
      note: undefined,
      session: null,
    });
    handle("StopFailure", "a", { detail: "server_error" });
    expect(machine.detail()).toBeNull();
  });

  it("depois do clique na lâmpada, ele espera o usuário", () => {
    handle("PermissionRequest", "a", { toolName: "Bash" });
    machine.acknowledge();
    pass(3 * MINUTE);
    expect(machine.detail()).toMatchObject({ title: "app-a", message: "Esperando você, há 3 min", session: "a" });
  });

  it("parado, dormindo e sem nenhuma conversa", () => {
    expect(machine.detail()).toEqual({ message: "Parado há 1 s", session: null });
    work(10 * SECOND);
    expect(machine.detail()?.message).toBe("Terminei há 1 s");
    pass(4 * MINUTE);
    expect(machine.detail()).toMatchObject({ title: "app-a", message: "Parado há 4 min", session: "a" });
    pass(11 * MINUTE);
    expect(machine.current().state).toBe("dormindo");
    expect(machine.detail()).toEqual({ message: "Dormindo há 10 min", session: null });
  });

  it("a tarefa pronta que o usuário não viu vem antes do descanso", () => {
    work(12 * MINUTE);
    pass(40 * MINUTE);
    expect(machine.detail()).toEqual({ title: "app-a", message: "Terminei há 40 min", session: "a" });
    edit("b");
    expect(machine.detail()).toMatchObject({ title: "app-b", message: "Editando carrinho.ts, há 1 s" });
    handle("SessionEnd", "b");
    machine.collectReady();
    expect(machine.detail()?.message).not.toContain("Terminei");
  });

  it("desconectado, o motivo", () => {
    machine.setConnection("Estou desligado");
    expect(machine.detail()).toMatchObject({ message: "Estou desligado", session: null });
  });

  it("perguntar não muda nada na tela", () => {
    edit();
    machine.detail();
    expect(machine.tick()).toBeNull();
  });
});

describe("tokens da tarefa pronta", () => {
  it("a tarefa nova é entregue uma vez, com o começo dela", () => {
    const start = clock;
    work(12 * MINUTE);
    expect(machine.takeFreshTask()).toMatchObject({ session: "a", startedAt: start, endedAt: clock, tokens: null });
    expect(machine.takeFreshTask()).toBeNull();
    work(MINUTE, "b");
    expect(machine.takeFreshTask()).toBeNull();
  });

  it("a conta entra no balão sem mudar o resto", () => {
    const ready = work(12 * MINUTE);
    const task = machine.takeFreshTask();
    if (task === null) throw new Error("faltou a tarefa");
    expect(machine.setTaskTokens(task, 85_000)).toEqual({ ...ready, note: "Usou 85 mil tokens", intro: null });
    expect(machine.setTaskTokens(task, 85_000)).toBeNull();
    expect(machine.collectReady()).toMatchObject({ message: "Terminei! Levou 12 min", note: "Usou 85 mil tokens" });
  });

  it("chegando tarde, vale só para o clique na bandeirinha; já vista, não muda nada", () => {
    work(12 * MINUTE);
    const task = machine.takeFreshTask();
    if (task === null) throw new Error("faltou a tarefa");
    pass(MINUTE);
    expect(machine.setTaskTokens(task, 85_000)).toBeNull();
    expect(machine.collectReady()?.note).toBe("Usou 85 mil tokens");
    expect(machine.setTaskTokens(task, 90_000)).toBeNull();
  });

  it("a conta de uma tarefa antiga não vai para a nova da mesma conversa", () => {
    work(12 * MINUTE);
    const old = machine.takeFreshTask();
    if (old === null) throw new Error("faltou a tarefa");
    work(6 * MINUTE);
    expect(machine.setTaskTokens(old, 85_000)).toBeNull();
    expect(machine.collectReady()).toMatchObject({ message: "Terminei! Levou 6 min", note: undefined });
  });

  it("os turnos que o Claude abriu sozinho são da mesma tarefa, mesmo com a conversa esquecida no meio", () => {
    const start = clock;
    work(3 * MINUTE);
    pass(40 * MINUTE);
    edit();
    clock += 3 * MINUTE;
    handle("Stop");
    expect(machine.takeFreshTask()).toMatchObject({ startedAt: start, tookMs: 6 * MINUTE });
  });

  it("um pedido novo, uma interrupção ou ter visto a anterior começam outra tarefa", () => {
    work(3 * MINUTE);
    const second = clock;
    work(6 * MINUTE);
    expect(machine.takeFreshTask()?.startedAt).toBe(second);
    machine.collectReady();
    pass(MINUTE);
    const alone = clock;
    edit();
    clock += 6 * MINUTE;
    handle("Stop");
    expect(machine.takeFreshTask()?.startedAt).toBe(alone);
    edit();
    handle("Interrupt");
    pass(MINUTE);
    const after = clock;
    edit();
    clock += 6 * MINUTE;
    handle("Stop");
    expect(machine.takeFreshTask()?.startedAt).toBe(after);
  });
});
