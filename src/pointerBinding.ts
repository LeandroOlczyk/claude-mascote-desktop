// Liga os eventos do mouse (DOM) e o evento `pointer` do Rust às regras de interaction.ts.
// Só ligação: as decisões estão em interaction.ts e controller.ts, que têm testes.

import type { DragPayload, PointerPayload } from "./contracts";
import { ClickThroughGate, DragDetector, type GazeAnim, gazeDirection } from "./interaction";
import type { Point } from "./json";

export interface PointerTarget {
  hitTest(x: number, y: number): boolean;
  bodyCenter(): Point | null;
  /** Registra o aviso de "um quadro foi desenhado". */
  onFrameDrawn(listener: () => void): void;
}

export interface PointerActions {
  click(): void;
  doubleClick(): void;
  setGaze(gaze: GazeAnim | null): void;
  /** O cursor se mexeu (null: longe do mascote). `isOverBody`: está sobre um pixel dele; `pressed`: com o botão apertado. */
  moveCursor(cursor: Point | null, isOverBody: boolean, pressed: boolean): void;
  setDragging(dragging: boolean): void;
}

export interface PointerBackend {
  setClickThrough(ignore: boolean): Promise<void>;
  /** `grab`: ponto em que o mascote foi pego, em pixels lógicos da janela (a janela não "pula" ao começar). */
  startDrag(grab: Point): Promise<void>;
  openMenu(): Promise<void>;
}

export interface PointerHandlers {
  /** Evento `pointer` do Rust. */
  onPointer(pointer: PointerPayload): void;
  /** Evento `drag` do Rust. */
  onDrag(drag: DragPayload): void;
}

function logFailure(what: string): (error: unknown) => void {
  return (error) => console.error(`[ClaudePet] Falha ao ${what}`, error);
}

export function bindPointer(
  root: Document,
  target: PointerTarget,
  actions: PointerActions,
  backend: PointerBackend,
): PointerHandlers {
  const gate = new ClickThroughGate(
    (x, y) => target.hitTest(x, y),
    (ignore) => void backend.setClickThrough(ignore).catch(logFailure("mudar o clique através da janela")),
  );
  const drag = new DragDetector();
  const overBody = (event: MouseEvent): boolean => target.hitTest(event.clientX, event.clientY);

  target.onFrameDrawn(() => gate.evaluate());

  root.addEventListener("mousedown", (event) => {
    if (event.button === 0 && overBody(event)) drag.press([event.clientX, event.clientY]);
  });
  root.addEventListener("mousemove", (event) => {
    if ((event.buttons & 1) === 0) drag.release();
    else if (drag.move([event.clientX, event.clientY])) {
      // `move` só devolve true com um ponto de pega guardado; o null aqui é só para o TypeScript.
      const grab = drag.grabPoint();
      if (grab !== null) void backend.startDrag(grab).catch(logFailure("iniciar o arrasto"));
    }
  });
  root.addEventListener("mouseup", (event) => {
    if (event.button === 0) drag.release();
  });
  root.addEventListener("click", (event) => {
    if (event.button !== 0 || drag.discardClick() || !overBody(event)) return;
    actions.click();
  });
  root.addEventListener("dblclick", (event) => {
    if (event.button === 0 && overBody(event)) actions.doubleClick();
  });
  root.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (overBody(event)) void backend.openMenu().catch(logFailure("abrir o menu"));
  });

  return {
    onPointer({ x, y, near, pressed }) {
      const cursor: Point | null = near ? [x, y] : null;
      gate.moveTo(cursor);
      const center = target.bodyCenter();
      actions.setGaze(center === null ? null : gazeDirection(cursor, center));
      actions.moveCursor(cursor, cursor !== null && target.hitTest(x, y), pressed);
    },
    onDrag({ dragging }) {
      actions.setDragging(dragging);
      gate.suspend(dragging);
    },
  };
}
