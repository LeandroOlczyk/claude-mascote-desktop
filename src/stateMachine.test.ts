import { beforeEach, describe, expect, it } from "vitest";
import {
  type AnimName,
  type ClaudeEvent,
  type Output,
  type PetState,
  PetMachine,
  isClaudeEvent,
} from "./stateMachine";

const SLEEP = 5 * 60_000;
const DROWSY = 60_000;

let clock = 0;
let machine: PetMachine;

const advance = (ms: number): void => {
  clock += ms;
};

function ev(event: string, extra: Partial<ClaudeEvent> = {}): ClaudeEvent {
  return {
    sessionId: "s1",
    event,
    toolName: null,
    detail: null,
    notificationType: null,
    receivedAt: clock,
    ...extra,
  };
}

function send(event: string, extra: Partial<ClaudeEvent> = {}): Output {
  const out = machine.handle(ev(event, extra));
  if (out === null) throw new Error(`Evento ${event} foi ignorado`);
  return out;
}

beforeEach(() => {
  clock = 1_000_000;
  machine = new PetMachine({}, () => clock);
});

describe("tabela de eventos", () => {
  type Row = [string, Partial<ClaudeEvent>, PetState, AnimName, AnimName | null, string | null];
  const rows: Row[] = [
    ["SessionStart", { detail: "meu-app" }, "ocioso", "ocioso", "acenar", "Olá! Nova sessão em meu-app"],
    ["SessionStart", {}, "ocioso", "ocioso", "acenar", "Olá!"],
    ["UserPromptSubmit", {}, "pensando", "pensando", null, "Lendo seu pedido..."],
    ["PreToolUse", { toolName: "Bash", detail: "npm test" }, "trabalhando", "martelando", null, "Rodando npm test"],
    ["PreToolUse", { toolName: "Edit", detail: "a.ts" }, "trabalhando", "escrevendo", null, "Editando a.ts"],
    ["PreToolUse", { toolName: "Write", detail: "a.ts" }, "trabalhando", "escrevendo", null, "Editando a.ts"],
    ["PreToolUse", { toolName: "MultiEdit", detail: "a.ts" }, "trabalhando", "escrevendo", null, "Editando a.ts"],
    ["PreToolUse", { toolName: "NotebookEdit", detail: "n" }, "trabalhando", "escrevendo", null, "Editando n"],
    ["PreToolUse", { toolName: "Read", detail: "b.ts" }, "trabalhando", "investigando", null, "Procurando b.ts"],
    ["PreToolUse", { toolName: "Grep", detail: "foo" }, "trabalhando", "investigando", null, "Procurando foo"],
    ["PreToolUse", { toolName: "Glob", detail: "*.ts" }, "trabalhando", "investigando", null, "Procurando *.ts"],
    ["PreToolUse", { toolName: "LS", detail: "src" }, "trabalhando", "investigando", null, "Procurando src"],
    ["PreToolUse", { toolName: "WebSearch", detail: "tauri" }, "trabalhando", "internet", null, "Pesquisando tauri"],
    ["PreToolUse", { toolName: "WebFetch", detail: "http://x" }, "trabalhando", "internet", null, "Pesquisando http://x"],
    ["PreToolUse", { toolName: "Task", detail: "x" }, "trabalhando", "ajudantes", null, "Chamando ajudantes"],
    ["PreToolUse", { toolName: "Agent" }, "trabalhando", "ajudantes", null, "Chamando ajudantes"],
    ["PreToolUse", { toolName: "Foo" }, "trabalhando", "trabalhando", null, "Usando Foo"],
    ["PreToolUse", { toolName: "constructor" }, "trabalhando", "trabalhando", null, "Usando constructor"],
    ["SubagentStart", {}, "trabalhando", "ajudantes", null, "Chamando ajudantes"],
    ["PermissionRequest", { toolName: "Bash", detail: "rm -rf x" }, "lampada", "alerta", null, "Preciso da sua aprovação para rodar rm -rf x"],
    ["PermissionRequest", { toolName: "Bash" }, "lampada", "alerta", null, "Preciso da sua aprovação para usar Bash"],
    ["PermissionRequest", { toolName: "Edit", detail: "a.ts" }, "lampada", "alerta", null, "Preciso da sua aprovação para editar a.ts"],
    ["PermissionRequest", { toolName: "Write", detail: "a.ts" }, "lampada", "alerta", null, "Preciso da sua aprovação para editar a.ts"],
    ["PermissionRequest", { toolName: "MultiEdit", detail: "a.ts" }, "lampada", "alerta", null, "Preciso da sua aprovação para editar a.ts"],
    ["PermissionRequest", { toolName: "NotebookEdit", detail: "n" }, "lampada", "alerta", null, "Preciso da sua aprovação para editar n"],
    ["PermissionRequest", { toolName: "WebFetch", detail: "http://x" }, "lampada", "alerta", null, "Preciso da sua aprovação para acessar http://x"],
    ["PermissionRequest", { toolName: "WebSearch", detail: "tauri" }, "lampada", "alerta", null, "Preciso da sua aprovação para acessar tauri"],
    ["PermissionRequest", { toolName: "Foo", detail: "x" }, "lampada", "alerta", null, "Preciso da sua aprovação para usar Foo"],
    ["PermissionRequest", {}, "lampada", "alerta", null, "Preciso da sua aprovação para continuar"],
    ["Notification", { notificationType: null, detail: "Look here" }, "lampada", "alerta", null, "Estou esperando você"],
    ["Notification", { notificationType: "permission_prompt", detail: "Claude needs permission" }, "lampada", "alerta", null, "Preciso da sua aprovação"],
    ["Notification", { notificationType: "idle_prompt" }, "lampada", "alerta", null, "Estou esperando sua resposta"],
    ["Notification", { notificationType: "agent_needs_input" }, "lampada", "alerta", null, "Preciso de uma informação sua"],
    ["Notification", { notificationType: "elicitation_dialog" }, "lampada", "alerta", null, "Tenho uma pergunta para você"],
    ["PreCompact", {}, "trabalhando", "organizando", null, "Organizando a memória..."],
    ["Stop", {}, "comemorando", "feliz", null, "Pronto!"],
    ["StopFailure", { detail: "limite" }, "erro", "erro", null, "Deu erro: limite"],
    ["Interrupt", {}, "ocioso", "ocioso", "susto", "Opa!"],
  ];

  it.each(rows)("%s %j", (event, extra, state, anim, intro, message) => {
    expect(send(event, extra)).toEqual({ state, anim, intro, message });
  });

  it("PostToolUseFailure: trabalhando, mantém a animação, tropeço e soma erro", () => {
    send("PreToolUse", { toolName: "Bash", detail: "npm test" });
    const out = send("PostToolUseFailure", { detail: "exit 1" });
    expect(out).toEqual({
      state: "trabalhando",
      anim: "martelando",
      intro: "tropeco",
      message: "Ops: exit 1",
    });
    send("PostToolUseFailure");
    expect(machine.errosSeguidos("s1")).toBe(2);
  });

  it("PostToolUseFailure sem animação anterior usa trabalhando", () => {
    expect(send("PostToolUseFailure").anim).toBe("trabalhando");
  });

  it("Stop zera os erros seguidos", () => {
    send("PostToolUseFailure");
    send("Stop");
    expect(machine.errosSeguidos("s1")).toBe(0);
  });

  it("SubagentStop mantém a mensagem", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    const out = send("SubagentStop");
    expect(out).toMatchObject({ state: "trabalhando", anim: "trabalhando", message: "Rodando ls" });
  });

  it.each(["PostToolUse", "PermissionDenied"])("%s sai da lâmpada para trabalhando", (event) => {
    send("PermissionRequest", { detail: "x" });
    expect(send(event)).toMatchObject({ state: "trabalhando", anim: "trabalhando", message: null });
  });

  it.each(["PostToolUse", "PermissionDenied"])("%s sem lâmpada não muda nada (null)", (event) => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    expect(machine.handle(ev(event))).toBeNull();
    expect(machine.current()).toMatchObject({ anim: "martelando", message: "Rodando ls" });
  });

  it("evento repetido com a mesma exibição devolve null, e com intro não", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    expect(machine.handle(ev("PreToolUse", { toolName: "Bash", detail: "ls" }))).toBeNull();
    expect(machine.handle(ev("PreToolUse", { toolName: "Bash", detail: "pwd" }))).not.toBeNull();
    send("PostToolUseFailure");
    expect(machine.handle(ev("PostToolUseFailure"))).toMatchObject({ intro: "tropeco" });
  });

  it("SubagentStop sem mudança na exibição devolve null", () => {
    send("SubagentStart");
    send("SubagentStop");
    expect(machine.handle(ev("SubagentStop"))).toBeNull();
  });

  it("SessionEnd com uma sessão: sonolento com tchau", () => {
    send("SessionStart");
    expect(send("SessionEnd")).toEqual({
      state: "sonolento",
      anim: "sonolento",
      intro: "tchau",
      message: "Tchau!",
    });
  });

  it("SessionEnd com outra sessão ativa mantém a exibição dela", () => {
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "ls" });
    send("PreToolUse", { sessionId: "b", toolName: "Read", detail: "x" });
    const out = send("SessionEnd", { sessionId: "b" });
    expect(out).toEqual({ state: "trabalhando", anim: "martelando", intro: null, message: "Rodando ls" });
  });

  it("ignora evento desconhecido e notificação de outro tipo", () => {
    expect(machine.handle(ev("Banana"))).toBeNull();
    expect(machine.handle(ev("Notification", { notificationType: "auth_success" }))).toBeNull();
    expect(machine.current().state).toBe("ocioso");
  });

  it("sessionId vazio vira default", () => {
    send("PostToolUseFailure", { sessionId: "" });
    send("PostToolUseFailure", { sessionId: "default" });
    expect(machine.errosSeguidos("")).toBe(2);
  });
});

describe("prioridade entre sessões", () => {
  it("lâmpada vence trabalhando, mesmo sendo mais antiga", () => {
    send("PermissionRequest", { sessionId: "a", detail: "rm x" });
    advance(1000);
    // A exibição não muda (a lâmpada continua), então não há saída.
    expect(machine.handle(ev("PreToolUse", { sessionId: "b", toolName: "Bash", detail: "ls" }))).toBeNull();
    expect(machine.current()).toMatchObject({ state: "lampada", anim: "alerta" });
  });

  it("erro vence trabalhando e trabalhando vence pensando", () => {
    send("UserPromptSubmit", { sessionId: "a" });
    send("PreToolUse", { sessionId: "b", toolName: "Bash", detail: "ls" });
    expect(machine.current().state).toBe("trabalhando");
    send("StopFailure", { sessionId: "c" });
    expect(machine.current().state).toBe("erro");
  });

  it("empate fica com a sessão mais recente", () => {
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "a" });
    advance(10);
    send("PreToolUse", { sessionId: "b", toolName: "Bash", detail: "b" });
    expect(machine.current().message).toBe("Rodando b");
    advance(10);
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "a2" });
    expect(machine.current().message).toBe("Rodando a2");
  });

  it("quando a lâmpada some, aparece a outra sessão", () => {
    send("PreToolUse", { sessionId: "b", toolName: "Read", detail: "x" });
    send("PermissionRequest", { sessionId: "a" });
    send("PostToolUse", { sessionId: "a" });
    expect(machine.current().state).toBe("trabalhando");
    send("SessionEnd", { sessionId: "a" });
    expect(machine.current()).toMatchObject({ anim: "investigando", message: "Procurando x" });
  });
});

describe("timers", () => {
  it("comemorando expira em 3 s e vira ocioso", () => {
    send("Stop");
    advance(2_999);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toEqual({ state: "ocioso", anim: "ocioso", intro: null, message: null });
  });

  it("erro expira em 5 s e vira ocioso", () => {
    send("StopFailure", { detail: "x" });
    advance(4_999);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toMatchObject({ state: "ocioso" });
  });

  it("respeita tempos configurados", () => {
    machine = new PetMachine({ celebrateMs: 100 }, () => clock);
    send("Stop");
    advance(100);
    expect(machine.tick()).toMatchObject({ state: "ocioso" });
  });

  it("sessão sem eventos por 5 min volta a ocioso", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    advance(SLEEP - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).not.toBeNull();
  });

  it("lâmpada resiste a 5 min e expira em 30 min", () => {
    send("PermissionRequest", { detail: "x" });
    advance(SLEEP + 1);
    expect(machine.tick()).toBeNull();
    expect(machine.current().state).toBe("lampada");
    advance(30 * 60_000);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
  });

  it("ocioso vira sonolento e depois dormindo", () => {
    send("SessionStart");
    advance(SLEEP - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toEqual({ state: "sonolento", anim: "sonolento", intro: null, message: null });
    advance(DROWSY - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toEqual({ state: "dormindo", anim: "dormindo", intro: null, message: null });
    expect(machine.tick()).toBeNull();
  });

  it("depois do SessionEnd dorme após 1 minuto", () => {
    send("SessionEnd");
    advance(DROWSY - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toMatchObject({ state: "dormindo", message: null });
  });

  it("evento que acorda traz a intro espreguicar", () => {
    send("SessionStart");
    advance(SLEEP + DROWSY);
    machine.tick();
    expect(machine.current().state).toBe("dormindo");
    const out = send("UserPromptSubmit");
    expect(out).toMatchObject({ state: "pensando", intro: "espreguicar" });
  });

  it("espreguicar vence a intro do próprio evento", () => {
    advance(SLEEP);
    expect(send("Interrupt").intro).toBe("espreguicar");
  });

  it("evento ignorado não acorda o mascote", () => {
    advance(SLEEP);
    expect(machine.handle(ev("Banana"))).toBeNull();
    expect(machine.current().state).toBe("sonolento");
  });

  it("com duas sessões, cada uma expira no seu tempo e a mais forte aparece", () => {
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "ls" });
    advance(SLEEP - 1_000);
    machine.handle(ev("UserPromptSubmit", { sessionId: "b" }));
    expect(machine.tick()).toBeNull(); // "a" ainda trabalha e vence "b" (pensando)
    advance(1_000);
    expect(machine.tick()).toMatchObject({ state: "pensando" }); // "a" expirou
    advance(SLEEP - 1_000);
    expect(machine.tick()).toMatchObject({ state: "sonolento" }); // "b" expirou (e o descanso já passou de 5 min)
  });

  it("comemorando de uma sessão não esconde o trabalho da outra", () => {
    send("Stop", { sessionId: "a" });
    advance(1_000);
    send("PreToolUse", { sessionId: "b", toolName: "Read", detail: "x" });
    advance(3_000);
    expect(machine.tick()).toBeNull();
    expect(machine.current()).toMatchObject({ state: "trabalhando", anim: "investigando" });
  });

  it("SessionEnd com o mascote dormindo mostra espreguicar como intro e o balão Tchau!", () => {
    send("SessionStart");
    advance(SLEEP + DROWSY);
    machine.tick();
    expect(machine.current().state).toBe("dormindo");
    expect(send("SessionEnd")).toEqual({
      state: "sonolento",
      anim: "sonolento",
      intro: "espreguicar",
      message: "Tchau!",
    });
  });

  it("tick sem mudança devolve null", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    advance(1_000);
    expect(machine.tick()).toBeNull();
    expect(machine.tick()).toBeNull();
  });
});

describe("limpeza do mapa de sessões", () => {
  const SESSION_TTL = 30 * 60_000;
  const MAX_SESSIONS = 32;

  it("descarta a sessão sem eventos há mais de 30 min", () => {
    send("UserPromptSubmit", { sessionId: "a" });
    advance(SESSION_TTL + 1_000);
    machine.tick();
    expect(machine.sessionCount()).toBe(0);
  });

  it("mantém a sessão com evento recente", () => {
    send("UserPromptSubmit", { sessionId: "a" });
    advance(SESSION_TTL - 1_000);
    machine.tick();
    expect(machine.sessionCount()).toBe(1);
  });

  it("guarda no máximo 32 sessões e descarta a mais antiga", () => {
    for (let i = 0; i <= MAX_SESSIONS; i++) {
      send("PostToolUseFailure", { sessionId: `s${i}`, detail: "x" });
      advance(1_000);
    }
    expect(machine.sessionCount()).toBe(MAX_SESSIONS);
    expect(machine.errosSeguidos("s0")).toBe(0);
    expect(machine.errosSeguidos("s1")).toBe(1);
  });
});

describe("isClaudeEvent", () => {
  it("aceita o contrato e rejeita formatos errados", () => {
    expect(isClaudeEvent(ev("Stop"))).toBe(true);
    expect(isClaudeEvent(null)).toBe(false);
    expect(isClaudeEvent({ ...ev("Stop"), detail: 3 })).toBe(false);
    expect(isClaudeEvent({ ...ev("Stop"), receivedAt: "x" })).toBe(false);
  });
});
