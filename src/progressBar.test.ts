import { describe, expect, it } from "vitest";
import { BODY_COLORS } from "./palette";
import { type Paint, PROGRESS_SIZE, PROGRESS_STYLES, progressPaints, type ProgressStyle, toneColor } from "./progressBar";

const SYMBOLS: Readonly<Record<Paint["tone"], string>> = { outline: "#", paper: " ", empty: ".", current: "o", done: "x" };

/** O desenho em texto, uma linha por linha de pixels, sem as bordas vazias. */
function picture(style: ProgressStyle, done: number, total: number): string[] {
  const grid = Array.from({ length: PROGRESS_SIZE.h }, () => Array<string>(PROGRESS_SIZE.w).fill("-"));
  for (const { x, y, w, h, tone } of progressPaints(style, { done, total })) {
    for (let line = y; line < y + h; line++) grid[line]?.splice(x, w, ...SYMBOLS[tone].repeat(w));
  }
  return grid.map((line) => line.join("").replace(/^-+|-+$/g, "")).filter((line) => line !== "");
}

const middleLine = (done: number, total: number): string | undefined => picture("blocos", done, total)[1];

describe("andamento da tarefa", () => {
  it("em blocos: feito, atual e por fazer", () => {
    expect(picture("blocos", 1, 3)).toEqual([
      "###################",
      "#xxxxx#ooooo#.....#",
      "#xxxxx#ooooo#.....#",
      "#xxxxx#ooooo#.....#",
      "###################",
    ]);
    expect(middleLine(0, 2)).toBe("#ooooo#.....#");
    expect(middleLine(2, 2)).toBe("#xxxxx#xxxxx#");
  });

  it("os blocos estreitam para caber, e com muitos passos viram uma barra lisa", () => {
    expect(middleLine(1, 9)).toBe(`#xxx#ooo${"#...".repeat(7)}#`);
    expect(middleLine(1, 15)).toBe(`#xx#oo${"#..".repeat(13)}#`);
    expect(middleLine(8, 16)).toBe(`#${"x".repeat(23)}${".".repeat(23)}#`);
  });

  it("em contagem: o passo atual e o total", () => {
    expect(picture("contagem", 1, 3)).toEqual([
      "#################",
      "#               #",
      "#  ###   # ###  #",
      "#    #   #   #  #",
      "#  ###  #  ###  #",
      "#  #   #     #  #",
      "#  ### #   ###  #",
      "#               #",
      "#################",
    ]);
    expect(picture("contagem", 3, 3)).toEqual(picture("contagem", 2, 3));
  });

  it("em porcentagem: a barra e o número dos passos feitos", () => {
    const [top, , ...rest] = picture("porcentagem", 1, 3);
    expect(top).toBe("###############");
    expect(rest[0]).toBe(`#${"x".repeat(9)}${".".repeat(17)}## ### ### # # #`);
    expect(picture("porcentagem", 3, 3)[2]).toBe(`#${"x".repeat(26)}##  #  ### ### # # #`);
  });

  it("a barra só fica vazia ou cheia no começo e no fim", () => {
    for (const done of [1, 98]) {
      const line = middleLine(done, 99) ?? "";
      expect(line).toMatch(/^#x+\.+#$/);
    }
    expect(middleLine(0, 99)).toBe(`#${".".repeat(46)}#`);
    expect(middleLine(99, 99)).toBe(`#${"x".repeat(46)}#`);
  });

  it("nunca sai do espaço reservado, de 2 a 99 passos", () => {
    for (const style of PROGRESS_STYLES) {
      for (let total = 2; total <= 99; total++) {
        for (let done = 0; done <= total; done++) {
          for (const { x, y, w, h } of progressPaints(style, { done, total })) {
            const fits = x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= PROGRESS_SIZE.w && y + h <= PROGRESS_SIZE.h;
            if (!fits || !Number.isInteger(x + w)) throw new Error(`${style} ${done}/${total}: ${x},${y} ${w}x${h}`);
          }
        }
      }
    }
    expect(progressPaints("nenhum", { done: 1, total: 2 })).toEqual([]);
  });

  it("o feito e o atual usam a cor do corpo, com tons diferentes em todas as cores", () => {
    expect(toneColor("done", "azul")).toBe("rgb(91, 155, 213)");
    for (const color of BODY_COLORS) {
      expect(new Set((["done", "current", "empty"] as const).map((tone) => toneColor(tone, color))).size).toBe(3);
    }
  });
});
