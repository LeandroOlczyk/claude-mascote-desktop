import { describe, expect, it } from "vitest";
import { HelperRoster } from "./helpers";

const MINUTE = 60_000;
const roster = () => new HelperRoster({ staleMs: 10 * MINUTE, lateMs: 3_000, isWaiting: () => false });

describe("HelperRoster", () => {
  it("devolve os que trabalham por ordem de chegada, de uma sessão ou de todas", () => {
    const helpers = roster();
    helpers.start("a", "s1", 0);
    helpers.start("b", "s2", 1);
    helpers.start("c", "s1", 2);
    expect(helpers.working(3).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(helpers.working(3, "s1").map(({ id }) => id)).toEqual(["a", "c"]);
  });

  it("sinal e fim de quem não avisou o começo não valem", () => {
    const helpers = roster();
    expect(helpers.signal("x", 0, "Bash")).toBe(false);
    expect(helpers.stop("x", 0)).toBe(false);
    expect(helpers.working(0)).toEqual([]);
  });

  it("esquece quem sumiu há 30 minutos, então a lista não cresce para sempre", () => {
    const helpers = roster();
    helpers.start("sumiu", "s1", 0);
    helpers.start("novo", "s1", 30 * MINUTE);
    expect(helpers.signal("sumiu", 30 * MINUTE)).toBe(false);
  });

  it("guarda no máximo 64, e os mais antigos saem", () => {
    const helpers = roster();
    for (let i = 0; i < 70; i++) helpers.start(`h${i}`, "s1", i);
    expect(helpers.working(70)).toHaveLength(64);
    expect(helpers.working(70)[0]?.id).toBe("h6");
  });
});
