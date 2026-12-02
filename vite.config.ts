import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The 3D globe (three.js) and the world map are lazy chunks of ~600-750 kB.
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
