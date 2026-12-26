// Os detalhes que aparecem no balão enquanto o cursor fica em cima do mascote: o que ele faz, há quanto
// tempo e o tamanho da conversa. Só cuida deles: quem decide o que vence o quê no balão é o controller.ts.

import { HoverIntent } from "./interaction";
import type { Point } from "./json";
import { conversationSize, type Speech } from "./messages";
import type { Scheduler } from "./sprite";
import type { Detail } from "./stateMachine";

export interface HoverPorts {
  /** O que há para contar agora; null: nada. */
  detail(): Detail | null;
  show(speech: Speech): void;
  /** O cursor saiu: o balão volta ao que mostrava. */
  hide(): void;
  /** O tamanho da conversa; null se não der para saber. */
  conversationTokens(session: string): Promise<number | null>;
}

export class HoverDetail {
  private readonly intent: HoverIntent;
  /** O que está no balão; null: os detalhes não estão abertos. */
  private shown: Speech | null = null;
  /** O tamanho de cada conversa (null enquanto não se sabe). É medido uma vez a cada abertura dos detalhes. */
  private sizes = new Map<string, number | null>();

  constructor(
    private readonly ports: HoverPorts,
    scheduler: Scheduler,
  ) {
    this.intent = new HoverIntent(scheduler, (hovering) => (hovering ? this.refresh(true) : this.close()));
  }

  get isOpen(): boolean {
    return this.shown !== null;
  }

  /** Onde o cursor está sobre o corpo; null: fora dele. */
  moveTo(at: Point | null): void {
    this.intent.moveTo(at);
  }

  /** Outra coisa tomou o lugar dos detalhes no balão: eles só voltam depois que o cursor sair. */
  dismiss(): void {
    this.intent.dismiss();
    this.forget();
  }

  /** Atualiza o balão, se o que há para contar mudou; ou abre, se só agora há o que contar a quem espera em cima. */
  update(): void {
    if (this.isOpen || this.intent.isHovering) this.refresh(!this.isOpen);
  }

  private refresh(opening: boolean): void {
    const detail = this.ports.detail();
    if (detail === null) {
      if (!opening) this.close();
      return;
    }
    const { message, title } = detail;
    const speech = { message, title, note: detail.note ?? this.sizeNote(detail.session) };
    if (this.shown !== null && isSameSpeech(speech, this.shown)) return;
    this.shown = speech;
    this.ports.show(speech);
  }

  private close(): void {
    if (!this.isOpen) return;
    this.forget();
    this.ports.hide();
  }

  private forget(): void {
    this.shown = null;
    this.sizes = new Map();
  }

  private sizeNote(session: string | null): string | undefined {
    if (session === null) return undefined;
    if (!this.sizes.has(session)) void this.measure(session);
    const tokens = this.sizes.get(session) ?? null;
    return tokens === null ? undefined : conversationSize(tokens);
  }

  private async measure(session: string): Promise<void> {
    const { sizes } = this;
    sizes.set(session, null);
    try {
      sizes.set(session, await this.ports.conversationTokens(session));
    } catch (error) {
      console.error("[ClaudePet] Falha ao medir a conversa", error);
    }
    if (this.sizes === sizes) this.update();
  }
}

const isSameSpeech = (a: Speech, b: Speech): boolean =>
  a.message === b.message && a.title === b.title && a.note === b.note;
