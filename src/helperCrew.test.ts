// Os ajudantes em cena, com a arte do disco e um relógio de mentira.

import { beforeEach, describe, expect, it } from "vitest";
import commonSheetJson from "../skins/_comum/sheet.json?raw";
import { type CrewStage, HELPER_TAGS, HelperCrew, MIN_ACTIVITY_MS } from "./helperCrew";
import type { Helper, HelperActivity } from "./helpers";
import { computeLayout } from "./layout";
import type { HelperSide } from "./overlays";
import { parseSheet } from "./skin";

const animations = parseSheet(JSON.parse(commonSheetJson));
const names = new Map(
  [...animations].flatMap(([tag, frames]) => frames.map((frame, i) => [frame, `${tag}:${i}`] as const)),
);

function stageOn(side: HelperSide): CrewStage {
  const layout = computeLayout({ quadro: [48, 48], cabeca: [24, 26], mao: [38, 33] }, null, side, false);
  return { slots: layout.helperSlots, home: layout.helperHome, framesOf: (tag) => animations.get(tag) };
}

let clock: number;
let timers: Map<number, { at: number; run: () => void }>;
let redraws: number;
let crew: HelperCrew;

/** Avança o relógio disparando cada timer na hora dele. */
function pass(ms: number): void {
  const end = clock + ms;
  for (;;) {
    const [handle, next] = [...timers].sort(([, a], [, b]) => a.at - b.at)[0] ?? [];
    if (handle === undefined || next === undefined || next.at > end) break;
    timers.delete(handle);
    clock = next.at;
    next.run();
  }
  clock = end;
}

const helper = (id: string, activity: HelperActivity = "pensando"): Helper => ({ id, activity });
const show = (...helpers: Helper[]): void => crew.setHelpers(helpers, true);
/** "tag@x" do que está em cena, sem o número do quadro. */
const scene = (): string[] => crew.placed().map(({ frame, x }) => `${names.get(frame)?.split(":")[0]}@${x}`);
const badge = (): string | undefined =>
  crew.placed().map(({ frame }) => names.get(frame)).find((name) => name?.startsWith("ajudantes_extras"));

/** Andar até o lugar mais longe. */
const WALK = 84 * 24;
/** Entre a saída de um e a do próximo. */
const QUEUE = 28 * 24;
const WAVE = 1_300;

beforeEach(() => {
  clock = 0;
  let next = 1;
  timers = new Map();
  redraws = 0;
  crew = new HelperCrew(
    {
      setTimeout: (run, ms) => {
        timers.set(next, { at: clock + ms, run });
        return next++;
      },
      clearTimeout: (handle) => void timers.delete(handle),
    },
    () => clock,
    () => redraws++,
  );
  crew.setStage(stageOn("left"));
});

describe("chegar, trabalhar e ir embora", () => {
  it("a arte tem tudo que ele usa", () => {
    for (const tag of HELPER_TAGS) expect(animations.has(tag), tag).toBe(true);
  });

  it("sai de trás do mascote e anda, um pixel por vez, até o lugar", () => {
    show(helper("a"));
    expect(scene()).toEqual(["ajudante_indo_esquerda@84"]);
    const seen = new Set<number>();
    for (let i = 0; i < 36; i++) {
      pass(24);
      seen.add(crew.placed()[0]?.x ?? Number.NaN);
    }
    expect([...seen]).toEqual(Array.from({ length: 36 }, (_unused, i) => 83 - i));
    expect(scene()).toEqual(["ajudante_pensando@48"]);
  });

  it("com o mascote à esquerda da tela, tudo se inverte", () => {
    crew.setStage(stageOn("right"));
    show(helper("a"));
    expect(scene()).toEqual(["ajudante_indo_direita@12"]);
    pass(WALK);
    expect(scene()).toEqual(["ajudante_pensando@48"]);
    show();
    pass(WAVE);
    expect(scene()).toEqual(["ajudante_indo_esquerda@48"]);
  });

  it("no fim acena, volta para trás do mascote e some, sem deixar timer", () => {
    show(helper("a"));
    pass(WALK);
    show();
    expect(scene()).toEqual(["ajudante_acenando@48"]);
    pass(WAVE);
    expect(scene()).toEqual(["ajudante_indo_direita@48"]);
    pass(36 * 24);
    expect(scene()).toEqual([]);
    expect(timers.size).toBe(0);
  });

  it("se o agente acaba antes de ele chegar, chega, acena e volta", () => {
    show(helper("a"));
    pass(100);
    show();
    expect(scene()).toEqual(["ajudante_indo_esquerda@80"]);
    pass(36 * 24 - 100);
    expect(scene()).toEqual(["ajudante_acenando@48"]);
  });

  it("um agente retomado durante o aceno volta ao trabalho; já indo embora, entra de novo", () => {
    show(helper("a"));
    pass(WALK);
    show();
    pass(100);
    show(helper("a"));
    expect(scene()).toEqual(["ajudante_pensando@48"]);
    show();
    pass(WAVE + 100);
    show(helper("a"));
    expect(scene()).toEqual(["ajudante_indo_direita@52"]);
    pass(36 * 24 - 100);
    expect(scene()).toEqual(["ajudante_indo_esquerda@84"]);
  });

  it("os que andam passam na frente dos que trabalham", () => {
    show(helper("a"));
    pass(WALK);
    show(helper("a"), helper("b"));
    expect(scene()).toEqual(["ajudante_pensando@48", "ajudante_indo_esquerda@84"]);
  });
});

describe("atividades", () => {
  beforeEach(() => {
    show(helper("a", "escrevendo"));
    pass(36 * 24);
  });

  it("abre o notebook antes de escrever", () => {
    expect(scene()).toEqual(["ajudante_abrindo@48"]);
    pass(240);
    expect(scene()).toEqual(["ajudante_escrevendo@48"]);
  });

  it("fica pelo menos 3 s em cada uma e então vai para a mais recente", () => {
    pass(500);
    show(helper("a", "procurando"));
    show(helper("a", "comando"));
    pass(MIN_ACTIVITY_MS - 501);
    expect(scene()).toEqual(["ajudante_escrevendo@48"]);
    pass(1);
    // De um notebook para o outro, ele não fecha e abre.
    expect(scene()).toEqual(["ajudante_comando@48"]);
    show(helper("a", "procurando"));
    pass(MIN_ACTIVITY_MS);
    expect(scene()).toEqual(["ajudante_procurando@48"]);
    show(helper("a", "comando"));
    pass(MIN_ACTIVITY_MS);
    expect(scene()).toEqual(["ajudante_abrindo@48"]);
  });

  it("repetir a mesma lista não redesenha nem reagenda", () => {
    const before = [...timers.keys()];
    redraws = 0;
    show(helper("a", "escrevendo"));
    expect(redraws).toBe(0);
    expect([...timers.keys()]).toEqual(before);
  });
});

describe("lugares", () => {
  const five = ["a", "b", "c", "d", "e"].map((id) => helper(id));

  it("chamados juntos, saem em fila, sem um cobrir o outro", () => {
    show(...five);
    expect(crew.placed()).toHaveLength(2); // o primeiro e o selo
    const helpersX = () => crew.placed().slice(0, -1).map(({ x }) => x);
    for (let i = 0; i < (WALK + 2 * QUEUE) / 24; i++) {
      pass(24);
      const walking = crew.placed().filter(({ frame }) => names.get(frame)?.startsWith("ajudante_indo"));
      const [a, b] = walking.map(({ x }) => x);
      if (a !== undefined && b !== undefined) expect(Math.abs(a - b)).toBeGreaterThanOrEqual(24);
    }
    expect(helpersX()).toEqual([0, 24, 48]);
  });

  it("três na tela e o resto no selo; quem espera ocupa o lugar que vaga", () => {
    show(...five);
    pass(WALK + 2 * QUEUE);
    expect(scene()).toEqual(["ajudante_pensando@0", "ajudante_pensando@24", "ajudante_pensando@48", "ajudantes_extras@5"]);
    expect(badge()).toBe("ajudantes_extras:1");
    show(...five.slice(1));
    pass(WAVE + 36 * 24);
    expect(scene()).toContain("ajudante_indo_esquerda@84");
    expect(badge()).toBe("ajudantes_extras:0");
    show(...five.slice(1, 4));
    expect(badge()).toBeUndefined();
  });

  it("o selo vai até +9 e fica acima do pensamento", () => {
    show(...Array.from({ length: 20 }, (_unused, i) => helper(`h${i}`)));
    expect(badge()).toBe("ajudantes_extras:8");
    const { y, frame } = crew.placed().at(-1) ?? {};
    expect((y ?? 0) + (frame?.h ?? 0)).toBeLessThanOrEqual(24 + 6);
  });

  it("um timer só, com quantos ajudantes for", () => {
    show(...five);
    for (let i = 0; i < 200; i++) {
      pass(50);
      expect(timers.size).toBe(1);
    }
  });
});

describe("sem animação", () => {
  it("no Não perturbe aparecem e somem no lugar, mas trabalham", () => {
    crew.setHelpers([helper("a", "escrevendo")], false);
    expect(scene()).toEqual(["ajudante_escrevendo@48"]);
    expect(timers.size).toBe(1);
    crew.setHelpers([], false);
    expect(scene()).toEqual([]);
    expect(timers.size).toBe(0);
  });

  it("ligado no meio do caminho, conclui na hora", () => {
    show(helper("a"), helper("b"));
    pass(300);
    crew.setHelpers([helper("a")], false);
    expect(scene()).toEqual(["ajudante_pensando@48"]);
  });

  it("com movimento reduzido ficam parados, sem timer", () => {
    crew.setReducedMotion(true);
    show(helper("a", "comando"), helper("b"));
    expect(crew.placed().map(({ frame }) => names.get(frame))).toEqual(["ajudante_pensando:0", "ajudante_comando:0"]);
    expect(timers.size).toBe(0);
    show(helper("a", "procurando"), helper("b"));
    pass(MIN_ACTIVITY_MS);
    expect(scene()).toContain("ajudante_procurando@48");
    expect(timers.size).toBe(0);
    crew.setReducedMotion(false);
    expect(timers.size).toBe(1);
  });

  it("sem a arte dos ajudantes, nada aparece nem agenda", () => {
    show(helper("a"));
    crew.setStage(null);
    expect(scene()).toEqual([]);
    expect(timers.size).toBe(0);
    crew.setStage({ ...stageOn("left"), framesOf: () => undefined });
    pass(WALK);
    expect(scene()).toEqual([]);
    expect(timers.size).toBe(0);
  });
});
