// Como a saída da máquina de estados vira animação e balão, dadas as preferências do usuário.
// Puro: sem DOM nem Tauri.

import type { BubbleOptions } from "./bubble";
import type { IdleScene, Rest } from "./idleLife";
import type { GazeAnim } from "./interaction";
import type { Speech } from "./messages";
import type { AnimName, Output, PetState } from "./stateMachine";

export interface Prefs {
  balao: boolean;
  naoPerturbe: boolean;
}

export const DEFAULT_PREFS: Prefs = { balao: true, naoPerturbe: false };

/** Balão e anúncio do leitor de tela só existem com o balão ligado e fora do "Não perturbe". */
export const canSpeak = (prefs: Prefs): boolean => prefs.balao && !prefs.naoPerturbe;

/** Balões de trabalho (trabalhando, pensando) são curtos e raros: aparecem no máximo um a cada 10 s. */
export const WORK_BUBBLE_MS = 3_000;
export const WORK_BUBBLE_GAP_MS = 10_000;

/** O motivo de estar desconectado pede para ser lido, mas não fica: um clique o mostra de novo. */
export const OFFLINE_BUBBLE_MS = 10_000;

/** Resposta ao clique num mascote que dorme: o clique simples não acorda. */
export const SLEEPING_HINT = "Zzz… dê dois cliques para me acordar";

export interface BubblePlan extends BubbleOptions {
  message: string | null;
  /** Sujeito ao limite de frequência dos balões de trabalho. */
  throttled: boolean;
}

const SILENT: BubblePlan = { message: null, sticky: false, announce: false, throttled: false };

/** O Claude está fazendo algo agora. */
export const isWorking = (state: PetState): boolean => state === "trabalhando" || state === "pensando";

/**
 * Balão de um estado do Claude: a lâmpada fica até a próxima mensagem; só lâmpada e erro são anunciados;
 * trabalhando e pensando somem em 3 s e são espaçados. Desconectado é um aviso do próprio app: aparece sempre.
 */
export function bubbleFor(output: Pick<Output, "state" | keyof Speech>, prefs: Prefs): BubblePlan {
  if (output.state === "desconectado") {
    return { message: output.message, sticky: false, announce: !prefs.naoPerturbe, ttlMs: OFFLINE_BUBBLE_MS, throttled: false };
  }
  if (!canSpeak(prefs)) return SILENT;
  const working = isWorking(output.state);
  return {
    message: output.message,
    title: output.title,
    note: output.note,
    sticky: output.state === "lampada",
    announce: output.state === "lampada" || output.state === "erro",
    ...(working ? { ttlMs: WORK_BUBBLE_MS } : {}),
    throttled: working,
  };
}

/**
 * Balão de uma resposta ao clique: uma frase que some sozinha, sem anúncio.
 * O clique é um pedido do usuário, então vale mesmo com o balão desligado; só o "Não perturbe" o cala.
 */
export function bubbleForClick({ message, title, note }: Speech, prefs: Prefs): BubblePlan {
  return prefs.naoPerturbe ? SILENT : { message, title, note, sticky: false, announce: false, throttled: false };
}

/**
 * Os detalhes de quem para o cursor em cima do mascote: ficam enquanto ele estiver lá.
 * Como o clique, valem com o balão desligado, e não no "Não perturbe".
 */
export const bubbleForHover = (speech: Speech, prefs: Prefs): BubblePlan => ({
  ...bubbleForClick(speech, prefs),
  sticky: true,
  live: true,
});

/** Um aviso que toma o balão de qualquer coisa. */
export const isUrgent = (state: PetState): boolean => state === "lampada" || state === "erro" || state === "desconectado";

/** O carinho de cada momento: com um aviso na tela ele não se distrai (null), e dormindo sorri sem acordar. */
export function pettingAnim(state: PetState): AnimName | null {
  if (isUrgent(state)) return null;
  return state === "dormindo" ? "carinho_dormindo" : "carinho";
}

/** Deixa passar um balão de trabalho por vez, com `gapMs` entre eles. O relógio é injetado. */
export class BubbleThrottle {
  private last: number | null = null;

  constructor(
    private readonly now: () => number,
    private readonly gapMs: number = WORK_BUBBLE_GAP_MS,
  ) {}

  /** true (e conta como mostrado) se já passou o intervalo desde o último. */
  allow(): boolean {
    const t = this.now();
    if (this.last !== null && t - this.last < this.gapMs) return false;
    this.last = t;
    return true;
  }
}

/** "Não perturbe" corta as intros automáticas (acenar, acender, tropeço, susto, tchau). */
export function introFor(output: Pick<Output, "intro">, prefs: Prefs): AnimName | null {
  return prefs.naoPerturbe ? null : output.intro;
}

/** Parado, sem nada para mostrar: é quando ele olha para o cursor ou toma um café. */
export const isResting = ({ state, anim }: Pick<Output, "state" | "anim">): boolean => state === "ocioso" && anim === "ocioso";

/** O descanso que permite uma cena. */
export function restOf(output: Pick<Output, "state" | "anim">): Rest {
  if (isResting(output)) return "awake";
  return output.anim === "dormindo" ? "asleep" : null;
}

/** O que, além do estado do Claude, muda a animação. */
export interface Surroundings {
  gaze: GazeAnim | null;
  dragging: boolean;
  scene: IdleScene | null;
}

/** A animação em loop de fato: desconectado não reage; arrastar vence o resto; em descanso, a cena vence o olhar e o sono. */
export function displayAnim(
  output: Pick<Output, "state" | "anim">,
  { gaze, dragging, scene }: Surroundings,
): AnimName {
  if (output.state === "desconectado") return output.anim;
  if (dragging) return "pendurado";
  const rest = restOf(output);
  if (rest === null) return output.anim;
  return scene ?? (rest === "awake" ? gaze : null) ?? output.anim;
}
