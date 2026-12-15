// Toca as tags do Aseprite num canvas do tamanho do quadro.
// O CSS amplia o canvas na escala da skin, com image-rendering: pixelated.
// A lógica de "qual quadro e quando" fica em FramePlayer (sem DOM): um único
// setTimeout pendente por vez, e nenhum quando não há o que animar.

import { framesFor, type LoadedSkin, type SheetFrame } from "./skin";
import type { AnimName } from "./stateMachine";

export interface Scheduler {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

export class FramePlayer {
  private tag = "";
  private frames: readonly SheetFrame[] = [];
  private index = 0;
  private onEnd: (() => void) | null = null;
  private timer: number | null = null;
  private reducedMotion = false;

  constructor(
    private readonly draw: (frame: SheetFrame) => void,
    private readonly scheduler: Scheduler,
    private readonly fallbackFrameMs: number,
  ) {}

  /** Toca em loop. Não reinicia se já é a animação em loop. */
  loop(tag: string, frames: readonly SheetFrame[]): void {
    if (tag === this.tag && this.onEnd === null) return;
    this.start(tag, frames, null);
  }

  /** Toca uma vez e chama `onEnd` no fim. */
  once(tag: string, frames: readonly SheetFrame[], onEnd: () => void): void {
    this.start(tag, frames, onEnd);
  }

  /** Com movimento reduzido, os loops mostram só o primeiro quadro (as intros continuam). */
  setReducedMotion(reduced: boolean): void {
    if (reduced === this.reducedMotion) return;
    this.reducedMotion = reduced;
    if (this.onEnd !== null) return;
    this.cancel();
    if (reduced) this.showFrame(0);
    this.scheduleNext();
  }

  private start(tag: string, frames: readonly SheetFrame[], onEnd: (() => void) | null): void {
    this.cancel();
    this.tag = tag;
    this.frames = frames;
    this.onEnd = onEnd;
    this.showFrame(0);
    this.scheduleNext();
  }

  private showFrame(index: number): void {
    this.index = index;
    const frame = this.frames[index];
    if (frame !== undefined) this.draw(frame);
  }

  private scheduleNext(): void {
    const animated = this.onEnd !== null || (this.frames.length > 1 && !this.reducedMotion);
    if (!animated) return;
    const wait = this.frames[this.index]?.duration ?? this.fallbackFrameMs;
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      this.advance();
    }, wait);
  }

  private advance(): void {
    const next = this.index + 1;
    if (next < this.frames.length) {
      this.showFrame(next);
    } else if (this.onEnd !== null) {
      const done = this.onEnd;
      this.onEnd = null;
      this.tag = ""; // permite que a animação seguinte use a mesma tag da intro
      done();
      return;
    } else {
      this.showFrame(0);
    }
    this.scheduleNext();
  }

  private cancel(): void {
    if (this.timer === null) return;
    this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }
}

const browserScheduler: Scheduler = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

export class Sprite {
  private readonly player: FramePlayer;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly skin: LoadedSkin,
  ) {
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("Este WebView não oferece canvas 2D.");

    const [width, height] = skin.config.quadro;
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width * skin.config.escala}px`;
    canvas.style.height = `${height * skin.config.escala}px`;
    // Redimensionar o canvas zera o contexto, então isto vem depois.
    ctx.imageSmoothingEnabled = false;

    this.player = new FramePlayer(
      (frame) => {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(this.skin.image, frame.x, frame.y, frame.w, frame.h, 0, 0, width, height);
      },
      browserScheduler,
      1000 / skin.config.fps,
    );
  }

  play(anim: AnimName): void {
    const { tag, frames } = framesFor(this.skin, anim);
    this.player.loop(tag, frames);
  }

  /** Toca uma vez e, no fim, passa para o loop de `then`. */
  playIntro(intro: AnimName, then: AnimName): void {
    const { tag, frames } = framesFor(this.skin, intro);
    this.player.once(tag, frames, () => this.play(then));
  }

  setReducedMotion(reduced: boolean): void {
    this.player.setReducedMotion(reduced);
  }
}
