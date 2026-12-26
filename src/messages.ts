// As frases do balão. O que vem do Claude Code (comandos, nomes internos de ferramentas, buscas, endereços
// e erros em inglês) nunca aparece: o único detalhe mostrado é o nome do arquivo ou da pasta do projeto.

/** O que o balão diz: a frase, com o projeto de quem fala em cima e uma linha pequena embaixo, quando houver. */
export interface Speech {
  message: string | null;
  title?: string;
  note?: string;
}

const aFile = (file: string | null): string => file ?? "um arquivo";

type Phrase = (file: string | null) => string;

const running: Phrase = () => "Rodando um comando";
const editing: Phrase = (file) => `Editando ${aFile(file)}`;
const searching: Phrase = () => "Procurando nos arquivos";
const browsing: Phrase = () => "Pesquisando na internet";
export const HELPERS_MESSAGE = "Chamando ajudantes";
const helping: Phrase = () => HELPERS_MESSAGE;

// Map (e não objeto) porque o nome da ferramenta vem de fora: "constructor" não pode casar.
const TOOL_PHRASES: ReadonlyMap<string, Phrase> = new Map([
  ["Bash", running],
  ["PowerShell", running],
  ["Edit", editing],
  ["Write", editing],
  ["MultiEdit", editing],
  ["NotebookEdit", editing],
  ["Read", (file) => `Lendo ${aFile(file)}`],
  ["Grep", searching],
  ["Glob", searching],
  ["LS", searching],
  ["WebSearch", browsing],
  ["WebFetch", browsing],
  ["Task", helping],
  ["Agent", helping],
  ["AskUserQuestion", () => "Preparando uma pergunta"],
  ["ExitPlanMode", () => "Terminando o plano"],
]);

/** O que o Claude está fazendo. `detail` só aparece nas ferramentas em que ele é o nome de um arquivo. */
export function toolMessage(tool: string | null, detail: string | null): string {
  const phrase = tool === null ? undefined : TOOL_PHRASES.get(tool);
  return phrase === undefined ? "Trabalhando..." : phrase(detail);
}

const approval = (action: string): string => `Preciso da sua aprovação para ${action}`;
const toRun: Phrase = () => approval("rodar um comando");
const toEdit: Phrase = (file) => approval(`editar ${aFile(file)}`);
const toBrowse: Phrase = () => approval("acessar a internet");

const PERMISSION_PHRASES: ReadonlyMap<string, Phrase> = new Map([
  ["Bash", toRun],
  ["PowerShell", toRun],
  ["Edit", toEdit],
  ["Write", toEdit],
  ["MultiEdit", toEdit],
  ["NotebookEdit", toEdit],
  ["Read", (file) => approval(`ler ${aFile(file)}`)],
  ["WebSearch", toBrowse],
  ["WebFetch", toBrowse],
  // Não são permissões de verdade: é assim que o Claude espera a resposta de uma pergunta e o sim a um plano.
  ["AskUserQuestion", () => "Tenho uma pergunta para você"],
  ["ExitPlanMode", () => "Tenho um plano para você aprovar"],
]);

export function permissionMessage(tool: string | null, detail: string | null): string {
  const phrase = tool === null ? undefined : PERMISSION_PHRASES.get(tool);
  return phrase === undefined ? approval("continuar") : phrase(detail);
}

const NOTIFICATIONS: ReadonlyMap<string, string> = new Map([
  ["permission_prompt", "Preciso da sua aprovação"],
  ["idle_prompt", "Estou esperando sua resposta"],
  ["agent_needs_input", "Preciso de uma informação sua"],
  ["elicitation_dialog", "Tenho uma pergunta para você"],
]);

/** undefined quando o tipo não pede atenção (evento ignorado). */
export function notificationMessage(type: string | null): string | undefined {
  return type === null ? "Estou esperando você" : NOTIFICATIONS.get(type);
}

/** Quantas conversas esperam o usuário, além da que está no balão. */
export const othersWaitingMessage = (count: number): string =>
  `E mais ${count} ${count === 1 ? "conversa" : "conversas"} esperando`;

const MINUTE_MS = 60_000;

/** "12 min", "2 h", "1 h 05 min". */
export function durationText(ms: number): string {
  const total = Math.round(ms / MINUTE_MS);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes} min`;
  return minutes === 0 ? `${hours} h` : `${hours} h ${String(minutes).padStart(2, "0")} min`;
}

/** O fim de uma tarefa longa. `others`: quantas outras também estão prontas. */
export function readySpeech(project: string | null, tookMs: number, others: number): Speech {
  return {
    message: `Terminei! Levou ${durationText(tookMs)}`,
    title: project ?? undefined,
    note: others === 0 ? undefined : `E mais ${others} ${others === 1 ? "tarefa pronta" : "tarefas prontas"}`,
  };
}

const PAYMENT_PROBLEM = "Há um problema com a sua conta ou com o pagamento do Claude";

/** Os tipos de erro com que o Claude Code encerra uma resposta. */
const FAILURES: ReadonlyMap<string, string> = new Map([
  ["rate_limit", "Cheguei ao limite de uso do Claude"],
  ["authentication_failed", "Preciso que você entre na sua conta do Claude de novo"],
  ["oauth_org_not_allowed", "Sua organização não permite usar o Claude com esta conta"],
  ["account_on_hold", PAYMENT_PROBLEM],
  ["billing_error", PAYMENT_PROBLEM],
  ["server_error", "O Claude está com problemas. Tente de novo daqui a pouco"],
  ["max_output_tokens", "A resposta ficou grande demais"],
]);

export function failureMessage(error: string | null): string {
  return (error === null ? undefined : FAILURES.get(error)) ?? "Algo deu errado. Veja a mensagem no Claude";
}

export const helloMessage = (folder: string | null): string =>
  folder === null ? "Olá!" : `Olá! Vamos trabalhar em ${folder}`;

export const STUMBLE_MESSAGE = "Ops! Isso não deu certo";
