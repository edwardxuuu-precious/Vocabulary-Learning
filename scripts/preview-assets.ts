import {existsSync, realpathSync, statSync} from 'node:fs';
import {cp, readFile} from 'node:fs/promises';
import {extname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import type {Plugin} from 'vite';

function localBuild(root: string, outDir: string) {
  const path = relative(resolve(root, 'artifacts'), resolve(root, outDir));
  return path !== '' && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

// Local QA servers already serve /assets from public. Normal dist and portable exports stay complete.
export function previewAssets(): Plugin {
  return {
    name: 'playroom-preview-assets',
    config(config, env) {
      const out = config.build?.outDir;
      if (env.command === 'build' && env.mode !== 'standalone' && out &&
          config.build?.copyPublicDir === undefined && localBuild(config.root ?? process.cwd(), out)) {
        return {build: {copyPublicDir: false}};
      }
    },
    // The Vite preview CLI has no playroom server. Only expose listed public images.
    async configurePreviewServer({config, middlewares}) {
      const {root, build, publicDir, base} = config;
      if (!publicDir || !localBuild(root, build.outDir)) return;
      const inventory: {assets: {path: string}[]} = JSON.parse(await readFile(join(root, 'docs/ASSETS.json'), 'utf8'));
      const images = new Map<string, string>();
      for (const {path} of inventory.assets) {
        if (path.startsWith('public/assets/')) images.set(base + path.slice('public/'.length), path.slice('public/'.length));
      }
      const types: Record<string, string> = {'.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.webp':'image/webp', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.avif':'image/avif'};
      middlewares.use((req, res, next) => {
        const name = images.get(req.url?.split('?')[0] ?? '');
        if (!name || !['GET', 'HEAD'].includes(req.method ?? '') || existsSync(resolve(root, build.outDir, name))) return next();
        const file = resolve(publicDir, name);
        const type = types[extname(file)];
        if (!type || !file.startsWith(join(publicDir, 'assets') + sep) || !existsSync(file) || realpathSync.native(file) !== file) return next();
        res.setHeader('Content-Type', type);
        res.setHeader('Content-Length', statSync(file).size);
        if (req.method === 'HEAD') return res.end();
        readFile(file).then(bytes => res.end(bytes), next);
      });
    },
  };
}

// Keep editable HTML and versioned bundles private to each fixture. Never link writable files to originals.
export async function copyQaClient(root: string, build: string, fixture: string) {
  const clientDir = join(fixture, 'dist');
  await cp(build, clientDir, {
    recursive: true,
    filter(source) {
      const path = relative(build, source);
      return !path.startsWith('assets' + sep) || !statSync(join(root, 'public', path), {throwIfNoEntry:false})?.isFile();
    }
  });
  return clientDir;
}
