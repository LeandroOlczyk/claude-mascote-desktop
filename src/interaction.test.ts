import { describe, expect, it } from "vitest";
import {
  ClickThroughGate,
  DRAG_THRESHOLD_PX,
  DragDetector,
  GAZE_DEAD_ZONE_PX,
  GAZE_RANGE_PX,
  gazeDirection,
} from "./interaction";

describe("gazeDirection", () => {
  const center = [100, 100] as const;

  it("olha para o lado do cursor", () => {
    expect(gazeDirection([40, 100], center)).toBe("olhar_esquerda");
    expect(gazeDirection([200, 100], center)).toBe("olhar_direita");
  });

  it("zona morta de ±24 px: o limite ainda olha para frente", () => {
    expect(gazeDirection([center[0] - GAZE_DEAD_ZONE_PX, 100], center)).toBeNull();
    expect(gazeDirection([center[0] + GAZE_DEAD_ZONE_PX, 100], center)).toBeNull();
    expect(gazeDirection([center[0] - GAZE_DEAD_ZONE_PX - 1, 100], center)).toBe("olhar_esquerda");
    expect(gazeDirection([center[0] + GAZE_DEAD_ZONE_PX + 1, 100], center)).toBe("olhar_direita");
  });

  it("cursor acima ou abaixo, dentro da zona morta, não vira o rosto", () => {
    expect(gazeDirection([110, 300], center)).toBeNull();
  });

  it("só até 400 px de distância (em linha reta)", () => {
    expect(gazeDirection([center[0] + GAZE_RANGE_PX, 100], center)).toBe("olhar_direita");
    expect(gazeDirection([center[0] + GAZE_RANGE_PX + 1, 100], center)).toBeNull();
    expect(gazeDirection([center[0] + 300, center[1] + 300], center)).toBeNull();
  });

  it("sem cursor não olha", () => {
    expect(gazeDirection(null, center)).toBeNull();
  });
});

describe("ClickThroughGate", () => {
  const bodyAt = (x: number) => x >= 10 && x < 20;
  let calls: boolean[];
  let gate: ClickThroughGate;

  const setup = (isOverBody = (x: number, _y: number) => bodyAt(x)) => {
    calls = [];
    gate = new ClickThroughGate(isOverBody, (ignore) => calls.push(ignore));
  };

  it("sobre o corpo captura o clique (ignore false); fora, deixa passar", () => {
    setup();
    gate.moveTo([15, 0]);
    gate.moveTo([30, 0]);
    expect(calls).toEqual([false, true]);
  });

  it("só avisa quando o valor muda", () => {
    setup();
    gate.moveTo([30, 0]);
    gate.moveTo([31, 0]);
    gate.moveTo([12, 0]);
    gate.moveTo([13, 0]);
    gate.moveTo([14, 0]);
    expect(calls).toEqual([true, false]);
  });

  it("sem cursor (longe da janela) deixa passar", () => {
    setup();
    gate.moveTo([15, 0]);
    gate.moveTo(null);
    expect(calls).toEqual([false, true]);
  });

  it("refaz o teste com a última posição quando o quadro muda", () => {
    let body = true;
    setup(() => body);
    gate.moveTo([5, 5]);
    body = false;
    gate.evaluate();
    gate.evaluate();
    expect(calls).toEqual([false, true]);
  });

  it("sem posição conhecida, desenhar um quadro não manda nada duas vezes", () => {
    setup();
    gate.evaluate();
    gate.evaluate();
    expect(calls).toEqual([true]);
  });

  it("durante o arrasto não avisa; ao soltar reenvia o valor mesmo que não tenha mudado", () => {
    setup();
    gate.moveTo([30, 0]);
    gate.suspend(true);
    gate.moveTo([15, 0]);
    gate.moveTo([30, 0]);
    expect(calls).toEqual([true]);
    gate.suspend(false);
    expect(calls).toEqual([true, true]);
  });

  it("suspender duas vezes seguidas não reenvia", () => {
    setup();
    gate.moveTo([30, 0]);
    gate.suspend(false);
    expect(calls).toEqual([true]);
  });
});

describe("DragDetector", () => {
  it("guarda o ponto em que o mascote foi pego, não o do movimento que passou do limiar", () => {
    const drag = new DragDetector();
    expect(drag.grabPoint()).toBeNull();
    drag.press([40, 60]);
    expect(drag.move([100, 90])).toBe(true);
    expect(drag.grabPoint()).toEqual([40, 60]);
    drag.release();
    expect(drag.grabPoint()).toBeNull();
  });

  it("só vira arrasto acima de 4 px", () => {
    const drag = new DragDetector();
    drag.press([100, 100]);
    expect(drag.move([100 + DRAG_THRESHOLD_PX, 100])).toBe(false);
    expect(drag.move([103, 103])).toBe(true);
  });

  it("conta a distância em linha reta", () => {
    const drag = new DragDetector();
    drag.press([0, 0]);
    expect(drag.move([3, 3])).toBe(true);
  });

  it("avisa uma vez só por arrasto", () => {
    const drag = new DragDetector();
    drag.press([0, 0]);
    expect(drag.move([10, 0])).toBe(true);
    expect(drag.move([20, 0])).toBe(false);
  });

  it("sem botão pressionado o movimento não é arrasto", () => {
    const drag = new DragDetector();
    expect(drag.move([50, 50])).toBe(false);
    drag.press([0, 0]);
    drag.release();
    expect(drag.move([50, 50])).toBe(false);
  });

  it("descarta o clique que o WebView dispara depois do arrasto, uma vez só", () => {
    const drag = new DragDetector();
    drag.press([0, 0]);
    drag.move([20, 0]);
    drag.release();
    expect(drag.discardClick()).toBe(true);
    expect(drag.discardClick()).toBe(false);
  });

  it("clique comum, sem arrasto, não é descartado", () => {
    const drag = new DragDetector();
    drag.press([0, 0]);
    drag.move([2, 1]);
    drag.release();
    expect(drag.discardClick()).toBe(false);
  });

  it("um novo clique depois de um arrasto sem `click` não herda o descarte", () => {
    const drag = new DragDetector();
    drag.press([0, 0]);
    drag.move([20, 0]);
    drag.release();
    drag.press([5, 5]);
    drag.release();
    expect(drag.discardClick()).toBe(false);
  });
});
