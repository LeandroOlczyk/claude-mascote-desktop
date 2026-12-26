// Leitura e validação do skin.json e do JSON exportado pelo Aseprite.
// A skin chega pronta do Rust (`load_skin`): aqui ela é validada e a imagem é decodificada.
// As funções puras (parse*, resolveTag, assembleSkin) não tocam em rede nem DOM.

import { asNumber, asPoint, asRecord, asText, isRecord, type Point } from "./json";
import { type OverlayObject, type OverlayTable, parseOverlayTable } from "./overlays";
import type { AnimName } from "./stateMachine";

export type { Point };

export const REQUIRED_ANIMS: readonly AnimName[] = ["ocioso", "trabalhando", "alerta", "dormindo", "feliz"];

/** Animação ausente cai na mais próxima. As obrigatórias não têm substituta. */
const FALLBACK: Readonly<Partial<Record<AnimName, AnimName>>> = {
  olhar_esquerda: "ocioso",
  olhar_direita: "ocioso",
  pensando: "trabalhando",
  martelando: "trabalhando",
  escrevendo: "trabalhando",
  investigando: "trabalhando",
  internet: "trabalhando",
  ajudantes: "trabalhando",
  organizando: "trabalhando",
  acender: "alerta",
  tropeco: "alerta",
  erro: "alerta",
  susto: "alerta",
  pendurado: "susto",
  sorrir: "feliz",
  acenar: "feliz",
  tchau: "feliz",
  espreguicar: "ocioso",
  pulo: "feliz",
  carinho: "sorrir",
  cafe: "ocioso",
  lendo: "ocioso",
  desconectado: "ocioso",
  carinho_dormindo: "dormindo",
  plantinha: "ocioso",
  fones: "ocioso",
  borboleta: "ocioso",
  aniversario: "ocioso",
  meia_noite: "ocioso",
};

/** O objeto destas acompanha o corpo quadro a quadro: sem a animação na skin, ele não faz sentido e não aparece. */
const DRAWN_WITH_BODY: ReadonlySet<AnimName> = new Set([
  "carinho_dormindo",
  "plantinha",
  "fones",
  "borboleta",
  "aniversario",
  "meia_noite",
]);

export interface SkinConfig {
  nome: string;
  quadro: Point;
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
  /** Onde está o topo da cabeça neste quadro, se o arquivo diz (slice "cabeca"). */
  head?: Point;
}

export type Direction = "forward" | "reverse" | "pingpong";

/** Quadros por tag do Aseprite, já na ordem de reprodução. */
export type Animations = ReadonlyMap<string, readonly SheetFrame[]>;

/** Objetos compartilhados (`skins/_comum`): notebook, lâmpada, Zzz... */
export interface ParsedCommon {
  animations: Animations;
  table: OverlayTable;
}

export interface CommonObjects extends ParsedCommon {
  image: HTMLImageElement;
}

export interface ParsedSkin {
  config: SkinConfig;
  animations: Animations;
  common: ParsedCommon | null;
}

export interface LoadedSkin {
  config: SkinConfig;
  animations: Animations;
  image: HTMLImageElement;
  /** null quando o `_comum` não está disponível: a skin toca sem objetos. */
  common: CommonObjects | null;
}

/** Limites para skins de terceiros: uma skin enorme ou rápida demais travaria o mascote. */
export const MAX_FRAME_SIZE = 256;
export const MIN_FRAME_DURATION_MS = 16;
export const MAX_FPS = 60;

/** Ponto dentro do quadro (bordas incluídas). */
function asPointInside(value: unknown, where: string, frame: Point): Point {
  const point = asPoint(value, where);
  asNumber(point[0], `${where}[0]`, 0, frame[0]);
  asNumber(point[1], `${where}[1]`, 0, frame[1]);
  return point;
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
  const quadro = asPoint(root.quadro, "skin.json > quadro", 1, MAX_FRAME_SIZE);
  return {
    nome: typeof root.nome === "string" ? root.nome : "sem nome",
    quadro,
    fps: asNumber(root.fps, "skin.json > fps", 1, MAX_FPS),
    cabeca: asPointInside(root.cabeca, "skin.json > cabeca", quadro),
    mao: asPointInside(root.mao, "skin.json > mao", quadro),
    tags,
  };
}

function parseFrame(raw: unknown, index: number): SheetFrame {
  const where = `sheet.json > frames[${index}]`;
  const item = asRecord(raw, where);
  const rect = asRecord(item.frame, `${where}.frame`);
  const duration = item.duration === undefined ? null : asNumber(item.duration, `${where}.duration`, MIN_FRAME_DURATION_MS);
  return {
    x: asNumber(rect.x, `${where}.frame.x`),
    y: asNumber(rect.y, `${where}.frame.y`),
    w: asNumber(rect.w, `${where}.frame.w`, 1, MAX_FRAME_SIZE),
    h: asNumber(rect.h, `${where}.frame.h`, 1, MAX_FRAME_SIZE),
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

const HEAD_SLICE = "cabeca";

/** Põe em cada quadro o ponto da cabeça: o slice "cabeca" do Aseprite, em que uma chave vale até a próxima. */
function withHeads(frames: SheetFrame[], slices: unknown): SheetFrame[] {
  if (slices === undefined) return frames;
  if (!Array.isArray(slices)) throw new Error("sheet.json > meta.slices: esperava uma lista.");
  const slice: unknown = slices.find((item: unknown) => isRecord(item) && item.name === HEAD_SLICE);
  if (!isRecord(slice)) return frames;
  const where = `sheet.json > meta.slices > ${HEAD_SLICE}`;
  if (!Array.isArray(slice.keys)) throw new Error(`${where}.keys: esperava uma lista.`);
  const heads = new Map(slice.keys.map((raw: unknown, index: number) => parseHead(raw, `${where}.keys[${index}]`)));
  let head: Point | undefined;
  return frames.map((frame, index) => {
    head = heads.get(index) ?? head;
    return head === undefined ? frame : { ...frame, head };
  });
}

/** O quadro em que a chave começa a valer e o meio do topo dela. */
function parseHead(raw: unknown, where: string): [number, Point] {
  const key = asRecord(raw, where);
  const bounds = asRecord(key.bounds, `${where}.bounds`);
  const side = (name: "x" | "y" | "w"): number => asNumber(bounds[name], `${where}.bounds.${name}`, 0, MAX_FRAME_SIZE);
  return [asNumber(key.frame, `${where}.frame`, 0), [side("x") + Math.floor(side("w") / 2), side("y")]];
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
  const meta = asRecord(root.meta, "sheet.json > meta");
  const frames = withHeads(parseFrames(root.frames), meta.slices);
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

/** Os objetos que a skin mostra na animação. */
export function objectsFor({ config, common }: Pick<LoadedSkin, "config" | "common">, anim: AnimName): readonly OverlayObject[] {
  if (DRAWN_WITH_BODY.has(anim) && !config.tags.has(anim)) return [];
  return common?.table.get(anim) ?? [];
}

const PNG_DATA_URL_PREFIX = "data:image/png;base64,";

export interface CommonPayload {
  atlas: unknown;
  objetos: unknown;
  imagem: string;
}

/** O que o comando `load_skin` devolve (contrato com o Rust). */
export interface SkinPayload {
  nome: string;
  manifesto: unknown;
  atlas: unknown;
  imagem: string;
  comum: CommonPayload | null;
}

function asPngDataUrl(value: unknown, where: string): string {
  if (typeof value !== "string" || !value.startsWith(PNG_DATA_URL_PREFIX) || value.length === PNG_DATA_URL_PREFIX.length) {
    throw new Error(`${where}: esperava uma imagem PNG em data URL.`);
  }
  return value;
}

function parseCommonPayload(raw: unknown): CommonPayload | null {
  if (raw === null || raw === undefined) return null;
  const common = asRecord(raw, "load_skin > comum");
  return {
    atlas: common.atlas,
    objetos: common.objetos,
    imagem: asPngDataUrl(common.imagem, "load_skin > comum > imagem"),
  };
}

/** Valida o retorno de `load_skin`, que vem de fora do WebView. */
export function parseSkinPayload(raw: unknown): SkinPayload {
  const root = asRecord(raw, "load_skin");
  return {
    nome: asText(root.nome, "load_skin > nome"),
    manifesto: root.manifesto,
    atlas: root.atlas,
    imagem: asPngDataUrl(root.imagem, "load_skin > imagem"),
    comum: parseCommonPayload(root.comum),
  };
}

/** Quadros e tabela de objetos do `_comum`; lança se uma tag citada em objetos.json não existe. */
function parseCommon(payload: CommonPayload): ParsedCommon {
  const animations = parseSheet(payload.atlas);
  const table = parseOverlayTable(payload.objetos);
  for (const [anim, objects] of table) {
    for (const tag of objects.flatMap((object) => [object.tag, object.abertura ?? object.tag])) {
      if (!animations.has(tag)) {
        throw new Error(`_comum: objetos.json usa a tag "${tag}" (animação "${anim}"), que não existe no sheet.json.`);
      }
    }
  }
  return { animations, table };
}

/** `_comum` inválido não derruba a skin: ela toca sem objetos, e o erro vai para o log. */
function tryParseCommon(payload: CommonPayload | null): ParsedCommon | null {
  if (payload === null) return null;
  try {
    return parseCommon(payload);
  } catch (error) {
    console.error("[ClaudePet] Objetos compartilhados (_comum) inválidos; a skin vai tocar sem objetos.", error);
    return null;
  }
}

/** A parte pura de carregar uma skin: tudo, menos decodificar as imagens. */
export function assembleSkin(payload: SkinPayload): ParsedSkin {
  const config = parseSkin(payload.manifesto);
  const animations = parseSheet(payload.atlas);
  validateSkin(config, animations);
  return { config, animations, common: tryParseCommon(payload.comum) };
}

/** Todo quadro de todas as tags precisa estar dentro da imagem já decodificada. */
export function assertFramesInside(animations: Animations, image: { width: number; height: number }, what: string): void {
  for (const [tag, frames] of animations) {
    for (const frame of frames) {
      if (frame.x + frame.w > image.width || frame.y + frame.h > image.height) {
        throw new Error(
          `${what}: um quadro da tag "${tag}" passa da borda da imagem (${image.width}x${image.height}).`,
        );
      }
    }
  }
}

async function decodeImage(url: string, what: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (cause) {
    throw new Error(`Não consegui decodificar a imagem ${what}.`, { cause });
  }
  return image;
}

async function decodeCommon(parsed: ParsedCommon | null, payload: CommonPayload | null): Promise<CommonObjects | null> {
  if (parsed === null || payload === null) return null;
  try {
    const image = await decodeImage(payload.imagem, "dos objetos compartilhados (_comum)");
    assertFramesInside(parsed.animations, { width: image.naturalWidth, height: image.naturalHeight }, "_comum");
    return { ...parsed, image };
  } catch (error) {
    console.error("[ClaudePet] Não consegui abrir a imagem dos objetos compartilhados; a skin vai tocar sem objetos.", error);
    return null;
  }
}

/** Valida o retorno de `load_skin` e decodifica as imagens. */
export async function loadSkinFromPayload(raw: unknown): Promise<LoadedSkin> {
  const payload = parseSkinPayload(raw);
  const { config, animations, common } = assembleSkin(payload);
  const image = await decodeImage(payload.imagem, `da skin "${config.nome}"`);
  assertFramesInside(animations, { width: image.naturalWidth, height: image.naturalHeight }, "sheet.json");
  return { config, animations, image, common: await decodeCommon(common, payload.comum) };
}
