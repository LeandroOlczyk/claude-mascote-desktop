import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type OpeningProp, PropTransition } from "./propTransition";
import type { SheetFrame } from "./skin";

const frame = (x: number, duration: number | null): SheetFrame => ({ x, y: 0, w: 8, h: 8, duration });
const prop = (tag: string, abertura: string, x: number, duration: number | null = 100): OpeningProp => ({
  object: { tag, ponto: "mao", deslocamento: [0, 0], abertura },
  frames: [frame(x, duration), frame(x + 1, duration)],
});
const LAPTOP = prop("editor", "notebook", 0);
const BOX = prop("caixa", "tampa", 10);

let steps: number;
let transition: PropTransition;
const shown = (): string | null => {
  const current = transition.current();
  return current === null ? null : `${current.object.tag}:${current.frame.x}`;
};

beforeEach(() => {
  vi.useFakeTimers();
  steps = 0;
  const scheduler = {
    setTimeout: (callback: () => void, ms: number) => Number(setTimeout(callback, ms)),
    clearTimeout: (handle: number) => clearTimeout(handle),
  };
  transition = new PropTransition(scheduler, () => steps++);
});

afterEach(() => vi.useRealTimers());

describe("PropTransition", () => {
  it("sem objeto não há quadro nem timer", () => {
    transition.show(null);
    transition.show(null, true);
    expect(shown()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("avisa a cada passo, inclusive no que mostra o objeto aberto", () => {
    transition.show(LAPTOP);
    expect(shown()).toBe("editor:0");
    vi.advanceTimersByTime(200);
    expect(shown()).toBeNull();
    expect(steps).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("objeto com outra abertura começa a própria do início", () => {
    transition.show(LAPTOP, true);
    transition.show(BOX);
    expect(shown()).toBe("caixa:10");
    transition.show(null);
    expect(shown()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("`instant` no meio conclui na hora e cancela o timer", () => {
    transition.show(LAPTOP);
    transition.show(LAPTOP, true);
    expect(shown()).toBeNull();
    transition.show(null);
    expect(shown()).toBe("editor:1");
    transition.show(null, true);
    expect(shown()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("quadro sem duração usa 120 ms", () => {
    transition.show(prop("editor", "notebook", 0, null));
    vi.advanceTimersByTime(119);
    expect(shown()).toBe("editor:0");
    vi.advanceTimersByTime(1);
    expect(shown()).toBe("editor:1");
  });
});
