// Liga a máquina de estados ao sprite e ao balão: eventos, cliques, olhar, arrasto,
// preferências e o passeio pelo catálogo. Fala com o resto só por portas (interfaces),
// então roda nos testes sem DOM nem Tauri.

import type { BubbleOptions } from "./bubble";
import { ANIM_LABELS, CATALOG_STEP_MS, CatalogTour, DEMO_HELPERS } from "./catalog";
import type { Helper } from "./helpers";
import type { GazeAnim } from "./interaction";
import type { Speech } from "./messages";
import {
  type BubblePlan,
  BubbleThrottle,
  bubbleFor,
  bubbleForClick,
  canSpeak,
  DEFAULT_PREFS,
  displayAnim,
  introFor,
  type Prefs,
  SLEEPING_HINT,
} from "./presentation";
import type { Scheduler } from "./sprite";
import { type AnimName, type ClaudeEvent, isAsleep, type Output, type PetMachine } from "./stateMachine";

export interface PetView {
  play(anim: AnimName): void;
  setLoop(anim: AnimName): void;
  playIntro(intro: AnimName, then: AnimName): void;
  /** Um pet pequeno para cada agente trabalhando. `animated: false`: aparecem e somem no lugar, sem andar. */
  setHelpers(helpers: readonly Helper[], animated: boolean): void;
  /** A bandeirinha de tarefa pronta ao lado do pet. `animated: false`: já aparece erguida. */
  setFlag(up: boolean, animated: boolean): void;
}

export interface BubbleView {
  show(message: string | null, options: BubbleOptions): void;
}

export interface PetActions {
  /** Traz para a frente a janela do projeto; false se não achou. */
  focusWaitingWindow(project: string | null): Promise<boolean>;
}

export const FOCUS_FAILED_MESSAGE = "Não achei a janela que está esperando. Volte para ela pela barra de tarefas.";
/** O mesmo, numa linha só, embaixo da frase de quem foi clicado. */
export const FOCUS_FAILED_NOTE = "Abra a janela pela barra de tarefas";
export const NOTHING_YET_MESSAGE = "Ainda não recebi nada do Claude Code.";
/** Depois do clique que traz uma janela, o segundo clique de um duplo clique não vira pulo nem traz outra. */
export const FOCUS_CLICK_COOLDOWN_MS = 600;
/** Quanto fica no balão a resposta a um clique. */
export const REPLY_BUBBLE_MS = 6_000;

const QUIET: BubbleOptions = { sticky: false, announce: false };

export class PetController {
  private prefs: Prefs = DEFAULT_PREFS;
  private shown: Output;
  private loop: AnimName;
  private gaze: GazeAnim | null = null;
  private dragging = false;
  private readonly tour = new CatalogTour();
  private tourTimer: number | null = null;
  private readonly throttle: BubbleThrottle;
  private clickBlockedUntil = Number.NEGATIVE_INFINITY;
  /** Até quando o balão é a resposta a um clique; null: não é. */
  private replyUntil: number | null = null;

  constructor(
    private readonly machine: PetMachine,
    private readonly view: PetView,
    private readonly bubble: BubbleView,
    private readonly actions: PetActions,
    private readonly scheduler: Scheduler,
    private readonly now: () => number,
  ) {
    this.throttle = new BubbleThrottle(now);
    this.shown = machine.current();
    this.loop = this.shown.anim;
  }

  /** Mostra o estado inicial. */
  start(): void {
    this.restore();
  }

  /** Evento do Claude Code: encerra o passeio pelo catálogo, se houver. */
  handleEvent(event: ClaudeEvent): void {
    const interrupted = this.stopTour();
    const output = this.machine.handle(event);
    if (output !== null) this.applyMachine(output);
    else if (interrupted) this.restore();
    this.showCompany();
  }

  /** Avança os timers da máquina (a cada segundo). */
  tick(): void {
    if (this.tour.running) return;
    this.applyMachine(this.machine.tick());
    this.endReply();
    this.showCompany();
  }

  /**
   * Clique simples: encerra a demonstração do catálogo; com a lâmpada, apaga-a e traz a janela;
   * com a bandeirinha, diz que tarefa acabou e traz a janela dela;
   * dormindo explica que só o duplo clique acorda; desconectado repete o que fazer; senão, pulo e a última mensagem.
   */
  click(): void {
    if (this.tour.running) {
      this.stopTour();
      this.restore();
      return;
    }
    if (this.now() < this.clickBlockedUntil) return;
    const { state } = this.machine.current();
    if (state === "lampada") {
      this.acknowledgeLamp();
      return;
    }
    const ready = this.machine.collectReady();
    if (ready !== null) {
      this.showReadyTask(ready);
      return;
    }
    if (isAsleep(state)) {
      this.showBubble(bubbleForClick({ message: SLEEPING_HINT }, this.prefs));
      return;
    }
    if (state === "desconectado") {
      this.showBubble({ ...bubbleFor(this.machine.current(), this.prefs), announce: false });
      return;
    }
    const output = this.machine.poke();
    if (output === null) return;
    const speech = output.message === null ? { message: NOTHING_YET_MESSAGE } : output;
    this.reply(output, speech);
  }

  /** Duplo clique: acorda o mascote que dorme. */
  doubleClick(): void {
    if (this.tour.running) return;
    const output = this.machine.wake();
    if (output !== null) this.present(output, output.intro, bubbleForClick({ message: null }, this.prefs));
  }

  /** Para que lado o cursor está (null: olhando para frente). Só vale em ocioso. */
  setGaze(gaze: GazeAnim | null): void {
    this.gaze = gaze;
    this.refreshLoop();
  }

  /** Enquanto arrasta, toca `pendurado`. */
  setDragging(dragging: boolean): void {
    if (dragging === this.dragging) return;
    this.dragging = dragging;
    this.refreshLoop();
  }

  /** Só age quando algo mudou: reaplicar as mesmas preferências não reanuncia a lâmpada. */
  setPrefs(prefs: Prefs): void {
    if (prefs.balao === this.prefs.balao && prefs.naoPerturbe === this.prefs.naoPerturbe) return;
    this.prefs = prefs;
    if (this.tour.running) return;
    if (!canSpeak(prefs)) this.bubble.show(null, QUIET);
    // A lâmpada volta ao balão sem ser lida de novo pelo leitor de tela.
    else if (this.shown.state === "lampada") this.showBubble({ ...bubbleFor(this.shown, prefs), announce: false });
  }

  /** Há ligação com o Claude Code? `reason` diz por que não (null: há). No meio do catálogo, vale ao fim dele. */
  setConnection(reason: string | null): void {
    const output = this.machine.setConnection(reason);
    if (this.tour.running) return;
    this.applyMachine(output);
    this.showCompany();
  }

  setSleepMinutes(minutes: number): void {
    this.machine.setSleepMinutes(minutes);
    this.tick();
  }

  /**
   * Aviso do próprio app (não vem do Claude Code): aparece no balão mesmo desligado ou em "Não perturbe".
   * Só os erros vão para o leitor de tela, e não em "Não perturbe".
   */
  notice(message: string, { error }: { error: boolean }): void {
    this.replyUntil = null;
    this.bubble.show(message, { sticky: error, announce: error && !this.prefs.naoPerturbe });
  }

  /** "Ver todas as animações": cada animação do catálogo por ~2 s, com o nome no balão. */
  startCatalog(): void {
    this.stopTour();
    this.replyUntil = null;
    this.showCatalogStep(this.tour.start());
  }

  private applyMachine(output: Output | null): void {
    if (output !== null) this.present(output, introFor(output, this.prefs), bubbleFor(output, this.prefs));
  }

  /** Mostra o estado atual da máquina, sem intro (voltar de uma demonstração, partida). */
  private restore(): void {
    const output = this.machine.current();
    this.present(output, null, bubbleFor(output, this.prefs));
    this.showCompany();
  }

  /** O que fica ao lado do mascote: os ajudantes e a bandeirinha. No "Não perturbe" eles não se mexem para chegar nem sair. */
  private showCompany(): void {
    const animated = !this.prefs.naoPerturbe;
    this.view.setHelpers(this.machine.helpers(), animated);
    this.view.setFlag(this.machine.hasFlag(), animated);
  }

  private present(output: Output, intro: AnimName | null, bubble: BubblePlan): void {
    this.shown = output;
    this.loop = displayAnim(output, this.gaze, this.dragging);
    this.safely(() => {
      if (intro !== null && !this.dragging) this.view.playIntro(intro, this.loop);
      else this.view.play(this.loop);
    }, output.anim);
    this.showBubble(bubble);
  }

  /** Troca só o loop (olhar, arrastar), sem mexer no balão nem cortar uma intro. */
  private refreshLoop(): void {
    const next = displayAnim(this.shown, this.gaze, this.dragging);
    if (next === this.loop) return;
    this.loop = next;
    if (this.tour.running) return;
    this.safely(() => (this.dragging ? this.view.play(next) : this.view.setLoop(next)), next);
  }

  /** Balão de trabalho fora do intervalo não aparece (e some o que estava na tela, menos a resposta a um clique). */
  private showBubble(plan: BubblePlan): void {
    const skipped = plan.throttled && plan.message !== null && !this.throttle.allow();
    if (skipped && this.replyUntil !== null) return;
    this.replyUntil = null;
    this.bubble.show(skipped ? null : plan.message, plan);
  }

  /** Responde a um clique no balão. */
  private reply(output: Output, speech: Speech): void {
    this.present(output, output.intro, bubbleForClick(speech, this.prefs));
    this.replyUntil = this.now() + REPLY_BUBBLE_MS;
  }

  /** Acabou o tempo da resposta: se ela cobriu o pedido de outra conversa, ele volta ao balão. */
  private endReply(): void {
    if (this.replyUntil === null || this.now() < this.replyUntil) return;
    this.replyUntil = null;
    if (this.shown.state === "lampada") this.showBubble(bubbleFor(this.shown, this.prefs));
  }

  private acknowledgeLamp(): void {
    this.clickBlockedUntil = this.now() + FOCUS_CLICK_COOLDOWN_MS;
    const project = this.machine.waitingProject();
    const { message, title } = this.shown;
    this.applyMachine(this.machine.acknowledge());
    void this.focusWaitingWindow(project, canSpeak(this.prefs) ? { message, title } : { message: null });
  }

  private async focusWaitingWindow(project: string | null, request: Speech): Promise<void> {
    if (await this.bringWindow(project)) return;
    this.showFocusFailure(request.message === null ? { message: FOCUS_FAILED_MESSAGE } : { ...request, note: FOCUS_FAILED_NOTE });
  }

  /** Some sozinho: quem clicou quer o mascote quieto. */
  private showFocusFailure({ message, title, note }: Speech): void {
    this.bubble.show(message, { title, note, sticky: false, announce: !this.prefs.naoPerturbe, ttlMs: REPLY_BUBBLE_MS });
    this.replyUntil = this.now() + REPLY_BUBBLE_MS;
  }

  private showReadyTask(output: Output): void {
    this.clickBlockedUntil = this.now() + FOCUS_CLICK_COOLDOWN_MS;
    this.reply(output, output);
    this.showCompany();
    void this.focusReadyWindow(output);
  }

  private async focusReadyWindow({ message, title }: Speech): Promise<void> {
    // Um pedido que chegou nesse meio-tempo é mais urgente.
    if ((await this.bringWindow(title ?? null)) || this.shown.state === "lampada") return;
    this.showFocusFailure({ message, title, note: FOCUS_FAILED_NOTE });
  }

  /** false se não achou a janela ou se o Rust falhou. */
  private async bringWindow(project: string | null): Promise<boolean> {
    try {
      return await this.actions.focusWaitingWindow(project);
    } catch (error) {
      console.error("[ClaudePet] Falha ao trazer a janela do projeto", error);
      return false;
    }
  }

  private showCatalogStep(anim: AnimName): void {
    this.safely(() => this.view.play(anim), anim);
    this.bubble.show(ANIM_LABELS[anim], QUIET);
    // A etapa é curta: na demonstração eles já surgem trabalhando.
    if (anim === "ajudantes" && this.machine.helpers().length === 0) this.view.setHelpers(DEMO_HELPERS, false);
    else this.showCompany();
    // O confete da demonstração é o de uma tarefa longa.
    if (anim === "feliz") this.view.setFlag(true, true);
    this.tourTimer = this.scheduler.setTimeout(() => this.advanceCatalog(), CATALOG_STEP_MS);
  }

  private advanceCatalog(): void {
    this.tourTimer = null;
    const anim = this.tour.next();
    if (anim === null) this.restore();
    else this.showCatalogStep(anim);
  }

  /** Encerra o passeio. true se havia um. */
  private stopTour(): boolean {
    if (!this.tour.running) return false;
    this.tour.stop();
    if (this.tourTimer !== null) {
      this.scheduler.clearTimeout(this.tourTimer);
      this.tourTimer = null;
    }
    return true;
  }

  private safely(action: () => void, anim: AnimName): void {
    try {
      action();
    } catch (error) {
      console.error(`[ClaudePet] Falha ao tocar a animação "${anim}"`, error);
    }
  }
}
