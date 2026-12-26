import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClickThroughGate,
  DRAG_THRESHOLD_PX,
  DragDetector,
  GAZE_DEAD_ZONE_PX,
  GAZE_RANGE_PX,
  gazeDirection,
  HOVER_DWELL_MS,
  HOVER_LEAVE_MS,
  HoverIntent,
  PETTING_PAUSE_MS,
  PETTING_WINDOW_MS,
  PettingDetector,
  STROKE_MIN_PX,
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

describe("HoverIntent", () => {
  let changes: boolean[];
  let hover: HoverIntent;
  const pass = (ms: number) => vi.advanceTimersByTime(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    changes = [];
    const scheduler = {
      setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms) as unknown as number,
      clearTimeout: (handle: number) => clearTimeout(handle),
    };
    hover = new HoverIntent(scheduler, (hovering) => changes.push(hovering));
  });
  afterEach(() => vi.useRealTimers());

  it("avisa quando o cursor para e quando ele sai", () => {
    hover.moveTo([10, 10]);
    pass(HOVER_DWELL_MS - 1);
    expect(changes).toEqual([]);
    pass(1);
    expect(changes).toEqual([true]);
    hover.moveTo(null);
    pass(HOVER_LEAVE_MS);
    expect(changes).toEqual([true, false]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("andar recomeça a contagem; tremer, não", () => {
    hover.moveTo([10, 10]);
    pass(HOVER_DWELL_MS - 100);
    hover.moveTo([20, 10]);
    pass(HOVER_DWELL_MS - 100);
    hover.moveTo([22, 11]);
    pass(99);
    expect(changes).toEqual([]);
    pass(1);
    expect(changes).toEqual([true]);
  });

  it("passar por um vão não conta como sair", () => {
    hover.moveTo([10, 10]);
    pass(HOVER_DWELL_MS);
    hover.moveTo(null);
    pass(HOVER_LEAVE_MS - 1);
    hover.moveTo([12, 10]);
    pass(5_000);
    expect(changes).toEqual([true]);
  });

  it("sair antes de abrir não avisa nada", () => {
    hover.moveTo([10, 10]);
    hover.moveTo(null);
    pass(5_000);
    expect(changes).toEqual([]);
  });

  it("dispensado, só volta depois de sair", () => {
    hover.moveTo([10, 10]);
    pass(HOVER_DWELL_MS);
    hover.dismiss();
    hover.moveTo([30, 10]);
    pass(5_000);
    expect(changes).toEqual([true]);
    hover.moveTo(null);
    pass(HOVER_LEAVE_MS);
    hover.moveTo([10, 10]);
    pass(HOVER_DWELL_MS);
    expect(changes).toEqual([true, true]);
  });

  it("dispensado com o cursor fora, continua valendo", () => {
    hover.dismiss();
    hover.moveTo([10, 10]);
    pass(HOVER_DWELL_MS);
    expect(changes).toEqual([true]);
  });
});

describe("PettingDetector", () => {
  let petting: PettingDetector;
  let t: number;

  beforeEach(() => {
    petting = new PettingDetector();
    t = 0;
  });

  /** O cursor passa por estes x, um a cada `every` ms. true se virou carinho. */
  const go = (xs: number[], { over = true, every = 100 } = {}): boolean => {
    let petted = false;
    for (const x of xs) {
      t += every;
      petted = petting.move([x, 50], over, t) || petted;
    }
    return petted;
  };

  it("três voltas são um carinho", () => {
    expect(go([0, 30, 60, 30, 0, 30, 60])).toBe(false);
    expect(go([30])).toBe(true);
  });

  it("as passadas podem começar e acabar fora dele", () => {
    const pass = (from: number, to: number): boolean[] =>
      [0, 1, 2, 3, 4].map((i) => petting.move([from + ((to - from) * i) / 4, 50], i === 2, (t += 50)));
    const moves = [pass(0, 80), pass(80, 0), pass(0, 80), pass(80, 0)].flat();
    expect(moves.filter(Boolean)).toHaveLength(1);
  });

  it("passar reto, ir e voltar uma vez, tremer ou andar ao lado não são", () => {
    expect(go([0, 30, 60, 90, 120])).toBe(false);
    petting.reset();
    expect(go([0, 60, 0])).toBe(false);
    petting.reset();
    const shake = STROKE_MIN_PX - 1;
    expect(go([0, shake, 0, shake, 0, shake, 0, shake, 0])).toBe(false);
    petting.reset();
    expect(go([0, 60, 0, 60, 0, 60, 0], { over: false })).toBe(false);
  });

  it("devagar demais não é", () => {
    expect(go([0, 60, 0, 60, 0, 60, 0], { every: PETTING_WINDOW_MS / 2 + 1 })).toBe(false);
  });

  it("o cursor que foi para longe recomeça", () => {
    go([0, 60, 0, 60]);
    petting.move(null, false, t);
    expect(go([0, 60])).toBe(false);
  });

  it("depois de um carinho, faz uma pausa", () => {
    const strokes = [0, 60, 0, 60, 0];
    expect(go(strokes)).toBe(true);
    expect(go([...strokes, ...strokes])).toBe(false);
    t += PETTING_PAUSE_MS;
    expect(go(strokes)).toBe(true);
  });
});
