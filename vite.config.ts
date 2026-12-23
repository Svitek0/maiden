import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // works in any folder of a site
  build: {
    // Three.js and uPlot ask for their licences to travel with every copy.
    license: { fileName: 'third-party-licenses.md' },
  },
});
