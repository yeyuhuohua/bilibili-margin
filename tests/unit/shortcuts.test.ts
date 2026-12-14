import { describe, expect, it } from 'vitest';
import { bindingFromEvent, DEFAULT_SHORTCUTS, sanitizeShortcuts, shortcutConflict, shortcutMatches } from '../../src/shared/shortcuts';

const key = (value: string, code: string, modifiers: Partial<KeyboardEvent> = {}) => ({
  key: value, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers,
});

describe('自定义快捷键', () => {
  it('保留默认键并匹配 Ctrl / Cmd、Alt 和 Shift 组合', () => {
    expect(shortcutMatches(key('k', 'KeyK', { ctrlKey: true }), DEFAULT_SHORTCUTS.command)).toBe(true);
    expect(shortcutMatches(key('k', 'KeyK', { metaKey: true }), DEFAULT_SHORTCUTS.command)).toBe(true);
    expect(shortcutMatches(key('k', 'KeyK'), DEFAULT_SHORTCUTS.command)).toBe(false);
    expect(shortcutMatches(key('q', 'KeyQ', { altKey: true }), DEFAULT_SHORTCUTS.listenAdd)).toBe(true);
    expect(shortcutMatches(key('?', 'Slash', { shiftKey: true }), DEFAULT_SHORTCUTS.help)).toBe(true);
    expect(shortcutMatches(key('/', 'Slash'), DEFAULT_SHORTCUTS.help)).toBe(false);
  });

  it('从真实键盘事件生成规范键位，忽略单独修饰键', () => {
    expect(bindingFromEvent(key('p', 'KeyP', { altKey: true }))).toBe('Alt+P');
    expect(bindingFromEvent(key('?', 'Slash', { shiftKey: true }))).toBe('Shift+/');
    expect(bindingFromEvent(key('x', 'KeyX', { metaKey: true }))).toBe('Ctrl+X');
    expect(bindingFromEvent(key('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull();
  });

  it('导入时只接受合法键位，缺省动作保留默认', () => {
    expect(sanitizeShortcuts({ speedDown: 'A', command: 'bad' })).toMatchObject({ speedDown: 'A', command: 'Ctrl+K', speedUp: 'C' });
  });

  it('检测动作重复、非法值和浏览器保留键', () => {
    expect(shortcutConflict(DEFAULT_SHORTCUTS, 'speedDown', 'C')).toContain('倍速提高');
    expect(shortcutConflict(DEFAULT_SHORTCUTS, 'speedDown', 'Ctrl+W')).toContain('保留键');
    expect(shortcutConflict(DEFAULT_SHORTCUTS, 'speedDown', 'Ctrl+Shift+X')).toBeNull();
  });
});
