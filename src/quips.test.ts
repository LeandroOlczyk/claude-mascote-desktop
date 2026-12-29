import { describe, expect, it, vi } from "vitest";
import { CHEER_AFTER_MS, CHEER_GAP_MS, COMPLAINT_GAP_MS, COMPLAINTS_PER_DAY, type Moment, PHRASES, type Quip, type QuipMemory, Quips } from "./quips";
import { quipStore } from "./quipStore";

const HOUR = 3_600_000;
const RESTED: Moment = { restedMs: CHEER_AFTER_MS, hardTasks: [] };
const hard = (...hardTasks: string[]): Moment => ({ restedMs: 0, hardTasks });

/** O mascote num computador: `reopen` fecha e abre o app, só com a memória do disco. */
function computer(saved: unknown = null) {
  let wall = new Date(2026, 11, 28, 9).getTime();
  let disk = saved === null ? null : JSON.stringify(saved);
  const store = { load: (): unknown => JSON.parse(disk ?? "null"), save: (memory: QuipMemory) => void (disk = JSON.stringify(memory)) };
  const open = () => new Quips(() => new Date(wall), store, () => 0.5);
  let quips = open();
  return {
    pass: (ms: number) => (wall += ms),
    reopen: () => (quips = open()),
    update: (moment: Moment, isFree = true): Quip | null => quips.update(moment, isFree),
  };
}

describe("as frases", () => {
  it("são as 43 aprovadas, sem repetição", () => {
    expect([PHRASES.incentivo.length, PHRASES.reclamacao.length]).toEqual([21, 22]);
    expect(new Set([...PHRASES.incentivo, ...PHRASES.reclamacao]).size).toBe(43);
  });
});

describe("incentivo", () => {
  it("vem depois de um tempo parado, e o próximo só 3 horas depois", () => {
    const pc = computer();
    expect(pc.update({ ...RESTED, restedMs: CHEER_AFTER_MS - 1 })).toBeNull();
    expect(pc.update(RESTED)).toMatchObject({ kind: "incentivo" });
    pc.pass(CHEER_GAP_MS - 1);
    expect(pc.update(RESTED)).toBeNull();
    pc.pass(1);
    expect(pc.update(RESTED)).toMatchObject({ kind: "incentivo" });
  });

  it("reabrir o app não adianta o próximo", () => {
    const pc = computer();
    expect(pc.update(RESTED)).not.toBeNull();
    pc.reopen();
    expect(pc.update(RESTED)).toBeNull();
    pc.pass(CHEER_GAP_MS);
    expect(pc.update(RESTED)).not.toBeNull();
  });

  it("o relógio do computador que volta no tempo não o cala", () => {
    const pc = computer();
    pc.pass(1_000 * HOUR);
    for (const moment of [RESTED, hard("a")]) expect(pc.update(moment)).not.toBeNull();
    pc.pass(-1_000 * HOUR);
    for (const moment of [RESTED, hard("b")]) expect(pc.update(moment)).not.toBeNull();
  });
});

describe("reclamação", () => {
  it("uma por tarefa, duas por dia com um intervalo entre elas, mesmo reabrindo o app", () => {
    const pc = computer();
    expect(pc.update(hard("a"))).toMatchObject({ kind: "reclamacao" });
    pc.pass(COMPLAINT_GAP_MS - 1);
    expect(pc.update(hard("a", "b"))).toBeNull();
    pc.pass(1);
    expect(pc.update(hard("a"))).toBeNull();
    expect(pc.update(hard("a", "b"))).toMatchObject({ kind: "reclamacao" });
    expect(COMPLAINTS_PER_DAY).toBe(2);
    pc.pass(2 * COMPLAINT_GAP_MS);
    expect(pc.update(hard("c"))).toBeNull();
    pc.reopen();
    expect(pc.update(hard("d"))).toBeNull();
    pc.pass(24 * HOUR);
    expect(pc.update(hard("d"))).toMatchObject({ kind: "reclamacao" });
  });
});

describe("com o balão ocupado", () => {
  it("espera a vez, sem gastá-la", () => {
    const pc = computer();
    expect(pc.update(hard("a"), false)).toBeNull();
    expect(pc.update(hard("a"))).not.toBeNull();
    expect(pc.update(RESTED, false)).toBeNull();
    expect(pc.update(RESTED)).not.toBeNull();
  });
});

describe("repetição", () => {
  it.each(["incentivo", "reclamacao"] as const)("%s: uma frase só volta depois de todas as outras, mesmo reabrindo o app", (kind) => {
    const pc = computer();
    const total = PHRASES[kind].length;
    const said: string[] = [];
    for (let i = 0; i < total * 3; i++) {
      const quip = pc.update(kind === "incentivo" ? RESTED : hard(`tarefa ${i}`));
      said.push(quip?.message ?? "nada");
      pc.pass(24 * HOUR);
      if (i % 5 === 0) pc.reopen();
    }
    for (let i = 0; i + total <= said.length; i++) expect(new Set(said.slice(i, i + total)).size).toBe(total);
    expect([...new Set(said)].sort()).toEqual([...PHRASES[kind]].sort());
  });
});

describe("memória", () => {
  it.each([["texto"], [[1, 2]], [{ said: "x", lastCheerAt: "ontem", complaints: ["x", null] }], [{ said: ["frase que saiu da lista"] }]])(
    "estragada ou de outra versão (%j) não atrapalha",
    (saved) => {
      const pc = computer(saved);
      expect(PHRASES.incentivo).toContain(pc.update(RESTED)?.message);
      expect(PHRASES.reclamacao).toContain(pc.update(hard("a"))?.message);
    },
  );

  it("vai e volta do disco; se ele falhar, avisa no console e segue", () => {
    const disk = new Map<string, string>();
    const memory: QuipMemory = { said: ["Socorro..."], lastCheerAt: 5, complaints: [3, 4] };
    vi.stubGlobal("localStorage", { getItem: (key: string) => disk.get(key) ?? null, setItem: (key: string, text: string) => disk.set(key, text) });
    expect(quipStore.load()).toBeNull();
    quipStore.save(memory);
    expect(quipStore.load()).toEqual(memory);

    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    disk.set("frases", "{");
    expect(quipStore.load()).toBeNull();
    vi.stubGlobal("localStorage", undefined);
    expect(quipStore.load()).toBeNull();
    expect(() => quipStore.save(memory)).not.toThrow();
    expect(error).toHaveBeenCalledTimes(3);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});
