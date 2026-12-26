// Ponte com o Rust: `invoke` e eventos do Tauri, com todo payload validado antes de usar.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  type ConnectionPayload,
  type DragPayload,
  type HooksReinstalledPayload,
  isConnectionPayload,
  isDragPayload,
  isHooksReinstalledPayload,
  isMenuActionPayload,
  isPointerPayload,
  type MenuActionPayload,
  parseSettings,
  parseTokenCount,
  type PointerPayload,
  type Settings,
} from "./contracts";
import type { Point } from "./json";
import type { ContentSize } from "./layout";
import { loadSkinFromPayload, type LoadedSkin } from "./skin";
import { type ClaudeEvent, isClaudeEvent } from "./stateMachine";

export async function connectionStatus(): Promise<ConnectionPayload> {
  const status = await invoke<unknown>("connection_status");
  if (!isConnectionPayload(status)) throw new Error("connection_status respondeu num formato inesperado.");
  return status;
}

export async function getSettings(): Promise<Settings> {
  return parseSettings(await invoke<unknown>("get_settings"));
}

export async function loadSkin(nome: string): Promise<LoadedSkin> {
  return loadSkinFromPayload(await invoke<unknown>("load_skin", { nome }));
}

export const setClickThrough = (ignore: boolean): Promise<void> => invoke("set_click_through", { ignore });

export const startDrag = (grab: Point): Promise<void> => invoke("start_drag", { grabX: grab[0], grabY: grab[1] });

export const openMenu = (): Promise<void> => invoke("open_menu");

export const focusWaitingWindow = (project: string | null): Promise<boolean> =>
  invoke<boolean>("focus_waiting_window", { project });

/** Tokens novos da tarefa que começou há `agoMs`; null se não der para contar. */
export const taskTokens = async (sessionId: string, agoMs: number): Promise<number | null> =>
  parseTokenCount(await invoke<unknown>("task_tokens", { sessionId, agoMs: Math.max(0, Math.round(agoMs)) }));

/** O tamanho da conversa, em tokens; null se não der para saber. */
export const conversationTokens = async (sessionId: string): Promise<number | null> =>
  parseTokenCount(await invoke<unknown>("conversation_tokens", { sessionId }));

export const setContentSize = ({ width, height }: ContentSize): Promise<void> =>
  invoke("set_content_size", { width, height });

/** Escuta um evento; payload fora do formato é registrado e descartado. */
async function listenValidated<T>(
  name: string,
  isValid: (payload: unknown) => payload is T,
  handler: (payload: T) => void,
): Promise<void> {
  await listen<unknown>(name, ({ payload }) => {
    if (isValid(payload)) handler(payload);
    else console.error(`[ClaudePet] Evento ${name} com formato inesperado`, payload);
  });
}

export interface BackendHandlers {
  onClaudeEvent(event: ClaudeEvent): void;
  onConnection(connection: ConnectionPayload): void;
  onSettings(settings: Settings): void;
  onPointer(pointer: PointerPayload): void;
  onDrag(drag: DragPayload): void;
  onMenuAction(action: MenuActionPayload): void;
  onHooksReinstalled(result: HooksReinstalledPayload): void;
}

export async function listenToBackend(handlers: BackendHandlers): Promise<void> {
  await listenValidated("claude-event", isClaudeEvent, handlers.onClaudeEvent);
  await listenValidated("connection", isConnectionPayload, handlers.onConnection);
  await listen<unknown>("settings-changed", ({ payload }) => {
    let settings: Settings;
    try {
      settings = parseSettings(payload);
    } catch (error) {
      console.error("[ClaudePet] Evento settings-changed com formato inesperado", payload, error);
      return;
    }
    handlers.onSettings(settings);
  });
  await listenValidated("pointer", isPointerPayload, handlers.onPointer);
  await listenValidated("drag", isDragPayload, handlers.onDrag);
  await listenValidated("menu-action", isMenuActionPayload, handlers.onMenuAction);
  await listenValidated("hooks-reinstalled", isHooksReinstalledPayload, handlers.onHooksReinstalled);
}
