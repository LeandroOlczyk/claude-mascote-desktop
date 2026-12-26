import { describe, expect, it } from "vitest";
import rustColors from "../src-tauri/src/color.rs?raw";
import generator from "../tools/gen-sprite.mjs?raw";
import { BODY_COLORS, type BodyColor, ORIGINAL_COLOR, recolor } from "./palette";

const CORPO = [0xd9, 0x77, 0x57, 255];
const SOMBRA = [0xb5, 0x57, 0x3a, 255];
const CLARO = [0xe4, 0xa0, 0x89, 255];
/** Olho, contorno, cinza, amarelo, branco, quase terracota e transparente. */
const OTHERS = [
  [0x14, 0x0d, 0x0b, 255],
  [0x3a, 0x1f, 0x14, 255],
  [0x9a, 0xa0, 0xa6, 255],
  [0xf7, 0xd1, 0x54, 255],
  [255, 255, 255, 255],
  [0xd9, 0x77, 0x58, 255],
  [0, 0, 0, 0],
];

const painted = (color: BodyColor, ...pixels: number[][]): number[][] => {
  const rgba = new Uint8ClampedArray(pixels.flat());
  recolor(rgba, color);
  return pixels.map((_pixel, i) => [...rgba.slice(i * 4, i * 4 + 4)]);
};

it("as cores são as mesmas do menu, no Rust (senão as configurações seriam recusadas)", () => {
  const keys = [...rustColors.matchAll(/BodyColor::\w+ => "([a-z]+)"/g)].map(([, key]) => key);
  expect(keys).toEqual([...BODY_COLORS]);
});

describe("recolor", () => {
  it("troca os três tons da arte pelos da cor e mantém a opacidade", () => {
    expect(painted("azul", CORPO, SOMBRA, CLARO)).toEqual([
      [0x5b, 0x9b, 0xd5, 255],
      [0x3d, 0x76, 0xab, 255],
      [0x8c, 0xb9, 0xe2, 255],
    ]);
  });

  it.each(BODY_COLORS)("%s: olhos, contorno, objetos e transparência não mudam", (color) => {
    expect(painted(color, ...OTHERS)).toEqual(OTHERS);
  });

  it("cada cor tem um tom de corpo próprio; terracota é a arte original", () => {
    const bodies = BODY_COLORS.map((color) => painted(color, CORPO).join());
    expect(new Set(bodies).size).toBe(BODY_COLORS.length);
    expect(painted(ORIGINAL_COLOR, CORPO, SOMBRA, CLARO)).toEqual([CORPO, SOMBRA, CLARO]);
  });

  it("os tons originais são os do gerador da arte (senão a cor não pegaria)", () => {
    const hex = (name: string): string | undefined => new RegExp(`const ${name} = hex\\('(#[0-9A-F]{6})'\\)`).exec(generator)?.[1];
    expect([hex("CORPO"), hex("SOMBRA"), hex("CORPO_CLARO")]).toEqual(["#D97757", "#B5573A", "#E4A089"]);
  });
});
