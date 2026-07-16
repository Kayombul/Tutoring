import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The admin app is a static SPA that talks to the same backend as the user app.
// In dev, proxy /api to the NestJS server so there's no CORS to configure.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
})
