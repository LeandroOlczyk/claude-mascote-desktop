import { describe, expect, it } from "vitest";
import {
  durationText,
  failureMessage,
  helloMessage,
  notificationMessage,
  permissionMessage,
  readySpeech,
  STUMBLE_MESSAGE,
  toolMessage,
} from "./messages";

const FILE_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit", "Read"];
const OTHER_TOOLS = [
  "Bash",
  "PowerShell",
  "Grep",
  "Glob",
  "LS",
  "WebSearch",
  "WebFetch",
  "Task",
  "Agent",
  "AskUserQuestion",
  "ExitPlanMode",
  "TodoWrite",
  "mcp__servidor__acao",
  "constructor",
];

describe("toolMessage", () => {
  it.each([
    ["Bash", "npm test", "Rodando um comando"],
    ["PowerShell", "Get-Item x", "Rodando um comando"],
    ["Edit", "a.ts", "Editando a.ts"],
    ["NotebookEdit", null, "Editando um arquivo"],
    ["Read", "b.ts", "Lendo b.ts"],
    ["Read", null, "Lendo um arquivo"],
    ["Grep", "foo", "Procurando nos arquivos"],
    ["WebFetch", "http://x", "Pesquisando na internet"],
    ["Agent", "revisar", "Chamando ajudantes"],
    ["AskUserQuestion", null, "Preparando uma pergunta"],
    ["ExitPlanMode", null, "Terminando o plano"],
    ["mcp__servidor__acao", "x", "Trabalhando..."],
    [null, "x", "Trabalhando..."],
  ])("%s %s → %s", (tool, detail, message) => {
    expect(toolMessage(tool, detail)).toBe(message);
  });
});

describe("permissionMessage", () => {
  it.each([
    ["Bash", "rm -rf x", "Preciso da sua aprovação para rodar um comando"],
    ["Write", "a.ts", "Preciso da sua aprovação para editar a.ts"],
    ["Edit", null, "Preciso da sua aprovação para editar um arquivo"],
    ["Read", "b.ts", "Preciso da sua aprovação para ler b.ts"],
    ["WebSearch", "tauri", "Preciso da sua aprovação para acessar a internet"],
    ["AskUserQuestion", null, "Tenho uma pergunta para você"],
    ["ExitPlanMode", null, "Tenho um plano para você aprovar"],
    ["mcp__servidor__acao", "x", "Preciso da sua aprovação para continuar"],
    [null, null, "Preciso da sua aprovação para continuar"],
  ])("%s %s → %s", (tool, detail, message) => {
    expect(permissionMessage(tool, detail)).toBe(message);
  });
});

describe("nada técnico chega ao balão", () => {
  const DETAIL = "rm -rf /segredo";

  it.each([...FILE_TOOLS, ...OTHER_TOOLS])("%s: o nome da ferramenta não aparece", (tool) => {
    const words = [toolMessage(tool, null), permissionMessage(tool, null)].flatMap((message) => message.split(" "));
    expect(words).not.toContain(tool);
  });

  it.each(OTHER_TOOLS)("%s: o detalhe não é um arquivo e não aparece", (tool) => {
    for (const message of [toolMessage(tool, DETAIL), permissionMessage(tool, DETAIL)]) expect(message).not.toContain(DETAIL);
  });

  it("o texto de um erro desconhecido não aparece", () => {
    for (const error of ["API Error: 529 overloaded", "unknown", "toString", null]) {
      expect(failureMessage(error)).toBe("Algo deu errado. Veja a mensagem no Claude");
    }
  });
});

describe("outras frases", () => {
  it("erros conhecidos dizem o que houve", () => {
    expect(failureMessage("rate_limit")).toBe("Cheguei ao limite de uso do Claude");
    expect(failureMessage("authentication_failed")).toBe("Preciso que você entre na sua conta do Claude de novo");
    expect(failureMessage("oauth_org_not_allowed")).toBe("Sua organização não permite usar o Claude com esta conta");
    expect(failureMessage("billing_error")).toBe("Há um problema com a sua conta ou com o pagamento do Claude");
    expect(failureMessage("server_error")).toBe("O Claude está com problemas. Tente de novo daqui a pouco");
  });

  it("notificações: frase por tipo; tipo que não pede atenção é ignorado", () => {
    expect(notificationMessage("elicitation_dialog")).toBe("Tenho uma pergunta para você");
    expect(notificationMessage(null)).toBe("Estou esperando você");
    expect(notificationMessage("auth_success")).toBeUndefined();
  });

  it.each([
    [5 * 60_000, "5 min"],
    [12 * 60_000 + 20_000, "12 min"],
    [59 * 60_000 + 40_000, "1 h"],
    [65 * 60_000, "1 h 05 min"],
    [120 * 60_000, "2 h"],
    [26 * 60 * 60_000 + 30 * 60_000, "26 h 30 min"],
  ])("duração de %d ms → %s", (ms, text) => {
    expect(durationText(ms)).toBe(text);
  });

  it("a tarefa pronta diz o projeto, o tempo e quantas outras há", () => {
    expect(readySpeech("meu-app", 720_000, 0)).toEqual({ title: "meu-app", message: "Terminei! Levou 12 min" });
    expect(readySpeech(null, 720_000, 1)).toEqual({ message: "Terminei! Levou 12 min", note: "E mais 1 tarefa pronta" });
    expect(readySpeech(null, 720_000, 3).note).toBe("E mais 3 tarefas prontas");
  });

  it("saudação com e sem a pasta do projeto", () => {
    expect(helloMessage("meu-app")).toBe("Olá! Vamos trabalhar em meu-app");
    expect(helloMessage(null)).toBe("Olá!");
  });

  it("cabem em 4 linhas do balão mesmo com um nome de arquivo comum", () => {
    const file = "a".repeat(40);
    const errors = ["rate_limit", "authentication_failed", "oauth_org_not_allowed", "billing_error", "server_error", "max_output_tokens", null];
    const all = [
      STUMBLE_MESSAGE,
      ...errors.map(failureMessage),
      ...[...FILE_TOOLS, ...OTHER_TOOLS].flatMap((tool) => [toolMessage(tool, file), permissionMessage(tool, file)]),
    ];
    for (const message of all) expect(message.length, message).toBeLessThanOrEqual(110);
  });
});
