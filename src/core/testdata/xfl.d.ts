// Vite turns a file imported like this into a data URL.
declare module '*.xfl?url&inline' {
  const dataUrl: string;
  export default dataUrl;
}

// In browsers and Node since 2025, not yet in the ES2023 types.
interface Uint8ArrayConstructor {
  fromBase64(text: string): Uint8Array<ArrayBuffer>;
}
