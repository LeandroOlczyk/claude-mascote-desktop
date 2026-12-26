// O enfeite da cabeça: gorro de Natal, chapéu de festa ou touca de dormir. É uma camada entre o corpo e os
// objetos da animação, e acompanha a cabeça em cada quadro. Puro: sem DOM nem Tauri.

import type { OverlayObject } from "./overlays";
import type { AnimName } from "./stateMachine";

/** O nome é o da tag em `_comum`. */
export type Costume = "gorro" | "chapeu" | "touca";

interface CostumePlan {
  /** Onde fica com ele acordado; null: só para dormir. */
  awake: OverlayObject | null;
  asleep: OverlayObject;
  /** O "Zzz", mais para o lado, para não cobrir o enfeite. */
  zzz: OverlayObject;
}

const onHead = (tag: string, dx: number, dy: number): OverlayObject => ({ tag, ponto: "cabeca", deslocamento: [dx, dy] });

const COSTUMES: Readonly<Record<Costume, CostumePlan>> = {
  gorro: { awake: onHead("gorro", -6, 5), asleep: onHead("gorro", -6, 5), zzz: onHead("zzz", 14, 10) },
  chapeu: { awake: onHead("chapeu", 1, 2), asleep: onHead("chapeu", -4, 2), zzz: onHead("zzz", 14, 10) },
  touca: { awake: null, asleep: onHead("touca", -7, 5), zzz: onHead("zzz", 12, 10) },
};

/** Tudo que os enfeites podem pôr na tela. */
export const COSTUME_OBJECTS: readonly OverlayObject[] = Object.values(COSTUMES).flatMap(({ awake, asleep, zzz }) => [
  ...(awake === null ? [] : [awake]),
  asleep,
  zzz,
]);

const ASLEEP: ReadonlySet<AnimName> = new Set(["dormindo", "carinho_dormindo"]);
/** Já há outra coisa na cabeça (lâmpada, antena, nuvem, exclamação, tomada, fones, borboleta). */
const HEAD_TAKEN: ReadonlySet<AnimName> = new Set(["acender", "alerta", "internet", "erro", "susto", "desconectado", "fones", "borboleta"]);
/** O chapéu faz parte da cena, em qualquer dia. */
const PARTY: ReadonlySet<AnimName> = new Set(["aniversario", "meia_noite"]);

export const isAsleepAnim = (anim: AnimName): boolean => ASLEEP.has(anim);

export interface Outfit {
  /** O que vai na cabeça; null: nada. */
  hat: OverlayObject | null;
  /** Os objetos da animação, já no lugar certo para quem está de enfeite. */
  objects: readonly OverlayObject[];
}

/** Veste o mascote para uma animação que tem estes objetos. */
export function dress(anim: AnimName, costume: Costume | null, objects: readonly OverlayObject[]): Outfit {
  const worn = PARTY.has(anim) ? "chapeu" : costume;
  if (worn === null || HEAD_TAKEN.has(anim)) return { hat: null, objects };
  const { awake, asleep, zzz } = COSTUMES[worn];
  if (!ASLEEP.has(anim)) return { hat: awake, objects };
  return { hat: asleep, objects: objects.map((object) => (object.tag === zzz.tag ? zzz : object)) };
}
