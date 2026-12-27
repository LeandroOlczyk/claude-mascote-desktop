// A lista de passos que o Claude faz numa tarefa, para o mascote mostrar quanto falta.
// Só os estados, uma lista por conversa. Puro: sem DOM nem Tauri.

import { isRecord } from "./json";

const STATUSES = ["pending", "in_progress", "completed", "deleted"] as const;
export type StepStatus = (typeof STATUSES)[number];

/** O que o Claude mudou na lista (vem do Rust: steps.rs). */
export type StepChange =
  /** A lista inteira, no lugar da anterior. */
  | { kind: "list"; steps: readonly StepStatus[] }
  /** Conclui o passo atual e começa o próximo. */
  | { kind: "advance" }
  /** Conclui e começa passos pela posição, contada a partir de 1. */
  | { kind: "mark"; done: readonly number[]; start: number | null }
  /** Mais um passo, por começar. */
  | { kind: "add" }
  | { kind: "set"; id: string; status: StepStatus };

/** Quantos passos já acabaram, do total. */
export interface Progress {
  done: number;
  total: number;
}

const isStatus = (value: unknown): value is StepStatus => (STATUSES as readonly unknown[]).includes(value);
const isPosition = (value: unknown): value is number => Number.isInteger(value);

export function isStepChange(value: unknown): value is StepChange {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "advance":
    case "add":
      return true;
    case "list":
      return Array.isArray(value.steps) && value.steps.every(isStatus);
    case "mark":
      return Array.isArray(value.done) && value.done.every(isPosition) && (value.start === null || isPosition(value.start));
    case "set":
      return typeof value.id === "string" && isStatus(value.status);
    default:
      return false;
  }
}

export const isSameProgress = (a: Progress | null, b: Progress | null): boolean =>
  a?.done === b?.done && a?.total === b?.total;

/** O passo em que ele está, contado a partir de 1. */
export const currentStep = ({ done, total }: Progress): number => Math.min(done + 1, total);

interface Step {
  status: StepStatus;
  /** O nome que o Claude Code deu ao passo; null: ainda não disse. */
  id: string | null;
}

interface StepList {
  steps: Step[];
  /**
   * `paused`: é de um pedido anterior, e só volta se o Claude mexer nela; `live`: é a da tarefa de agora;
   * `finished`: a tarefa acabou com todos os passos feitos.
   */
  phase: "paused" | "live" | "finished";
  /** Os nomes dos passos da lista anterior: uma notícia atrasada deles não é de nenhum passo desta. */
  retired: ReadonlySet<string>;
}

/** Um passo só não diz quanto falta. */
const MIN_STEPS = 2;
const MAX_STEPS = 99;
const MAX_LISTS = 64;

const isDone = ({ status }: Step): boolean => status === "completed";
const newStep = (status: StepStatus): Step => ({ status, id: null });

/** Conclui o passo atual e começa o seguinte (ou, se não há nenhum depois, o primeiro por fazer). */
function advance(steps: Step[]): void {
  const current = steps.findIndex(({ status }) => status === "in_progress");
  const pending = (step: Step, index: number): boolean => step.status === "pending" && index > current;
  const next = steps.find(pending) ?? steps.find(({ status }) => status === "pending");
  const step = steps[current];
  if (step !== undefined) step.status = "completed";
  if (next !== undefined) next.status = "in_progress";
}

function mark(steps: Step[], done: readonly number[], start: number | null): void {
  for (const position of done) {
    const step = steps[position - 1];
    if (step !== undefined) step.status = "completed";
  }
  const next = start === null ? undefined : steps[start - 1];
  if (next === undefined) return;
  // Só um passo anda por vez: o que estava em andamento e não acabou volta a esperar.
  for (const step of steps) if (step.status === "in_progress") step.status = "pending";
  next.status = "in_progress";
}

/** Os passos chegam sem nome ao serem criados: um nome novo é o do primeiro que ainda não tem um. */
function setStatus(steps: Step[], id: string, status: StepStatus): Step[] {
  const step = steps.find((candidate) => candidate.id === id) ?? steps.find((candidate) => candidate.id === null);
  if (step === undefined) return steps;
  Object.assign(step, { id, status });
  return status === "deleted" ? steps.filter((candidate) => candidate !== step) : steps;
}

function changed(steps: Step[], change: StepChange): Step[] {
  switch (change.kind) {
    case "list":
      return change.steps.map(newStep);
    case "advance":
      advance(steps);
      return steps;
    case "mark":
      mark(steps, change.done, change.start);
      return steps;
    case "add":
      return [...steps, newStep("pending")].slice(0, MAX_STEPS);
    case "set":
      return setStatus(steps, change.id, change.status);
  }
}

const EMPTY: StepList = { steps: [], phase: "paused", retired: new Set() };

/** Um passo criado depois de um pedido que acabou com todos feitos começa outra lista. */
function startsAnother({ steps, phase }: StepList, { kind }: StepChange): boolean {
  return kind === "add" && phase !== "live" && steps.length > 0 && steps.every(isDone);
}

/** Uma notícia de um passo da lista anterior, ou que só repete o que já se sabe de uma que não é a de agora. */
function isOldNews({ steps, phase, retired }: StepList, change: StepChange): boolean {
  if (change.kind !== "set") return false;
  const isKnown = steps.some(({ id, status }) => id === change.id && status === change.status);
  return retired.has(change.id) || (phase !== "live" && isKnown);
}

const afterList = ({ steps }: StepList): StepList => ({
  ...EMPTY,
  retired: new Set(steps.flatMap(({ id }) => (id === null ? [] : [id]))),
});

export class TaskSteps {
  private readonly lists = new Map<string, StepList>();

  /** O Claude mexeu na lista da conversa: ela é a da tarefa de agora. */
  apply(session: string, change: StepChange): void {
    const known = this.lists.get(session) ?? EMPTY;
    if (isOldNews(known, change)) return;
    const { steps, retired } = startsAnother(known, change) ? afterList(known) : known;
    this.lists.delete(session);
    this.lists.set(session, { steps: changed(steps, change), phase: "live", retired });
    for (const oldest of this.lists.keys()) {
      if (this.lists.size <= MAX_LISTS) break;
      this.lists.delete(oldest);
    }
  }

  /** Chegou um pedido novo, que pode não ter nada com a lista. */
  pause(session: string): void {
    const list = this.lists.get(session);
    if (list !== undefined) list.phase = "paused";
  }

  /** A tarefa acabou. O passo em andamento acabou com ela; se há algum por começar, a lista ficou pela metade. */
  finish(session: string): void {
    const list = this.lists.get(session);
    if (list?.phase !== "live" || list.steps.some(({ status }) => status === "pending")) return;
    for (const step of list.steps) step.status = "completed";
    list.phase = "finished";
  }

  drop(session: string): void {
    this.lists.delete(session);
  }

  clear(): void {
    this.lists.clear();
  }

  /** null: não há uma lista que diga quanto falta. */
  progress(session: string): (Progress & { finished: boolean }) | null {
    const list = this.lists.get(session);
    if (list === undefined || list.phase === "paused" || list.steps.length < MIN_STEPS) return null;
    const { steps, phase } = list;
    return { done: steps.filter(isDone).length, total: steps.length, finished: phase === "finished" };
  }
}
