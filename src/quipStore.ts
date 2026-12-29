// Onde o mascote guarda as frases que já disse: no próprio WebView, que as mantém ao fechar e ao atualizar o app.
// Se não der para ler ou gravar, ele só pode repetir uma frase antes da hora; o erro vai para o console.

import type { QuipStore } from "./quips";

const KEY = "frases";

export const quipStore: QuipStore = {
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? "null");
    } catch (error) {
      console.error("[ClaudePet] Não consegui ler as frases já ditas; começo de novo.", error);
      return null;
    }
  },
  save: (memory) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(memory));
    } catch (error) {
      console.error("[ClaudePet] Não consegui guardar as frases já ditas.", error);
    }
  },
};
