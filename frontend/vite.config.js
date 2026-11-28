import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // The backend only accepts requests from this address (CORS_ORIGIN in backend/.env),
    // so fail instead of silently moving to another port.
    port: 5173,
    strictPort: true,
  },
});
