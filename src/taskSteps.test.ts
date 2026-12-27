import { beforeEach, describe, expect, it } from "vitest";
import { currentStep, isSameProgress, isStepChange, type StepChange, type StepStatus, TaskSteps } from "./taskSteps";

let steps: TaskSteps;

const LETTERS: Readonly<Record<string, StepStatus>> = { c: "completed", a: "in_progress", p: "pending" };
/** "cap": um feito, um em andamento e um por fazer. */
const list = (letters: string): StepChange => ({ kind: "list", steps: [...letters].map((letter) => LETTERS[letter] ?? "pending") });
const apply = (...changes: StepChange[]): void => changes.forEach((change) => steps.apply("s", change));
const set = (id: string, status: StepStatus): StepChange => ({ kind: "set", id, status });
/** "1/3", com "!" se a tarefa acabou; null sem nada a mostrar. */
function shown(session = "s"): string | null {
  const progress = steps.progress(session);
  return progress && `${progress.done}/${progress.total}${progress.finished ? "!" : ""}`;
}

beforeEach(() => (steps = new TaskSteps()));

describe("a lista do aplicativo", () => {
  it("anda um passo por vez, e o último só acaba com a tarefa", () => {
    apply(list("app"));
    expect(shown()).toBe("0/3");
    apply({ kind: "advance" }, { kind: "advance" });
    expect(shown()).toBe("2/3");
    steps.finish("s");
    expect(shown()).toBe("3/3!");
  });

  it("marca passos fora de ordem, e só um anda por vez", () => {
    apply(list("cccapppp"), { kind: "mark", done: [4], start: 6 });
    expect(shown()).toBe("4/8");
    apply({ kind: "mark", done: [], start: 5 });
    // O 6 voltou a esperar: concluir o atual conta só o 5, e o próximo é o 6.
    apply({ kind: "advance" });
    expect(shown()).toBe("5/8");
    apply({ kind: "mark", done: [6, 7], start: 8 });
    steps.finish("s");
    expect(shown()).toBe("8/8!");
  });

  it("avançar com passos pulados volta ao primeiro por fazer", () => {
    apply(list("pa"), { kind: "advance" });
    expect(shown()).toBe("1/2");
    steps.finish("s");
    expect(shown()).toBe("2/2!");
  });

  it("uma lista nova toma o lugar da antiga, com mais ou menos passos", () => {
    apply(list("cca"), list("ccapp"));
    expect(shown()).toBe("2/5");
    apply(list("app"));
    expect(shown()).toBe("0/3");
  });

  it("posições que não existem não fazem nada", () => {
    apply({ kind: "advance" }, { kind: "mark", done: [1], start: 2 });
    expect(shown()).toBeNull();
    apply(list("ap"), { kind: "mark", done: [0, -1, 9], start: 40 });
    expect(shown()).toBe("0/2");
  });
});

describe("a lista do terminal", () => {
  it("conta os passos criados um a um e os que mudam pelo nome", () => {
    apply({ kind: "add" });
    expect(shown()).toBeNull();
    apply({ kind: "add" }, { kind: "add" });
    expect(shown()).toBe("0/3");
    apply(set("1", "in_progress"), set("1", "completed"), set("2", "in_progress"));
    expect(shown()).toBe("1/3");
    apply(set("3", "deleted"));
    expect(shown()).toBe("1/2");
    apply(set("2", "completed"));
    expect(shown()).toBe("2/2");
  });

  it("um passo reaberto volta a faltar", () => {
    apply({ kind: "add" }, { kind: "add" }, set("1", "completed"), set("1", "in_progress"));
    expect(shown()).toBe("0/2");
  });

  it("um passo que o mascote não viu ser criado não conta", () => {
    apply(set("7", "completed"));
    expect(shown()).toBeNull();
    apply({ kind: "add" }, { kind: "add" }, set("1", "completed"), set("2", "completed"), set("7", "completed"));
    expect(shown()).toBe("2/2");
  });

  const twoDone = [{ kind: "add" }, { kind: "add" }, set("1", "completed"), set("2", "completed")] as const;

  it("um passo criado na mesma tarefa, com todos os outros feitos, só aumenta o total", () => {
    apply(...twoDone, { kind: "add" });
    expect(shown()).toBe("2/3");
  });

  it.each([
    ["depois da tarefa que acabou", () => steps.finish("s")],
    ["num pedido novo", () => steps.pause("s")],
  ])("com todos feitos, criar um passo %s começa outra lista", (_name, end) => {
    apply(...twoDone);
    end();
    apply({ kind: "add" }, { kind: "add" });
    expect(shown()).toBe("0/2");
    // Notícia atrasada da lista antiga: não é de nenhum passo desta.
    apply(set("2", "completed"));
    expect(shown()).toBe("0/2");
    apply(set("3", "completed"));
    expect(shown()).toBe("1/2");
  });

  it("fechar de novo um passo da tarefa que acabou não traz a lista dela de volta", () => {
    apply({ kind: "add" }, { kind: "add" }, set("1", "completed"), set("2", "in_progress"));
    steps.finish("s");
    steps.pause("s");
    apply(set("2", "completed"));
    expect(shown()).toBeNull();
    apply({ kind: "add" }, { kind: "add" });
    expect(shown()).toBe("0/2");
  });

  it("não passa de 99 passos", () => {
    for (let i = 0; i < 120; i++) apply({ kind: "add" });
    expect(shown()).toBe("0/99");
  });
});

describe("de que tarefa é a lista", () => {
  it("um pedido novo a esconde até o Claude mexer nela", () => {
    apply(list("cap"));
    steps.pause("s");
    expect(shown()).toBeNull();
    apply({ kind: "advance" });
    expect(shown()).toBe("2/3");
  });

  it("acabar com passos por começar não enche a barra", () => {
    apply(list("cap"));
    steps.finish("s");
    expect(shown()).toBe("1/3");
  });

  it("acabar um pedido que não mexeu na lista não a conclui", () => {
    apply(list("ca"));
    steps.pause("s");
    steps.finish("s");
    expect(shown()).toBeNull();
    apply({ kind: "mark", done: [], start: 2 });
    expect(shown()).toBe("1/2");
  });

  it("cada conversa tem a sua, e só as mais recentes ficam guardadas", () => {
    apply(list("ap"));
    steps.apply("outra", list("ccap"));
    expect([shown(), shown("outra")]).toEqual(["0/2", "2/4"]);
    steps.drop("s");
    expect([shown(), shown("outra")]).toEqual([null, "2/4"]);
    for (let i = 0; i < 64; i++) steps.apply(`n${i}`, list("ap"));
    expect(shown("outra")).toBeNull();
    steps.clear();
    expect(shown("n63")).toBeNull();
  });
});

describe("o que vem do Rust", () => {
  it.each([
    list("cap"),
    { kind: "list", steps: [] },
    { kind: "advance" },
    { kind: "add" },
    { kind: "mark", done: [1], start: null },
    { kind: "mark", done: [], start: 2 },
    set("1", "deleted"),
  ])("aceita %j", (change) => expect(isStepChange(change)).toBe(true));

  it.each([
    null,
    "advance",
    {},
    { kind: "outro" },
    { kind: "list" },
    { kind: "list", steps: ["quase"] },
    { kind: "mark", done: 1, start: null },
    { kind: "mark", done: [1.5], start: null },
    { kind: "mark", done: [] },
    { kind: "set", id: 1, status: "completed" },
    { kind: "set", id: "1", status: "x" },
  ])("recusa %j", (change) => expect(isStepChange(change)).toBe(false));
});

it("o passo atual nunca passa do total", () => {
  expect([0, 1, 2].map((done) => currentStep({ done, total: 2 }))).toEqual([1, 2, 2]);
  expect(isSameProgress(null, null)).toBe(true);
  expect(isSameProgress(null, { done: 0, total: 2 })).toBe(false);
});
