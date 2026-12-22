// Confere a skin "claude" do disco contra o catálogo: toda animação lógica tem a própria tag, sem fallback.
// Falha enquanto a arte nova (tarefa T-1) não estiver pronta.

import { describe, expect, it } from "vitest";
import commonSheetJson from "../skins/_comum/sheet.json?raw";
import objectsJson from "../skins/_comum/objetos.json?raw";
import sheetJson from "../skins/claude/sheet.json?raw";
import skinJson from "../skins/claude/skin.json?raw";
import { computeLayout, contentSize, helperSideFor, alignmentFor } from "./layout";
import { assembleSkin, parseSheet, parseSkin, resolveTag } from "./skin";
import { ANIM_CATALOG } from "./stateMachine";

const config = parseSkin(JSON.parse(skinJson));
const animations = parseSheet(JSON.parse(sheetJson));

describe("skin claude no disco", () => {
  it.each(ANIM_CATALOG)("%s resolve para a própria tag, com 4 a 8 quadros", (anim) => {
    const own = config.tags.get(anim);
    expect(own, `skin.json não tem a animação "${anim}"`).toBeDefined();
    expect(resolveTag(config, anim)).toBe(own);
    const frames = animations.get(own ?? "");
    expect(frames, `sheet.json não tem a tag "${own}"`).toBeDefined();
    expect(frames?.length).toBeGreaterThanOrEqual(4);
    expect(frames?.length).toBeLessThanOrEqual(8);
  });
});

describe("skin claude com os objetos de _comum", () => {
  const parsed = assembleSkin({
    nome: "claude",
    manifesto: JSON.parse(skinJson),
    atlas: JSON.parse(sheetJson),
    imagem: "data:image/png;base64,AA==",
    comum: { atlas: JSON.parse(commonSheetJson), objetos: JSON.parse(objectsJson), imagem: "data:image/png;base64,AA==" },
  });

  it("o _comum é aceito pelo nosso validador (tags de objetos.json existem na planilha)", () => {
    expect(parsed.common).not.toBeNull();
    expect(parsed.common?.table.size).toBeGreaterThan(0);
  });

  it.each([2, 3, 4])("corpo, objetos e 3 ajudantes cabem na janela em %dx, em qualquer canto", (scale) => {
    for (const canto of ["inferior-direito", "inferior-esquerdo", "superior-direito", "superior-esquerdo"] as const) {
      const layout = computeLayout(parsed.config, parsed.common, helperSideFor(alignmentFor(canto)));
      expect(contentSize(layout, scale).clipped).toBe(false);
    }
  });
});
