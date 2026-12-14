/** Visible palette shortcut; the secondary binding is available even with the primary shortcut switched off. */
export const commandKeys = (enabled: boolean, platform = navigator.platform, binding = 'Ctrl+K', secondary = '/'): string[] => {
  if (!enabled) return [secondary];
  return binding.split('+').map(part => part === 'Ctrl' && /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘' : part);
};