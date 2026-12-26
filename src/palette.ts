// Cor do corpo, escolhida no menu da bandeja: troca os dois tons de terracota da arte pelos da cor escolhida.
// Vale para o corpo e para os detalhes dos objetos que usam os mesmos tons (linha do notebook, confete).

export const BODY_COLORS = ["terracota", "azul", "verde", "lilas", "rosa"] as const;
export type BodyColor = (typeof BODY_COLORS)[number];

type Rgb = readonly [number, number, number];

/** [corpo, sombra] de cada cor. Terracota são os tons da arte (tools/gen-sprite.mjs). */
const TONES: Readonly<Record<BodyColor, readonly [Rgb, Rgb]>> = {
  terracota: [[0xd9, 0x77, 0x57], [0xb5, 0x57, 0x3a]],
  azul: [[0x5b, 0x9b, 0xd5], [0x3d, 0x76, 0xab]],
  verde: [[0x6f, 0xb0, 0x7f], [0x4f, 0x8a, 0x5e]],
  lilas: [[0x9b, 0x86, 0xd9], [0x76, 0x62, 0xb3]],
  rosa: [[0xe5, 0x8f, 0xb0], [0xc0, 0x6a, 0x8c]],
};

/** A cor da arte como ela está no disco: não precisa pintar nada. */
export const ORIGINAL_COLOR: BodyColor = "terracota";

/** Troca os tons no lugar (RGBA, 4 bytes por pixel). Qualquer outra cor e a transparência ficam como estão. */
export function recolor(rgba: Uint8ClampedArray, color: BodyColor): void {
  const original = TONES[ORIGINAL_COLOR];
  const chosen = TONES[color];
  for (let i = 0; i < rgba.length; i += 4) {
    const tone = original.findIndex(([r, g, b]) => rgba[i] === r && rgba[i + 1] === g && rgba[i + 2] === b);
    const replacement = chosen[tone];
    if (replacement !== undefined) rgba.set(replacement, i);
  }
}
