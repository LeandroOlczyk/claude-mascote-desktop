// O balão num DOM de mentira: só o que ele usa.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bubble } from "./bubble";

class FakeElement {
  hidden = false;
  className = "";
  textContent = "";
  children: FakeElement[] = [];
  replaceChildren(...children: FakeElement[]): void {
    this.children = children;
  }
}

let element: FakeElement;
let announcer: FakeElement;
let bubble: Bubble;

/** As partes à mostra, de cima para baixo. */
const shown = (): string[] =>
  element.hidden ? [] : element.children.filter(({ hidden }) => !hidden).map(({ className, textContent }) => `${className}: ${textContent}`);

const STICKY = { sticky: true, announce: true };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { createElement: () => new FakeElement() });
  element = new FakeElement();
  announcer = new FakeElement();
  bubble = new Bubble(element as unknown as HTMLElement, announcer as unknown as HTMLElement);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Bubble", () => {
  it("o projeto fica em cima da frase e a contagem embaixo; o leitor de tela lê tudo", () => {
    bubble.show("Preciso de você", { ...STICKY, title: "meu-app", note: "E mais 1 conversa esperando" });
    expect(shown()).toEqual([
      "bubble__title: meu-app",
      "bubble__text: Preciso de você",
      "bubble__note: E mais 1 conversa esperando",
    ]);
    expect(announcer.textContent).toBe("meu-app. Preciso de você. E mais 1 conversa esperando");
  });

  it("sem projeto nem contagem, só a frase, mesmo depois de um balão que os tinha", () => {
    bubble.show("Preciso de você", { ...STICKY, title: "meu-app", note: "E mais 1 conversa esperando" });
    bubble.show("Lendo a.ts", { sticky: false, announce: false });
    expect(shown()).toEqual(["bubble__text: Lendo a.ts"]);
    expect(announcer.textContent).toBe("");
  });

  it("some no tempo dele; o fixo fica", () => {
    bubble.show("Lendo a.ts", { sticky: false, announce: false, ttlMs: 3_000 });
    vi.advanceTimersByTime(3_000);
    expect(shown()).toEqual([]);
    bubble.show("Preciso de você", STICKY);
    vi.advanceTimersByTime(60_000);
    expect(shown()).toEqual(["bubble__text: Preciso de você"]);
  });

  it("sem frase não há balão, mesmo com um projeto", () => {
    bubble.show(null, { ...STICKY, title: "meu-app" });
    expect(shown()).toEqual([]);
    expect(announcer.textContent).toBe("");
  });
});
