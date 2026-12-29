import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// BASE_PATH is set by the GitHub Actions workflow (for example "/drift/").
// It drives import.meta.env.BASE_URL, which the app uses for samples, the
// manifest and the service worker. Local dev and preview use "/".
const base = process.env.BASE_PATH ?? '/';

/**
 * Content Security Policy for the built site. GitHub Pages can't send headers,
 * so it goes in a meta tag. Only production builds get it: the dev server
 * needs a websocket and its own client script.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'drift-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    ],
  };
}

/**
 * Replaces __BUILD__ in dist/sw.js with a hash of the built file names. Vite
 * hashes file names by content, so any change to the app gives the service
 * worker a new cache name, and it deletes the old cache when it activates.
 */
function stampServiceWorker(): Plugin {
  let outDir = 'dist';
  let buildId = '';
  return {
    name: 'drift-sw-version',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      buildId = createHash('sha256').update(Object.keys(bundle).sort().join('\n')).digest('hex').slice(0, 12);
    },
    closeBundle() {
      const file = join(outDir, 'sw.js');
      const src = readFileSync(file, 'utf8');
      if (!src.includes('__BUILD__')) throw new Error('dist/sw.js has no __BUILD__ placeholder to stamp');
      writeFileSync(file, src.replaceAll('__BUILD__', buildId));
    },
  };
}

export default defineConfig({
  base,
  plugins: [contentSecurityPolicy(), stampServiceWorker()],
  build: { target: 'es2022' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
