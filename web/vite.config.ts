import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

// En développement, Vite relaie /api vers l'API : même origine que le front, comme derrière le Nginx de production.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: { '/api': apiTarget, '/docs': apiTarget, '/health': apiTarget },
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
  },
});
