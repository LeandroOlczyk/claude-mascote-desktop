// O balão num DOM de mentira: só o que ele usa.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bubble } from "./bubble";

class FakeElement {
  hidden = false;
  className = "";
  textContent = "";
  children: FakeElement[] = [];
  readonly vars = new Map<string, string>();
  readonly style = { setProperty: (name: string, value: string) => void this.vars.set(name, value) };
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

describe("lugar do balão", () => {
  const spot = (above: number) => ({ above, below: 0, left: 288, right: 81 });
  const above = () => element.vars.get("--above");
  const LIVE = { sticky: true, announce: false, live: true };

  it("vai para o CSS, aberto ou fechado", () => {
    bubble.place(spot(72));
    expect(Object.fromEntries(element.vars)).toEqual({ "--above": "72px", "--below": "0px", "--left": "288px", "--right": "81px" });
    bubble.show("Pronto!", { sticky: false, announce: false });
    bubble.place(spot(9));
    bubble.place(spot(72));
    expect(above()).toBe("72px");
  });

  it("com os detalhes do mouse abertos, só se afasta; o balão seguinte volta a encostar", () => {
    bubble.place(spot(72));
    bubble.show("Editando a.ts, há 1 s", LIVE);
    bubble.place(spot(39));
    expect(above()).toBe("39px");
    bubble.show("Procurando nos arquivos, há 1 s", LIVE);
    bubble.place(spot(72));
    expect(above()).toBe("39px");
    bubble.show("Pronto!", { sticky: false, announce: false });
    expect(above()).toBe("72px");
  });

  it("fechados os detalhes, os próximos já abrem encostados", () => {
    bubble.place(spot(9));
    bubble.show("Pesquisando na internet, há 1 s", LIVE);
    bubble.place(spot(72));
    bubble.show(null, LIVE);
    expect(above()).toBe("72px");
    bubble.show("Pensando, há 1 s", LIVE);
    expect(above()).toBe("72px");
  });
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
