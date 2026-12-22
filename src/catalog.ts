// "Ver todas as animações": percorre o catálogo, uma animação por vez. A temporização é de quem usa.

import { ANIM_CATALOG, type AnimName } from "./stateMachine";

/** Quanto tempo cada animação fica em cena. */
export const CATALOG_STEP_MS = 2_000;

export class CatalogTour {
  private index: number | null = null;

  constructor(private readonly anims: readonly AnimName[] = ANIM_CATALOG) {}

  get running(): boolean {
    return this.index !== null;
  }

  /** Começa do primeiro. Recomeçar no meio volta ao início. */
  start(): AnimName {
    this.index = 0;
    return this.at(0);
  }

  /** Próxima animação; null (e o passeio termina) depois da última ou se não começou. */
  next(): AnimName | null {
    if (this.index === null) return null;
    const next = this.index + 1;
    if (next >= this.anims.length) {
      this.index = null;
      return null;
    }
    this.index = next;
    return this.at(next);
  }

  stop(): void {
    this.index = null;
  }

  private at(index: number): AnimName {
    const anim = this.anims[index];
    if (anim === undefined) throw new RangeError("O catálogo de animações está vazio.");
    return anim;
  }
}

/** Texto do balão: "martelando (work_bash)". A tag mostra se a skin cai num fallback. */
export function catalogLabel(anim: AnimName, tag: string | null): string {
  return tag === null ? anim : `${anim} (${tag})`;
}
