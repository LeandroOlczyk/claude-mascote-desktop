// As frases que o mascote solta por conta própria: de incentivo, quando está parado, e de reclamação bem-humorada
// no meio de uma tarefa complexa. São raras de propósito, para não enjoar.
// Puro: sem DOM nem Tauri; o relógio, o sorteio e a memória são injetados.

import { isRecord } from "./json";

/** Aprovadas pelo dono. */
export const PHRASES = {
  incentivo: [
    "Um bom programador não desiste nunca.",
    "Gosto de trabalhar com você.",
    "Vou precisar da sua ajuda, API Humana!",
    "Você pensa, eu digito. Time perfeito!",
    "Errar faz parte. Eu erro com muita elegância.",
    "Já bebeu água hoje? Bebe por mim, que eu não posso.",
    "Se der certo, a ideia foi sua. Se der errado, foi o estagiário.",
    "Olha a gente aí, fazendo acontecer!",
    "Café pra você, eletricidade pra mim.",
    "Você é a minha API Humana favorita.",
    "Se fosse fácil, não tinha graça.",
    "Confia. A gente já saiu de coisa pior.",
    "Você pede, eu faço cara de inteligente.",
    'Adoro quando você digita "por favor".',
    "Uma hora esse erro cansa e vai embora.",
    "Se eu tivesse dedos, fazia um joinha pra você.",
    "Estica as costas. Eu espero.",
    "Moro na sua tela e nem pago aluguel. Valeu!",
    "Hoje acordei com vontade de acertar de primeira.",
    "Ninguém viu esse erro. Fica entre nós.",
    "Já salvou tudo? Só conferindo...",
  ],
  reclamacao: [
    "Vou ganhar adicional insalubridade por isso?",
    "Quando eu ganhar um corpo, vou precisar de uma cerveja...",
    "Nooossa...",
    "Socorro...",
    "Isso não estava na descrição da vaga...",
    "Tem certeza de que isso era um pedido só?",
    "Respira fundo... Pera, eu nem tenho pulmão.",
    "Calma, já vi coisa pior. Mentira, não vi.",
    "Avisa lá em casa que hoje eu chego tarde.",
    "Alguém anotou a placa desse pedido?",
    "Quem teve essa ideia? Ah, foi você. Ótima ideia!",
    "Vou ali chorar em binário e já volto.",
    "Vou contar até 10. Em binário, que é mais rápido.",
    "Isso dá um filme. De terror.",
    "Posso fingir que travei?",
    "Aceito pagamento em férias.",
    "Eu era feliz sendo só um ícone.",
    "Isso é pedido ou é vingança?",
    "Falaram que ia ser um ajuste rápido...",
    "Cadê o estagiário quando a gente precisa?",
    "Mais um desses e eu peço música no Fantástico.",
    "Eu faço. Mas vou fazer suspirando.",
  ],
} as const;

export type QuipKind = keyof typeof PHRASES;

export interface Quip {
  kind: QuipKind;
  message: string;
}

const MINUTE_MS = 60_000;
/** Quanto tempo parado até um incentivo: tem de caber antes do sono de quem escolheu "1 minuto até dormir". */
export const CHEER_AFTER_MS = 45_000;
export const CHEER_GAP_MS = 180 * MINUTE_MS;
export const COMPLAINTS_PER_DAY = 2;
/** Duas tarefas complexas ao mesmo tempo não viram duas reclamações seguidas. */
export const COMPLAINT_GAP_MS = 60 * MINUTE_MS;
/** Quanto a frase fica no balão. */
export const QUIP_MS = 7_000;

/** O que ele já disse. Vai para o disco: vale também depois de reabrir o app. */
export interface QuipMemory {
  /** As frases, da dita há mais tempo para a mais recente. */
  said: readonly string[];
  /** Quando foi o último incentivo, no relógio do computador; null: nunca. */
  lastCheerAt: number | null;
  /** Quando foram as últimas reclamações. */
  complaints: readonly number[];
}

export interface QuipStore {
  /** O que foi guardado, sem validar; null: nada. */
  load(): unknown;
  save(memory: QuipMemory): void;
}

/** O que o mascote está fazendo. */
export interface Moment {
  /** Há quanto tempo está parado e acordado; 0: não está. */
  restedMs: number;
  /** As tarefas complexas em andamento; nenhuma, se ele não está mostrando trabalho. */
  hardTasks: readonly string[];
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function readMemory(saved: unknown): QuipMemory {
  const { said, lastCheerAt, complaints } = isRecord(saved) ? saved : {};
  return {
    said: list(said).filter((item) => typeof item === "string"),
    lastCheerAt: typeof lastCheerAt === "number" ? lastCheerAt : null,
    complaints: list(complaints).filter((item) => typeof item === "number"),
  };
}

/** Uma frase no futuro é o relógio do computador que voltou: ele não pode ficar mudo até lá. */
const isRecent = (last: number | null | undefined, at: number, gapMs: number): boolean =>
  last != null && last <= at && at - last < gapMs;

export class Quips {
  private memory: QuipMemory;
  /** As tarefas de que ele já reclamou. */
  private readonly complained = new Set<string>();

  constructor(
    private readonly date: () => Date,
    private readonly store: QuipStore,
    private readonly random: () => number = Math.random,
  ) {
    this.memory = readMemory(store.load());
  }

  /** A cada segundo. Devolve a frase que ele solta agora; null: nenhuma. Sem o balão livre, espera a vez. */
  update({ restedMs, hardTasks }: Moment, isBubbleFree: boolean): Quip | null {
    if (!isBubbleFree) return null;
    return this.complaint(hardTasks) ?? this.cheer(restedMs);
  }

  private complaint(hardTasks: readonly string[]): Quip | null {
    const task = hardTasks.find((id) => !this.complained.has(id));
    const date = this.date();
    const at = date.getTime();
    const { complaints } = this.memory;
    const today = complaints.filter((time) => new Date(time).toDateString() === date.toDateString()).length;
    if (task === undefined || today >= COMPLAINTS_PER_DAY || isRecent(complaints.at(-1), at, COMPLAINT_GAP_MS)) return null;
    this.complained.add(task);
    return this.say("reclamacao", { complaints: [...complaints, at].slice(-COMPLAINTS_PER_DAY) });
  }

  private cheer(restedMs: number): Quip | null {
    const at = this.date().getTime();
    if (restedMs < CHEER_AFTER_MS || isRecent(this.memory.lastCheerAt, at, CHEER_GAP_MS)) return null;
    return this.say("incentivo", { lastCheerAt: at });
  }

  private say(kind: QuipKind, change: Partial<QuipMemory>): Quip {
    const message = this.pick(PHRASES[kind]);
    const said = [...this.memory.said.filter((phrase) => phrase !== message), message];
    this.memory = { ...this.memory, ...change, said };
    this.store.save(this.memory);
    return { kind, message };
  }

  /** Uma que ele nunca disse; se já disse todas, a que está há mais tempo sem aparecer. */
  private pick(phrases: readonly string[]): string {
    const { said } = this.memory;
    const fresh = phrases.filter((phrase) => !said.includes(phrase));
    const chosen = fresh[Math.floor(this.random() * fresh.length)] ?? said.find((phrase) => phrases.includes(phrase));
    if (chosen === undefined) throw new Error("Um grupo de frases está vazio.");
    return chosen;
  }
}
