import { statSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs, so the build works at the root of a domain and under
  // https://<user>.github.io/<repo>/ without any configuration.
  base: './',
  // The server may compress the model, which hides its real size from the loading bar.
  define: { __MODEL_BYTES__: statSync('public/models/deckchair-web.glb').size },
  build: { chunkSizeWarningLimit: 900 },
});
