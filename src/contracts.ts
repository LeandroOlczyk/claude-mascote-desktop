// Formatos que o Rust envia (configurações e eventos). Tudo que chega é validado antes de usar.

import type { Birthday } from "./calendar";
import { asNumber, asRecord, asText, isRecord } from "./json";
import { BODY_COLORS, type BodyColor, ORIGINAL_COLOR } from "./palette";
import { PROGRESS_STYLES, type ProgressStyle } from "./progressBar";

export const CORNERS = ["inferior-direito", "inferior-esquerdo", "superior-direito", "superior-esquerdo"] as const;
export type Corner = (typeof CORNERS)[number];

export interface Settings {
  personagem: string;
  cor: BodyColor;
  escala: number;
  /** null: posição livre (o layout é o do canto inferior direito). */
  canto: Corner | null;
  minutosParaDormir: number;
  /** Como mostrar o andamento da tarefa. */
  andamento: ProgressStyle;
  balao: boolean;
  naoPerturbe: boolean;
  /** O aniversário do dono; null: não escolhido. */
  aniversario: Birthday | null;
}

export const DEFAULT_SKIN = "claude";

export const DEFAULT_SETTINGS: Settings = {
  personagem: DEFAULT_SKIN,
  cor: ORIGINAL_COLOR,
  escala: 3,
  canto: "inferior-direito",
  minutosParaDormir: 5,
  andamento: "blocos",
  balao: true,
  naoPerturbe: false,
  aniversario: null,
};

const SKIN_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function asBoolean(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${where}: esperava verdadeiro ou falso.`);
  return value;
}

function asIntegerBetween(value: unknown, where: string, min: number, max: number): number {
  const number = asNumber(value, where, min);
  if (!Number.isInteger(number) || number > max) {
    throw new Error(`${where}: esperava um número inteiro de ${min} a ${max}.`);
  }
  return number;
}

function asCorner(value: unknown): Corner | null {
  if (value === null || value === undefined) return null;
  const corner = CORNERS.find((candidate) => candidate === value);
  if (corner === undefined) throw new Error(`configurações > canto: esperava ${CORNERS.join(", ")} ou null.`);
  return corner;
}

function asBodyColor(value: unknown): BodyColor {
  const color = BODY_COLORS.find((candidate) => candidate === value);
  if (color === undefined) throw new Error(`configurações > cor: esperava ${BODY_COLORS.join(", ")}.`);
  return color;
}

function asProgressStyle(value: unknown): ProgressStyle {
  const style = PROGRESS_STYLES.find((candidate) => candidate === value);
  if (style === undefined) throw new Error(`configurações > andamento: esperava ${PROGRESS_STYLES.join(", ")}.`);
  return style;
}

/** O Rust já recusa os dias que não existem. */
function asBirthday(value: unknown): Birthday | null {
  if (value === null || value === undefined) return null;
  const where = "configurações > aniversario";
  const { dia, mes } = asRecord(value, where);
  return { dia: asIntegerBetween(dia, `${where} > dia`, 1, 31), mes: asIntegerBetween(mes, `${where} > mes`, 1, 12) };
}

/** Valida o retorno de `get_settings` e o evento `settings-changed`. */
export function parseSettings(raw: unknown): Settings {
  const root = asRecord(raw, "configurações");
  const personagem = asText(root.personagem, "configurações > personagem");
  if (!SKIN_NAME.test(personagem)) throw new Error("configurações > personagem: nome de pasta inválido.");
  return {
    personagem,
    cor: asBodyColor(root.cor),
    escala: asIntegerBetween(root.escala, "configurações > escala", 1, 8),
    canto: asCorner(root.canto),
    minutosParaDormir: asIntegerBetween(root.minutosParaDormir, "configurações > minutosParaDormir", 1, 30),
    andamento: asProgressStyle(root.andamento),
    balao: asBoolean(root.balao, "configurações > balao"),
    naoPerturbe: asBoolean(root.naoPerturbe, "configurações > naoPerturbe"),
    aniversario: asBirthday(root.aniversario),
  };
}

/** Posição do cursor em pixels lógicos relativos à janela. `near: false` = saiu do raio. */
export interface PointerPayload {
  x: number;
  y: number;
  near: boolean;
  /** O botão principal do mouse está apertado. */
  pressed: boolean;
}

export const isPointerPayload = (value: unknown): value is PointerPayload =>
  isRecord(value) &&
  typeof value.x === "number" &&
  Number.isFinite(value.x) &&
  typeof value.y === "number" &&
  Number.isFinite(value.y) &&
  typeof value.near === "boolean" &&
  typeof value.pressed === "boolean";

export interface DragPayload {
  dragging: boolean;
}

export const isDragPayload = (value: unknown): value is DragPayload =>
  isRecord(value) && typeof value.dragging === "boolean";

export interface MenuActionPayload {
  action: "catalogo";
}

/** Ações desconhecidas são rejeitadas (e registradas por quem escuta). */
export const isMenuActionPayload = (value: unknown): value is MenuActionPayload =>
  isRecord(value) && value.action === "catalogo";

/** `message`: por que não há ligação com o Claude Code e o que fazer; null: há ligação. */
export interface ConnectionPayload {
  message: string | null;
}

export const isConnectionPayload = (value: unknown): value is ConnectionPayload =>
  isRecord(value) && (value.message === null || (typeof value.message === "string" && value.message !== ""));

/** Valida uma contagem de tokens. null: o Rust não conseguiu contar. */
export const parseTokenCount = (raw: unknown): number | null => (raw === null ? null : asNumber(raw, "tokens", 0, 1e12));

export interface HooksReinstalledPayload {
  ok: boolean;
  message: string;
}

export const isHooksReinstalledPayload = (value: unknown): value is HooksReinstalledPayload =>
  isRecord(value) && typeof value.ok === "boolean" && typeof value.message === "string";
