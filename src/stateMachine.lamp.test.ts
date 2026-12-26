// Pedidos de ajudantes em ordens difíceis: ferramentas em paralelo, hooks fora de ordem e lembretes sem dono.

import { beforeEach, describe, expect, it } from "vitest";
import { type ClaudeEvent, type Output, PetMachine } from "./stateMachine";

const MINUTE = 60_000;

let clock: number;
let machine: PetMachine;

function handle(event: string, agentId: string | null = null, extra: Partial<ClaudeEvent> = {}): Output | null {
  const base = { sessionId: "s1", toolName: null, detail: null, notificationType: null, receivedAt: clock };
  return machine.handle({ ...base, event, agentId, ...extra });
}

const notify = (notificationType: string): Output | null => handle("Notification", null, { notificationType });
const state = (): string => machine.current().state;
const bash = { toolName: "Bash" };

beforeEach(() => {
  clock = 1_000_000;
  machine = new PetMachine({}, () => clock);
  handle("UserPromptSubmit");
  handle("PreToolUse", null, { toolName: "Agent" });
  handle("SubagentStart", "a");
});

describe("o pedido continua aceso enquanto não é respondido", () => {
  it("o PreToolUse da própria ferramenta, atrasado, não o apaga", () => {
    handle("PermissionRequest", "a", bash);
    clock += 200;
    handle("PreToolUse", "a", bash);
    expect(state()).toBe("lampada");
    handle("PostToolUse", "a", bash);
    expect(state()).toBe("trabalhando");
  });

  it("outra ferramenta que ele usava em paralelo também não", () => {
    handle("PermissionRequest", "a", bash);
    handle("PostToolUse", "a", { toolName: "Read" });
    handle("PostToolUseFailure", "a", { toolName: "Grep" });
    expect(state()).toBe("lampada");
    clock += 10_000; // negado: ele segue com outra ferramenta
    handle("PreToolUse", "a", { toolName: "Read" });
    expect(state()).toBe("trabalhando");
  });
});

describe("lembrete de um pedido que o mascote não conhece", () => {
  it("o próximo evento de um ajudante o apaga e o Claude volta ao que fazia", () => {
    expect(notify("permission_prompt")).toMatchObject({ state: "lampada", message: "Preciso da sua aprovação" });
    handle("PostToolUse", "a", bash);
    expect(machine.current()).toMatchObject({ state: "trabalhando", anim: "ajudantes" });
  });

  it("com o Claude parado, volta a ocioso", () => {
    handle("Stop");
    clock += 6_000;
    notify("permission_prompt");
    expect(state()).toBe("lampada");
    handle("SubagentStop", "a");
    expect(state()).toBe("ocioso");
  });

  it("um evento do Claude também o apaga", () => {
    notify("permission_prompt");
    handle("PostToolUse");
    expect(state()).toBe("trabalhando");
  });

  it("clicar traz a janela da sessão", () => {
    handle("PreToolUse", null, { toolName: "Agent", project: "meu-app" });
    notify("permission_prompt");
    expect(machine.waitingProject()).toBe("meu-app");
  });

  it("os outros avisos são do Claude: um ajudante não os apaga", () => {
    for (const type of ["idle_prompt", "elicitation_dialog"]) {
      notify(type);
      handle("PreToolUse", "a", bash);
      expect(state(), type).toBe("lampada");
      handle("UserPromptSubmit");
    }
  });
});

it("um pedido de ajudante já visto não engole o aviso de que o Claude terminou e espera", () => {
  handle("PermissionRequest", "a", bash);
  machine.acknowledge();
  handle("Stop");
  clock += MINUTE;
  expect(notify("permission_prompt")).toBeNull();
  expect(notify("idle_prompt")).toMatchObject({ state: "lampada", message: "Estou esperando sua resposta" });
});

it("quem espera uma aprovação não some depois de 10 minutos", () => {
  handle("PermissionRequest", "a", bash);
  clock += 25 * MINUTE;
  expect(state()).toBe("lampada");
  expect(machine.helpers()).toHaveLength(1);
  clock += 6 * MINUTE;
  machine.tick();
  expect(machine.helpers()).toEqual([]);
});

it("o começo que chega depois do fim não deixa um ajudante fantasma; retomar o agente vale", () => {
  handle("PreToolUse", null, { toolName: "Edit" });
  handle("SubagentStop", "b");
  clock += 100;
  handle("SubagentStart", "b");
  expect(machine.helpers()).toHaveLength(1);
  expect(machine.current().anim).toBe("escrevendo");
  handle("SubagentStop", "a");
  handle("SubagentStart", "a");
  expect(machine.helpers()).toHaveLength(1);
});
