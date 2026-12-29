import "./style.css";
import * as backend from "./backend";
import { Bubble } from "./bubble";
import { DEFAULT_SETTINGS, type Settings } from "./contracts";
import { PetController } from "./controller";
import { bindPointer } from "./pointerBinding";
import { quipStore } from "./quipStore";
import { Quips } from "./quips";
import { SettingsApplier } from "./settingsApplier";
import { browserScheduler, Sprite } from "./sprite";
import { PetMachine } from "./stateMachine";

const TICK_MS = 1_000;

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Elemento #${id} não existe no index.html.`);
  return element as T;
}

/** `isStale`: um aviso de mudança chegou antes da resposta, e é mais novo que ela. */
async function showConnection(controller: PetController, isStale: () => boolean): Promise<void> {
  try {
    const { message } = await backend.connectionStatus();
    if (!isStale()) controller.setConnection(message);
  } catch (error) {
    console.error("[ClaudePet] Falha ao consultar a ligação com o Claude Code", error);
  }
}

function followReducedMotion(sprite: Sprite): void {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  sprite.setReducedMotion(query.matches);
  query.addEventListener("change", (event) => sprite.setReducedMotion(event.matches));
}

/** As configurações da partida; se o Rust não responder, valem as padrão e o erro vai para o log. */
async function initialSettings(): Promise<Settings> {
  try {
    return await backend.getSettings();
  } catch (error) {
    console.error("[ClaudePet] Falha ao ler as configurações; usando as padrão", error);
    return DEFAULT_SETTINGS;
  }
}

async function start(): Promise<void> {
  const pet = requireElement("pet");
  const bubble = new Bubble(requireElement("bubble"), requireElement("announcer"));
  const sprite = new Sprite(requireElement<HTMLCanvasElement>("sprite"));
  const now = () => performance.now();
  const date = () => new Date();
  const machine = new PetMachine({}, now);
  const controller = new PetController(
    machine,
    sprite,
    bubble,
    backend,
    browserScheduler,
    now,
    date,
    new Quips(date, quipStore),
  );
  const settings = new SettingsApplier(
    {
      loadSkin: backend.loadSkin,
      showSkin: (skin, layout, scale, color, progress) => sprite.setSkin(skin, layout, scale, color, progress),
      setAlignment: ({ vertical, horizontal }) => {
        pet.dataset.vertical = vertical;
        pet.dataset.horizontal = horizontal;
      },
      resizeWindow: backend.setContentSize,
    },
    controller,
  );
  const pointer = bindPointer(document, sprite, controller, backend);

  followReducedMotion(sprite);
  sprite.onBubbleSpot((spot) => bubble.place(spot));
  controller.start();
  window.setInterval(() => controller.tick(), TICK_MS);

  let settingsReceived = false;
  let connectionReceived = false;
  try {
    await backend.listenToBackend({
      onClaudeEvent: (event) => controller.handleEvent(event),
      onConnection: ({ message }) => {
        connectionReceived = true;
        controller.setConnection(message);
      },
      onSettings: (next) => {
        settingsReceived = true;
        void settings.apply(next);
      },
      onPointer: pointer.onPointer,
      onDrag: pointer.onDrag,
      onMenuAction: () => controller.startCatalog(),
      onHooksReinstalled: ({ ok, message }) => controller.notice(message, { error: !ok }),
    });
  } catch (error) {
    console.error("[ClaudePet] Falha ao escutar os eventos do Tauri", error);
  }

  const first = await initialSettings();
  if (!settingsReceived) await settings.apply(first);
  await showConnection(controller, () => connectionReceived);
}

start().catch((error: unknown) => console.error("[ClaudePet] Falha ao iniciar o mascote", error));
