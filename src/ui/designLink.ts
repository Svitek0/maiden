import { type Design, parseDesign, serializeDesign } from '../core/design.ts';

// A whole design packed into an address. It stands after #, and browsers never send that part to a server.

const PREFIX = '#design=';
/** A design has a few thousand characters. A short link could unpack into gigabytes. */
const MOST_BYTES = 200_000;

/** `page` is the address of the application. */
export async function linkTo(design: Design, page: string): Promise<string> {
  const packed = new Blob([serializeDesign(design)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return `${page}${PREFIX}${toText(await collect(packed))}`;
}

/** Null when the address has no design in it. */
export async function designFrom(hash: string): Promise<Design | null> {
  if (!hash.startsWith(PREFIX)) return null;
  let text: string;
  try {
    const packed = new Blob([toBytes(hash.slice(PREFIX.length))]);
    text = new TextDecoder().decode(await collect(packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))));
  } catch {
    throw new Error('It is damaged, maybe a part of it is missing');
  }
  return parseDesign(text); // anyone can write a link, so it is checked like a file
}

async function collect(stream: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.length;
    if (size > MOST_BYTES) {
      await reader.cancel();
      throw new Error('Too much data');
    }
    chunks.push(next.value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

/** Base64 with the two characters that do not mean anything in an address. */
const toText = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const toBytes = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (character) => character.charCodeAt(0));
