import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // 5175: the game frontend owns 5174, and both run at the same time.
  server: { port: 5175, strictPort: true },
})
