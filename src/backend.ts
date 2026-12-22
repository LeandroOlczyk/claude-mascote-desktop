// Ponte com o Rust: `invoke` e eventos do Tauri, com todo payload validado antes de usar.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  type DragPayload,
  type HooksReinstalledPayload,
  isDragPayload,
  isHooksReinstalledPayload,
  isMenuActionPayload,
  isPointerPayload,
  type MenuActionPayload,
  parseSettings,
  type PointerPayload,
  type Settings,
} from "./contracts";
import type { Point } from "./json";
import type { ContentSize } from "./layout";
import { loadSkinFromPayload, type LoadedSkin } from "./skin";
import { type ClaudeEvent, isClaudeEvent } from "./stateMachine";

export interface ServerStatus {
  ok: boolean;
  port: number;
  message: string | null;
}

export const serverStatus = (): Promise<ServerStatus> => invoke<ServerStatus>("server_status");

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

const isServerError = (payload: unknown): payload is { message?: unknown } =>
  typeof payload === "object" && payload !== null;

export interface BackendHandlers {
  onClaudeEvent(event: ClaudeEvent): void;
  /** `message` null: o Rust não explicou o erro. */
  onServerError(message: string | null): void;
  onSettings(settings: Settings): void;
  onPointer(pointer: PointerPayload): void;
  onDrag(drag: DragPayload): void;
  onMenuAction(action: MenuActionPayload): void;
  onHooksReinstalled(result: HooksReinstalledPayload): void;
}

export async function listenToBackend(handlers: BackendHandlers): Promise<void> {
  await listenValidated("claude-event", isClaudeEvent, handlers.onClaudeEvent);
  await listenValidated("server-error", isServerError, ({ message }) =>
    handlers.onServerError(typeof message === "string" ? message : null),
  );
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
