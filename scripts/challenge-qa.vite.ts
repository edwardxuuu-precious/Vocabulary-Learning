import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {previewAssets} from './preview-assets';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('..', import.meta.url));
export default defineConfig({ root, plugins: [react(), previewAssets()], base: '/__challenge/', build: { outDir: resolve(root, 'artifacts/challenge-qa-client'), emptyOutDir: true, rollupOptions: { input: resolve(root, 'scripts/challenge-qa.html') } } });
