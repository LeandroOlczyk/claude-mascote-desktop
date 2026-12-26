import { beforeEach, describe, expect, it } from "vitest";
import sheetJson from "../skins/claude/sheet.json?raw";
import skinJson from "../skins/claude/skin.json?raw";
import { BIRTHDAY_AFTER_MS, IdleLife, type IdleScene, type Rest, SCENE_AFTER_MS, SCENE_GAP_MS, SCENE_MS } from "./idleLife";
import { parseSheet, parseSkin } from "./skin";

const SECOND = 1_000;
const HOUR = 3_600_000;

let clock: number;
/** A hora da parede: anda junto com o relógio, a partir daqui. */
let start: Date;
let life: IdleLife;

/** Passa o tempo de segundo em segundo, como o tick do app, e devolve as cenas que começaram. */
function rest(ms: number, how: Rest = "awake"): IdleScene[] {
  const started: IdleScene[] = [];
  for (let passed = 0; passed < ms; passed += SECOND) {
    clock += SECOND;
    const scene = life.update(how);
    if (scene !== null) started.push(scene);
  }
  return started;
}

/** Começa um dia novo, parado. */
function begin(date: Date): void {
  clock = 0;
  start = date;
  life = new IdleLife(() => clock, () => new Date(start.getTime() + clock));
  life.update("awake");
}

// Dia 4: o rodízio começa pelo livro.
beforeEach(() => begin(new Date(2026, 5, 4, 15)));

describe("manias de quando ele está parado", () => {
  it("começa depois de um minuto parado e dura vinte segundos", () => {
    expect(rest(SCENE_AFTER_MS - SECOND)).toEqual([]);
    expect(rest(SECOND)).toEqual(["lendo"]);
    rest(SCENE_MS.lendo - SECOND);
    expect(life.scene).toBe("lendo");
    rest(SECOND);
    expect(life.scene).toBeNull();
  });

  it("no máximo uma a cada meia hora", () => {
    expect(rest(SCENE_AFTER_MS + SCENE_MS.lendo + SCENE_GAP_MS - SECOND)).toEqual(["lendo"]);
    expect(rest(SECOND)).toEqual(["plantinha"]);
  });

  it("se revezam, e cada dia começa por uma diferente", () => {
    expect(rest(4 * HOUR).slice(0, 6)).toEqual(["lendo", "plantinha", "fones", "borboleta", "lendo", "plantinha"]);
    begin(new Date(2026, 5, 5, 15));
    expect(rest(SCENE_AFTER_MS)).toEqual(["plantinha"]);
  });

  it("uma cena interrompida também conta para a meia hora, e o tempo parado recomeça", () => {
    rest(SCENE_AFTER_MS);
    life.interrupt();
    expect(life.scene).toBeNull();
    expect(rest(SCENE_GAP_MS - SECOND)).toEqual([]);
    life.interrupt();
    expect(rest(SCENE_AFTER_MS)).toEqual([]);
    expect(rest(SECOND)).toEqual(["plantinha"]);
  });

  it.each<Rest>([null, "asleep"])("sem estar parado (%s) nenhuma cena começa", (busy) => {
    expect(rest(10 * SCENE_AFTER_MS, busy)).toEqual([]);
  });

  it("ocupado, a cena acaba na hora; adormecer no meio dela não a corta", () => {
    rest(SCENE_AFTER_MS + SECOND);
    rest(SECOND, null);
    expect(life.scene).toBeNull();
    rest(SCENE_GAP_MS);
    expect(life.scene).toBe("plantinha");
    rest(SCENE_MS.plantinha - SECOND, "asleep");
    expect(life.scene).toBe("plantinha");
    expect(rest(HOUR, "asleep")).toEqual([]);
    expect(life.scene).toBeNull();
  });

  it("sem licença para começar, a cena espera, e a que está acontecendo segue", () => {
    clock += 2 * SCENE_AFTER_MS;
    expect(life.update("awake", false)).toBeNull();
    expect(life.update("awake")).toBe("lendo");
    clock += SECOND;
    life.update("awake", false);
    expect(life.scene).toBe("lendo");
  });

  it("de manhã a primeira é um café, um por dia", () => {
    begin(new Date(2026, 5, 4, 9));
    expect(rest(HOUR)).toEqual(["cafe", "lendo"]);
    begin(new Date(2026, 5, 4, 9));
    rest(2 * SCENE_AFTER_MS);
    rest(24 * HOUR, null);
    expect(rest(2 * SCENE_AFTER_MS)).toEqual(["cafe"]);
  });

  it.each([[4, "lendo"], [5, "cafe"], [10, "cafe"], [11, "lendo"], [23, "lendo"]])("às %d h: %s", (hour, scene) => {
    begin(new Date(2026, 5, 4, hour));
    expect(rest(SCENE_AFTER_MS)).toEqual([scene]);
  });
});

describe("aniversário", () => {
  const TODAY = { dia: 4, mes: 6 };

  it("uma vez no dia, depois de meio minuto parado, antes das manias", () => {
    life.setBirthday(TODAY);
    expect(rest(BIRTHDAY_AFTER_MS - SECOND)).toEqual([]);
    expect(rest(SECOND)).toEqual(["aniversario"]);
    expect(rest(2 * HOUR)).not.toContain("aniversario");
  });

  it("não espera a meia hora entre as manias", () => {
    rest(SCENE_AFTER_MS + SCENE_MS.lendo);
    life.setBirthday(TODAY);
    expect(rest(SECOND)).toEqual(["aniversario"]);
  });

  it("noutro dia, ou sem data, não há", () => {
    life.setBirthday({ dia: 5, mes: 6 });
    expect(rest(2 * HOUR)).not.toContain("aniversario");
    life.setBirthday(null);
    expect(rest(24 * HOUR)).not.toContain("aniversario");
  });

  it("não o acorda, e no ano seguinte tem de novo", () => {
    life.setBirthday(TODAY);
    expect(rest(HOUR, "asleep")).toEqual([]);
    expect(rest(BIRTHDAY_AFTER_MS + SECOND)).toEqual(["aniversario"]);
    start = new Date(2027, 5, 4, 12);
    rest(SECOND, null);
    expect(rest(BIRTHDAY_AFTER_MS + SECOND)).toEqual(["aniversario"]);
  });
});

describe("virada do ano", () => {
  const EVE = new Date(2026, 11, 31, 23, 59, 50);

  it.each<Rest>(["awake", "asleep"])("à meia-noite, uma vez só (%s), até o fim", (how) => {
    begin(EVE);
    expect(rest(9 * SECOND, how)).toEqual([]);
    expect(rest(SECOND, how)).toEqual(["meia_noite"]);
    rest(SCENE_MS.meia_noite - SECOND, how);
    expect(life.scene).toBe("meia_noite");
    expect(rest(SECOND, how)).toEqual([]);
    expect(life.scene).toBeNull();
    expect(rest(2 * HOUR, how)).not.toContain("meia_noite");
  });

  it("ocupado, espera até a primeira hora acabar", () => {
    begin(EVE);
    expect(rest(HOUR / 2, null)).toEqual([]);
    expect(rest(SECOND)).toEqual(["meia_noite"]);
    begin(EVE);
    rest(HOUR + 10 * SECOND, null);
    expect(rest(SCENE_AFTER_MS)).not.toContain("meia_noite");
  });
});

it("as cenas com começo e fim acabam durante o último quadro, sem recomeçar", () => {
  const { tags } = parseSkin(JSON.parse(skinJson));
  const sheet = parseSheet(JSON.parse(sheetJson));
  for (const scene of ["plantinha", "borboleta", "aniversario", "meia_noite"] as const) {
    const durations = (sheet.get(tags.get(scene) ?? "") ?? []).map(({ duration }) => duration ?? 0);
    const total = durations.reduce((sum, ms) => sum + ms, 0);
    // A folga de um segundo é a do tick, que é quem encerra a cena.
    expect(SCENE_MS[scene] + SECOND, scene).toBeLessThanOrEqual(total);
    expect(SCENE_MS[scene], scene).toBeGreaterThan(total - (durations.at(-1) ?? 0));
  }
});
