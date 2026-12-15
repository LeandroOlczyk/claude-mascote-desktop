import { beforeEach, describe, expect, it } from "vitest";
import { FramePlayer, type Scheduler } from "./sprite";
import type { SheetFrame } from "./skin";

class FakeScheduler implements Scheduler {
  private nextHandle = 1;
  private readonly pending = new Map<number, { callback: () => void; ms: number }>();
  readonly delays: number[] = [];

  setTimeout(callback: () => void, ms: number): number {
    const handle = this.nextHandle++;
    this.pending.set(handle, { callback, ms });
    this.delays.push(ms);
    return handle;
  }

  clearTimeout(handle: number): void {
    this.pending.delete(handle);
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /** Dispara o único timer pendente. */
  fire(): void {
    const [handle, timer] = [...this.pending.entries()][0] ?? [];
    if (handle === undefined || timer === undefined) throw new Error("Nenhum timer pendente");
    this.pending.delete(handle);
    timer.callback();
  }
}

const frame = (x: number, duration: number | null = 100): SheetFrame => ({ x, y: 0, w: 8, h: 8, duration });

let scheduler: FakeScheduler;
let drawn: number[];
let player: FramePlayer;

beforeEach(() => {
  scheduler = new FakeScheduler();
  drawn = [];
  player = new FramePlayer((f) => drawn.push(f.x), scheduler, 125);
});

describe("FramePlayer", () => {
  it("loop de vários quadros: desenha o primeiro, agenda um timer por quadro e volta ao início", () => {
    player.loop("a", [frame(0, 100), frame(1, 200), frame(2, 300)]);
    expect(drawn).toEqual([0]);
    expect(scheduler.delays).toEqual([100]);
    scheduler.fire();
    scheduler.fire();
    scheduler.fire();
    expect(drawn).toEqual([0, 1, 2, 0]);
    expect(scheduler.delays).toEqual([100, 200, 300, 100]);
    expect(scheduler.pendingCount).toBe(1);
  });

  it("usa a duração padrão quando o quadro não informa", () => {
    player.loop("a", [frame(0, null), frame(1, null)]);
    expect(scheduler.delays).toEqual([125]);
  });

  it("animação de 1 quadro desenha e não agenda nada", () => {
    player.loop("a", [frame(0)]);
    expect(drawn).toEqual([0]);
    expect(scheduler.pendingCount).toBe(0);
  });

  it("loop da mesma tag não reinicia", () => {
    player.loop("a", [frame(0), frame(1)]);
    scheduler.fire();
    player.loop("a", [frame(0), frame(1)]);
    expect(drawn).toEqual([0, 1]);
    expect(scheduler.pendingCount).toBe(1);
  });

  it("trocar de animação cancela o timer anterior (sempre no máximo um pendente)", () => {
    player.loop("a", [frame(0), frame(1)]);
    player.loop("b", [frame(10), frame(11)]);
    expect(scheduler.pendingCount).toBe(1);
    scheduler.fire();
    expect(drawn).toEqual([0, 10, 11]);
  });

  it("trocar para uma animação de 1 quadro deixa nenhum timer", () => {
    player.loop("a", [frame(0), frame(1)]);
    player.loop("b", [frame(5)]);
    expect(scheduler.pendingCount).toBe(0);
  });

  it("intro toca uma vez e chama onEnd, que inicia o loop", () => {
    const events: string[] = [];
    player.once("intro", [frame(0), frame(1)], () => {
      events.push("fim");
      player.loop("intro", [frame(7), frame(8)]); // mesma tag da intro também funciona
    });
    scheduler.fire();
    expect(drawn).toEqual([0, 1]);
    scheduler.fire();
    expect(events).toEqual(["fim"]);
    expect(drawn).toEqual([0, 1, 7]);
    scheduler.fire();
    expect(drawn).toEqual([0, 1, 7, 8]);
    expect(scheduler.pendingCount).toBe(1);
  });

  it("intro de 1 quadro ainda agenda o fim", () => {
    let ended = false;
    player.once("intro", [frame(0)], () => (ended = true));
    expect(scheduler.pendingCount).toBe(1);
    scheduler.fire();
    expect(ended).toBe(true);
    expect(scheduler.pendingCount).toBe(0);
  });

  it("troca no meio da intro descarta o onEnd antigo", () => {
    let ended = false;
    player.once("intro", [frame(0), frame(1)], () => (ended = true));
    player.loop("b", [frame(5), frame(6)]);
    scheduler.fire();
    scheduler.fire();
    expect(ended).toBe(false);
    expect(drawn).toEqual([0, 5, 6, 5]);
    expect(scheduler.pendingCount).toBe(1);
  });

  it("movimento reduzido: loop mostra só o primeiro quadro, sem timer", () => {
    player.setReducedMotion(true);
    player.loop("a", [frame(0), frame(1)]);
    expect(drawn).toEqual([0]);
    expect(scheduler.pendingCount).toBe(0);
  });

  it("movimento reduzido: a intro continua e o loop seguinte fica parado", () => {
    player.setReducedMotion(true);
    player.once("intro", [frame(0), frame(1)], () => player.loop("a", [frame(5), frame(6)]));
    scheduler.fire();
    scheduler.fire();
    expect(drawn).toEqual([0, 1, 5]);
    expect(scheduler.pendingCount).toBe(0);
  });

  it("mudar a preferência no meio de um loop para e retoma a animação", () => {
    player.loop("a", [frame(0), frame(1)]);
    scheduler.fire();
    player.setReducedMotion(true);
    expect(drawn).toEqual([0, 1, 0]);
    expect(scheduler.pendingCount).toBe(0);
    player.setReducedMotion(false);
    expect(scheduler.pendingCount).toBe(1);
    scheduler.fire();
    expect(drawn).toEqual([0, 1, 0, 1]);
  });
});
