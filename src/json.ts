// Validação de JSON que vem de fora (skins, comandos e eventos do Rust).
// Cada ajudante lança um Error com `where` dizendo qual campo está errado.

export type JsonRecord = Record<string, unknown>;
export type Point = readonly [number, number];

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function asRecord(value: unknown, where: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`${where}: esperava um objeto JSON.`);
  return value;
}

/** Número finito de `min` a `max` (inclusive). */
export function asNumber(value: unknown, where: string, min = 0, max = Number.POSITIVE_INFINITY): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    const range = max === Number.POSITIVE_INFINITY ? `maior ou igual a ${min}` : `entre ${min} e ${max}`;
    throw new Error(`${where}: esperava um número ${range}.`);
  }
  return value;
}

/** Dois números. `min` e `max` valem para os dois (use -Infinity para aceitar negativos). */
export function asPoint(value: unknown, where: string, min = 0, max = Number.POSITIVE_INFINITY): Point {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new Error(`${where}: esperava dois números, como [48, 48].`);
  }
  return [asNumber(value[0], `${where}[0]`, min, max), asNumber(value[1], `${where}[1]`, min, max)];
}

export function asText(value: unknown, where: string): string {
  if (typeof value !== "string" || value === "") throw new Error(`${where}: esperava um texto não vazio.`);
  return value;
}
