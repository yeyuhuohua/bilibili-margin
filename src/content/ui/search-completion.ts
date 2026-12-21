/** Accept a keyboard-selected suggestion as editable text, without running a search. */
export function completeSuggestion(e: KeyboardEvent, input: HTMLInputElement, term?: string): boolean {
  if (!term || !input.value.trim() || e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey ||
      e.isComposing || e.keyCode === 229 || e.defaultPrevented || e.repeat) return false;
  e.preventDefault();
  e.stopPropagation();
  input.value = term;
  input.setSelectionRange(term.length, term.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}
