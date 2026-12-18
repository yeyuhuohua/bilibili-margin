import type { Settings } from '../shared/settings';
import { DEFAULT_SHORTCUTS, shortcutMatches, type ShortcutAction, type ShortcutMap } from '../shared/shortcuts';

const SHORTCUTS_KEY = Symbol.for('margin:shortcut-settings');
type ShortcutsGlobal = typeof globalThis & { [SHORTCUTS_KEY]?: ShortcutMap };

export function setShortcutSettings(settings: Settings): void {
  (globalThis as ShortcutsGlobal)[SHORTCUTS_KEY] = settings.shortcuts;
}

export function matchesShortcut(event: KeyboardEvent, action: ShortcutAction): boolean {
  const current = (globalThis as ShortcutsGlobal)[SHORTCUTS_KEY] ?? DEFAULT_SHORTCUTS;
  return shortcutMatches(event, current[action]);
}
