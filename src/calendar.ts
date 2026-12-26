// As datas do mascote: o que ele veste em cada dia, o aniversário do dono e a virada do ano.
// Puro: a data vem de quem chama.

import type { Costume } from "./costume";

/** O aniversário escolhido no menu. */
export interface Birthday {
  dia: number;
  mes: number;
}

const isNight = (date: Date): boolean => date.getHours() >= 22 || date.getHours() < 6;

/** O enfeite do momento: gorro até o Natal, chapéu na virada do ano e, nas outras noites, a touca de dormir. */
export function costumeFor(date: Date): Costume | null {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (month === 12 && day <= 25) return "gorro";
  if ((month === 12 && day === 31) || (month === 1 && day === 1)) return "chapeu";
  return isNight(date) ? "touca" : null;
}

/** A primeira hora do ano. */
export const isNewYearMidnight = (date: Date): boolean => date.getMonth() === 0 && date.getDate() === 1 && date.getHours() === 0;

/** Nos anos sem 29 de fevereiro, quem nasceu nesse dia comemora no dia 28. */
export function isBirthday(date: Date, birthday: Birthday | null): boolean {
  if (birthday === null) return false;
  const lastDay = new Date(date.getFullYear(), birthday.mes, 0).getDate();
  return date.getMonth() + 1 === birthday.mes && date.getDate() === Math.min(birthday.dia, lastDay);
}
