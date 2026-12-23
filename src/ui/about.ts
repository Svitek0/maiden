import { el } from './dom.ts';

const SOURCE = 'https://github.com/Svitek0/wingmesh';
const SUPPORT = 'https://buymeacoffee.com/svitek0';

/** Where the app comes from. Its licence asks for a way to the source code. */
export function createAbout(): HTMLElement {
  const link = (label: string, href: string) => el('a', { href, target: '_blank', rel: 'noopener' }, label);
  return el(
    'p',
    { className: 'about' },
    link('Source code', SOURCE),
    link('Report a problem', `${SOURCE}/issues`),
    link('Support', SUPPORT),
    el('span', {}, 'Vibecoded with AI.'),
  );
}
