// Aplica as configurações na hora: personagem, cor, escala, canto, tempo para dormir, andamento da tarefa, balão,
// "Não perturbe" e aniversário.
// Fala com o resto por portas, então roda nos testes sem DOM nem Tauri.

import { type Settings, DEFAULT_SKIN } from "./contracts";
import type { PetController } from "./controller";
import { type Alignment, alignmentFor, computeLayout, type ContentSize, contentSize, helperSideFor, type PetLayout } from "./layout";
import type { BodyColor } from "./palette";
import type { ProgressStyle } from "./progressBar";
import type { LoadedSkin } from "./skin";

export const SKIN_MISSING_MESSAGE = "Não encontrei o personagem. Reinstale o ClaudePet.";
export const RESIZE_FAILED_MESSAGE = "Não consegui ajustar o tamanho da janela. Feche o ClaudePet pela bandeja e abra de novo.";

const REASON_MAX_CHARS = 80;

/** Motivo curto de uma falha, para o balão: primeira frase, sem caracteres de controle. */
export function shortReason(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const clean = text.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  const sentence = clean.split(/\.\s/)[0]?.replace(/\.$/, "") ?? "";
  return sentence.length > REASON_MAX_CHARS ? `${sentence.slice(0, REASON_MAX_CHARS - 1)}…` : sentence;
}

export const skinFallbackMessage = (nome: string, reason = ""): string =>
  `Não consegui abrir o personagem ${nome}${reason === "" ? "" : ` (${reason})`}. Voltei para o Claude.`;

export interface SettingsTarget {
  loadSkin(nome: string): Promise<LoadedSkin>;
  showSkin(skin: LoadedSkin, layout: PetLayout, scale: number, color: BodyColor, progress: ProgressStyle): void;
  setAlignment(alignment: Alignment): void;
  resizeWindow(size: ContentSize): Promise<void>;
}

const sameAlignment = (a: Alignment, b: Alignment): boolean =>
  a.vertical === b.vertical && a.horizontal === b.horizontal;

const sameSize = (a: ContentSize | undefined, b: ContentSize): boolean =>
  a !== undefined && a.width === b.width && a.height === b.height;

type Notifier = Pick<PetController, "setPrefs" | "setSleepMinutes" | "setBirthday" | "setProgressStyle" | "notice">;

/** O que está na tela: o layout só depende da escala, do andamento e do alinhamento, não do canto em si. */
interface Shown {
  cor: BodyColor;
  escala: number;
  andamento: ProgressStyle;
  alignment: Alignment;
  size: ContentSize;
}

export class SettingsApplier {
  private skin: LoadedSkin | null = null;
  /** Personagem pedido da última vez (mesmo que tenha caído no Claude). */
  private skinName: string | null = null;
  private shown: Shown | null = null;
  /** Por que o personagem pedido não abriu (vai no aviso do Claude). */
  private failure = "";
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly target: SettingsTarget,
    private readonly pet: Notifier,
  ) {}

  /** Aplica em ordem, uma de cada vez: duas trocas seguidas de personagem não se atropelam. Nunca rejeita. */
  apply(settings: Settings): Promise<void> {
    this.queue = this.queue.then(() => this.applyNow(settings)).catch((error: unknown) => {
      console.error("[ClaudePet] Falha ao aplicar as configurações", error);
    });
    return this.queue;
  }

  private async applyNow(settings: Settings): Promise<void> {
    this.pet.setBirthday(settings.aniversario);
    this.pet.setPrefs({ balao: settings.balao, naoPerturbe: settings.naoPerturbe });
    this.pet.setSleepMinutes(settings.minutosParaDormir);
    this.pet.setProgressStyle(settings.andamento);
    if (this.skin === null || settings.personagem !== this.skinName) {
      if (!(await this.switchSkin(settings.personagem))) return;
    } else if (this.alreadyShown(settings)) {
      return;
    }
    await this.layOut(settings);
  }

  private alreadyShown({ cor, escala, andamento, canto }: Settings): boolean {
    const { shown } = this;
    if (shown === null || !sameAlignment(shown.alignment, alignmentFor(canto))) return false;
    return shown.cor === cor && shown.escala === escala && shown.andamento === andamento;
  }

  /** Carrega o personagem; se falhar, o Claude, com aviso. false se nada carregou (a skin anterior fica). */
  private async switchSkin(nome: string): Promise<boolean> {
    try {
      this.skin = await this.target.loadSkin(nome);
      this.skinName = nome;
      return true;
    } catch (error) {
      console.error(`[ClaudePet] Falha ao carregar o personagem "${nome}"`, error);
      this.failure = shortReason(error);
    }
    if (nome === DEFAULT_SKIN) {
      this.pet.notice(SKIN_MISSING_MESSAGE, { error: true });
      return false;
    }
    if (!(await this.switchSkin(DEFAULT_SKIN))) return false;
    this.skinName = nome;
    this.pet.notice(skinFallbackMessage(nome, this.failure), { error: true });
    return true;
  }

  private async layOut({ cor, escala, andamento, canto }: Settings): Promise<void> {
    if (this.skin === null) return;
    const alignment = alignmentFor(canto);
    const layout = computeLayout(this.skin.config, this.skin.common, helperSideFor(alignment), andamento !== "nenhum");
    this.target.setAlignment(alignment);
    this.target.showSkin(this.skin, layout, escala, cor, andamento);
    const size = contentSize(layout, escala);
    const resize = !sameSize(this.shown?.size, size);
    this.shown = { cor, escala, andamento, alignment, size };
    if (size.clipped) {
      console.warn("[ClaudePet] O personagem não cabe na janela nesta escala; escolha um tamanho menor.", size);
    }
    // Trocar a cor ou soltar o arrasto num canto não muda o tamanho: a janela fica como está.
    if (!resize) return;
    try {
      await this.target.resizeWindow(size);
    } catch (error) {
      console.error("[ClaudePet] Falha ao redimensionar a janela", error);
      this.shown = null; // a próxima configuração tenta de novo
      this.pet.notice(RESIZE_FAILED_MESSAGE, { error: true });
    }
  }
}
