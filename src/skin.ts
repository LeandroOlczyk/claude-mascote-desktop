// Leitura e validação do skin.json e do JSON exportado pelo Aseprite.
// As funções puras (parse*, resolveTag) não tocam em rede nem DOM.

import type { AnimName } from "./stateMachine";

export const REQUIRED_ANIMS: readonly AnimName[] = ["ocioso", "trabalhando", "alerta", "dormindo", "feliz"];

/** Animação ausente cai na mais próxima. As obrigatórias não têm substituta. */
const FALLBACK: Readonly<Partial<Record<AnimName, AnimName>>> = {
  pensando: "trabalhando",
  martelando: "trabalhando",
  escrevendo: "trabalhando",
  investigando: "trabalhando",
  internet: "trabalhando",
  ajudantes: "trabalhando",
  organizando: "trabalhando",
  tropeco: "alerta",
  erro: "alerta",
  susto: "alerta",
  sonolento: "dormindo",
  acenar: "feliz",
  tchau: "feliz",
  espreguicar: "ocioso",
};

export type Point = readonly [number, number];

export interface SkinConfig {
  nome: string;
  quadro: Point;
  escala: number;
  fps: number;
  cabeca: Point;
  mao: Point;
  /** animação lógica → tag do Aseprite */
  tags: ReadonlyMap<string, string>;
}

export interface SheetFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Duração em ms; null quando o JSON não informa. */
  duration: number | null;
}

export type Direction = "forward" | "reverse" | "pingpong";

export interface LoadedSkin {
  config: SkinConfig;
  /** tag do Aseprite → quadros já na ordem de reprodução */
  animations: ReadonlyMap<string, readonly SheetFrame[]>;
  image: HTMLImageElement;
}

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function asRecord(value: unknown, where: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`${where}: esperava um objeto JSON.`);
  return value;
}

function asNumber(value: unknown, where: string, min = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
    throw new Error(`${where}: esperava um número maior ou igual a ${min}.`);
  }
  return value;
}

function asPoint(value: unknown, where: string, min = 0): Point {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new Error(`${where}: esperava dois números, como [48, 48].`);
  }
  return [asNumber(value[0], `${where}[0]`, min), asNumber(value[1], `${where}[1]`, min)];
}

export function parseSkin(json: unknown): SkinConfig {
  const root = asRecord(json, "skin.json");
  const rawTags = asRecord(root.tags, "skin.json > tags");
  const tags = new Map<string, string>();
  for (const [anim, tag] of Object.entries(rawTags)) {
    if (typeof tag !== "string" || tag === "") {
      throw new Error(`skin.json > tags > ${anim}: esperava o nome de uma tag do Aseprite.`);
    }
    tags.set(anim, tag);
  }
  return {
    nome: typeof root.nome === "string" ? root.nome : "sem nome",
    quadro: asPoint(root.quadro, "skin.json > quadro", 1),
    escala: asNumber(root.escala, "skin.json > escala", 1),
    fps: asNumber(root.fps, "skin.json > fps", 1),
    cabeca: asPoint(root.cabeca, "skin.json > cabeca"),
    mao: asPoint(root.mao, "skin.json > mao"),
    tags,
  };
}

function parseFrame(raw: unknown, index: number): SheetFrame {
  const where = `sheet.json > frames[${index}]`;
  const item = asRecord(raw, where);
  const rect = asRecord(item.frame, `${where}.frame`);
  const duration = item.duration === undefined ? null : asNumber(item.duration, `${where}.duration`, 1);
  return {
    x: asNumber(rect.x, `${where}.frame.x`),
    y: asNumber(rect.y, `${where}.frame.y`),
    w: asNumber(rect.w, `${where}.frame.w`, 1),
    h: asNumber(rect.h, `${where}.frame.h`, 1),
    duration,
  };
}

/** Aceita frames em array ou em objeto (hash do Aseprite); a ordem é a do arquivo. */
function parseFrames(raw: unknown): SheetFrame[] {
  const items = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : null;
  if (items === null || items.length === 0) {
    throw new Error("sheet.json > frames: esperava a lista de quadros (array ou objeto).");
  }
  return items.map(parseFrame);
}

function asDirection(value: unknown, where: string): Direction {
  if (value === "forward" || value === "reverse" || value === "pingpong") return value;
  throw new Error(`${where}: direção inválida. Use forward, reverse ou pingpong.`);
}

function applyDirection(frames: SheetFrame[], direction: Direction): SheetFrame[] {
  switch (direction) {
    case "forward":
      return frames;
    case "reverse":
      return [...frames].reverse();
    case "pingpong":
      // 1,2,3 vira 1,2,3,2: o laço volta ao começo sem repetir as pontas.
      return [...frames, ...frames.slice(1, -1).reverse()];
  }
}

function parseTag(raw: unknown, index: number, frames: SheetFrame[]): [string, SheetFrame[]] {
  const where = `sheet.json > meta.frameTags[${index}]`;
  const tag = asRecord(raw, where);
  if (typeof tag.name !== "string" || tag.name === "") {
    throw new Error(`${where}.name: esperava o nome da tag.`);
  }
  const from = asNumber(tag.from, `${where}.from`);
  const to = asNumber(tag.to, `${where}.to`);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || to >= frames.length) {
    throw new Error(`${where}: from/to fora do intervalo de quadros (0 a ${frames.length - 1}).`);
  }
  const direction = asDirection(tag.direction ?? "forward", `${where}.direction`);
  return [tag.name, applyDirection(frames.slice(from, to + 1), direction)];
}

/** tag do Aseprite → quadros na ordem de reprodução (direção já aplicada). */
export function parseSheet(json: unknown): Map<string, SheetFrame[]> {
  const root = asRecord(json, "sheet.json");
  const frames = parseFrames(root.frames);
  const meta = asRecord(root.meta, "sheet.json > meta");
  if (!Array.isArray(meta.frameTags) || meta.frameTags.length === 0) {
    throw new Error("sheet.json > meta.frameTags: exporte do Aseprite com as tags de animação.");
  }
  const animations = new Map<string, SheetFrame[]>();
  meta.frameTags.forEach((raw: unknown, index: number) => {
    const [name, tagFrames] = parseTag(raw, index, frames);
    animations.set(name, tagFrames);
  });
  return animations;
}

/** Nome do arquivo de imagem (meta.image). Só aceita nome simples, sem pastas. */
export function sheetImageName(json: unknown): string {
  const meta = asRecord(asRecord(json, "sheet.json").meta, "sheet.json > meta");
  const image = meta.image;
  if (typeof image !== "string" || !/^[\w][\w .-]*$/.test(image) || image.includes("..")) {
    throw new Error("sheet.json > meta.image: esperava o nome de um arquivo de imagem, sem pastas.");
  }
  return image;
}

/** Tag do Aseprite para a animação, seguindo a cadeia de fallback. */
export function resolveTag(skin: SkinConfig, anim: AnimName): string {
  const tried: AnimName[] = [];
  for (let current: AnimName | undefined = anim; current !== undefined; current = FALLBACK[current]) {
    const tag = skin.tags.get(current);
    if (tag !== undefined) return tag;
    tried.push(current);
  }
  const last = tried[tried.length - 1];
  throw new Error(
    `A skin "${skin.nome}" não tem a animação "${anim}" nem substituta (tentei: ${tried.join(", ")}). ` +
      `Adicione "${last}" em tags no skin.json.`,
  );
}

/** Garante que as animações obrigatórias existem e que toda tag citada está na planilha. */
function validateSkin(config: SkinConfig, animations: ReadonlyMap<string, unknown>): void {
  for (const anim of REQUIRED_ANIMS) resolveTag(config, anim);
  for (const [anim, tag] of config.tags) {
    if (!animations.has(tag)) {
      throw new Error(`A skin "${config.nome}" usa a tag "${tag}" (animação "${anim}"), que não existe no sheet.json.`);
    }
  }
}

/** Quadros prontos para tocar a animação lógica, já com o fallback aplicado. */
export function framesFor(skin: LoadedSkin, anim: AnimName): { tag: string; frames: readonly SheetFrame[] } {
  const tag = resolveTag(skin.config, anim);
  const frames = skin.animations.get(tag);
  if (frames === undefined) throw new Error(`A tag "${tag}" não existe no sheet.json.`);
  return { tag, frames };
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Não consegui abrir ${url} (HTTP ${response.status}).`);
  try {
    return await response.json();
  } catch (cause) {
    throw new Error(`${url} não é um JSON válido.`, { cause });
  }
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (cause) {
    throw new Error(`Não consegui carregar a imagem ${url}.`, { cause });
  }
  return image;
}

export async function loadSkin(baseUrl: string): Promise<LoadedSkin> {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const config = parseSkin(await fetchJson(`${base}skin.json`));
  const sheetJson = await fetchJson(`${base}sheet.json`);
  const animations = parseSheet(sheetJson);
  validateSkin(config, animations);
  const image = await loadImage(`${base}${sheetImageName(sheetJson)}`);
  return { config, animations, image };
}
