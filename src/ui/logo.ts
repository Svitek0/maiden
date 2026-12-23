import drawing from '../logo.svg?raw';
import { el } from './dom.ts';

/** The drawing itself goes into the page, not a link to it, so its colors can follow the theme. */
export function createLogo(): HTMLElement {
  const logo = el('span', { className: 'logo', ariaHidden: 'true' });
  logo.innerHTML = drawing;
  return logo;
}
