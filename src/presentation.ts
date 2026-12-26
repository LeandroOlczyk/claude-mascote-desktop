// Como a saída da máquina de estados vira animação e balão, dadas as preferências do usuário.
// Puro: sem DOM nem Tauri.

import type { BubbleOptions } from "./bubble";
import type { GazeAnim } from "./interaction";
import type { Speech } from "./messages";
import type { AnimName, Output } from "./stateMachine";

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

/**
 * Balão de um estado do Claude: a lâmpada fica até a próxima mensagem; só lâmpada e erro são anunciados;
 * trabalhando e pensando somem em 3 s e são espaçados. Desconectado é um aviso do próprio app: aparece sempre.
 */
export function bubbleFor(output: Pick<Output, "state" | keyof Speech>, prefs: Prefs): BubblePlan {
  if (output.state === "desconectado") {
    return { message: output.message, sticky: false, announce: !prefs.naoPerturbe, ttlMs: OFFLINE_BUBBLE_MS, throttled: false };
  }
  if (!canSpeak(prefs)) return SILENT;
  const working = output.state === "trabalhando" || output.state === "pensando";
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

/** A animação em loop de fato: desconectado não reage; arrastar vence o resto; olhar para o cursor só vale em ocioso. */
export function displayAnim(
  output: Pick<Output, "state" | "anim">,
  gaze: GazeAnim | null,
  dragging: boolean,
): AnimName {
  if (output.state === "desconectado") return output.anim;
  if (dragging) return "pendurado";
  if (gaze !== null && output.state === "ocioso" && output.anim === "ocioso") return gaze;
  return output.anim;
}
