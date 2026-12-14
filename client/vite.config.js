import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The dev server talks to the API on port 4000 by default. API_PROXY_TARGET
// lets a second dev server point at a different API instance (for example a
// demo database) without editing this file.
const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:4000';
const wsTarget = apiTarget.replace(/^http/, 'ws');

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': apiTarget,
      '/ws': {
        target: wsTarget,
        ws: true
      }
    }
  }
});
