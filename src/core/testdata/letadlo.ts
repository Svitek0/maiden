import dataUrl from './letadlo.xfl?url&inline';

/** Project of a real airplane by Martin Svitek, https://martinsvitek.com/projects/rc-plane/ */
export const letadlo = Uint8Array.fromBase64(dataUrl.slice(dataUrl.indexOf(',') + 1));
