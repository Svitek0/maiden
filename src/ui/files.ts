import { type Design, parseDesign, serializeDesign } from '../core/design.ts';
import { parseXflr5 } from '../core/xflr5.ts';
import { el } from './dom.ts';
import { chooseImport } from './importDialog.ts';
import type { ChartSize } from './lineChart.ts';
import { withColors } from './svg.ts';
import { paperColor } from '../theme.ts';

const STORAGE_KEY = 'wingmesh.design';
/** From the time when the app was called Maiden. */
const OLD_STORAGE_KEY = 'maiden.design';

/** Keeps the design in this browser. It may be full or switched off, and the editor works without it. */
export function rememberDesign(design: Design): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeDesign(design));
  } catch (error) {
    console.warn('The design was not saved in the browser', error);
  }
}

export function recallDesign(): Design | null {
  try {
    const text = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(OLD_STORAGE_KEY);
    return text === null ? null : parseDesign(text);
  } catch (error) {
    console.warn('The saved design could not be read', error);
    return null;
  }
}

const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Saves a file named after the design or the airfoil. */
export function download({ name }: { name: string }, ending: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el('a', { href: url, download: `${plain(name) || 'design'}-${ending}` }).click();
  URL.revokeObjectURL(url);
}

export const downloadDesign = (design: Design): void =>
  download(design, 'design.wingmesh.json', serializeDesign(design), 'application/json');

/** Dots of a saved picture for one unit of the drawing. Sharp enough for a printed page. */
const DENSITY = 3;

/** Saves a drawing as PNG on white paper, whatever the theme of the page is. */
export async function savePicture(owner: { name: string }, title: string, drawing: string, { width, height }: ChartSize): Promise<void> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withColors(drawing, paperColor))}`;
  await image.decode();
  const margin = 12;
  const canvas = el('canvas', { width: DENSITY * (width + 2 * margin), height: DENSITY * (height + 2 * margin) });
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, DENSITY * margin, DENSITY * margin, DENSITY * width, DENSITY * height);
  const file = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (file) download(owner, `${plain(title)}.png`, file, 'image/png');
}

/** Lets the user pick a saved design or a project from XFLR5. Null when they change their mind. */
export function openDesign(): Promise<Design | null> {
  return new Promise((resolve, reject) => {
    const input = el('input', { type: 'file', accept: '.json,application/json,.xfl' });
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      readFile(file).then(resolve, reject);
    };
    input.click();
  });
}

async function readFile(file: File): Promise<Design | null> {
  if (!/\.xfl$/i.test(file.name)) return parseDesign(await file.text());
  return chooseImport(parseXflr5(new Uint8Array(await file.arrayBuffer())));
}
