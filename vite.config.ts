import { defineConfig } from 'vitest/config';

// BASE_PATH is set by the GitHub Actions workflow (for example "/drift/").
// It drives import.meta.env.BASE_URL, which the app uses for samples, the
// manifest and the service worker. Local dev and preview use "/".
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  build: { target: 'es2022' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
