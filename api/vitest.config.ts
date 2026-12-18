import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Démarre PostgreSQL (ou utilise TEST_DATABASE_URL) et applique les migrations une fois.
    globalSetup: ['./test/global-setup.ts'],
    // Les tests d'intégration partagent une base : on exécute les fichiers l'un après l'autre.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 120_000,
  },
});
