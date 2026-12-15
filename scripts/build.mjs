// Bundles the four parts of the application with esbuild:
//   main     – Electron main process (window, database, file storage, engine supervisor)
//   preload  – context-isolated bridge between renderer and main
//   engine   – laser output engine (runs in its own Electron utilityProcess)
//   renderer – React user interface
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

const nodeExternal = ['electron', 'usb', 'sql.js', 'ws', 'bufferutil', 'utf-8-validate', '@julusian/midi', 'electron-updater'];
const common = {
  bundle: true,
  sourcemap: production ? false : 'linked',
  minify: production,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
};

const configs = [
  { ...common, entryPoints: [path.join(root, 'src/main/index.ts')], outfile: path.join(out, 'main.js'), platform: 'node', format: 'cjs', target: 'node22', external: nodeExternal },
  { ...common, entryPoints: [path.join(root, 'src/preload/index.ts')], outfile: path.join(out, 'preload.js'), platform: 'node', format: 'cjs', target: 'node22', external: ['electron'] },
  { ...common, entryPoints: [path.join(root, 'src/engine/index.ts')], outfile: path.join(out, 'engine.js'), platform: 'node', format: 'cjs', target: 'node22', external: nodeExternal },
  { ...common, entryPoints: [path.join(root, 'src/renderer/main.tsx')], outfile: path.join(out, 'renderer/app.js'), platform: 'browser', format: 'iife', target: 'chrome130', jsx: 'automatic', loader: { '.svg': 'text' } },
  { ...common, entryPoints: [path.join(root, 'src/renderer/media/host.ts')], outfile: path.join(out, 'renderer/media.js'), platform: 'browser', format: 'iife', target: 'chrome130' },
];

fs.mkdirSync(path.join(out, 'renderer'), { recursive: true });
fs.copyFileSync(path.join(root, 'src/renderer/index.html'), path.join(out, 'renderer/index.html'));
fs.copyFileSync(path.join(root, 'src/renderer/media/media.html'), path.join(out, 'renderer/media.html'));

if (watch) {
  for (const c of configs) { const ctx = await esbuild.context(c); await ctx.watch(); }
  console.log('watching…');
} else {
  await Promise.all(configs.map((c) => esbuild.build(c)));
}
