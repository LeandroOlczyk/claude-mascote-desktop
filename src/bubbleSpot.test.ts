import { describe, expect, it } from "vitest";
import { backAway, bubbleSpot, isSameSpot, joinRows, moveRows } from "./bubbleSpot";

describe("onde o balão encosta", () => {
  it("entra no canvas até 2 pixels do desenho, por cima e por baixo", () => {
    // Corpo da linha 26 à 46, num canvas de 57 linhas (com o lugar do andamento), no tamanho 3x.
    expect(bubbleSpot({ top: 26, bottom: 46 }, [123, 57], 96, 3)).toEqual({ above: 72, below: 27, left: 288, right: 81 });
    expect(bubbleSpot({ top: 8, bottom: 57 }, [123, 57], 96, 3)).toMatchObject({ above: 18, below: 0 });
  });

  it("não sai do canvas quando o desenho encosta na borda, nem quando não se sabe o que há nele", () => {
    expect(bubbleSpot({ top: 1, bottom: 48 }, [123, 48], 96, 4)).toMatchObject({ above: 0, below: 0 });
    expect(bubbleSpot(null, [123, 48], 96, 4)).toMatchObject({ above: 0, below: 0 });
  });

  it("junta as linhas do que está em cena e ignora o que está vazio", () => {
    expect(joinRows([{ top: 26, bottom: 46 }, null, moveRows({ top: 0, bottom: 27 }, 21)])).toEqual({ top: 21, bottom: 48 });
    expect(joinRows([null])).toBeNull();
  });

  it("um balão sendo lido se afasta, mas não volta", () => {
    const shown = { above: 45, below: 27, left: 288, right: 81 };
    expect(backAway({ above: 72, below: 3, left: 384, right: 108 }, shown)).toEqual({ above: 45, below: 3, left: 384, right: 108 });
    expect(backAway({ above: 9, below: 27, left: 288, right: 81 }, shown)).toMatchObject({ above: 9, below: 27 });
  });

  it("só é outro lugar se alguma medida mudou", () => {
    const spot = { above: 72, below: 0, left: 288, right: 81 };
    expect(isSameSpot(spot, { ...spot })).toBe(true);
    for (const side of ["above", "below", "left", "right"]) expect(isSameSpot(spot, { ...spot, [side]: 1 })).toBe(false);
  });
});
