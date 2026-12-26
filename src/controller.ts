// Liga a máquina de estados ao sprite e ao balão: eventos, cliques, olhar, arrasto,
// preferências e o passeio pelo catálogo. Fala com o resto só por portas (interfaces),
// então roda nos testes sem DOM nem Tauri.

import type { BubbleOptions } from "./bubble";
import { ANIM_LABELS, CATALOG_STEP_MS, CatalogTour, DEMO_HELPERS } from "./catalog";
import type { Helper } from "./helpers";
import { HoverDetail } from "./hoverDetail";
import { IdleLife, isNight } from "./idleLife";
import { type GazeAnim, PettingDetector } from "./interaction";
import type { Point } from "./json";
import type { Speech } from "./messages";
import {
  type BubblePlan,
  BubbleThrottle,
  bubbleFor,
  bubbleForClick,
  bubbleForHover,
  canSpeak,
  DEFAULT_PREFS,
  displayAnim,
  enjoysPetting,
  introFor,
  isResting,
  isUrgent,
  type Prefs,
  SLEEPING_HINT,
} from "./presentation";
import type { ReadyTask } from "./readyTasks";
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
  /** Tokens novos que a tarefa começada há `agoMs` gastou; null se não der para contar. */
  taskTokens(session: string, agoMs: number): Promise<number | null>;
  /** O tamanho da conversa, em tokens; null se não der para saber. */
  conversationTokens(session: string): Promise<number | null>;
}

export const FOCUS_FAILED_MESSAGE = "Não achei a janela que está esperando. Volte para ela pela barra de tarefas.";
/** O mesmo, numa linha só, embaixo da frase de quem foi clicado. */
export const FOCUS_FAILED_NOTE = "Abra a janela pela barra de tarefas";
export const NOTHING_YET_MESSAGE = "Ainda não recebi nada do Claude Code.";
/** Depois do clique que traz uma janela, o segundo clique de um duplo clique não vira pulo nem traz outra. */
export const FOCUS_CLICK_COOLDOWN_MS = 600;
/** Quanto fica no balão a resposta a um clique. */
export const REPLY_BUBBLE_MS = 6_000;
/** O aviso do fim da tarefa pode chegar antes de o Claude Code gravar a última resposta: a conta espera por ela. */
export const TASK_COUNT_DELAY_MS = 400;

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
  /** O aviso do próprio app que está no balão; null: não é um. */
  private notified: { error: boolean } | null = null;
  private readonly hover: HoverDetail;
  private readonly petting = new PettingDetector();
  private readonly life: IdleLife;

  constructor(
    private readonly machine: PetMachine,
    private readonly view: PetView,
    private readonly bubble: BubbleView,
    private readonly actions: PetActions,
    private readonly scheduler: Scheduler,
    private readonly now: () => number,
    private readonly date: () => Date,
  ) {
    this.throttle = new BubbleThrottle(now);
    this.life = new IdleLife(now, date);
    this.hover = new HoverDetail(
      {
        detail: () => (this.canDetail() ? this.machine.detail() : null),
        show: (speech) => this.showBubble(bubbleForHover(speech, this.prefs)),
        hide: () => this.showLampOrNothing(),
        conversationTokens: (session) => this.actions.conversationTokens(session),
      },
      scheduler,
    );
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
    this.endScene();
    const output = this.machine.handle(event);
    if (output !== null) this.applyMachine(output);
    else if (interrupted) this.restore();
    this.showCompany();
    const ready = this.machine.takeFreshTask();
    if (ready !== null) this.scheduler.setTimeout(() => void this.countTask(ready), TASK_COUNT_DELAY_MS);
  }

  /** Avança os timers da máquina (a cada segundo). */
  tick(): void {
    if (this.tour.running) return;
    this.applyMachine(this.machine.tick());
    this.endReply();
    this.showCompany();
    this.hover.update();
    this.life.update(isResting(this.shown) && !this.dragging && !this.prefs.naoPerturbe);
    this.refreshLoop();
  }

  /**
   * Clique simples: encerra a demonstração do catálogo; com a lâmpada, apaga-a e traz a janela;
   * com a bandeirinha, diz que tarefa acabou e traz a janela dela;
   * dormindo explica que só o duplo clique acorda; desconectado repete o que fazer; senão, pulo e a última mensagem.
   */
  click(): void {
    this.endHover();
    this.endScene();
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

  /** O cursor em cima dele: parado, mostra os detalhes; indo e voltando, é carinho. */
  moveCursor(cursor: Point | null, isOverBody: boolean, pressed: boolean): void {
    if (this.dragging) return;
    // Com o botão apertado, é outra coisa sendo arrastada por cima dele.
    if (pressed) this.petting.reset();
    else if (this.petting.move(cursor, isOverBody, this.now())) this.pet();
    this.hover.moveTo(isOverBody ? cursor : null);
  }

  /** Enquanto arrasta, toca `pendurado`. */
  setDragging(dragging: boolean): void {
    if (dragging === this.dragging) return;
    this.dragging = dragging;
    this.petting.reset();
    if (dragging) this.endHover();
    this.life.interrupt();
    this.refreshLoop();
  }

  /** Só age quando algo mudou: reaplicar as mesmas preferências não reanuncia a lâmpada. */
  setPrefs(prefs: Prefs): void {
    if (prefs.balao === this.prefs.balao && prefs.naoPerturbe === this.prefs.naoPerturbe) return;
    this.prefs = prefs;
    this.endHover();
    if (this.tour.running) return;
    if (!canSpeak(prefs) || this.shown.state === "lampada") this.showLampOrNothing();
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
    this.hover.dismiss();
    this.replyUntil = null;
    this.bubble.show(message, { sticky: error, announce: error && !this.prefs.naoPerturbe });
    this.notified = { error };
  }

  /** "Ver todas as animações": cada animação do catálogo por ~2 s, com o nome no balão. */
  startCatalog(): void {
    this.stopTour();
    this.hover.dismiss();
    this.life.interrupt();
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
    this.loop = this.loopFor(output);
    this.safely(() => {
      if (intro !== null && !this.dragging) this.view.playIntro(intro, this.loop);
      else this.view.play(this.loop);
    }, output.anim);
    this.speak(output, bubble);
  }

  /** Um erro do próprio app fica no balão até um clique ou evento: o cursor em cima não o tira de lá. */
  private canDetail(): boolean {
    return !this.tour.running && !this.dragging && !this.prefs.naoPerturbe && this.notified?.error !== true;
  }

  /** Com o cursor em cima dele, os detalhes acompanham a mudança; só um aviso toma o lugar deles. */
  private speak({ state }: Output, bubble: BubblePlan): void {
    if (this.hover.isOpen && !isUrgent(state)) {
      this.hover.update();
      return;
    }
    // Estes já dizem tudo: os detalhes não abrem em seguida por cima da leitura deles em voz alta.
    if (this.hover.isOpen || state === "lampada" || state === "desconectado") this.hover.dismiss();
    this.showBubble(bubble);
  }

  private loopFor(output: Output): AnimName {
    const { gaze, dragging } = this;
    return displayAnim(output, { gaze, dragging, scene: this.life.scene, night: isNight(this.date()) });
  }

  /** Troca só o loop (olhar, arrastar, cenas), sem mexer no balão nem cortar uma intro. */
  private refreshLoop(): void {
    const next = this.loopFor(this.shown);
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
    this.say(skipped ? null : plan.message, plan);
  }

  private say(message: string | null, options: BubbleOptions): void {
    this.notified = null;
    this.bubble.show(message, options);
  }

  /** O que fica no balão quando algo que o cobria sai: o pedido, sem ser lido de novo pelo leitor de tela, ou nada. */
  private showLampOrNothing(): void {
    if (this.shown.state === "lampada") this.showBubble({ ...bubbleFor(this.shown, this.prefs), announce: false });
    else this.say(null, QUIET);
  }

  /** Fecha os detalhes até o cursor sair e voltar. */
  private endHover(): void {
    const wasOpen = this.hover.isOpen;
    this.hover.dismiss();
    if (wasOpen) this.showLampOrNothing();
  }

  /** O café ou o livro acaba na hora: aconteceu alguma coisa. */
  private endScene(): void {
    this.life.interrupt();
    this.refreshLoop();
  }

  /** Um carinho: ele fecha os olhos e solta um coração. */
  private pet(): void {
    if (this.tour.running || !enjoysPetting(this.shown.state)) return;
    this.endHover();
    this.endScene();
    this.safely(() => this.view.playIntro("carinho", this.loop), "carinho");
  }

  private async countTask(task: ReadyTask): Promise<void> {
    let tokens: number | null = null;
    try {
      tokens = await this.actions.taskTokens(task.session, this.now() - task.startedAt);
    } catch (error) {
      console.error("[ClaudePet] Falha ao contar os tokens da tarefa", error);
    }
    if (tokens !== null) this.showTaskTokens(task, tokens);
  }

  /** Completa o balão da tarefa pronta, se ele ainda está na tela. A animação segue como está. */
  private showTaskTokens(task: ReadyTask, tokens: number): void {
    const output = this.machine.setTaskTokens(task, tokens);
    if (output === null || this.tour.running) return;
    if (output.anim !== this.shown.anim || output.state !== this.shown.state) {
      this.applyMachine(output);
      return;
    }
    this.shown = output;
    if (this.replyUntil === null && this.notified === null) this.speak(output, bubbleFor(output, this.prefs));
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
    this.hover.dismiss();
    this.say(message, { title, note, sticky: false, announce: !this.prefs.naoPerturbe, ttlMs: REPLY_BUBBLE_MS });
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
    this.say(ANIM_LABELS[anim], QUIET);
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
