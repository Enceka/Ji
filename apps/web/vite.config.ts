import { createHash } from 'node:crypto';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { buildServiceWorkerSource } from './src/platform/swTemplate';

function jiOfflineSwPlugin(): Plugin {
  return {
    name: 'ji-offline-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const hash = createHash('sha256');
      const assetUrls: string[] = [
        '/',
        '/index.html',
        '/manifest.json',
        '/favicon.png',
        '/icon-192.png',
        '/icon-512.png',
        '/icon-maskable-512.png',
      ];

      const sortedKeys = Object.keys(bundle).sort();
      for (const fileName of sortedKeys) {
        if (fileName === 'sw.js' || fileName.endsWith('.map')) continue;
        const item = bundle[fileName];
        assetUrls.push(`/${fileName.replace(/^\/+/, '')}`);
        hash.update(fileName);
        if (item.type === 'chunk') {
          hash.update(item.code);
        } else if (typeof item.source === 'string') {
          hash.update(item.source);
        } else {
          hash.update(item.source);
        }
      }

      const cacheVersion = hash.digest('hex').slice(0, 10);
      const swSource = buildServiceWorkerSource({
        cacheVersion,
        precacheUrls: assetUrls,
      });

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swSource,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), jiOfflineSwPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
