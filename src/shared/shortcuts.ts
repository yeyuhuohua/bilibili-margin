export const SHORTCUT_ACTIONS = [
  'command', 'commandSecondary', 'help', 'listenAdd',
  'speedDown', 'speedUp', 'speedReset',
  'hdr', 'hd', 'hdTab', 'pip', 'screenshot', 'bookmarks', 'focus',
  'abStart', 'abEnd', 'abClear', 'frameBack', 'frameForward',
] as const;
export type ShortcutAction = typeof SHORTCUT_ACTIONS[number];
export type ShortcutMap = Record<ShortcutAction, string>;

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  command: '打开命令面板', commandSecondary: '打开命令面板（备用）', help: '快捷键速查', listenAdd: '加入聆听列表',
  speedDown: '倍速降低 0.1×', speedUp: '倍速提高 0.1×', speedReset: '倍速恢复 1×', hdr: '切换 HDR 增强',
  hd: '切换 HD 分栏', hdTab: '切换 HD 右栏页签', pip: '切换画中画', screenshot: '截取视频画面', bookmarks: '书签与字幕', focus: '专注模式',
  abStart: '设置 A-B 循环起点', abEnd: '设置 A-B 循环终点', abClear: '清除 A-B 循环', frameBack: '暂停时后退一帧', frameForward: '暂停时前进一帧',
};

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  command: 'Ctrl+K', commandSecondary: '/', help: 'Shift+/', listenAdd: 'Alt+Q',
  speedDown: 'X', speedUp: 'C', speedReset: 'Z', hdr: 'Alt+H', hd: 'Alt+D', hdTab: 'Alt+T', pip: 'Alt+P', screenshot: 'Shift+S', bookmarks: 'Alt+B', focus: 'Alt+F',
  abStart: 'Alt+[', abEnd: 'Alt+]', abClear: 'Alt+\\', frameBack: ',', frameForward: '.',
};

const RESERVED = new Set(['Ctrl+L', 'Ctrl+N', 'Ctrl+R', 'Ctrl+T', 'Ctrl+W', 'Ctrl+Q', 'Ctrl+Shift+I', 'Ctrl+Shift+J', 'Alt+ArrowLeft', 'Alt+ArrowRight', 'F5', 'Escape']);
const MODIFIERS = new Set(['Control', 'Meta', 'Alt', 'Shift']);

function primaryKey(event: Pick<KeyboardEvent, 'key' | 'code'>): string {
  const code = event.code;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F(?:[1-9]|1[0-2])$/.test(code)) return code;
  const mapped: Record<string, string> = {
    Space: 'Space', Slash: '/', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Comma: ',', Period: '.',
    ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', Escape: 'Escape', Enter: 'Enter', Tab: 'Tab',
  };
  if (mapped[code]) return mapped[code];
  return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}

export function bindingFromEvent(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  if (MODIFIERS.has(event.key)) return null;
  const key = primaryKey(event);
  if (!key || key === 'Dead' || key === 'Process' || key === 'Unidentified') return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

export function validBinding(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 40) return false;
  const parts = value.split('+'), key = parts.at(-1);
  if (!key || parts.slice(0, -1).some(part => !['Ctrl', 'Alt', 'Shift'].includes(part))) return false;
  if (new Set(parts.slice(0, -1)).size !== parts.length - 1) return false;
  return /^[A-Z0-9]$/.test(key) || /^F(?:[1-9]|1[0-2])$/.test(key) || ['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape', '/', '[', ']', '\\', ',', '.', '?'].includes(key);
}

export function sanitizeShortcuts(raw: unknown): ShortcutMap {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const out = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) if (validBinding(source[action])) out[action] = source[action] as string;
  return out;
}

export function shortcutMatches(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, binding: string): boolean {
  if (!validBinding(binding)) return false;
  const parts = binding.split('+'), key = parts.at(-1);
  const modifiers = parts.slice(0, -1);
  const ctrl = modifiers.includes('Ctrl');
  return (ctrl ? event.ctrlKey || event.metaKey : !event.ctrlKey && !event.metaKey)
    && event.altKey === modifiers.includes('Alt')
    && event.shiftKey === modifiers.includes('Shift')
    && primaryKey(event) === key;
}

export function shortcutConflict(map: ShortcutMap, action: ShortcutAction, binding: string): string | null {
  if (!validBinding(binding)) return '请使用字母、数字、F1–F12、方向键或常用符号，可组合 Ctrl / Alt / Shift';
  if (RESERVED.has(binding)) return `${binding} 是浏览器或系统常用保留键，请换一个`;
  const other = SHORTCUT_ACTIONS.find(id => id !== action && map[id] === binding);
  return other ? `已与「${SHORTCUT_LABELS[other]}」重复` : null;
}
