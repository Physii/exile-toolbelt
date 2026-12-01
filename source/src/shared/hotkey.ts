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
