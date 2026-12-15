import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Bubble, type BubbleOptions } from "./bubble";
import { loadSkin } from "./skin";
import { Sprite } from "./sprite";
import { isClaudeEvent, type Output, PetMachine } from "./stateMachine";

const ALERT: BubbleOptions = { sticky: true, announce: true };
const SKIN_URL = "/claude/";
const TICK_MS = 1_000;
const SKIN_MISSING_MESSAGE = "Não encontrei o personagem. Reinstale o ClaudePet.";
const SERVER_DOWN_MESSAGE =
  "Não consegui iniciar o servidor local. Feche o programa que usa a porta e abra o ClaudePet de novo.";

interface ServerStatus {
  ok: boolean;
  port: number;
  message: string | null;
}

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Elemento #${id} não existe no index.html.`);
  return element as T;
}

async function reportServerStatus(bubble: Bubble): Promise<void> {
  try {
    const status = await invoke<ServerStatus>("server_status");
    if (!status.ok) bubble.show(status.message ?? SERVER_DOWN_MESSAGE, ALERT);
  } catch (error) {
    console.error("[ClaudePet] Falha ao consultar server_status", error);
  }
}

async function listenToBackend(onEvent: (output: Output | null) => void, bubble: Bubble, machine: PetMachine) {
  try {
    await listen<unknown>("claude-event", ({ payload }) => {
      if (isClaudeEvent(payload)) onEvent(machine.handle(payload));
      else console.error("[ClaudePet] Evento claude-event com formato inesperado", payload);
    });
    await listen<{ message?: unknown }>("server-error", ({ payload }) => {
      const message = typeof payload?.message === "string" ? payload.message : SERVER_DOWN_MESSAGE;
      bubble.show(message, ALERT);
    });
  } catch (error) {
    console.error("[ClaudePet] Falha ao escutar os eventos do Tauri", error);
  }
}

function followReducedMotion(sprite: Sprite): void {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  sprite.setReducedMotion(query.matches);
  query.addEventListener("change", (event) => sprite.setReducedMotion(event.matches));
}

async function start(): Promise<void> {
  const bubble = new Bubble(requireElement("bubble"), requireElement("announcer"));

  let sprite: Sprite;
  try {
    sprite = new Sprite(requireElement<HTMLCanvasElement>("sprite"), await loadSkin(SKIN_URL));
  } catch (error) {
    console.error(`[ClaudePet] Falha ao carregar a skin em ${SKIN_URL}`, error);
    bubble.show(SKIN_MISSING_MESSAGE, ALERT);
    return;
  }

  const machine = new PetMachine({}, () => performance.now());
  const apply = (output: Output | null): void => {
    if (output === null) return;
    try {
      if (output.intro !== null) sprite.playIntro(output.intro, output.anim);
      else sprite.play(output.anim);
    } catch (error) {
      console.error("[ClaudePet] Falha ao tocar a animação", output, error);
    }
    bubble.show(output.message, {
      sticky: output.state === "lampada",
      announce: output.state === "lampada" || output.state === "erro",
    });
  };

  followReducedMotion(sprite);
  apply(machine.current());
  window.setInterval(() => apply(machine.tick()), TICK_MS);
  await listenToBackend(apply, bubble, machine);
  await reportServerStatus(bubble);
}

start().catch((error: unknown) => console.error("[ClaudePet] Falha ao iniciar o mascote", error));
