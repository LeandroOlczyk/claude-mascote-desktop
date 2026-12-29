// Toca as tags do Aseprite num canvas: o corpo, o enfeite da cabeça, os objetos de `_comum` e os ajudantes.
// Embaixo do corpo, desenha o andamento da tarefa.
// O canvas tem o tamanho do layout em pixels da skin; o CSS o amplia na escala, com image-rendering: pixelated.
// A lógica de "qual quadro e quando" fica em FramePlayer (sem DOM): um único
// setTimeout pendente por vez, e nenhum quando não há o que animar. O PropTransition usa mais um, só
// enquanto o notebook abre ou fecha, o HelperCrew outro, só enquanto há ajudantes, e a bandeirinha outro, só ao subir.

import { type BubbleSpot, bubbleSpot, isSameSpot, joinRows, moveRows, type Rows } from "./bubbleSpot";
import { type Costume, dress, isAsleepAnim, type Outfit } from "./costume";
import { type CrewStage, HELPER_TAGS, HelperCrew, type PlacedFrame } from "./helperCrew";
import type { Helper } from "./helpers";
import { buildMasks, type FrameMask } from "./hitmask";
import type { Point } from "./json";
import { bodyPixel, FLAG_RISING_TAG, FLAG_TAG, type PetLayout } from "./layout";
import { anchorPoint, objectRect, type OverlayObject, type Rect } from "./overlays";
import { type BodyColor, ORIGINAL_COLOR, recolor } from "./palette";
import { type Paint, progressPaints, type ProgressStyle, toneColor } from "./progressBar";
import { type OpeningProp, PropTransition } from "./propTransition";
import { type Animations, type CommonObjects, framesFor, type LoadedSkin, objectsFor, type SheetFrame } from "./skin";
import type { AnimName } from "./stateMachine";
import { isSameProgress, type Progress } from "./taskSteps";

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
    private readonly draw: (frame: SheetFrame, index: number) => void,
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

  /** Para de vez (a skin foi trocada): nenhum timer fica pendente. */
  dispose(): void {
    this.cancel();
    this.onEnd = null;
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
    if (frame !== undefined) this.draw(frame, index);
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

/** Quanto a cabeça desce quando ele se deita, numa skin que não diz onde ela está em cada quadro. */
const LYING_HEAD_DROP = 10;

/** Um quadro da subida da bandeirinha sem duração própria. */
const FLAG_FRAME_MS = 140;

export const browserScheduler: Scheduler = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

/** Os pixels de uma imagem, com o canvas em que ela foi copiada. Lança se o WebView não deixar ler. */
function readPixels(image: HTMLImageElement): { ctx: CanvasRenderingContext2D; pixels: ImageData } {
  const { naturalWidth: width, naturalHeight: height } = image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx === null) throw new Error("Este WebView não oferece canvas 2D.");
  ctx.drawImage(image, 0, 0);
  return { ctx, pixels: ctx.getImageData(0, 0, width, height) };
}

/** A imagem na cor escolhida; se não der para pintar, a original. */
function paint(image: HTMLImageElement, color: BodyColor): CanvasImageSource {
  if (color === ORIGINAL_COLOR) return image;
  try {
    const { ctx, pixels } = readPixels(image);
    recolor(pixels.data, color);
    ctx.putImageData(pixels, 0, 0);
    return ctx.canvas;
  } catch (error) {
    console.error(`[ClaudePet] Não consegui pintar o mascote de ${color}; ficou a cor original.`, error);
    return image;
  }
}

/** Lê as planilhas uma vez e monta a máscara de cada quadro. null se o WebView não deixar ler os pixels. */
function readMasks({ image, animations, common }: LoadedSkin): Map<SheetFrame, FrameMask> | null {
  const read = (from: HTMLImageElement, tags: Animations): Map<SheetFrame, FrameMask> => {
    const { data, width } = readPixels(from).pixels;
    return buildMasks(data, width, tags);
  };
  try {
    const masks = read(image, animations);
    return common === null ? masks : new Map([...masks, ...read(common.image, common.animations)]);
  } catch (error) {
    console.error("[ClaudePet] Não consegui ler os pixels da arte; o clique vale no quadro inteiro, e o balão fica longe.", error);
    return null;
  }
}

/** O objeto da animação que abre e fecha aos poucos, com os quadros da abertura; null se ela não tem nenhum. */
function openingProp(common: CommonObjects | null, anim: AnimName): OpeningProp | null {
  for (const object of common?.table.get(anim) ?? []) {
    const frames = object.abertura === undefined ? undefined : common?.animations.get(object.abertura);
    if (frames !== undefined) return { object, frames };
  }
  return null;
}

/** Os lugares e a arte dos ajudantes; null (e eles não aparecem) se o `_comum` não a tem. `report`: a skin é nova. */
function crewStage(common: CommonObjects | null, layout: PetLayout, report: boolean): CrewStage | null {
  if (common === null) return null;
  const missing = HELPER_TAGS.filter((tag) => !common.animations.has(tag));
  if (missing.length > 0) {
    const tags = missing.join(", ");
    if (report) console.error(`[ClaudePet] O _comum não tem a arte dos ajudantes, e eles não vão aparecer. Faltam: ${tags}.`);
    return null;
  }
  return { slots: layout.helperSlots, home: layout.helperHome, framesOf: (tag) => common.animations.get(tag) };
}

/** Uma skin pronta para tocar: layout, escala, imagens na cor escolhida, máscaras e o player dela. */
interface Stage {
  skin: LoadedSkin;
  layout: PetLayout;
  scale: number;
  color: BodyColor;
  progressStyle: ProgressStyle;
  bodyImage: CanvasImageSource;
  objectsImage: CanvasImageSource | null;
  masks: Map<SheetFrame, FrameMask> | null;
  player: FramePlayer;
  /** As linhas do canvas que cada animação ocupa, por animação e enfeite. */
  scenes: Map<string, Rows | null>;
}

/** O lugar de um objeto no canvas. `anchor`: no lugar do ponto da skin (a cabeça, que se mexe). */
function placeObject({ skin, layout }: Stage, object: OverlayObject, frame: SheetFrame, anchor?: Point): Rect {
  const rect = objectRect(anchor ?? anchorPoint(skin.config, object.ponto), object.deslocamento, { w: frame.w, h: frame.h });
  return { ...rect, x: layout.body[0] + rect.x, y: layout.body[1] + rect.y };
}

/** As linhas do canvas que um quadro desenhado em `y` ocupa; null se ele está vazio. */
function rowsOf({ masks }: Stage, frame: SheetFrame, y: number): Rows | null {
  const rows = masks?.get(frame)?.rows ?? null;
  return rows && moveRows(rows, y);
}

interface DrawnFrame {
  frame: SheetFrame;
  index: number;
}

export class Sprite {
  private readonly ctx: CanvasRenderingContext2D;
  /** null até a primeira skin carregar: as chamadas de tocar só guardam o pedido. */
  private stage: Stage | null = null;
  private loopAnim: AnimName = "ocioso";
  /** Animação lógica em cena (a intro enquanto ela toca): decide os objetos. */
  private shownAnim: AnimName = "ocioso";
  private introActive = false;
  private drawn: DrawnFrame | null = null;
  private reducedMotion = false;
  private frameListener: (() => void) | null = null;
  private spotListener: ((spot: BubbleSpot) => void) | null = null;
  private spot: BubbleSpot | null = null;
  private readonly prop = new PropTransition(browserScheduler, () => this.redraw());
  private readonly crew = new HelperCrew(browserScheduler, () => performance.now(), () => this.redraw());
  private costume: Costume | null = null;
  private flagUp = false;
  private progress: Progress | null = null;
  /** Toca a subida da bandeirinha; `flagFrame` é o que está na tela. */
  private flagPlayer: FramePlayer | null = null;
  private flagFrame: SheetFrame | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("Este WebView não oferece canvas 2D.");
    this.ctx = ctx;
  }

  /** Troca a skin, o layout, a escala, a cor ou o jeito de mostrar o andamento sem recarregar a página, e retoma a animação pedida. */
  setSkin(skin: LoadedSkin, layout: PetLayout, scale: number, color: BodyColor, progressStyle: ProgressStyle): void {
    const previous = this.stage;
    previous?.player.dispose();
    this.canvas.width = layout.width;
    this.canvas.height = layout.height;
    this.canvas.style.width = `${layout.width * scale}px`;
    this.canvas.style.height = `${layout.height * scale}px`;
    // Redimensionar o canvas zera o contexto, então isto vem depois.
    this.ctx.imageSmoothingEnabled = false;

    const player = new FramePlayer((frame, index) => this.draw(frame, index), browserScheduler, 1000 / skin.config.fps);
    player.setReducedMotion(this.reducedMotion);
    const sameSkin = previous !== null && previous.skin === skin;
    const masks = sameSkin ? previous.masks : readMasks(skin);
    const images =
      sameSkin && previous.color === color
        ? { bodyImage: previous.bodyImage, objectsImage: previous.objectsImage }
        : { bodyImage: paint(skin.image, color), objectsImage: skin.common && paint(skin.common.image, color) };
    this.stage = { skin, layout, scale, color, progressStyle, ...images, masks, player, scenes: new Map() };
    this.drawn = null;
    this.introActive = false;
    this.prop.show(openingProp(skin.common, this.loopAnim), true);
    this.crew.setStage(crewStage(skin.common, layout, !sameSkin));
    this.drawFlagOf(skin.common, false);
    this.play(this.loopAnim);
  }

  /** Os agentes que estão trabalhando: cada um é um pet pequeno. `animated: false`: aparecem e somem no lugar. */
  setHelpers(helpers: readonly Helper[], animated: boolean): void {
    this.crew.setHelpers(helpers, animated);
  }

  /** O enfeite que ele usa nas animações que têm lugar para um; null: nenhum. */
  setCostume(costume: Costume | null): void {
    if (costume === this.costume) return;
    this.costume = costume;
    this.redraw();
  }

  /** A bandeirinha de tarefa pronta: sobe uma vez e fica parada. `animated: false`: já aparece erguida. */
  setFlag(up: boolean, animated: boolean): void {
    if (up === this.flagUp) return;
    this.flagUp = up;
    this.drawFlagOf(this.stage?.skin.common ?? null, animated && !this.reducedMotion);
    this.redraw();
  }

  /** Quanto falta na tarefa; null: nada a mostrar. */
  setProgress(progress: Progress | null): void {
    if (isSameProgress(progress, this.progress)) return;
    this.progress = progress;
    this.redraw();
  }

  /** Toca em loop, interrompendo uma intro em andamento. */
  play(anim: AnimName): void {
    this.loopAnim = anim;
    this.introActive = false;
    this.startLoop(anim);
  }

  /** Troca o loop sem cortar uma intro: se há intro, o novo loop começa quando ela acabar. */
  setLoop(anim: AnimName): void {
    this.loopAnim = anim;
    if (!this.introActive) this.startLoop(anim);
  }

  /** Toca uma vez e, no fim, passa para o loop de `then`. */
  playIntro(intro: AnimName, then: AnimName): void {
    this.loopAnim = then;
    if (this.stage === null) return;
    const { tag, frames } = framesFor(this.stage.skin, intro);
    this.introActive = true;
    this.enter(this.stage, intro);
    this.stage.player.once(tag, frames, () => {
      this.introActive = false;
      this.startLoop(this.loopAnim);
    });
    this.redraw();
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.crew.setReducedMotion(reduced);
    if (this.stage === null) return;
    this.stage.player.setReducedMotion(reduced);
    // Conclui uma transição pela metade.
    if (reduced) this.prop.show(openingProp(this.stage.skin.common, this.shownAnim), true);
    this.redraw();
  }

  /** Chamado a cada quadro desenhado (o clique por pixel refaz o teste aqui). */
  onFrameDrawn(listener: () => void): void {
    this.frameListener = listener;
  }

  /** Chamado quando muda o lugar em que o balão encosta. */
  onBubbleSpot(listener: (spot: BubbleSpot) => void): void {
    this.spotListener = listener;
  }

  /** true se o ponto da janela (px lógicos) está sobre um pixel não transparente do corpo ou da bandeirinha. */
  hitTest(x: number, y: number): boolean {
    const { stage, drawn, flagFrame } = this;
    if (stage === null || drawn === null) return false;
    const canvas = this.canvasOrigin();
    const isOver = (frame: SheetFrame, origin: Point): boolean => {
      const [px, py] = bodyPixel([x, y], canvas, stage.scale, origin);
      const mask = stage.masks?.get(frame);
      if (mask !== undefined) return mask.hit(px, py);
      return px >= 0 && py >= 0 && px < frame.w && py < frame.h;
    };
    const { body, flag } = stage.layout;
    return isOver(drawn.frame, body) || (flagFrame !== null && flag !== null && isOver(flagFrame, [flag.x, flag.y]));
  }

  /** Centro do corpo em pixels lógicos da janela; null sem skin. */
  bodyCenter(): Point | null {
    if (this.stage === null) return null;
    const { skin, layout, scale } = this.stage;
    const [left, top] = this.canvasOrigin();
    return [
      left + (layout.body[0] + skin.config.quadro[0] / 2) * scale,
      top + (layout.body[1] + skin.config.quadro[1] / 2) * scale,
    ];
  }

  private canvasOrigin(): Point {
    const rect = this.canvas.getBoundingClientRect();
    return [rect.left, rect.top];
  }

  private startLoop(anim: AnimName): void {
    if (this.stage === null) return;
    this.enter(this.stage, anim);
    const { tag, frames } = framesFor(this.stage.skin, anim);
    this.stage.player.loop(tag, frames);
    this.redraw();
  }

  /** A animação lógica que entra em cena. No arrasto e com movimento reduzido, o notebook não faz transição. */
  private enter(stage: Stage, anim: AnimName): void {
    this.shownAnim = anim;
    this.prop.show(openingProp(stage.skin.common, anim), this.reducedMotion || anim === "pendurado");
  }

  /** Redesenha o quadro atual: trocar de animação lógica pode mudar os objetos sem mudar de tag. */
  private redraw(): void {
    if (this.drawn !== null) this.draw(this.drawn.frame, this.drawn.index);
  }

  private draw(frame: SheetFrame, index: number): void {
    const stage = this.stage;
    if (stage === null) return;
    const { layout } = stage;
    const helpers = this.crew.placed();
    const progress = this.progressRects(stage);
    this.ctx.clearRect(0, 0, layout.width, layout.height);
    this.drawFlag(stage);
    this.drawHelpers(stage, helpers);
    this.ctx.drawImage(stage.bodyImage, frame.x, frame.y, frame.w, frame.h, layout.body[0], layout.body[1], frame.w, frame.h);
    this.drawObjects(stage, frame, index);
    this.drawProgress(stage, progress);
    this.drawn = { frame, index };
    this.frameListener?.();
    this.placeBubble(stage, this.drawnRows(stage, helpers, progress));
  }

  private placeBubble(stage: Stage, drawn: Rows | null): void {
    const { layout, scale, skin } = stage;
    const centerX = layout.body[0] + skin.config.quadro[0] / 2;
    const spot = bubbleSpot(drawn, [layout.width, layout.height], centerX, scale);
    if (this.spot !== null && isSameSpot(spot, this.spot)) return;
    this.spot = spot;
    this.spotListener?.(spot);
  }

  /** As linhas do canvas ocupadas por tudo que está em cena; null se não deu para ler os pixels da arte. */
  private drawnRows(stage: Stage, helpers: readonly PlacedFrame[], progress: readonly Paint[]): Rows | null {
    if (stage.masks === null) return null;
    const { flagFrame } = this;
    const { flag } = stage.layout;
    const moving = this.prop.current();
    return joinRows([
      this.sceneRows(stage),
      flagFrame === null || flag === null ? null : rowsOf(stage, flagFrame, flag.y),
      moving && rowsOf(stage, moving.frame, placeObject(stage, moving.object, moving.frame).y),
      ...helpers.map(({ frame, y }) => rowsOf(stage, frame, y)),
      ...progress.map(({ y, h }) => ({ top: y, bottom: y + h })),
    ]);
  }

  /** As da animação, com o enfeite e os objetos, em todos os quadros dela: assim o balão não sobe e desce a cada um. */
  private sceneRows(stage: Stage): Rows | null {
    const key = `${this.shownAnim} ${this.costume}`;
    const known = stage.scenes.get(key);
    if (known !== undefined) return known;
    const { skin, layout } = stage;
    const body = framesFor(skin, this.shownAnim).frames;
    const { hat, objects } = this.outfit(stage);
    const framesOf = ({ tag }: OverlayObject): readonly SheetFrame[] => skin.common?.animations.get(tag) ?? [];
    const placed = (object: OverlayObject, frame: SheetFrame, anchor?: Point): Rows | null =>
      rowsOf(stage, frame, placeObject(stage, object, frame, anchor).y);
    const hatFrame = hat === null ? undefined : framesOf(hat)[0];
    const rows = joinRows([
      ...body.map((frame) => rowsOf(stage, frame, layout.body[1])),
      ...(hat === null || hatFrame === undefined ? [] : body.map((frame) => placed(hat, hatFrame, this.headOf(stage, frame)))),
      ...objects.flatMap((object) => framesOf(object).map((frame) => placed(object, frame))),
    ]);
    stage.scenes.set(key, rows);
    return rows;
  }

  private outfit({ skin }: Stage): Outfit {
    return dress(this.shownAnim, this.costume, objectsFor(skin, this.shownAnim));
  }

  private drawProgress({ color }: Stage, progress: readonly Paint[]): void {
    for (const { x, y, w, h, tone } of progress) {
      this.ctx.fillStyle = toneColor(tone, color);
      this.ctx.fillRect(x, y, w, h);
    }
  }

  /** O andamento da tarefa, já no lugar dele no canvas. */
  private progressRects({ layout, progressStyle }: Stage): Paint[] {
    const at = layout.progress;
    if (this.progress === null || at === null) return [];
    return progressPaints(progressStyle, this.progress).map((paint) => ({ ...paint, x: at.x + paint.x, y: at.y + paint.y }));
  }

  private drawObjects(stage: Stage, body: SheetFrame, index: number): void {
    const common = stage.skin.common;
    if (common === null) return;
    const { hat, objects } = this.outfit(stage);
    const hatFrame = hat === null ? undefined : common.animations.get(hat.tag)?.[0];
    if (hat !== null && hatFrame !== undefined) this.drawObject(stage, hat, hatFrame, this.headOf(stage, body));
    // Abrindo, o quadro da abertura fica no lugar do objeto; fechando, fica por baixo dos objetos da animação nova.
    const moving = this.prop.current();
    if (moving !== null) this.drawObject(stage, moving.object, moving.frame);
    for (const object of objects) {
      if (moving !== null && object.abertura !== undefined) continue;
      const frames = common.animations.get(object.tag);
      const frame = frames?.[index % (frames.length || 1)];
      if (frame !== undefined) this.drawObject(stage, object, frame);
    }
  }

  /** O topo da cabeça no quadro do corpo que está na tela. */
  private headOf({ skin }: Stage, body: SheetFrame): Point {
    const [x, y] = skin.config.cabeca;
    return body.head ?? [x, isAsleepAnim(this.shownAnim) ? y + LYING_HEAD_DROP : y];
  }

  private drawObject(stage: Stage, object: OverlayObject, frame: SheetFrame, anchor?: Point): void {
    if (stage.objectsImage === null) return;
    const { x, y } = placeObject(stage, object, frame, anchor);
    this.ctx.drawImage(stage.objectsImage, frame.x, frame.y, frame.w, frame.h, x, y, frame.w, frame.h);
  }

  /** Prepara os quadros da bandeirinha com a arte da skin em cena. Quem chama redesenha. */
  private drawFlagOf(common: CommonObjects | null, animated: boolean): void {
    this.flagPlayer?.dispose();
    this.flagPlayer = null;
    this.flagFrame = null;
    const still = common?.animations.get(FLAG_TAG);
    if (!this.flagUp || still === undefined) return;
    const player = new FramePlayer(
      (frame) => {
        this.flagFrame = frame;
        this.redraw();
      },
      browserScheduler,
      FLAG_FRAME_MS,
    );
    this.flagPlayer = player;
    const rising = common?.animations.get(FLAG_RISING_TAG);
    if (animated && rising !== undefined) player.once(FLAG_RISING_TAG, rising, () => player.loop(FLAG_TAG, still));
    else player.loop(FLAG_TAG, still);
  }

  /** Atrás de tudo: os ajudantes passam na frente dela ao sair de trás do corpo. */
  private drawFlag({ layout, objectsImage }: Stage): void {
    const { flagFrame: frame } = this;
    if (frame === null || layout.flag === null || objectsImage === null) return;
    this.ctx.drawImage(objectsImage, frame.x, frame.y, frame.w, frame.h, layout.flag.x, layout.flag.y, frame.w, frame.h);
  }

  /** Os ajudantes, atrás do corpo: é de lá que eles saem. */
  private drawHelpers({ objectsImage }: Stage, helpers: readonly PlacedFrame[]): void {
    if (objectsImage === null) return;
    for (const { frame, x, y } of helpers) {
      this.ctx.drawImage(objectsImage, frame.x, frame.y, frame.w, frame.h, x, y, frame.w, frame.h);
    }
  }
}
