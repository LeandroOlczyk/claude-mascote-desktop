// Balão de fala. O texto vem do Claude Code e é não confiável: só textContent.

import type { Speech } from "./messages";

const AUTO_HIDE_MS = 6_000;

/** `title`: o projeto, em cima da frase; `note`: uma linha pequena embaixo. */
export interface BubbleOptions extends Pick<Speech, "title" | "note"> {
  sticky: boolean;
  announce: boolean;
  /** Quanto tempo fica na tela (ms), se não for `sticky`. Padrão: 6 s. */
  ttlMs?: number;
}

export class Bubble {
  private readonly title = document.createElement("strong");
  private readonly text = document.createElement("span");
  private readonly note = document.createElement("small");
  private timer: number | null = null;

  /** `announcer` é a região aria-live fixa; o balão visual fica fora da árvore de acessibilidade. */
  constructor(
    private readonly element: HTMLElement,
    private readonly announcer: HTMLElement,
  ) {
    this.title.className = "bubble__title";
    this.text.className = "bubble__text";
    this.note.className = "bubble__note";
    element.replaceChildren(this.title, this.text, this.note);
  }

  /**
   * null esconde. `sticky` (lâmpada) fica até a próxima chamada.
   * `announce`: o leitor de tela anuncia o texto (só lâmpada e erro).
   */
  show(message: string | null, { sticky, announce, ttlMs = AUTO_HIDE_MS, title = "", note = "" }: BubbleOptions): void {
    this.clearTimer();
    this.announcer.textContent = announce && message ? [title, message, note].filter((part) => part !== "").join(". ") : "";
    if (message === null || message === "") {
      this.element.hidden = true;
      return;
    }
    this.text.textContent = message;
    this.title.textContent = title;
    this.title.hidden = title === "";
    this.note.textContent = note;
    this.note.hidden = note === "";
    this.element.hidden = false;
    if (!sticky) this.timer = window.setTimeout(() => this.show(null, { sticky: false, announce: false }), ttlMs);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    window.clearTimeout(this.timer);
    this.timer = null;
  }
}
