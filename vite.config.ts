import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './', // works in any folder of a site
  build: {
    // Three.js and uPlot ask for their licences to travel with every copy.
    license: { fileName: 'third-party-licenses.md' },
  },
  test: {
    // Only stops a test that hangs. The longest one takes 25 s on a laptop and the computers of GitHub
    // are several times slower.
    testTimeout: 240_000,
  },
});
