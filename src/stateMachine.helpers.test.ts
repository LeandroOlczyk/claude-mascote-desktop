// Os ajudantes na máquina de estados: quem aparece, o que o mascote principal mostra e de quem é a lâmpada.

import { beforeEach, describe, expect, it } from "vitest";
import { type ClaudeEvent, type Output, PetMachine } from "./stateMachine";

const MINUTE = 60_000;

let clock: number;
let machine: PetMachine;

function handle(event: string, agentId: string | null = null, extra: Partial<ClaudeEvent> = {}): Output | null {
  return machine.handle({
    sessionId: "s1",
    event,
    toolName: null,
    detail: null,
    notificationType: null,
    receivedAt: clock,
    agentId,
    ...extra,
  });
}

const tool = (name: string, agentId: string | null = null): Output | null => handle("PreToolUse", agentId, { toolName: name });
const ask = (agentId: string | null, extra: Partial<ClaudeEvent> = {}): Output | null =>
  handle("PermissionRequest", agentId, { toolName: "Bash", ...extra });
const reminder = (agentId: string | null = null): Output | null =>
  handle("Notification", agentId, { notificationType: "permission_prompt" });
const activities = (): string[] => machine.helpers().map(({ activity }) => activity);
const state = (): string => machine.current().state;

beforeEach(() => {
  clock = 1_000_000;
  machine = new PetMachine({}, () => clock);
  handle("UserPromptSubmit");
  tool("Agent");
});

describe("quem aparece", () => {
  it("um ajudante por agente, do começo ao fim de cada um", () => {
    expect(machine.helpers()).toEqual([]);
    handle("SubagentStart", "a");
    handle("SubagentStart", "b");
    expect(activities()).toEqual(["pensando", "pensando"]);
    handle("SubagentStop", "a");
    expect(activities()).toEqual(["pensando"]);
    handle("SubagentStop", "b");
    expect(machine.helpers()).toEqual([]);
  });

  it.each([
    ["Bash", "comando"],
    ["PowerShell", "comando"],
    ["Read", "procurando"],
    ["Grep", "procurando"],
    ["WebFetch", "procurando"],
    ["Edit", "escrevendo"],
    ["mcp__x__y", "escrevendo"],
    ["constructor", "escrevendo"],
  ])("a ferramenta %s vira %s, e o fim dela não muda a atividade", (name, activity) => {
    handle("SubagentStart", "a");
    tool(name, "a");
    expect(activities()).toEqual([activity]);
    handle("PostToolUse", "a");
    expect(activities()).toEqual([activity]);
  });

  it("agentes de sessões diferentes aparecem juntos, mesmo com o mesmo id", () => {
    handle("SubagentStart", "a");
    handle("SubagentStart", "a", { sessionId: "s2" });
    expect(new Set(machine.helpers().map(({ id }) => id)).size).toBe(2);
    handle("SessionEnd", null, { sessionId: "s2" });
    expect(machine.helpers()).toHaveLength(1);
  });

  it("continua trabalhando depois que o Claude termina, e o mascote não dorme", () => {
    handle("SubagentStart", "a");
    handle("Stop");
    expect(state()).toBe("comemorando");
    clock += 3_000;
    tool("Bash", "a");
    expect(machine.current()).toMatchObject({ state: "ocioso", anim: "ocioso" });
    clock += 9 * MINUTE;
    expect(state()).toBe("ocioso");
    expect(activities()).toEqual(["comando"]);
    handle("SubagentStop", "a");
    clock += 5 * MINUTE;
    expect(state()).toBe("dormindo");
  });

  it("sem sinal por 10 minutos ele vai embora, e volta se der sinal", () => {
    handle("SubagentStart", "a");
    clock += 10 * MINUTE;
    expect(machine.helpers()).toEqual([]);
    tool("Read", "a");
    expect(activities()).toEqual(["procurando"]);
  });

  it("interromper leva todos embora; os eventos atrasados não os trazem de volta, um sinal posterior sim", () => {
    handle("SubagentStart", "a");
    handle("SubagentStart", "b");
    handle("Interrupt");
    clock += 1_000;
    handle("PostToolUse", "a");
    expect(machine.helpers()).toEqual([]);
    expect(state()).toBe("ocioso");
    clock += 3_000;
    tool("Bash", "b");
    expect(activities()).toEqual(["comando"]);
  });

  it.each(["SessionEnd", "SessionStart"])("%s leva os ajudantes da sessão embora", (event) => {
    handle("SubagentStart", "a");
    clock += 5_000;
    handle(event);
    tool("Bash", "a");
    expect(machine.helpers()).toEqual([]);
  });

  it("compactar a memória não os leva embora", () => {
    handle("SubagentStart", "a");
    handle("PreCompact", null, { trigger: "auto" });
    tool("Bash", "a");
    expect(machine.current().anim).toBe("organizando");
    clock += 5_000;
    handle("SessionStart");
    expect(activities()).toEqual(["comando"]);
  });

  it("perder a ligação leva os ajudantes embora", () => {
    handle("SubagentStart", "a");
    machine.setConnection("sem ligação");
    expect(machine.helpers()).toEqual([]);
  });
});

describe("agentes internos do Claude Code, que não avisam o começo", () => {
  it("não viram ajudantes nem mudam o que o mascote mostra", () => {
    expect(tool("Read", "x")).toBeNull();
    expect(handle("SubagentStop", "x")).toBeNull();
    expect(machine.current().anim).toBe("ajudantes");
    expect(machine.helpers()).toEqual([]);
  });

  it("depois do fim do turno não o põem para trabalhar nem o acordam", () => {
    handle("Stop");
    clock += 5 * MINUTE;
    expect(state()).toBe("dormindo");
    for (const event of ["PreToolUse", "PostToolUse", "SubagentStop"]) expect(handle(event, "x")).toBeNull();
    expect(state()).toBe("dormindo");
  });

  it("depois do fim da sessão não a recriam", () => {
    handle("SessionEnd");
    clock += 5_000;
    expect(tool("Write", "x")).toBeNull();
    expect(state()).toBe("dormindo");
  });
});

describe("o mascote principal", () => {
  it("só mostra o que ele mesmo faz", () => {
    handle("SubagentStart", "a");
    expect(machine.current().anim).toBe("ajudantes");
    expect(tool("Bash", "a")).toBeNull();
    for (let i = 0; i < 3; i++) expect(handle("PostToolUseFailure", "a")).toBeNull();
    expect(machine.current().anim).toBe("ajudantes");
    tool("Edit");
    expect(handle("SubagentStop", "a")).toBeNull();
    expect(machine.current().anim).toBe("escrevendo");
  });

  it("chama ajudantes até o último terminar", () => {
    handle("SubagentStart", "a");
    handle("SubagentStart", "b");
    handle("SubagentStop", "a");
    expect(machine.current().anim).toBe("ajudantes");
    handle("SubagentStop", "b");
    expect(machine.current().anim).toBe("trabalhando");
  });

  it("um ajudante que trabalha mantém o trabalho do Claude vivo", () => {
    handle("SubagentStart", "a");
    for (let i = 0; i < 4; i++) {
      clock += 9 * MINUTE;
      tool("Bash", "a");
    }
    expect(state()).toBe("trabalhando");
  });

  it("um agente que começa numa sessão desconhecida mostra que o Claude está trabalhando", () => {
    handle("SubagentStart", "a", { sessionId: "nova" });
    handle("SessionEnd");
    expect(machine.current().anim).toBe("ajudantes");
  });
});

describe("de quem é a lâmpada", () => {
  beforeEach(() => {
    handle("SubagentStart", "a");
    handle("SubagentStart", "b");
  });

  it("o pedido do Claude não é apagado pelos ajudantes, que continuam trabalhando", () => {
    ask(null, { toolName: "AskUserQuestion" });
    tool("Bash", "a");
    handle("PostToolUse", "a");
    handle("SubagentStop", "b");
    expect(machine.current()).toMatchObject({ state: "lampada", message: "Tenho uma pergunta para você" });
    expect(activities()).toEqual(["comando"]);
    handle("PostToolUse");
    expect(state()).toBe("trabalhando");
  });

  it.each(["PostToolUse", "PreToolUse", "PostToolUseFailure", "PermissionDenied", "SubagentStop"])(
    "o pedido de um ajudante só se apaga com um evento dele (%s)",
    (event) => {
      expect(ask("a")).toMatchObject({ state: "lampada", intro: "acender", message: "Preciso da sua aprovação para rodar um comando" });
      tool("Bash", "b");
      handle("Stop");
      clock += 5_000;
      expect(state()).toBe("lampada");
      expect(handle(event, "a")).toMatchObject({ state: "ocioso" });
    },
  );

  it.each(["UserPromptSubmit", "Interrupt", "SessionStart"])("%s do usuário também o apaga", (event) => {
    ask("a");
    clock += 5_000;
    handle(event);
    expect(state()).not.toBe("lampada");
  });

  it.each([[null], ["a"]])("o lembrete (agente: %s) não acende outra lâmpada nem troca a frase", (agentId) => {
    ask("a", { toolName: "Edit", detail: "app.ts" });
    clock += 6_000;
    expect(reminder(agentId)).toBeNull();
    expect(machine.current().message).toBe("Preciso da sua aprovação para editar app.ts");
    handle("PostToolUse", "a");
    expect(state()).toBe("trabalhando");
  });

  it("o clique apaga a lâmpada do ajudante, e o lembrete não a reacende", () => {
    ask("a");
    expect(machine.acknowledge()).toMatchObject({ state: "trabalhando" });
    expect(reminder()).toBeNull();
    expect(state()).toBe("trabalhando");
    expect(ask("b")).toMatchObject({ state: "lampada" });
  });

  it("clicar traz a janela da sessão, mesmo com o ajudante trabalhando em outra pasta", () => {
    handle("PreToolUse", null, { toolName: "Agent", project: "meu-app" });
    ask("a", { project: "copia-de-trabalho" });
    expect(machine.waitingProject()).toBe("meu-app");
    handle("PostToolUse", "a", { project: "copia-de-trabalho" });
    ask(null);
    expect(machine.waitingProject()).toBe("meu-app");
  });

  it("um agente desconhecido também pode pedir uma aprovação", () => {
    handle("Stop");
    clock += 5_000;
    expect(ask("x")).toMatchObject({ state: "lampada" });
    handle("PostToolUse", "x");
    expect(state()).toBe("ocioso");
  });

  it("encerrar a sessão apaga o pedido do ajudante e dá tchau", () => {
    ask("a");
    expect(handle("SessionEnd")).toMatchObject({ state: "dormindo", intro: "tchau" });
  });
});
