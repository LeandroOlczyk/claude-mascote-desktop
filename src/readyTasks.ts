// As tarefas longas que acabaram e o usuário ainda não viu: enquanto houver alguma, a bandeirinha fica na tela.
// Não depende das sessões, que são esquecidas depois de meia hora sem eventos. Puro: sem DOM nem Tauri.

export interface ReadyTask {
  /** A conversa em que a tarefa acabou. */
  session: string;
  project: string | null;
  tookMs: number;
  /** Quando o pedido do usuário chegou: os tokens contam daqui. */
  startedAt: number;
  endedAt: number;
  /** Quanto gastou; null: ainda não se sabe. */
  tokens: number | null;
}

const MAX_TASKS = 32;

export class ReadyTasks {
  /** Uma por conversa, da mais antiga para a mais recente. */
  private readonly tasks = new Map<string, ReadyTask>();
  /** A que acabou de ser incluída, até alguém a buscar. */
  private fresh: ReadyTask | null = null;

  get size(): number {
    return this.tasks.size;
  }

  add(task: ReadyTask): void {
    this.tasks.delete(task.session);
    this.tasks.set(task.session, task);
    this.fresh = task;
    for (const oldest of this.tasks.keys()) {
      if (this.tasks.size <= MAX_TASKS) break;
      this.tasks.delete(oldest);
    }
  }

  /** A tarefa que acabou de ficar pronta. Só na primeira chamada. */
  takeFresh(): ReadyTask | null {
    const task = this.fresh;
    this.fresh = null;
    return task;
  }

  /** Quanto gastou uma tarefa que o usuário ainda não viu. false se ela já não está aqui. */
  setTokens(task: ReadyTask, tokens: number): boolean {
    if (this.tasks.get(task.session) !== task) return false;
    task.tokens = tokens;
    return true;
  }

  newest(): ReadyTask | null {
    return [...this.tasks.values()].at(-1) ?? null;
  }

  /** Há alguma que acabou há pelo menos `ms`? */
  hasOlderThan(ms: number, t: number): boolean {
    return [...this.tasks.values()].some(({ endedAt }) => t - endedAt >= ms);
  }

  /** O usuário voltou a esta conversa, ou ela continuou. */
  drop(session: string): void {
    this.tasks.delete(session);
  }

  clear(): void {
    this.tasks.clear();
  }
}
