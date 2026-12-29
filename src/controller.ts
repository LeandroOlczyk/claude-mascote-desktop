// Liga a máquina de estados ao sprite e ao balão: eventos, cliques, olhar, arrasto,
// preferências e o passeio pelo catálogo. Fala com o resto só por portas (interfaces),
// então roda nos testes sem DOM nem Tauri.

import type { BubbleOptions } from "./bubble";
import { type Birthday, costumeFor } from "./calendar";
import { type CatalogStep, CatalogTour, DEMO_HELPERS } from "./catalog";
import type { Costume } from "./costume";
import type { Helper } from "./helpers";
import { HoverDetail } from "./hoverDetail";
import { IdleLife, type IdleScene, type Rest, SCENE_MS } from "./idleLife";
import { type GazeAnim, PettingDetector } from "./interaction";
import type { Point } from "./json";
import { sceneMessage, type Speech } from "./messages";
import {
  type BubblePlan,
  BubbleThrottle,
  bubbleFor,
  bubbleForClick,
  bubbleForHover,
  canSpeak,
  DEFAULT_PREFS,
  displayAnim,
  introFor,
  isUrgent,
  isWorking,
  pettingAnim,
  type Prefs,
  restOf,
  SLEEPING_HINT,
} from "./presentation";
import type { ProgressStyle } from "./progressBar";
import { type Moment, QUIP_MS, type Quip, type QuipKind } from "./quips";
import type { ReadyTask } from "./readyTasks";
import type { Scheduler } from "./sprite";
import { type AnimName, type ClaudeEvent, type Detail, isAsleep, type Output, type PetMachine } from "./stateMachine";
import type { Progress } from "./taskSteps";

export interface PetView {
  play(anim: AnimName): void;
  setLoop(anim: AnimName): void;
  playIntro(intro: AnimName, then: AnimName): void;
  /** O enfeite que ele usa nas animações que têm lugar para um; null: nenhum. */
  setCostume(costume: Costume | null): void;
  /** Um pet pequeno para cada agente trabalhando. `animated: false`: aparecem e somem no lugar, sem andar. */
  setHelpers(helpers: readonly Helper[], animated: boolean): void;
  /** A bandeirinha de tarefa pronta ao lado do pet. `animated: false`: já aparece erguida. */
  setFlag(up: boolean, animated: boolean): void;
  /** Quanto falta na tarefa, embaixo dos pés dele; null: nada a mostrar. */
  setProgress(progress: Progress | null): void;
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

/** As frases que ele solta de vez em quando. */
export interface QuipSource {
  update(moment: Moment, isBubbleFree: boolean): Quip | null;
}

export const FOCUS_FAILED_MESSAGE = "Não achei a janela que está esperando. Volte para ela pela barra de tarefas.";
/** O mesmo, numa linha só, embaixo da frase de quem foi clicado. */
export const FOCUS_FAILED_NOTE = "Abra a janela pela barra de tarefas";
export const NOTHING_YET_MESSAGE = "Ainda não recebi nada do Claude Code.";
/** Depois do clique que traz uma janela, o segundo clique de um duplo clique não vira pulo nem traz outra. */
export const FOCUS_CLICK_COOLDOWN_MS = 600;
/** Quanto fica no balão a resposta a um clique ou um aviso do app. */
export const REPLY_BUBBLE_MS = 6_000;
/** O que ele mostra a quem acabou de escolher outro jeito de ver o andamento e não tem uma tarefa com passos. */
export const EXAMPLE_PROGRESS: Progress = { done: 1, total: 3 };
export const EXAMPLE_MESSAGE = "É assim que vou mostrar quanto falta na tarefa";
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
  /** Até quando o balão é a resposta a um clique ou um aviso do app que some sozinho; null: não é. */
  private replyUntil: number | null = null;
  /** O aviso do próprio app que está no balão; null: não é um. */
  private notified: { message: string; error: boolean } | null = null;
  /** A frase solta que está no balão, e até quando; null: não é uma. */
  private quip: { kind: QuipKind; until: number } | null = null;
  /** Como o usuário quer ver o andamento; null: as configurações ainda não chegaram. */
  private progressStyle: ProgressStyle | null = null;
  /** Até quando mostrar o exemplo de andamento. Ele acaba antes se o balão que o explica muda. */
  private exampleUntil = Number.NEGATIVE_INFINITY;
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
    private readonly quips: QuipSource,
  ) {
    this.throttle = new BubbleThrottle(now);
    this.life = new IdleLife(now, date);
    this.hover = new HoverDetail(
      {
        detail: () => (this.canDetail() ? this.detail() : null),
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
    this.passTime(this.machine.tick());
    this.endReply();
    this.showCompany();
    this.hover.update();
    const scene = this.life.update(this.rest(), this.replyUntil === null);
    this.refreshLoop();
    if (scene !== null) this.greet(scene);
    this.quipNow();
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

  setBirthday(birthday: Birthday | null): void {
    this.life.setBirthday(birthday);
  }

  /** Quem escolhe outro jeito de ver o andamento já vê como fica: na tarefa de agora ou num exemplo. */
  setProgressStyle(style: ProgressStyle): void {
    const isChoice = this.progressStyle !== null && this.progressStyle !== style;
    this.progressStyle = style;
    if (!isChoice) return;
    this.endHover();
    this.exampleUntil = Number.NEGATIVE_INFINITY;
    if (style !== "nenhum" && !this.tour.running && this.machine.progress() === null) {
      if (this.notified?.error !== true) this.notice(EXAMPLE_MESSAGE, { error: false });
      this.exampleUntil = this.now() + REPLY_BUBBLE_MS;
    } else if (style === "nenhum" && this.notified?.message === EXAMPLE_MESSAGE) {
      this.showLampOrNothing();
    }
    this.showProgress();
  }

  /**
   * Aviso do próprio app (não vem do Claude Code): aparece no balão mesmo desligado ou em "Não perturbe".
   * Só os erros vão para o leitor de tela, e não em "Não perturbe".
   */
  notice(message: string, { error }: { error: boolean }): void {
    this.hover.dismiss();
    this.say(message, { sticky: error, announce: error && !this.prefs.naoPerturbe });
    this.notified = { message, error };
    if (!error) this.replyUntil = this.now() + REPLY_BUBBLE_MS;
  }

  /** "Ver todas as animações": cada animação do catálogo por ~2 s, com o nome no balão. */
  startCatalog(): void {
    this.stopTour();
    this.hover.dismiss();
    this.life.interrupt();
    this.showCatalogStep(this.tour.start());
  }

  private applyMachine(output: Output | null): void {
    if (output !== null) this.present(output, introFor(output, this.prefs), bubbleFor(output, this.prefs));
  }

  /** O tempo passar (a comemoração acaba, ele adormece) não apaga o balão de uma festa, uma frase dele nem um aviso do app. */
  private passTime(output: Output | null): void {
    if (output === null) return;
    const bubble = bubbleFor(output, this.prefs);
    const covered = this.life.scene !== null || this.notified !== null || this.quipKind() !== null;
    const keeps = bubble.message === null && covered;
    this.present(output, introFor(output, this.prefs), keeps ? null : bubble);
  }

  /** Mostra o estado atual da máquina, sem intro (voltar de uma demonstração, partida). */
  private restore(): void {
    const output = this.machine.current();
    this.present(output, null, bubbleFor(output, this.prefs));
    this.showCompany();
  }

  /**
   * O que vai com o mascote: o enfeite (o do dia, se não for outro), os ajudantes, a bandeirinha e o andamento.
   * No "Não perturbe" os ajudantes e a bandeirinha não se mexem para chegar nem sair.
   */
  private showCompany(costume: Costume | null = costumeFor(this.date())): void {
    const animated = !this.prefs.naoPerturbe;
    this.view.setCostume(costume);
    this.view.setHelpers(this.machine.helpers(), animated);
    this.view.setFlag(this.machine.hasFlag(), animated);
    this.showProgress();
  }

  private showProgress(): void {
    const example = this.now() < this.exampleUntil ? EXAMPLE_PROGRESS : null;
    this.view.setProgress(this.machine.progress() ?? example);
  }

  /** Quem não quer ver o andamento também não o vê no balão. */
  private detail(): Detail | null {
    const detail = this.machine.detail();
    return this.progressStyle === "nenhum" ? detail && { ...detail, progress: null } : detail;
  }

  /** `bubble` null: o balão fica como está. */
  private present(output: Output, intro: AnimName | null, bubble: BubblePlan | null): void {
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
  private speak({ state }: Output, bubble: BubblePlan | null): void {
    if (this.hover.isOpen && !isUrgent(state)) {
      this.hover.update();
      return;
    }
    // Estes já dizem tudo: os detalhes não abrem em seguida por cima da leitura deles em voz alta.
    if (this.hover.isOpen || state === "lampada" || state === "desconectado") this.hover.dismiss();
    if (bubble !== null) this.showBubble(bubble);
  }

  private loopFor(output: Output): AnimName {
    const { gaze, dragging } = this;
    return displayAnim(output, { gaze, dragging, scene: this.life.scene });
  }

  /** O descanso dele agora; arrastado ou no "Não perturbe", nenhuma cena começa. */
  private rest(): Rest {
    return this.dragging || this.prefs.naoPerturbe ? null : restOf(this.shown);
  }

  /** O que ele diz no começo de uma festa. Não cobre um erro do app. */
  private greet(scene: IdleScene): void {
    const message = sceneMessage(scene, this.date());
    if (message === null || !canSpeak(this.prefs) || this.notified?.error === true) return;
    this.hover.dismiss();
    this.say(message, { ...QUIET, ttlMs: SCENE_MS[scene] });
  }

  /** De vez em quando ele solta uma frase, nunca por cima de outra, de um aviso, de uma resposta ou dos detalhes. */
  private quipNow(): void {
    const isSpeaking = this.replyUntil !== null || this.notified?.error === true || this.quipKind() !== null;
    const isBubbleFree = canSpeak(this.prefs) && !this.dragging && !this.hover.isOpen && !isSpeaking;
    const restedMs = this.life.scene === null ? this.life.restedMs : 0;
    const hardTasks = isWorking(this.shown.state) ? this.machine.hardTasks() : [];
    const quip = this.quips.update({ restedMs, hardTasks }, isBubbleFree);
    if (quip === null) return;
    this.say(quip.message, { ...QUIET, ttlMs: QUIP_MS });
    this.quip = { kind: quip.kind, until: this.now() + QUIP_MS };
  }

  /** O tipo da frase solta que ainda está no balão; null: nenhuma. */
  private quipKind(): QuipKind | null {
    return this.quip !== null && this.now() < this.quip.until ? this.quip.kind : null;
  }

  /** Troca só o loop (olhar, arrastar, cenas), sem mexer no balão nem cortar uma intro. */
  private refreshLoop(): void {
    const next = this.loopFor(this.shown);
    if (next === this.loop) return;
    this.loop = next;
    if (this.tour.running) return;
    this.safely(() => (this.dragging ? this.view.play(next) : this.view.setLoop(next)), next);
  }

  /** Balão de trabalho fora do intervalo não aparece (e some o que estava na tela, menos uma resposta ou um aviso). */
  private showBubble(plan: BubblePlan): void {
    // Cada ferramenta traz um balão de trabalho: a reclamação fica o bastante para ser lida.
    if (plan.throttled && this.quipKind() === "reclamacao") return;
    const skipped = plan.throttled && plan.message !== null && !this.throttle.allow();
    if (skipped && this.replyUntil !== null) return;
    this.say(skipped ? null : plan.message, plan);
  }

  private say(message: string | null, options: BubbleOptions): void {
    this.notified = null;
    this.replyUntil = null;
    this.quip = null;
    this.exampleUntil = Number.NEGATIVE_INFINITY;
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

  /** O café, o livro ou a festa acaba na hora: aconteceu alguma coisa. */
  private endScene(): void {
    this.life.interrupt();
    this.refreshLoop();
  }

  /** Um carinho: ele fecha os olhos e solta um coração, sem acordar se estiver dormindo. */
  private pet(): void {
    const anim = pettingAnim(this.shown.state);
    if (this.tour.running || anim === null) return;
    this.endHover();
    this.endScene();
    this.safely(() => this.view.playIntro(anim, this.loop), anim);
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

  /** Acabou o tempo da resposta ou do aviso: se cobriu um pedido, ele volta ao balão. */
  private endReply(): void {
    if (this.replyUntil === null || this.now() < this.replyUntil) return;
    this.replyUntil = null;
    if (this.shown.state === "lampada") this.showLampOrNothing();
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

  private showCatalogStep({ anim, label, ms, costume }: CatalogStep): void {
    this.safely(() => this.view.play(anim), anim);
    this.say(label, { ...QUIET, ttlMs: ms });
    this.showCompany(costume);
    // A etapa é curta: na demonstração eles já surgem trabalhando.
    if (anim === "ajudantes" && this.machine.helpers().length === 0) this.view.setHelpers(DEMO_HELPERS, false);
    // O confete da demonstração é o de uma tarefa longa.
    if (anim === "feliz") this.view.setFlag(true, true);
    this.tourTimer = this.scheduler.setTimeout(() => this.advanceCatalog(), ms);
  }

  private advanceCatalog(): void {
    this.tourTimer = null;
    const step = this.tour.next();
    if (step === null) this.restore();
    else this.showCatalogStep(step);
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
