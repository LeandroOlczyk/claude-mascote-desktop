// Balão de fala. O texto vem do Claude Code e é não confiável: só textContent.

const AUTO_HIDE_MS = 6_000;

export interface BubbleOptions {
  sticky: boolean;
  announce: boolean;
  /** Quanto tempo fica na tela (ms), se não for `sticky`. Padrão: 6 s. */
  ttlMs?: number;
}

export class Bubble {
  private readonly text = document.createElement("span");
  private timer: number | null = null;

  /** `announcer` é a região aria-live fixa; o balão visual fica fora da árvore de acessibilidade. */
  constructor(
    private readonly element: HTMLElement,
    private readonly announcer: HTMLElement,
  ) {
    this.text.className = "bubble__text";
    element.replaceChildren(this.text);
  }

  /**
   * null esconde. `sticky` (lâmpada) fica até a próxima chamada.
   * `announce`: o leitor de tela anuncia o texto (só lâmpada e erro).
   */
  show(message: string | null, { sticky, announce, ttlMs = AUTO_HIDE_MS }: BubbleOptions): void {
    this.clearTimer();
    this.announcer.textContent = announce && message ? message : "";
    if (message === null || message === "") {
      this.element.hidden = true;
      return;
    }
    this.text.textContent = message;
    this.element.hidden = false;
    if (!sticky) this.timer = window.setTimeout(() => this.show(null, { sticky: false, announce: false }), ttlMs);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    window.clearTimeout(this.timer);
    this.timer = null;
  }
}
