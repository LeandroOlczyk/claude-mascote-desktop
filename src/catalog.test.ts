import { describe, expect, it } from "vitest";
import { ANIM_LABELS, CATALOG, CATALOG_STEP_MS, CatalogTour } from "./catalog";
import { SCENE_MS } from "./idleLife";
import { ANIM_CATALOG } from "./stateMachine";

describe("CatalogTour", () => {
  it("percorre todas as animações, na ordem, depois os enfeites, e termina", () => {
    const tour = new CatalogTour();
    const seen = [tour.start()];
    for (let step = tour.next(); step !== null; step = tour.next()) seen.push(step);
    expect(seen).toEqual([...CATALOG]);
    expect(seen.slice(0, ANIM_CATALOG.length).map(({ anim }) => anim)).toEqual([...ANIM_CATALOG]);
    expect(seen.slice(ANIM_CATALOG.length).map(({ anim, costume }) => [anim, costume])).toEqual([
      ["dormindo", "touca"],
      ["ocioso", "gorro"],
      ["ocioso", "chapeu"],
    ]);
    expect(tour.running).toBe(false);
  });

  it("stop encerra e next não faz nada fora do passeio", () => {
    const tour = new CatalogTour();
    expect(tour.next()).toBeNull();
    tour.start();
    expect(tour.running).toBe(true);
    tour.stop();
    expect(tour.running).toBe(false);
    expect(tour.next()).toBeNull();
  });

  it("recomeçar volta ao primeiro", () => {
    const tour = new CatalogTour();
    tour.start();
    tour.next();
    expect(tour.start()).toBe(CATALOG[0]);
  });

  it("catálogo vazio é erro de programação", () => {
    expect(() => new CatalogTour([]).start()).toThrow(RangeError);
  });

  it("cada animação fica cerca de 2 s; as que contam uma história, até o fim dela", () => {
    expect(CATALOG_STEP_MS).toBe(2_000);
    const longer = CATALOG.filter(({ ms }) => ms !== CATALOG_STEP_MS).map(({ anim, ms }) => [anim, ms]);
    expect(longer).toEqual([
      ["carinho_dormindo", 3_000],
      ["plantinha", SCENE_MS.plantinha],
      ["borboleta", SCENE_MS.borboleta],
      ["aniversario", SCENE_MS.aniversario],
      ["meia_noite", SCENE_MS.meia_noite],
    ]);
  });
});

describe("ANIM_LABELS", () => {
  it("cada etapa tem um nome próprio, sem o nome interno", () => {
    const labels = CATALOG.map(({ label }) => label);
    expect(labels.slice(0, ANIM_CATALOG.length)).toEqual(ANIM_CATALOG.map((anim) => ANIM_LABELS[anim]));
    expect(new Set(labels).size).toBe(CATALOG.length);
    for (const label of labels) expect(label).toMatch(/^[A-ZÀ-Ý][^_()]+$/);
  });
});
