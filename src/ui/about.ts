import { el } from './dom.ts';

const SOURCE = 'https://github.com/Svitek0/maiden';
/** Page for small donations. The link shows up when there is one. */
const SUPPORT: string | null = null;

/** Where the app comes from. Its licence asks for a way to the source code. */
export function createAbout(): HTMLElement {
  const link = (label: string, href: string) => el('a', { href, target: '_blank', rel: 'noopener' }, label);
  return el(
    'p',
    { className: 'about' },
    link('Source code', SOURCE),
    link('Report a problem', `${SOURCE}/issues`),
    ...(SUPPORT ? [link('Support', SUPPORT)] : []),
    el('span', {}, 'Vibecoded with AI.'),
  );
}
