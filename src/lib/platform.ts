import { isTauri } from "@tauri-apps/api/core";

/**
 * The macOS app has a menu bar (Shed, File, Edit, Window, Help) that owns
 * ⌘O, ⌘L, ⌘, ⌘/ and ⌘Z / ⇧⌘Z. Its Undo and Redo arrive as synthetic key
 * events, so a real keypress for them is left to the menu.
 */
export const NATIVE_MENU = isTauri() && /Mac/.test(navigator.userAgent);

/** A ⌘Z / ⇧⌘Z press the menu will handle (act only on the menu's own event). */
export const menuOwnsUndo = (e: KeyboardEvent) => NATIVE_MENU && e.isTrusted;
