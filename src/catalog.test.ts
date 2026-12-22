import { describe, expect, it } from "vitest";
import { CATALOG_STEP_MS, CatalogTour, catalogLabel } from "./catalog";
import { ANIM_CATALOG } from "./stateMachine";

describe("CatalogTour", () => {
  it("percorre todas as animações do catálogo, na ordem, e termina", () => {
    const tour = new CatalogTour();
    const seen = [tour.start()];
    for (let anim = tour.next(); anim !== null; anim = tour.next()) seen.push(anim);
    expect(seen).toEqual([...ANIM_CATALOG]);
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
    const tour = new CatalogTour(["ocioso", "feliz", "erro"]);
    tour.start();
    tour.next();
    expect(tour.start()).toBe("ocioso");
  });

  it("catálogo vazio é erro de programação", () => {
    expect(() => new CatalogTour([]).start()).toThrow(RangeError);
  });

  it("cada animação fica cerca de 2 s", () => {
    expect(CATALOG_STEP_MS).toBe(2_000);
  });
});

describe("catalogLabel", () => {
  it("mostra o nome lógico e a tag da skin", () => {
    expect(catalogLabel("martelando", "work_bash")).toBe("martelando (work_bash)");
  });

  it("sem skin mostra só o nome", () => {
    expect(catalogLabel("pulo", null)).toBe("pulo");
  });
});
