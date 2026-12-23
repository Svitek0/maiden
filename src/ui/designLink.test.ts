import { expect, test } from 'vitest';
import { serializeDesign } from '../core/design.ts';
import { templates, trainer } from '../core/templates.ts';
import { designFrom, linkTo } from './designLink.ts';

const PAGE = 'https://example.com/wingmesh/';
const hashOf = (link: string) => new URL(link).hash;
/** Any text packed the way a design is. */
async function packed(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return `#design=${btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
}

test.each(templates)('$name comes back from its link unchanged', async (design) => {
  const link = await linkTo(design, PAGE);
  expect(link.startsWith(`${PAGE}#design=`)).toBe(true);
  expect(link).toMatch(/#design=[\w-]+$/); // no character that a chat would cut or change
  expect(link.length).toBeLessThan(1000);
  expect(await designFrom(hashOf(link))).toEqual(design);
});

test('a name can have any letters', async () => {
  const design = { ...trainer, name: 'Příliš žluťoučký 🛩️' };
  expect(await designFrom(hashOf(await linkTo(design, PAGE)))).toEqual(design);
});

test('other addresses have no design in them', async () => {
  expect(await designFrom('')).toBeNull();
  expect(await designFrom('#validation')).toBeNull();
});

test('a link with a missing end says so', async () => {
  const hash = hashOf(await linkTo(trainer, PAGE));
  await expect(designFrom(hash.slice(0, -40))).rejects.toThrow('damaged');
  await expect(designFrom('#design=%%%')).rejects.toThrow('damaged');
  await expect(designFrom('#design=')).rejects.toThrow('damaged');
});

test('a link is checked like a file', async () => {
  await expect(designFrom(await packed('{}'))).rejects.toThrow('not a Wingmesh design');
  const huge = { ...trainer, wing: { ...trainer.wing, span: 1e6 } };
  await expect(designFrom(await packed(serializeDesign(huge)))).rejects.toThrow('wing.span');
});

test('a short link cannot unpack into a huge text', async () => {
  const hash = await packed(' '.repeat(50_000_000));
  expect(hash.length).toBeLessThan(100_000);
  await expect(designFrom(hash)).rejects.toThrow('damaged');
});
