import { button, el } from './ui/dom.ts';

// Light or dark. All colors are in style.css, this only says which set of them applies.

type Theme = 'light' | 'dark';
const STORAGE_KEY = 'wingmesh.theme';

const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
const systemTheme = (): Theme => (system.matches ? 'dark' : 'light');
/** Null follows the system. */
let chosen = recall();

const current = (): Theme => chosen ?? systemTheme();
const other = (): Theme => (current() === 'dark' ? 'light' : 'dark');

function apply(): void {
  document.documentElement.dataset.theme = current();
  for (const listener of listeners) listener();
}
system.addEventListener('change', apply);
apply();

/** Value of a CSS variable. The 3D view and the charts do not follow the styles by themselves. */
export const styleOf = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** The same on white paper, which is always light. */
export function paperColor(name: string): string {
  const paper = el('div', { className: 'paper', hidden: true });
  document.body.append(paper);
  const value = getComputedStyle(paper).getPropertyValue(`--${name}`).trim();
  paper.remove();
  return value;
}

/** Returns a function that stops it. */
export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Switches to the other theme. Back at the one of the system it follows the system again. */
export function createThemeButton(): HTMLButtonElement {
  const label = () => (other() === 'dark' ? 'Dark' : 'Light');
  const element = button(label(), () => {
    const next = other();
    chosen = next === systemTheme() ? null : next;
    remember(chosen);
    apply();
  });
  onThemeChange(() => (element.textContent = label()));
  return element;
}

function recall(): Theme | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null; // storage can be switched off
  }
}

function remember(theme: Theme | null): void {
  try {
    if (theme) localStorage.setItem(STORAGE_KEY, theme);
    else localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn('The theme was not saved in the browser', error);
  }
}
