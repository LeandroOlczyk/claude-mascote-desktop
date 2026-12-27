// Os enfeites com a arte do disco: onde ficam em cada quadro de cada animação.

import { describe, expect, it } from "vitest";
import commonSheetJson from "../skins/_comum/sheet.json?raw";
import objectsJson from "../skins/_comum/objetos.json?raw";
import sheetJson from "../skins/claude/sheet.json?raw";
import skinJson from "../skins/claude/skin.json?raw";
import { type Costume, COSTUME_OBJECTS, dress } from "./costume";
import { computeLayout } from "./layout";
import { objectRect, parseOverlayTable } from "./overlays";
import { parseSheet, parseSkin } from "./skin";
import { ANIM_CATALOG, type AnimName } from "./stateMachine";

const config = parseSkin(JSON.parse(skinJson));
const body = parseSheet(JSON.parse(sheetJson));
const common = { animations: parseSheet(JSON.parse(commonSheetJson)), table: parseOverlayTable(JSON.parse(objectsJson)) };
const COSTUMES: readonly Costume[] = ["gorro", "chapeu", "touca"];
const ZZZ = common.table.get("dormindo") ?? [];

const hatTag = (anim: AnimName, costume: Costume | null): string | undefined => dress(anim, costume, []).hat?.tag;

describe("quando ele veste o enfeite", () => {
  it("sem enfeite do dia, só nas festas", () => {
    expect(ANIM_CATALOG.filter((anim) => hatTag(anim, null) !== undefined)).toEqual(["aniversario", "meia_noite"]);
  });

  it("com outra coisa na cabeça, tira o enfeite, e os objetos são os de sempre", () => {
    const bare = ANIM_CATALOG.filter((anim) => hatTag(anim, "gorro") === undefined);
    expect(bare).toEqual(["internet", "acender", "alerta", "erro", "susto", "fones", "borboleta", "desconectado"]);
    for (const anim of bare) {
      const objects = common.table.get(anim) ?? [];
      expect(dress(anim, "gorro", objects)).toEqual({ hat: null, objects });
    }
  });

  it("nas festas é o chapéu, em qualquer época", () => {
    for (const costume of COSTUMES) expect(hatTag("aniversario", costume)).toBe("chapeu");
    expect(hatTag("meia_noite", "gorro")).toBe("chapeu");
  });

  it("a touca é só para dormir, também com carinho", () => {
    expect(ANIM_CATALOG.filter((anim) => hatTag(anim, "touca") === "touca")).toEqual(["dormindo", "carinho_dormindo"]);
  });

  it("o Zzz abre espaço para o enfeite, e no carinho ele para", () => {
    const zzzAt = (costume: Costume | null) => dress("dormindo", costume, ZZZ).objects.map(({ tag, deslocamento }) => [tag, deslocamento[0]]);
    expect(zzzAt(null)).toEqual([["zzz", 9]]);
    expect(zzzAt("touca")).toEqual([["zzz", 12]]);
    expect(zzzAt("gorro")).toEqual([["zzz", 14]]);
    expect(common.table.get("carinho_dormindo")?.map(({ tag }) => tag)).toEqual(["coracao_pequeno"]);
  });
});

describe("com a arte do disco", () => {
  it("todo enfeite existe em _comum, num quadro só", () => {
    for (const { tag } of COSTUME_OBJECTS) expect(common.animations.has(tag), tag).toBe(true);
    for (const tag of COSTUMES) expect(common.animations.get(tag)).toHaveLength(1);
  });

  it.each(COSTUMES)("%s: apoiado na cabeça e dentro do quadro do corpo, em todos os quadros", (costume) => {
    for (const anim of ANIM_CATALOG) {
      const { hat } = dress(anim, costume, []);
      const art = hat === null ? undefined : common.animations.get(hat.tag)?.[0];
      if (hat === null || art === undefined) continue;
      for (const [index, { head }] of (body.get(config.tags.get(anim) ?? "") ?? []).entries()) {
        const where = `${anim}, quadro ${index}`;
        if (head === undefined) throw new Error(`${where}: sem a cabeça`);
        const { x, y, w, h } = objectRect(head, hat.deslocamento, art);
        expect(x >= 0 && y >= 0 && x + w <= 48 && y + h <= 48, where).toBe(true);
        // A barra cobre o topo da cabeça, sem passar da altura dos olhos.
        expect(y + h - head[1], where).toBeGreaterThanOrEqual(2);
        expect(y + h - head[1], where).toBeLessThanOrEqual(5);
      }
    }
  });

  it("nem os enfeites nem as cenas aumentam a janela", () => {
    // O tamanho de antes deles: o corpo, os três ajudantes e a pilha de papéis, que passa 3 px do corpo.
    expect(computeLayout(config, common, "left", false)).toMatchObject({ width: 123, height: 48, body: [72, 0] });
  });
});
