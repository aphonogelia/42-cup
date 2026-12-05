import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // 5174 on purpose: 5173 is left free for other local projects, and
  // localStorage (the auth token) is scoped per origin.
  server: { port: 5174, strictPort: true },
});
