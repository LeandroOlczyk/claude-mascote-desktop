// Quanto falta na tarefa: quando a barra aparece, de que conversa ela é e quando some.

import { beforeEach, describe, expect, it } from "vitest";
import { type ClaudeEvent, isClaudeEvent, type Output, PetMachine } from "./stateMachine";
import type { StepChange, StepStatus } from "./taskSteps";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

let clock: number;
let machine: PetMachine;

function handle(event: string, sessionId = "a", extra: Partial<ClaudeEvent> = {}): Output | null {
  const base = { toolName: null, detail: null, notificationType: null, receivedAt: clock };
  return machine.handle({ ...base, event, sessionId, project: `app-${sessionId}`, ...extra });
}
const change = (steps: StepChange, sessionId = "a", extra: Partial<ClaudeEvent> = {}) =>
  handle("PreToolUse", sessionId, { toolName: "mcp__ccd_turn__update_plan", steps, ...extra });
const advance = (sessionId = "a") => change({ kind: "advance" }, sessionId);
/** Uma lista de `total` passos com `done` feitos e um em andamento. */
const plan = (done: number, total: number, sessionId = "a") =>
  change({ kind: "list", steps: Array.from({ length: total }, (_u, i): StepStatus => (i < done ? "completed" : i === done ? "in_progress" : "pending")) }, sessionId);
const prompt = (sessionId = "a") => handle("UserPromptSubmit", sessionId);
const edit = (sessionId = "a") => handle("PreToolUse", sessionId, { toolName: "Edit", detail: "a.ts" });
function pass(ms: number): void {
  clock += ms;
  machine.tick();
}
function bar(): string | null {
  const progress = machine.progress();
  return progress && `${progress.done}/${progress.total}`;
}

beforeEach(() => {
  clock = 1_000_000;
  machine = new PetMachine({}, () => clock);
});

describe("durante a tarefa", () => {
  it("aparece com a lista, anda com ela e, no fim, enche e some com a comemoração", () => {
    prompt();
    edit();
    expect(bar()).toBeNull();
    plan(0, 3);
    advance();
    expect(bar()).toBe("1/3");
    advance();
    pass(2 * MINUTE);
    expect(bar()).toBe("2/3");
    expect(handle("Stop")?.state).toBe("comemorando");
    expect(bar()).toBe("3/3");
    pass(2_900);
    expect(bar()).toBe("3/3");
    pass(100);
    expect(bar()).toBeNull();
  });

  it("parando com passos por começar, some sem encher, e não volta com o lembrete", () => {
    prompt();
    plan(1, 5);
    handle("Stop");
    expect(bar()).toBeNull();
    pass(MINUTE);
    handle("Notification", "a", { notificationType: "idle_prompt" });
    expect(bar()).toBeNull();
  });

  it("a tarefa que continua sozinha traz de volta a lista pela metade, mas não a que acabou", () => {
    prompt();
    plan(1, 3);
    handle("Stop");
    pass(10 * SECOND);
    edit();
    expect(bar()).toBe("1/3");
    advance();
    handle("Stop");
    pass(10 * SECOND);
    edit();
    expect(bar()).toBeNull();
  });

  it("esperando o usuário, fica onde estava, também depois do clique na lâmpada", () => {
    prompt();
    plan(1, 3);
    handle("PermissionRequest", "a", { toolName: "Bash" });
    expect(bar()).toBe("1/3");
    machine.acknowledge();
    expect(bar()).toBe("1/3");
    handle("PostToolUse", "a", { toolName: "Bash" });
    expect(bar()).toBe("1/3");
  });

  it("dormindo, não há barra", () => {
    prompt();
    plan(1, 3);
    handle("PermissionRequest");
    machine.acknowledge();
    pass(6 * MINUTE);
    expect(machine.current().state).toBe("dormindo");
    expect(bar()).toBeNull();
  });

  it("com ajudantes ainda trabalhando, a tarefa não acabou", () => {
    prompt();
    plan(1, 2);
    handle("SubagentStart", "a", { agentId: "x" });
    handle("Stop");
    expect(bar()).toBe("1/2");
    pass(MINUTE);
    expect(bar()).toBe("1/2");
    handle("SubagentStop", "a", { agentId: "x" });
    edit();
    handle("Stop");
    expect(bar()).toBe("2/2");
  });

  it("um ajudante que trabalha calado por mais tempo que o de dormir não faz a barra sumir", () => {
    machine.setSleepMinutes(1);
    prompt();
    plan(1, 3);
    handle("SubagentStart", "a", { agentId: "x" });
    handle("Stop");
    pass(3 * MINUTE);
    expect(machine.helpers()).toHaveLength(1);
    expect(bar()).toBe("1/3");
    pass(60 * MINUTE);
    expect(machine.helpers()).toHaveLength(0);
    expect(bar()).toBeNull();
  });

  it.each([
    ["interrupção", () => handle("Interrupt")],
    ["erro do Claude", () => handle("StopFailure")],
    ["fim da conversa", () => handle("SessionEnd")],
    ["desconexão", () => machine.setConnection("sem ligação")],
    ["15 minutos sem notícia", () => pass(15 * MINUTE)],
  ])("some com %s", (_name, end) => {
    prompt();
    plan(1, 3);
    end();
    expect(bar()).toBeNull();
  });

  it("sobrevive à compactação da memória", () => {
    prompt();
    plan(1, 3);
    handle("PreCompact", "a", { trigger: "auto" });
    expect(bar()).toBe("1/3");
    handle("SessionStart");
    expect(bar()).toBe("1/3");
  });
});

describe("de que tarefa", () => {
  it("um pedido novo esconde a lista antiga até o Claude mexer nela", () => {
    prompt();
    plan(1, 4);
    handle("Interrupt");
    prompt();
    edit();
    expect(bar()).toBeNull();
    advance();
    expect(bar()).toBe("2/4");
  });

  it("com duas conversas, mostra a do pedido mais recente, sem alternar", () => {
    prompt("a");
    plan(1, 3, "a");
    clock += SECOND;
    prompt("b");
    expect(bar()).toBe("1/3");
    plan(4, 9, "b");
    for (const session of ["a", "b", "a", "b"]) {
      edit(session);
      expect(bar()).toBe("4/9");
    }
    handle("Interrupt", "b");
    expect(bar()).toBe("1/3");
  });

  it("a que acaba primeiro ainda enche, com a outra trabalhando", () => {
    prompt("a");
    plan(1, 3, "a");
    clock += SECOND;
    prompt("b");
    plan(1, 2, "b");
    handle("Stop", "b");
    expect(bar()).toBe("2/2");
    pass(3 * SECOND);
    expect(bar()).toBe("1/3");
  });

  it("os passos de um ajudante não contam", () => {
    prompt();
    plan(1, 3);
    handle("SubagentStart", "a", { agentId: "x" });
    change({ kind: "list", steps: ["pending", "pending"] }, "a", { agentId: "x" });
    expect(bar()).toBe("1/3");
  });
});

describe("o resto do mascote", () => {
  it("mexer na lista não troca a animação nem a frase", () => {
    prompt();
    edit();
    const before = machine.current();
    clock += SECOND;
    expect(plan(0, 3)).toBeNull();
    expect(advance()).toBeNull();
    expect(machine.current()).toEqual(before);
    expect(machine.detail()?.message).toBe("Editando a.ts, há 1 s");
  });

  it("numa conversa parada ou esperando o usuário, mostra que o Claude voltou a trabalhar", () => {
    expect(plan(0, 3)).toMatchObject({ state: "trabalhando" });
    handle("PermissionRequest");
    expect(advance()).toMatchObject({ state: "trabalhando" });
  });

  it("os detalhes dizem o passo só da conversa que a barra mostra", () => {
    prompt("a");
    plan(1, 3, "a");
    expect(machine.detail()).toMatchObject({ session: "a", progress: { done: 1, total: 3 } });
    clock += SECOND;
    prompt("b");
    plan(0, 2, "b");
    expect(machine.detail()).toMatchObject({ session: "b", progress: { done: 0, total: 2 } });
    edit("a");
    edit("a");
    expect(machine.detail()).toMatchObject({ session: "a", progress: null });
  });
});

it("o evento só vale com uma mudança de passos conhecida", () => {
  const event = { sessionId: "a", event: "PreToolUse", toolName: null, detail: null, notificationType: null, receivedAt: 1 };
  expect(isClaudeEvent(event)).toBe(true);
  expect(isClaudeEvent({ ...event, steps: null })).toBe(true);
  expect(isClaudeEvent({ ...event, steps: { kind: "advance" } })).toBe(true);
  expect(isClaudeEvent({ ...event, steps: { kind: "outro" } })).toBe(false);
});
