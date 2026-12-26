// Faz o notebook abrir e fechar aos poucos, em vez de surgir e sumir de repente.
// Vale para todo objeto com `abertura` no objetos.json. Sem DOM: quem desenha é o Sprite, e só há timer
// enquanto o objeto está abrindo ou fechando.

import type { OverlayObject } from "./overlays";
import type { SheetFrame } from "./skin";
import type { Scheduler } from "./sprite";

/** Um objeto e os quadros da abertura dele, do quase fechado ao aberto. */
export interface OpeningProp {
  object: OverlayObject;
  frames: readonly SheetFrame[];
}

const DEFAULT_FRAME_MS = 120;

export class PropTransition {
  /** O último objeto que entrou em cena: ao sair, é ele que fecha. */
  private prop: OpeningProp | null = null;
  /** 0: guardado; 1 a n: quadro da abertura; n + 1: aberto (quem desenha é a animação). */
  private level = 0;
  private opening = false;
  private timer: number | null = null;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly onStep: () => void,
  ) {}

  /**
   * O objeto da animação que entra em cena (null: ela não tem). Mudar de ideia no meio continua do quadro atual;
   * `instant` pula a transição.
   */
  show(prop: OpeningProp | null, instant = false): void {
    const opening = prop !== null;
    if (prop !== null) {
      if (prop.object.abertura !== this.prop?.object.abertura) this.settle(false);
      this.prop = prop;
    }
    if (instant) {
      this.settle(opening);
    } else if (opening !== this.opening) {
      this.cancel();
      this.opening = opening;
      this.step();
    }
  }

  /** O quadro a desenhar no lugar do objeto; null quando ele está guardado ou já aberto. */
  current(): { object: OverlayObject; frame: SheetFrame } | null {
    const frame = this.prop?.frames[this.level - 1];
    return this.prop === null || frame === undefined ? null : { object: this.prop.object, frame };
  }

  private settle(open: boolean): void {
    this.cancel();
    this.opening = open;
    this.level = open ? (this.prop?.frames.length ?? 0) + 1 : 0;
  }

  private step(): void {
    this.level += this.opening ? 1 : -1;
    const shown = this.current();
    if (shown === null) return;
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      this.step();
      this.onStep();
    }, shown.frame.duration ?? DEFAULT_FRAME_MS);
  }

  private cancel(): void {
    if (this.timer === null) return;
    this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }
}
