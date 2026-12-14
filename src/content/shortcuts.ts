import type { Settings } from '../shared/settings';
import { DEFAULT_SHORTCUTS, shortcutMatches, type ShortcutAction, type ShortcutMap } from '../shared/shortcuts';

let current: ShortcutMap = { ...DEFAULT_SHORTCUTS };

export function setShortcutSettings(settings: Settings): void {
  current = settings.shortcuts;
}

export function matchesShortcut(event: KeyboardEvent, action: ShortcutAction): boolean {
  return shortcutMatches(event, current[action]);
}
