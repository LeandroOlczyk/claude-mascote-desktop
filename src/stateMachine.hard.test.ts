// Que tarefas o mascote dá por complexas: as longas e as que ocupam vários ajudantes ao mesmo tempo.

import { beforeEach, describe, expect, it } from "vitest";
import { type ClaudeEvent, PetMachine } from "./stateMachine";

const MINUTE = 60_000;

let clock: number;
let machine: PetMachine;

function handle(event: string, extra: Partial<ClaudeEvent> = {}): void {
  const base = { sessionId: "a", toolName: null, detail: null, notificationType: null, receivedAt: clock };
  machine.handle({ ...base, event, ...extra });
}
/** O Claude trabalhando, com uma ferramenta por minuto. */
function work(minutes: number, sessionId = "a"): void {
  for (let i = 0; i < minutes; i++) {
    clock += MINUTE;
    handle("PreToolUse", { sessionId, toolName: "Edit" });
  }
}

beforeEach(() => {
  clock = 1_000_000;
  machine = new PetMachine({}, () => clock);
  handle("UserPromptSubmit");
});

describe("tarefa longa", () => {
  it("é complexa depois de 15 minutos, e é a mesma até acabar", () => {
    work(15);
    expect(machine.hardTasks()).toEqual([]);
    work(1);
    const [task] = machine.hardTasks();
    expect(task).toBeDefined();
    work(10);
    expect(machine.hardTasks()).toEqual([task]);
    handle("Stop");
    expect(machine.hardTasks()).toEqual([]);
  });

  it("um pedido novo é outra tarefa, que começa do zero", () => {
    work(20);
    const before = machine.hardTasks();
    handle("UserPromptSubmit");
    expect(machine.hardTasks()).toEqual([]);
    work(16);
    expect(machine.hardTasks()).toHaveLength(1);
    expect(machine.hardTasks()).not.toEqual(before);
  });

  it("continua a mesma quando o Claude para e segue sozinho; o tempo parado não conta", () => {
    work(10);
    handle("Stop");
    clock += 20 * MINUTE;
    work(4);
    expect(machine.hardTasks()).toEqual([]);
    work(4);
    expect(machine.hardTasks()).toHaveLength(1);
  });

  it("cada conversa tem a sua", () => {
    handle("UserPromptSubmit", { sessionId: "b" });
    work(16);
    expect(machine.hardTasks()).toHaveLength(1);
    handle("PreToolUse", { sessionId: "b", toolName: "Edit" });
    expect(machine.hardTasks()).toHaveLength(2);
  });

  it("a que parou de dar sinal não conta", () => {
    work(16);
    clock += 16 * MINUTE;
    expect(machine.hardTasks()).toEqual([]);
  });
});

describe("vários ajudantes", () => {
  const start = (id: string, sessionId = "a") => handle("SubagentStart", { agentId: id, sessionId });

  it("três ao mesmo tempo, na mesma conversa", () => {
    start("1");
    start("2");
    handle("UserPromptSubmit", { sessionId: "b" });
    start("3", "b");
    expect(machine.hardTasks()).toEqual([]);
    start("4");
    expect(machine.hardTasks()).toHaveLength(1);
    handle("SubagentStop", { agentId: "4" });
    expect(machine.hardTasks()).toEqual([]);
  });

  it("um pedido de um deles não é outra tarefa", () => {
    for (const id of ["1", "2", "3"]) start(id);
    handle("PermissionRequest", { agentId: "1", toolName: "Bash" });
    expect(machine.hardTasks()).toHaveLength(1);
  });
});
