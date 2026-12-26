// "Ver todas as animações": percorre o catálogo, uma animação por vez. A temporização é de quem usa.

import type { Costume } from "./costume";
import type { Helper } from "./helpers";
import { SCENE_MS } from "./idleLife";
import { ANIM_CATALOG, type AnimName } from "./stateMachine";

/** Quanto tempo cada animação fica em cena; as que têm começo e fim tocam até o fim. */
export const CATALOG_STEP_MS = 2_000;
const STORIES: Readonly<Partial<Record<AnimName, number>>> = {
  carinho_dormindo: 3_000,
  plantinha: SCENE_MS.plantinha,
  borboleta: SCENE_MS.borboleta,
  aniversario: SCENE_MS.aniversario,
  meia_noite: SCENE_MS.meia_noite,
};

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
  espreguicar: "Espreguiçando",
  cafe: "Tomando um café",
  lendo: "Lendo um livro",
  tchau: "Dando tchau",
  pendurado: "Pendurado",
  pulo: "Pulando",
  carinho: "Ganhando carinho",
  carinho_dormindo: "Ganhando carinho dormindo",
  plantinha: "Regando a plantinha",
  fones: "Ouvindo música",
  borboleta: "Recebendo uma visita",
  aniversario: "Comemorando seu aniversário",
  meia_noite: "Virando o ano",
  desconectado: "Desligado do Claude",
};

/** Os ajudantes que aparecem na etapa "Chamando ajudantes" quando não há nenhum de verdade. */
export const DEMO_HELPERS: readonly Helper[] = [
  { id: "demo-1", activity: "escrevendo" },
  { id: "demo-2", activity: "procurando" },
  { id: "demo-3", activity: "comando" },
];

export interface CatalogStep {
  anim: AnimName;
  label: string;
  ms: number;
  /** O enfeite que a etapa mostra; sem ele, vale o do dia. */
  costume?: Costume;
}

/** Todas as animações e, no fim, os enfeites, que de outro jeito só aparecem na época deles. */
export const CATALOG: readonly CatalogStep[] = [
  ...ANIM_CATALOG.map((anim) => ({ anim, label: ANIM_LABELS[anim], ms: STORIES[anim] ?? CATALOG_STEP_MS })),
  { anim: "dormindo", label: "Dormindo de touca", ms: CATALOG_STEP_MS, costume: "touca" },
  { anim: "ocioso", label: "Com o gorro de Natal", ms: CATALOG_STEP_MS, costume: "gorro" },
  { anim: "ocioso", label: "Com o chapéu de festa", ms: CATALOG_STEP_MS, costume: "chapeu" },
];

export class CatalogTour {
  private index: number | null = null;

  constructor(private readonly steps: readonly CatalogStep[] = CATALOG) {}

  get running(): boolean {
    return this.index !== null;
  }

  /** Começa do primeiro. Recomeçar no meio volta ao início. */
  start(): CatalogStep {
    this.index = 0;
    return this.at(0);
  }

  /** Próxima etapa; null (e o passeio termina) depois da última ou se não começou. */
  next(): CatalogStep | null {
    if (this.index === null) return null;
    const next = this.index + 1;
    if (next >= this.steps.length) {
      this.index = null;
      return null;
    }
    this.index = next;
    return this.at(next);
  }

  stop(): void {
    this.index = null;
  }

  private at(index: number): CatalogStep {
    const step = this.steps[index];
    if (step === undefined) throw new RangeError("O catálogo de animações está vazio.");
    return step;
  }
}
