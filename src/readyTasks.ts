// As tarefas longas que acabaram e o usuário ainda não viu: enquanto houver alguma, a bandeirinha fica na tela.
// Não depende das sessões, que são esquecidas depois de meia hora sem eventos. Puro: sem DOM nem Tauri.

export interface ReadyTask {
  /** A conversa em que a tarefa acabou. */
  session: string;
  project: string | null;
  tookMs: number;
  endedAt: number;
}

const MAX_TASKS = 32;

export class ReadyTasks {
  /** Uma por conversa, da mais antiga para a mais recente. */
  private readonly tasks = new Map<string, ReadyTask>();

  get size(): number {
    return this.tasks.size;
  }

  add(task: ReadyTask): void {
    this.tasks.delete(task.session);
    this.tasks.set(task.session, task);
    for (const oldest of this.tasks.keys()) {
      if (this.tasks.size <= MAX_TASKS) break;
      this.tasks.delete(oldest);
    }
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
