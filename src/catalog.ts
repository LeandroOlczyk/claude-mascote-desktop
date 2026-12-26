// "Ver todas as animações": percorre o catálogo, uma animação por vez. A temporização é de quem usa.

import type { Helper } from "./helpers";
import { ANIM_CATALOG, type AnimName } from "./stateMachine";

/** Quanto tempo cada animação fica em cena. */
export const CATALOG_STEP_MS = 2_000;

/** O nome de cada animação no balão. */
export const ANIM_LABELS: Readonly<Record<AnimName, string>> = {
  ocioso: "Esperando",
  olhar_esquerda: "Olhando para a esquerda",
  olhar_direita: "Olhando para a direita",
  acenar: "Acenando",
  pensando: "Pensando",
  trabalhando: "Trabalhando",
  martelando: "Rodando um comando",
  escrevendo: "Editando um arquivo",
  investigando: "Procurando nos arquivos",
  internet: "Pesquisando na internet",
  ajudantes: "Chamando ajudantes",
  organizando: "Organizando a memória",
  acender: "Acendendo a lâmpada",
  alerta: "Precisando de você",
  sorrir: "Sorrindo",
  feliz: "Comemorando",
  tropeco: "Tropeçando",
  erro: "Deu erro",
  susto: "Levando um susto",
  dormindo: "Dormindo",
  dormindo_noite: "Dormindo à noite",
  espreguicar: "Espreguiçando",
  cafe: "Tomando um café",
  lendo: "Lendo um livro",
  tchau: "Dando tchau",
  pendurado: "Pendurado",
  pulo: "Pulando",
  carinho: "Ganhando carinho",
  desconectado: "Desligado do Claude",
};

/** Os ajudantes que aparecem na etapa "Chamando ajudantes" quando não há nenhum de verdade. */
export const DEMO_HELPERS: readonly Helper[] = [
  { id: "demo-1", activity: "escrevendo" },
  { id: "demo-2", activity: "procurando" },
  { id: "demo-3", activity: "comando" },
];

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
