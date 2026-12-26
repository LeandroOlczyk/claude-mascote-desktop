import { beforeEach, describe, expect, it } from "vitest";
import { IdleLife, isNight, SCENE_AFTER_MS, SCENE_GAP_MS, SCENE_MS } from "./idleLife";

let clock: number;
let hour: number;
let day: number;
let life: IdleLife;

/** Passa o tempo de segundo em segundo, como o tick do app, e devolve as cenas que começaram. */
function rest(ms: number, resting = true): string[] {
  const started: string[] = [];
  for (let passed = 0; passed < ms; passed += 1_000) {
    clock += 1_000;
    const before = life.scene;
    life.update(resting);
    if (life.scene !== null && life.scene !== before) started.push(life.scene);
  }
  return started;
}

beforeEach(() => {
  clock = 0;
  hour = 15;
  day = 1;
  life = new IdleLife(() => clock, () => new Date(2026, 0, day, hour));
  life.update(true);
});

describe("cenas de quando ele está parado", () => {
  it("começa depois de um minuto parado e dura vinte segundos", () => {
    expect(rest(SCENE_AFTER_MS - 1_000)).toEqual([]);
    expect(rest(1_000)).toEqual(["lendo"]);
    rest(SCENE_MS - 1_000);
    expect(life.scene).toBe("lendo");
    rest(1_000);
    expect(life.scene).toBeNull();
  });

  it("no máximo uma a cada meia hora", () => {
    expect(rest(SCENE_AFTER_MS + SCENE_MS + SCENE_GAP_MS - 1_000)).toEqual(["lendo"]);
    expect(rest(1_000)).toEqual(["lendo"]);
  });

  it("uma cena interrompida também conta para a meia hora, e o tempo parado recomeça", () => {
    rest(SCENE_AFTER_MS);
    life.interrupt();
    expect(life.scene).toBeNull();
    expect(rest(SCENE_GAP_MS - 1_000)).toEqual([]);
    life.interrupt();
    expect(rest(SCENE_AFTER_MS)).toEqual([]);
    expect(rest(1_000)).toEqual(["lendo"]);
  });

  it("sem descanso não há cena, e trabalhar encerra a que houver", () => {
    expect(rest(10 * SCENE_AFTER_MS, false)).toEqual([]);
    rest(SCENE_AFTER_MS + 1_000);
    expect(life.scene).toBe("lendo");
    rest(1_000, false);
    expect(life.scene).toBeNull();
  });

  it("de manhã a primeira é um café; as outras, um livro; no dia seguinte tem café de novo", () => {
    hour = 9;
    expect(rest(SCENE_AFTER_MS + SCENE_MS + SCENE_GAP_MS + 1_000)).toEqual(["cafe", "lendo"]);
    day = 2;
    expect(rest(SCENE_MS + SCENE_GAP_MS + 1_000)).toEqual(["cafe"]);
  });

  it.each([[4, "lendo"], [5, "cafe"], [10, "cafe"], [11, "lendo"], [23, "lendo"]])("às %d h: %s", (at, scene) => {
    hour = at;
    expect(rest(SCENE_AFTER_MS + 1_000)).toEqual([scene]);
  });
});

it("a touca é das 22 h às 6 h", () => {
  const night = Array.from({ length: 24 }, (_, h) => h).filter((h) => isNight(new Date(2026, 0, 1, h, 59)));
  expect(night).toEqual([0, 1, 2, 3, 4, 5, 22, 23]);
});
