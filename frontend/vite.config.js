import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' + HashRouter: the build works from any S3 website path without server-side rewrites.
// The only configuration baked into the bundle is VITE_API_URL (no secrets).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: { sourcemap: false },
  test: { environment: 'node', include: ['src/__tests__/**/*.test.js'] },
});
