// The only code that deals with the PoE window. It reads the title of the focused window and, when an item
// hotkey is pressed, sends one copy (Ctrl+Alt+C). When Paste in game is clicked, it types a search into the game's
// open search box (Ctrl+F, Ctrl+V, Enter), as Awakened PoE Trade's stash search does. It also reads where the window is, and whether the mouse or Esc
// was pressed so the price panel can close. It never opens the game's process, memory or files.
import koffi from 'koffi';
import { copyKeys } from '../shared/hotkey.ts';

const user32 = koffi.load('user32.dll');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr_t hwnd, void *text, int max)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr_t hwnd, void *text, int max)');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)');
const GetClientRect = user32.func('bool __stdcall GetClientRect(intptr_t hwnd, void *rect)');
const ClientToScreen = user32.func('bool __stdcall ClientToScreen(intptr_t hwnd, void *point)');
const GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int key)');
const GetClipboardSequenceNumber = user32.func('uint32_t __stdcall GetClipboardSequenceNumber()');
const SendInput = user32.func('uint32_t __stdcall SendInput(uint32_t count, void *inputs, int size)');

const [VK_SHIFT, VK_CONTROL, VK_ALT, VK_LWIN, VK_RWIN, VK_C] = [0x10, 0x11, 0x12, 0x5b, 0x5c, 0x43];
const [VK_LBUTTON, VK_RBUTTON, VK_ESCAPE] = [0x01, 0x02, 0x1b];
const INPUT_SIZE = 40; // sizeof(INPUT) on 64-bit Windows
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readText(fn: (hwnd: unknown, buffer: Buffer, max: number) => number, hwnd: unknown): string {
  const buffer = Buffer.alloc(512);
  const length = fn(hwnd, buffer, 256);
  return buffer.toString('utf16le', 0, length * 2);
}

let game: unknown; // the last PoE window that had focus

/** True when PoE 1 is the focused window. The title has to match exactly, so PoE 2 doesn't count. */
export function isGameFocused(): boolean {
  const hwnd = GetForegroundWindow();
  const focused = !!hwnd && readText(GetClassNameW, hwnd) === 'POEWindowClass' && readText(GetWindowTextW, hwnd) === 'Path of Exile';
  if (focused) game = hwnd;
  return focused;
}

/** Gives focus back to PoE after using the price panel. */
export async function focusGame(): Promise<boolean> {
  if (isGameFocused()) return true;
  if (!game) return false;
  SetForegroundWindow(game);
  for (let i = 0; i < 20 && !isGameFocused(); i++) await sleep(15);
  return isGameFocused();
}

/** Where PoE is on screen, in physical pixels. */
export function gameBounds(): { x: number; y: number; width: number; height: number } | undefined {
  const rect = Buffer.alloc(16);
  const point = Buffer.alloc(8);
  if (!game || !GetClientRect(game, rect) || !ClientToScreen(game, point)) return undefined;
  const [width, height] = [rect.readInt32LE(8), rect.readInt32LE(12)];
  return width && height ? { x: point.readInt32LE(0), y: point.readInt32LE(4), width, height } : undefined;
}

/** Whether a mouse button or Esc was pressed since the last call. */
export function pressedSinceLastCall(): { click: boolean; escape: boolean } {
  const [left, right, escape] = [VK_LBUTTON, VK_RBUTTON, VK_ESCAPE].map((vk) => GetAsyncKeyState(vk) !== 0);
  return { click: left || right, escape };
}

export const isKeyDown = (vk: number): boolean => GetAsyncKeyState(vk) < 0;

const KEYS = {
  ctrl: [VK_CONTROL, 0x1d], alt: [VK_ALT, 0x38], c: [VK_C, 0x2e], f: [0x46, 0x21], v: [0x56, 0x2f], enter: [0x0d, 0x1c],
} as const;
type Key = keyof typeof KEYS;

/**
 * Sends keys one at a time with a short gap, and releases a little later. PoE can miss a release sent in the same
 * moment as the presses, and then acts as if the key were still held: a held Alt leaves the item's tooltip stuck on
 * screen. Other trade tools found and fixed the same thing.
 */
async function sendSlowly(steps: readonly (readonly [Key, boolean])[]): Promise<boolean> {
  for (const [i, step] of steps.entries()) {
    if (!sendKeys([step])) return false;
    const next = steps[i + 1];
    if (next) await sleep(next[1] ? 25 : 12);
  }
  return true;
}

/** Alt goes down before Ctrl, or PoE pins the item's tooltip (see copyKeys). */
const sendCopy = () => sendSlowly(copyKeys({ ctrl: isKeyDown(VK_CONTROL), alt: isKeyDown(VK_ALT) }));

/** Presses and releases keys in this order: [key, released]. */
function sendKeys(steps: readonly (readonly [Key, boolean])[]): boolean {
  const keys = steps.map(([key, up]) => [...KEYS[key], up] as const);
  const buffer = Buffer.alloc(INPUT_SIZE * keys.length);
  keys.forEach(([vk, scan, up], i) => {
    const at = i * INPUT_SIZE;
    buffer.writeUInt32LE(1, at); // INPUT_KEYBOARD
    buffer.writeUInt16LE(vk, at + 8);
    buffer.writeUInt16LE(scan, at + 10);
    buffer.writeUInt32LE(up ? 2 : 0, at + 12); // KEYEVENTF_KEYUP
  });
  return SendInput(keys.length, buffer, INPUT_SIZE) === keys.length;
}

const ctrlWith = (key: Key) => [['ctrl', false], [key, false], [key, true], ['ctrl', true]] as const;

/**
 * Types the clipboard's text into PoE's open search box (stash, vendor and so on), after Toolbelt's panel is clicked:
 * Ctrl+F selects the box and its text, Ctrl+V replaces it, and Enter hands the keyboard back to the game. These only
 * change the search box, which is all on your PC: no action goes to GGG's servers. False if PoE couldn't be focused.
 */
export async function pasteInSearch(): Promise<boolean> {
  if (!(await focusGame())) return false;
  const held = () => [VK_SHIFT, VK_CONTROL, VK_ALT, VK_LWIN, VK_RWIN].some(isKeyDown);
  for (let i = 0; i < 25 && held(); i++) await sleep(20);
  if (held()) return false;
  for (const keys of [ctrlWith('f'), ctrlWith('v'), [['enter', false], ['enter', true]] as const]) {
    if (!isGameFocused() || !(await sendSlowly(keys))) return false;
    await sleep(40); // PoE reads each one before the next
  }
  return true;
}

/**
 * Sends one copy to PoE. Resolves to true only once the clipboard has changed, so an older copy can't be
 * mistaken for the item under the cursor. It watches Windows' change counter, not the clipboard's contents.
 */
export async function copyHoveredItem(): Promise<boolean> {
  if (!isGameFocused() || [VK_SHIFT, VK_LWIN, VK_RWIN].some(isKeyDown)) return false;
  const before = GetClipboardSequenceNumber();
  if (!(await sendCopy())) return false;
  const deadline = Date.now() + 600;
  while (Date.now() < deadline) {
    await sleep(15);
    let current = GetClipboardSequenceNumber();
    if (current === before) continue;
    // One copy can change the counter several times, so wait for it to settle.
    for (let last = before; current !== last; current = GetClipboardSequenceNumber()) {
      last = current;
      await sleep(25);
    }
    return true;
  }
  return false;
}
