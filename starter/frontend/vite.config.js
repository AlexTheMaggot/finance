import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const publicFiles = [
  'apple-touch-icon.png',
  'favicon-32.png',
  'favicon.ico',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-192.png',
  'icon-maskable-512.png',
  'site.webmanifest',
];

const serviceWorkerPlugin = {
  name: 'finance-service-worker',
  apply: 'build',
  generateBundle: {
    order: 'post',
    handler(_options, bundle) {
      if (!bundle['index.html']) this.error('Missing index.html for offline app');

      const buildFiles = Object.keys(bundle).filter((file) => /\.(?:html|css|js)$/.test(file));
      const files = [...buildFiles, ...publicFiles].sort().map((file) => {
        const asset = bundle[file];
        const content = asset?.type === 'chunk'
          ? asset.code
          : asset?.source ?? readFileSync(new URL(`./public/${file}`, import.meta.url));
        const digest = createHash('sha256').update(content).digest('base64');
        return { url: `/${file}`, integrity: `sha256-${digest}` };
      });

      const worker = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8');
      const revision = createHash('sha256').update(worker).update(JSON.stringify(files)).digest('hex');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `${worker}\nsetupServiceWorker('finance-shell-${revision}', ${JSON.stringify(files)});\n`,
      });
    },
  },
};

export default defineConfig({
  plugins: [serviceWorkerPlugin],
  server: {
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
});
