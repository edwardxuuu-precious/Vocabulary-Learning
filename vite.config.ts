import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {previewAssets} from './scripts/preview-assets';
export default defineConfig({
  plugins: [react(), previewAssets()],
  optimizeDeps: {entries:['index.html']},
  server: { ...(process.env.NODE_TEST_CONTEXT?{hmr:false,watch:null}:{}), host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true }, '/media': 'http://127.0.0.1:8787' } },
  build: { outDir: 'dist' }
});
