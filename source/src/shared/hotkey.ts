// Item hotkeys send Ctrl+C, so they can only use keys that don't get in the way of it.

/** Windows key code for an item hotkey's main key, or undefined if the hotkey can't be used. */
export function itemKeyCode(accelerator: string): number | undefined {
  const parts = accelerator.split('+').map((p) => p.trim());
  const key = (parts.pop() ?? '').toUpperCase();
  // Shift and the Windows key would change Ctrl+C into something else.
  if (!parts.every((p) => /^(ctrl|control|commandorcontrol|cmdorctrl|alt)$/i.test(p))) return undefined;
  const fn = /^F([1-9]|1\d|2[0-4])$/.exec(key);
  if (fn) return 0x6f + Number(fn[1]);
  // A bare letter or digit couldn't be typed in chat any more, and Ctrl+C would trigger itself.
  if (!/^[A-Z0-9]$/.test(key) || !parts.length || key === 'C') return undefined;
  return key.charCodeAt(0);
}

export type KeyName = 'ctrl' | 'alt' | 'c';
/** One key going down or up. */
export type KeyStep = [key: KeyName, up: boolean];

/**
 * The key presses for Ctrl+Alt+C, which copies an item with each mod's tier and roll range.
 * PoE pins the item's tooltip when Alt goes down while Ctrl is held ("Pin Popups"), but not the other way round,
 * so Alt always goes down first. If Ctrl is already held for the hotkey, it's let go for a moment, then held again
 * and left down, as the player is still holding it. A key the player is holding is never let go of at the end.
 */
export function copyKeys(held: { ctrl: boolean; alt: boolean }): KeyStep[] {
  const steps: KeyStep[] = [];
  if (held.ctrl && !held.alt) steps.push(['ctrl', true]);
  if (!held.alt) steps.push(['alt', false]);
  if (!held.ctrl || !held.alt) steps.push(['ctrl', false]);
  steps.push(['c', false], ['c', true]);
  if (!held.ctrl) steps.push(['ctrl', true]);
  if (!held.alt) steps.push(['alt', true]);
  return steps;
}
