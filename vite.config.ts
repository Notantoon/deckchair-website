import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs, so the build works at the root of a domain and under
  // https://<user>.github.io/<repo>/ without any configuration.
  base: './',
  build: { chunkSizeWarningLimit: 900 },
});
