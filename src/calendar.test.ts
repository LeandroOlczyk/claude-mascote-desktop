import { describe, expect, it } from "vitest";
import { costumeFor, isBirthday, isNewYearMidnight } from "./calendar";

const at = (year: number, month: number, day: number, hour = 15, minute = 0): Date => new Date(year, month - 1, day, hour, minute);

describe("enfeite do dia", () => {
  it.each([
    ["30/11", at(2026, 11, 30), null],
    ["1º/12, no primeiro minuto", at(2026, 12, 1, 0), "gorro"],
    ["25/12, no último minuto", at(2026, 12, 25, 23, 59), "gorro"],
    ["26/12", at(2026, 12, 26), null],
    ["30/12", at(2026, 12, 30), null],
    ["31/12", at(2026, 12, 31, 0), "chapeu"],
    ["1º/1, até o fim", at(2027, 1, 1, 23, 59), "chapeu"],
    ["2/1", at(2027, 1, 2), null],
  ])("%s", (_name, date, costume) => {
    expect(costumeFor(date)).toBe(costume);
  });

  it("nas outras noites, das 22 h às 6 h, é a touca", () => {
    const night = Array.from({ length: 24 }, (_, h) => h).filter((h) => costumeFor(at(2026, 7, 10, h, 59)) === "touca");
    expect(night).toEqual([0, 1, 2, 3, 4, 5, 22, 23]);
  });
});

describe("aniversário", () => {
  it("é no dia e no mês escolhidos, em qualquer ano", () => {
    const birthday = { dia: 15, mes: 3 };
    expect(isBirthday(at(2027, 3, 15, 0), birthday)).toBe(true);
    expect(isBirthday(at(2030, 3, 15, 23, 59), birthday)).toBe(true);
    expect(isBirthday(at(2027, 3, 16), birthday)).toBe(false);
    expect(isBirthday(at(2027, 4, 15), birthday)).toBe(false);
    expect(isBirthday(at(2027, 3, 15), null)).toBe(false);
  });

  it("quem nasceu em 29/2 comemora em 28/2 nos anos comuns", () => {
    const birthday = { dia: 29, mes: 2 };
    expect(isBirthday(at(2027, 2, 28), birthday)).toBe(true);
    expect(isBirthday(at(2027, 3, 1), birthday)).toBe(false);
    expect(isBirthday(at(2028, 2, 28), birthday)).toBe(false);
    expect(isBirthday(at(2028, 2, 29), birthday)).toBe(true);
  });
});

it("a virada do ano é a primeira hora de 1º de janeiro", () => {
  expect(isNewYearMidnight(at(2026, 12, 31, 23, 59))).toBe(false);
  expect(isNewYearMidnight(at(2027, 1, 1, 0))).toBe(true);
  expect(isNewYearMidnight(at(2027, 1, 1, 0, 59))).toBe(true);
  expect(isNewYearMidnight(at(2027, 1, 1, 1))).toBe(false);
  expect(isNewYearMidnight(at(2027, 2, 1, 0))).toBe(false);
});
