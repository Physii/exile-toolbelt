// Small helpers for building the interface.
import type { Api } from '../shared/types.ts';

declare global { interface Window { toolbelt: Api } }
export const api = window.toolbelt;

// ---- Helpers. Text always goes in as text nodes, never as HTML. ----

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Props = { class?: string; title?: string; type?: string; onclick?: () => void; attrs?: Record<string, string> };
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Props = {}, ...children: (Node | string | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.title) node.title = props.title;
  if (props.type) node.setAttribute('type', props.type);
  if (props.onclick) node.addEventListener('click', props.onclick);
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  node.append(...children.filter((c): c is Node | string => !!c));
  return node;
}

export function note(id: string, text: string, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', isError);
}

/** Electron wraps errors from the main process; show only our own sentence. */
export const errorText = (err: unknown) => (err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

export const format = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 1 : 3 });
export const priceText = (chaos: number, divine?: number) =>
  divine && chaos >= divine ? `${format(chaos / divine)} div` : `${format(chaos)} chaos`;

export async function copyFrom(button: HTMLButtonElement, text: string) {
  await api.copy(text);
  const label = button.textContent;
  button.textContent = 'Copied';
  button.disabled = true;
  setTimeout(() => { button.textContent = label; button.disabled = false; }, 1000);
}

/** Pastes a search into the game's open search box, and says what went wrong in the given status line. */
export async function pasteFrom(button: HTMLButtonElement, text: string, status: string) {
  const label = button.textContent;
  button.disabled = true;
  try {
    await api.pasteSearch(text);
    note(status, '');
    button.textContent = 'Pasted';
  } catch (err) {
    note(status, errorText(err), true);
  }
  setTimeout(() => { button.textContent = label; button.disabled = false; }, 1000);
}

const ICONS = {
  close: 'M4 4l8 8M12 4l-8 8',
  back: 'M10 3.5L5.5 8l4.5 4.5',
  forward: 'M6 3.5L10.5 8 6 12.5',
  up: 'M3.5 10L8 5.5l4.5 4.5',
  down: 'M3.5 6L8 10.5 12.5 6',
  reload: 'M13 8a5 5 0 1 1-1.6-3.7L13 5.8M13 2.5v3.3H9.7',
  star: 'M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z',
  grip: 'M6 3.5v0M10 3.5v0M6 8v0M10 8v0M6 12.5v0M10 12.5v0',
};

export function icon(name: keyof typeof ICONS): SVGElement {
  const make = (tag: string, attrs: Record<string, string>) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const svg = make('svg', { class: 'icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' }) as SVGElement;
  svg.append(make('path', { d: ICONS[name] }));
  return svg;
}

/** Draws the icons for buttons that are already in the page. */
export function drawIcons() {
  for (const node of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    node.replaceChildren(icon(node.dataset.icon as keyof typeof ICONS));
  }
}
