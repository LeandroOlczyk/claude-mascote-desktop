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
const MINUTE = 60_000;
const GOODBYE = 60_000;
const STALE_WORK = 15 * MINUTE;

let clock = 0;
let machine: PetMachine;

const advance = (ms: number): void => {
  clock += ms;
};

/** Falhas de ferramenta seguidas: o que cada uma muda na tela. */
const fail = (times: number): (Output | null)[] =>
  Array.from({ length: times }, () => machine.handle(ev("PostToolUseFailure")));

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
    ["SessionStart", { detail: "meu-app" }, "ocioso", "ocioso", "acenar", "Olá! Vamos trabalhar em meu-app"],
    ["SessionStart", {}, "ocioso", "ocioso", "acenar", "Olá!"],
    ["UserPromptSubmit", {}, "pensando", "pensando", null, "Lendo seu pedido..."],
    ["PreToolUse", { toolName: "Bash", detail: "npm test" }, "trabalhando", "martelando", null, "Rodando um comando"],
    ["PreToolUse", { toolName: "PowerShell", detail: "ls" }, "trabalhando", "martelando", null, "Rodando um comando"],
    ["PreToolUse", { toolName: "Edit", detail: "a.ts" }, "trabalhando", "escrevendo", null, "Editando a.ts"],
    ["PreToolUse", { toolName: "Write", detail: "a.ts" }, "trabalhando", "escrevendo", null, "Editando a.ts"],
    ["PreToolUse", { toolName: "MultiEdit", detail: "a.ts" }, "trabalhando", "escrevendo", null, "Editando a.ts"],
    ["PreToolUse", { toolName: "NotebookEdit", detail: "n" }, "trabalhando", "escrevendo", null, "Editando n"],
    ["PreToolUse", { toolName: "Read", detail: "b.ts" }, "trabalhando", "investigando", null, "Lendo b.ts"],
    ["PreToolUse", { toolName: "Grep", detail: "foo" }, "trabalhando", "investigando", null, "Procurando nos arquivos"],
    ["PreToolUse", { toolName: "Glob", detail: "*.ts" }, "trabalhando", "investigando", null, "Procurando nos arquivos"],
    ["PreToolUse", { toolName: "LS", detail: "src" }, "trabalhando", "investigando", null, "Procurando nos arquivos"],
    ["PreToolUse", { toolName: "WebSearch", detail: "tauri" }, "trabalhando", "internet", null, "Pesquisando na internet"],
    ["PreToolUse", { toolName: "WebFetch", detail: "http://x" }, "trabalhando", "internet", null, "Pesquisando na internet"],
    ["PreToolUse", { toolName: "Task", detail: "x" }, "trabalhando", "ajudantes", null, "Chamando ajudantes"],
    ["PreToolUse", { toolName: "Agent" }, "trabalhando", "ajudantes", null, "Chamando ajudantes"],
    ["PreToolUse", { toolName: "Foo" }, "trabalhando", "trabalhando", null, "Trabalhando..."],
    ["PreToolUse", { toolName: "constructor" }, "trabalhando", "trabalhando", null, "Trabalhando..."],
    ["SubagentStart", {}, "trabalhando", "ajudantes", null, "Chamando ajudantes"],
    ["PermissionRequest", { toolName: "Bash", detail: "rm -rf x" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para rodar um comando"],
    ["PermissionRequest", { toolName: "Edit", detail: "a.ts" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para editar a.ts"],
    ["PermissionRequest", { toolName: "Write", detail: "a.ts" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para editar a.ts"],
    ["PermissionRequest", { toolName: "MultiEdit", detail: "a.ts" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para editar a.ts"],
    ["PermissionRequest", { toolName: "NotebookEdit", detail: "n" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para editar n"],
    ["PermissionRequest", { toolName: "WebFetch", detail: "http://x" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para acessar a internet"],
    ["PermissionRequest", { toolName: "WebSearch", detail: "tauri" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para acessar a internet"],
    ["PermissionRequest", { toolName: "Foo", detail: "x" }, "lampada", "alerta", "acender", "Preciso da sua aprovação para continuar"],
    ["PermissionRequest", { toolName: "AskUserQuestion" }, "lampada", "alerta", "acender", "Tenho uma pergunta para você"],
    ["PermissionRequest", { toolName: "ExitPlanMode" }, "lampada", "alerta", "acender", "Tenho um plano para você aprovar"],
    ["PermissionRequest", {}, "lampada", "alerta", "acender", "Preciso da sua aprovação para continuar"],
    ["Notification", { notificationType: null, detail: "Look here" }, "lampada", "alerta", "acender", "Estou esperando você"],
    ["Notification", { notificationType: "permission_prompt", detail: "Claude needs permission" }, "lampada", "alerta", "acender", "Preciso da sua aprovação"],
    ["Notification", { notificationType: "idle_prompt" }, "lampada", "alerta", "acender", "Estou esperando sua resposta"],
    ["Notification", { notificationType: "agent_needs_input" }, "lampada", "alerta", "acender", "Preciso de uma informação sua"],
    ["Notification", { notificationType: "elicitation_dialog" }, "lampada", "alerta", "acender", "Tenho uma pergunta para você"],
    ["PreCompact", {}, "trabalhando", "organizando", null, "Organizando a memória..."],
    ["Stop", {}, "comemorando", "sorrir", null, "Pronto!"],
    ["StopFailure", { detail: "rate_limit" }, "erro", "erro", null, "Cheguei ao limite de uso do Claude"],
    ["Interrupt", {}, "ocioso", "ocioso", "susto", "Opa!"],
  ];

  it.each(rows)("%s %j", (event, extra, state, anim, intro, message) => {
    expect(send(event, extra)).toEqual({ state, anim, intro, message });
  });

  it("uma ou duas falhas seguidas não mudam nada; a terceira tropeça e mantém a animação", () => {
    send("PreToolUse", { toolName: "Bash", detail: "npm test" });
    expect(machine.handle(ev("PostToolUseFailure", { detail: "exit 1" }))).toBeNull();
    expect(machine.handle(ev("PostToolUseFailure", { detail: "exit 1" }))).toBeNull();
    const out = send("PostToolUseFailure", { detail: "exit 1" });
    expect(out).toEqual({
      state: "trabalhando",
      anim: "martelando",
      intro: "tropeco",
      message: "Ops! Isso não deu certo",
    });
  });

  it("PostToolUseFailure sem animação anterior usa trabalhando", () => {
    expect(send("PostToolUseFailure").anim).toBe("trabalhando");
  });

  it("uma ferramenta que dá certo zera a contagem de falhas", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    fail(2);
    machine.handle(ev("PostToolUse"));
    expect(fail(2)).toEqual([null, null]);
    expect(fail(1)).toMatchObject([{ intro: "tropeco" }]);
  });

  it("o fim do turno zera a contagem de falhas; um comando novo, não", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    fail(2);
    send("Stop");
    send("UserPromptSubmit");
    fail(1);
    send("PreToolUse", { toolName: "Bash", detail: "pwd" });
    fail(1);
    expect(fail(1)).toMatchObject([{ intro: "tropeco" }]);
  });

  it("falha depois da lâmpada volta ao trabalho sem repetir o pedido no balão", () => {
    send("PermissionRequest", { toolName: "Bash", detail: "rm x" });
    expect(send("PostToolUseFailure")).toMatchObject({ state: "trabalhando", intro: null, message: null });
  });

  it.each([
    [MINUTE - 1, "sorrir"],
    [MINUTE, "feliz"],
  ])("turno de %i ms termina em %s", (duration, anim) => {
    send("UserPromptSubmit");
    advance(duration / 2);
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    advance(duration / 2);
    expect(send("Stop")).toMatchObject({ state: "comemorando", anim });
  });

  it("a duração conta a partir do pedido, não do aviso de espera que veio antes dele", () => {
    send("UserPromptSubmit");
    advance(5 * MINUTE);
    send("Stop");
    advance(10 * MINUTE);
    send("Notification", { notificationType: "idle_prompt" });
    advance(10 * MINUTE);
    send("UserPromptSubmit");
    advance(5_000);
    expect(send("Stop")).toMatchObject({ anim: "sorrir" });
  });

  it.each<[string, () => void]>([
    ["sem o fim registrado", () => {}],
    ["com uma ferramenta de segundo plano depois do fim", () => {
      send("Stop");
      advance(5_000);
      send("PostToolUse");
    }],
  ])("um turno %s não conta tempo nem falhas para o pedido seguinte", (_name, finish) => {
    send("UserPromptSubmit");
    fail(2);
    finish();
    advance(10 * MINUTE);
    machine.handle(ev("UserPromptSubmit"));
    expect(fail(2)).toEqual([null, null]);
    advance(2_000);
    expect(send("Stop")).toMatchObject({ anim: "sorrir" });
  });

  it("a primeira falha em pensando não troca a animação", () => {
    send("UserPromptSubmit");
    expect(fail(1)).toEqual([null]);
    expect(machine.current()).toMatchObject({ state: "pensando" });
  });

  it("um pedido de permissão no meio não reinicia a duração", () => {
    send("UserPromptSubmit");
    advance(MINUTE);
    send("PermissionRequest", { toolName: "Bash", detail: "ls" });
    send("PostToolUse");
    expect(send("Stop")).toMatchObject({ anim: "feliz" });
  });

  it("SubagentStop mantém a mensagem", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    const out = send("SubagentStop");
    expect(out).toMatchObject({ state: "trabalhando", anim: "trabalhando", message: "Rodando um comando" });
  });

  it.each(["PostToolUse", "PermissionDenied"])("%s sai da lâmpada para trabalhando", (event) => {
    send("PermissionRequest", { detail: "x" });
    expect(send(event)).toMatchObject({ state: "trabalhando", anim: "trabalhando", message: null });
  });

  it.each(["PostToolUse", "PermissionDenied"])("%s sem lâmpada não muda nada (null)", (event) => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    expect(machine.handle(ev(event))).toBeNull();
    expect(machine.current()).toMatchObject({ anim: "martelando", message: "Rodando um comando" });
  });

  it("evento repetido com a mesma exibição devolve null, e com intro não", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    expect(machine.handle(ev("PreToolUse", { toolName: "Bash", detail: "ls" }))).toBeNull();
    expect(machine.handle(ev("PreToolUse", { toolName: "Edit", detail: "a.ts" }))).not.toBeNull();
    send("Interrupt");
    expect(machine.handle(ev("Interrupt"))).toMatchObject({ intro: "susto" });
  });

  it("SubagentStop sem mudança na exibição devolve null", () => {
    send("SubagentStart");
    send("SubagentStop");
    expect(machine.handle(ev("SubagentStop"))).toBeNull();
  });

  it("SessionEnd com uma sessão: dorme com tchau", () => {
    send("SessionStart");
    expect(send("SessionEnd")).toEqual({
      state: "dormindo",
      anim: "dormindo",
      intro: "tchau",
      message: "Tchau!",
    });
  });

  it("SessionEnd com outra sessão ativa mantém a exibição dela", () => {
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "ls" });
    send("PreToolUse", { sessionId: "b", toolName: "Read", detail: "x" });
    const out = send("SessionEnd", { sessionId: "b" });
    expect(out).toEqual({ state: "trabalhando", anim: "martelando", intro: null, message: "Rodando um comando" });
  });

  it("ignora evento desconhecido e notificação de outro tipo", () => {
    expect(machine.handle(ev("Banana"))).toBeNull();
    expect(machine.handle(ev("Notification", { notificationType: "auth_success" }))).toBeNull();
    expect(machine.current().state).toBe("ocioso");
  });

  it("sessionId vazio e \"default\" são a mesma sessão", () => {
    send("PermissionRequest", { sessionId: "", project: "app" });
    send("PostToolUse", { sessionId: "default" });
    expect(machine.current().state).toBe("trabalhando");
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
    send("PreToolUse", { sessionId: "a", toolName: "Edit", detail: "a" });
    advance(10);
    send("PreToolUse", { sessionId: "b", toolName: "Edit", detail: "b" });
    expect(machine.current().message).toBe("Editando b");
    advance(10);
    send("PreToolUse", { sessionId: "a", toolName: "Edit", detail: "a2" });
    expect(machine.current().message).toBe("Editando a2");
  });

  it("quando a lâmpada some, aparece a outra sessão", () => {
    send("PreToolUse", { sessionId: "b", toolName: "Read", detail: "x" });
    send("PermissionRequest", { sessionId: "a" });
    send("PostToolUse", { sessionId: "a" });
    expect(machine.current().state).toBe("trabalhando");
    send("SessionEnd", { sessionId: "a" });
    expect(machine.current()).toMatchObject({ anim: "investigando", message: "Lendo x" });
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

  it.each(["PreToolUse", "UserPromptSubmit"])("%s sem outros eventos dura 15 min, mesmo com o sono em 1 min", (event) => {
    machine.setSleepMinutes(1);
    send(event, { toolName: "Bash", detail: "ls" });
    advance(STALE_WORK - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
  });

  it("SessionStart que chega depois do primeiro pedido não o interrompe", () => {
    send("UserPromptSubmit");
    advance(2_999);
    expect(machine.handle(ev("SessionStart"))).toBeNull();
    expect(machine.current()).toMatchObject({ state: "pensando" });
  });

  it("SessionStart ao retomar uma sessão que morreu trabalhando volta a ocioso", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    advance(3_000);
    expect(send("SessionStart")).toMatchObject({ state: "ocioso", intro: "acenar" });
  });

  it("compactação automática no meio do trabalho volta a pensar", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    send("PreCompact", { trigger: "auto" });
    machine.handle(ev("PreCompact", { trigger: "auto" })); // repetido
    advance(20_000);
    expect(send("SessionStart")).toMatchObject({ state: "pensando", intro: null });
  });

  it.each(["SubagentStop", "PostToolUse", "PostToolUseFailure"])("%s durante a compactação não a interrompe", (event) => {
    send("SubagentStart");
    send("PreCompact", { trigger: "auto" });
    expect(machine.handle(ev(event))).toBeNull();
    advance(20_000);
    expect(send("SessionStart")).toMatchObject({ state: "pensando" });
  });

  it("SubagentStop com o mascote dormindo não o acorda", () => {
    send("Stop");
    advance(SLEEP);
    machine.tick();
    expect(machine.handle(ev("SubagentStop"))).toBeNull();
    expect(machine.current().state).toBe("dormindo");
  });

  it.each([
    ["manual", "Stop"],
    ["manual", "UserPromptSubmit"],
    ["auto", "Stop"],
  ])("compactação %s depois de %s termina em ocioso", (trigger, before) => {
    send(before);
    send("PreCompact", { trigger });
    machine.handle(ev("PreCompact", { trigger })); // repetido
    advance(20_000);
    expect(send("SessionStart")).toMatchObject({ state: "ocioso", intro: null, message: "Memória organizada!" });
  });

  it("PostToolUse de sessão desconhecida mostra que o Claude está pensando", () => {
    expect(send("PostToolUse")).toMatchObject({ state: "pensando" });
  });

  it("PostToolUse atrasado não desfaz o Stop, mas depois de 3 s vale como trabalho novo", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    send("Stop");
    advance(2_999);
    expect(machine.handle(ev("PostToolUse"))).toBeNull();
    advance(1);
    expect(send("PostToolUse")).toMatchObject({ state: "pensando" });
  });

  const ENDS = ["Stop", "StopFailure", "Interrupt", "SessionEnd"];
  const CLOSING = ["PostToolUse", "PostToolUseFailure", "PermissionDenied", "SubagentStop"];
  it.each(ENDS.flatMap((end) => CLOSING.map((late) => [late, end])))(
    "%s atrasado depois de %s não deixa o mascote trabalhando",
    (late, end) => {
      send("PreToolUse", { toolName: "Bash", detail: "ls" });
      send(end);
      const { state } = machine.current();
      advance(100);
      machine.handle(ev(late));
      expect(machine.current().state).toBe(state);
    },
  );

  it("SubagentStop bem depois do Stop não reativa o trabalho", () => {
    send("SubagentStart");
    send("Stop");
    advance(60_000);
    machine.handle(ev("SubagentStop"));
    expect(machine.current().state).toBe("ocioso");
  });

  it("evento atrasado não recria nenhuma das sessões encerradas juntas", () => {
    for (const sessionId of ["a", "b"]) machine.handle(ev("PreToolUse", { sessionId, toolName: "Bash", detail: "ls" }));
    for (const sessionId of ["a", "b"]) machine.handle(ev("SessionEnd", { sessionId }));
    for (const sessionId of ["a", "b"]) expect(machine.handle(ev("PostToolUse", { sessionId }))).toBeNull();
    expect(machine.current().state).toBe("dormindo");
  });

  it("um pedido novo depois do SessionEnd vale na hora", () => {
    send("SessionEnd");
    send("UserPromptSubmit");
    // Contadas, e não descartadas como atrasadas: a terceira tropeça.
    expect(fail(3)).toMatchObject([null, null, { intro: "tropeco" }]);
  });

  it("dormindo, um pedido acorda o mascote mesmo em sessão que ele não conhece", () => {
    advance(SLEEP);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
    expect(send("UserPromptSubmit", { sessionId: "nova" })).toMatchObject({ state: "pensando", intro: "espreguicar" });
  });

  it("PostToolUse atrasado não recria a sessão encerrada", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    send("SessionEnd");
    advance(100);
    expect(machine.handle(ev("PostToolUse"))).toBeNull();
    expect(machine.current()).toMatchObject({ state: "dormindo", message: "Tchau!" });
  });

  it("PostToolUse durante o trabalho mantém a animação da ferramenta", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    advance(10_000);
    expect(machine.handle(ev("PostToolUse"))).toBeNull();
  });

  it("lâmpada resiste a 5 min e expira em 30 min", () => {
    send("PermissionRequest", { detail: "x" });
    advance(SLEEP + 1);
    expect(machine.tick()).toBeNull();
    expect(machine.current().state).toBe("lampada");
    advance(30 * 60_000);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
  });

  it("ocioso vira dormindo direto", () => {
    send("SessionStart");
    advance(SLEEP - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toEqual({ state: "dormindo", anim: "dormindo", intro: null, message: null });
    expect(machine.tick()).toBeNull();
  });

  it("o Tchau! some 1 minuto depois do SessionEnd", () => {
    send("SessionEnd");
    advance(GOODBYE - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toMatchObject({ state: "dormindo", message: null });
  });

  it("evento que acorda traz a intro espreguicar", () => {
    send("SessionStart");
    advance(SLEEP);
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
    expect(machine.current().state).toBe("dormindo");
  });

  it("com duas sessões, cada uma expira no seu tempo e a mais forte aparece", () => {
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "ls" });
    advance(STALE_WORK - 1_000);
    machine.handle(ev("UserPromptSubmit", { sessionId: "b" }));
    expect(machine.tick()).toBeNull(); // "a" ainda trabalha e vence "b" (pensando)
    advance(1_000);
    expect(machine.tick()).toMatchObject({ state: "pensando" }); // "a" expirou
    advance(STALE_WORK - 1_000);
    expect(machine.tick()).toMatchObject({ state: "dormindo" }); // "b" expirou (e o descanso já passou de 5 min)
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
    advance(SLEEP);
    machine.tick();
    expect(machine.current().state).toBe("dormindo");
    expect(send("SessionEnd")).toEqual({
      state: "dormindo",
      anim: "dormindo",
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

  /** Fim da sessão "z": só diz "Tchau!" se não restou nenhuma outra sessão no mapa. */
  const lastSessionLeft = (): boolean => machine.handle(ev("SessionEnd", { sessionId: "z" }))?.message === "Tchau!";

  it("descarta a sessão sem eventos há mais de 30 min", () => {
    send("UserPromptSubmit", { sessionId: "a" });
    advance(SESSION_TTL + 1_000);
    machine.tick();
    expect(lastSessionLeft()).toBe(true);
  });

  it("mantém a sessão com evento recente", () => {
    send("UserPromptSubmit", { sessionId: "a" });
    advance(SESSION_TTL - 1_000);
    machine.tick();
    expect(lastSessionLeft()).toBe(false);
  });

  it("guarda no máximo 32 sessões e descarta a mais antiga (a lâmpada dela some)", () => {
    send("PermissionRequest", { sessionId: "s0", project: "velha" });
    for (let i = 1; i <= MAX_SESSIONS; i++) {
      advance(1_000);
      machine.handle(ev("UserPromptSubmit", { sessionId: `s${i}` }));
    }
    expect(machine.waitingProject()).toBeNull();
    expect(machine.current().state).toBe("pensando");
  });
});

describe("isClaudeEvent", () => {
  it("project é opcional: payload antigo sem o campo vale, mas o tipo errado não", () => {
    expect(isClaudeEvent(ev("Stop"))).toBe(true);
    expect(isClaudeEvent({ ...ev("Stop"), project: null })).toBe(true);
    expect(isClaudeEvent({ ...ev("Stop"), project: "meu-app" })).toBe(true);
    expect(isClaudeEvent({ ...ev("Stop"), project: 3 })).toBe(false);
    expect(isClaudeEvent({ ...ev("PreCompact"), trigger: "auto" })).toBe(true);
    expect(isClaudeEvent({ ...ev("PreCompact"), trigger: 3 })).toBe(false);
    expect(isClaudeEvent({ ...ev("SubagentStart"), agentId: "a1" })).toBe(true);
    expect(isClaudeEvent({ ...ev("SubagentStart"), agentId: null })).toBe(true);
    expect(isClaudeEvent({ ...ev("SubagentStart"), agentId: 3 })).toBe(false);
  });

  it("aceita o contrato e rejeita formatos errados", () => {
    expect(isClaudeEvent(ev("Stop"))).toBe(true);
    expect(isClaudeEvent(null)).toBe(false);
    expect(isClaudeEvent({ ...ev("Stop"), detail: 3 })).toBe(false);
    expect(isClaudeEvent({ ...ev("Stop"), receivedAt: "x" })).toBe(false);
  });
});

describe("clique no mascote (poke)", () => {
  it("pula e repete a última mensagem, mesmo depois de voltar a ocioso", () => {
    send("PreToolUse", { toolName: "Edit", detail: "src/app.ts" });
    advance(SLEEP - 1_000);
    machine.tick();
    expect(machine.poke()).toEqual({
      state: "trabalhando",
      anim: "escrevendo",
      intro: "pulo",
      message: "Editando src/app.ts",
    });
    send("Stop");
    advance(3_000);
    machine.tick();
    expect(machine.poke()).toEqual({ state: "ocioso", anim: "ocioso", intro: "pulo", message: "Pronto!" });
  });

  it("sem mensagem anterior pula sem mensagem", () => {
    expect(machine.poke()).toEqual({ state: "ocioso", anim: "ocioso", intro: "pulo", message: null });
  });

  it("é ignorado dormindo", () => {
    send("SessionStart");
    advance(SLEEP);
    expect(machine.poke()).toBeNull();
  });

  it("com a lâmpada acesa não faz pulo", () => {
    send("PermissionRequest", { toolName: "Bash", detail: "rm x" });
    expect(machine.poke()).toBeNull();
  });

  it("não muda o que a máquina considera exibido", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    machine.poke();
    expect(machine.tick()).toBeNull();
  });
});

describe("duplo clique (wake)", () => {
  it("dormindo: espreguiça, volta a ocioso e zera o descanso", () => {
    send("SessionStart");
    advance(SLEEP);
    machine.tick();
    expect(machine.wake()).toEqual({ state: "ocioso", anim: "ocioso", intro: "espreguicar", message: null });
    advance(SLEEP - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
  });

  it("logo depois do SessionEnd também acorda, e apaga o Tchau!", () => {
    send("SessionEnd");
    expect(machine.current().message).toBe("Tchau!");
    expect(machine.wake()).toMatchObject({ state: "ocioso", message: null });
    expect(machine.current()).toMatchObject({ state: "ocioso", message: null });
  });

  it("acordado não faz nada", () => {
    expect(machine.wake()).toBeNull();
    send("PreToolUse", { toolName: "Bash", detail: "ls" });
    expect(machine.wake()).toBeNull();
  });
});

describe("minutos até dormir configuráveis", () => {
  it("vale na hora, sem recriar a máquina", () => {
    send("SessionStart");
    machine.setSleepMinutes(1);
    advance(MINUTE - 1);
    expect(machine.tick()).toBeNull();
    advance(1);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
  });

  it("aumentar o tempo adia o sono que já estava a caminho", () => {
    send("SessionStart");
    advance(SLEEP);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
    machine.setSleepMinutes(30);
    expect(machine.tick()).toMatchObject({ state: "ocioso" });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("rejeita %s", (minutes) => {
    expect(() => machine.setSleepMinutes(minutes)).toThrow(RangeError);
  });
});

describe("clique na lâmpada (acknowledge)", () => {
  const ask = () => send("PermissionRequest", { toolName: "Bash", detail: "rm x" });

  it("apaga a lâmpada e fica parado, sem dormir na hora, mesmo após muito tempo acesa", () => {
    ask();
    advance(20 * MINUTE);
    expect(machine.acknowledge()).toEqual({ state: "ocioso", anim: "ocioso", intro: null, message: null });
    expect(machine.tick()).toBeNull();
    advance(SLEEP);
    expect(machine.tick()).toMatchObject({ state: "dormindo" });
  });

  it("a notificação repetida do mesmo pedido não a acende de novo", () => {
    ask();
    machine.acknowledge();
    expect(machine.handle(ev("Notification", { notificationType: "permission_prompt" }))).toBeNull();
    expect(machine.current().state).toBe("ocioso");
  });

  it("uma pergunta nova, que só vem por notificação, a acende de novo", () => {
    const question = { notificationType: "elicitation_dialog" };
    send("Notification", question);
    machine.acknowledge();
    expect(send("Notification", question)).toMatchObject({ state: "lampada" });
  });

  it.each(["SessionStart", "PostToolUseFailure", "Interrupt"])("%s de outra sessão não mexe na lâmpada acesa", (event) => {
    ask();
    expect(machine.handle(ev(event, { sessionId: "outra" }))).toBeNull();
  });

  it("não repete a saudação de outra sessão ao apagar", () => {
    ask();
    machine.handle(ev("SessionStart", { sessionId: "outra", detail: "app" }));
    expect(machine.acknowledge()).toMatchObject({ state: "ocioso", message: null });
    expect(machine.tick()).toBeNull();
  });

  it("ajudante que acaba depois do clique não traz o pedido de volta ao balão", () => {
    ask();
    machine.acknowledge();
    expect(send("SubagentStop")).toMatchObject({ state: "trabalhando", message: null });
  });

  it("um pedido novo a acende de novo", () => {
    ask();
    machine.acknowledge();
    expect(ask()).toMatchObject({ state: "lampada", intro: "acender" });
  });

  it("depois da resposta o trabalho volta a aparecer, e o próximo aviso também", () => {
    ask();
    machine.acknowledge();
    expect(send("PostToolUse")).toMatchObject({ state: "trabalhando" });
    send("Stop");
    expect(send("Notification", { notificationType: "idle_prompt" })).toMatchObject({ state: "lampada" });
  });

  it("com duas lâmpadas, apaga só a que está na frente", () => {
    send("PermissionRequest", { sessionId: "a", project: "app-a" });
    machine.handle(ev("PermissionRequest", { sessionId: "b", project: "app-b" }));
    expect(machine.acknowledge()).toMatchObject({ state: "lampada" });
    expect(machine.waitingProject()).toBe("app-a");
    expect(machine.acknowledge()).toMatchObject({ state: "ocioso" });
  });

  it("sem lâmpada não faz nada", () => {
    expect(machine.acknowledge()).toBeNull();
  });

  it("outro pedido com a lâmpada já acesa troca a frase, sem repetir a intro", () => {
    ask();
    expect(send("Notification", { notificationType: "elicitation_dialog" })).toMatchObject({
      intro: null,
      message: "Tenho uma pergunta para você",
    });
  });

  it.each(["permission_prompt", "idle_prompt", null])("o lembrete %s não troca a frase do pedido aceso", (notificationType) => {
    const { message } = send("PermissionRequest", { toolName: "AskUserQuestion" });
    advance(6_000);
    expect(machine.handle(ev("Notification", { notificationType }))).toBeNull();
    expect(machine.current()).toMatchObject({ state: "lampada", message });
  });

  it("o lembrete mantém acesa uma lâmpada antiga", () => {
    ask();
    advance(20 * MINUTE);
    machine.handle(ev("Notification", { notificationType: "permission_prompt" }));
    advance(20 * MINUTE);
    machine.tick();
    expect(machine.current().state).toBe("lampada");
  });
});

describe("projeto da sessão em lâmpada", () => {
  it("devolve a pasta do projeto da sessão que espera", () => {
    send("PreToolUse", { sessionId: "a", toolName: "Bash", detail: "ls", project: "app-a" });
    send("PermissionRequest", { sessionId: "b", toolName: "Bash", detail: "rm x", project: "app-b" });
    expect(machine.waitingProject()).toBe("app-b");
  });

  it("guarda o projeto da sessão para eventos seguintes sem o campo", () => {
    send("SessionStart", { project: "app-a" });
    send("PermissionRequest", { toolName: "Bash" });
    expect(machine.waitingProject()).toBe("app-a");
  });

  it("sem lâmpada ou sem projeto devolve null", () => {
    send("PreToolUse", { toolName: "Bash", detail: "ls", project: "app-a" });
    expect(machine.waitingProject()).toBeNull();
    send("PermissionRequest", { sessionId: "outra" });
    expect(machine.waitingProject()).toBeNull();
  });

  it("com duas lâmpadas vale a mais recente", () => {
    send("PermissionRequest", { sessionId: "a", project: "app-a" });
    advance(10);
    machine.handle(ev("PermissionRequest", { sessionId: "b", project: "app-b" }));
    expect(machine.waitingProject()).toBe("app-b");
  });
});

describe("ligação com o Claude Code (setConnection)", () => {
  const REASON = "Estou desligado";
  const OFFLINE = { state: "desconectado", anim: "desconectado", intro: null, message: REASON };
  const BACK = { state: "ocioso", anim: "ocioso", intro: "acenar", message: null };

  it("sem ligação fica desconectado, com o motivo; repetir não muda nada", () => {
    expect(machine.setConnection(REASON)).toEqual(OFFLINE);
    expect(machine.setConnection(REASON)).toBeNull();
    expect(machine.tick()).toBeNull();
  });

  it("com ligação desde o começo nada muda", () => {
    expect(machine.setConnection(null)).toBeNull();
    expect(machine.current().state).toBe("ocioso");
  });

  it("não dorme, não pula, não acorda e não tem lâmpada a apagar", () => {
    machine.setConnection(REASON);
    advance(10 * SLEEP);
    expect(machine.tick()).toBeNull();
    expect(machine.poke()).toBeNull();
    expect(machine.wake()).toBeNull();
    expect(machine.acknowledge()).toBeNull();
    expect(machine.current()).toEqual(OFFLINE);
  });

  it("a volta acena, sem dormir na hora, e o clique não repete o motivo", () => {
    machine.setConnection(REASON);
    machine.handle(ev("SessionEnd"));
    advance(10 * SLEEP);
    expect(machine.setConnection(null)).toEqual(BACK);
    expect(machine.tick()).toBeNull();
    expect(machine.poke()?.message).toBeNull();
  });

  it("perder a ligação esquece o que as sessões faziam e diziam", () => {
    send("Stop");
    send("PermissionRequest", { toolName: "Bash" });
    expect(machine.setConnection(REASON)).toEqual(OFFLINE);
    expect(machine.waitingProject()).toBeNull();
    expect(machine.setConnection(null)).toEqual(BACK);
    expect(machine.poke()?.message).toBeNull();
  });

  it("um evento prova que há ligação, até a sessão dele acabar", () => {
    machine.setConnection(REASON);
    expect(send("UserPromptSubmit")).toMatchObject({ state: "pensando", intro: null });
    expect(machine.setConnection(REASON)).toBeNull();
    send("Stop");
    advance(3_000);
    expect(machine.tick()).toMatchObject({ state: "ocioso" });
    expect(send("SessionEnd")).toEqual(OFFLINE);
  });

  it("um evento prova que há ligação, até a sessão dele ficar muda por meia hora", () => {
    machine.setConnection(REASON);
    send("UserPromptSubmit");
    advance(30 * MINUTE + 1);
    expect(machine.tick()).toEqual(OFFLINE);
  });

  it("a volta não interrompe uma sessão que já mandava eventos", () => {
    machine.setConnection(REASON);
    send("UserPromptSubmit");
    expect(machine.setConnection(null)).toBeNull();
    expect(machine.current().state).toBe("pensando");
  });
});
