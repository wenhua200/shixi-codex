import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const packaging = path.resolve(here, '..');
const appRoot = path.resolve(packaging, '..');
const runtimeDir = path.join(here, 'runtime');
const www = path.join(here, 'www');

export async function buildRuntime({ quiet = false } = {}) {
  fs.mkdirSync(www, { recursive: true });
  const referencePath = path.join(appRoot, 'src', 'reference-data.js');
  const referenceText = fs.readFileSync(referencePath, 'utf8');
  const context = { window: {} };
  vm.runInNewContext(referenceText, context, { filename: referencePath });
  const generated = [
    '// Generated during packaging. Source: src/reference-data.js',
    'export const referenceText = ' + JSON.stringify(referenceText) + ';',
    'export default ' + JSON.stringify(context.window.TIME_SPACE_REFERENCE) + ';',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(runtimeDir, 'generated-reference.mjs'), generated);

  const shim = name => path.join(runtimeDir, name);
  await build({
    absWorkingDir: packaging,
    entryPoints: [path.join(runtimeDir, 'runtime-entry.mjs')],
    outfile: path.join(www, 'runtime.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome70'],
    charset: 'utf8',
    legalComments: 'none',
    define: { 'import.meta.url': JSON.stringify('file:///C:/shixi/server/src/module.mjs') },
    plugins: [{
      name: 'shixi-node-shims',
      setup(pluginBuild) {
        const map = {
          'node:sqlite': shim('sqlite-shim.mjs'),
          'node:crypto': shim('crypto-shim.mjs'),
          'node:fs': shim('fs-shim.mjs'),
          'node:vm': shim('vm-shim.mjs'),
          'node:url': shim('url-shim.mjs'),
          'node:http': shim('http-shim.mjs'),
          'node:path': fileURLToPath(import.meta.resolve('path-browserify')),
        };
        pluginBuild.onResolve({ filter: /^node:/ }, args => {
          if (!map[args.path]) return { errors: [{ text: 'No browser shim for ' + args.path }] };
          return { path: map[args.path] };
        });
      },
    }],
    logLevel: quiet ? 'silent' : 'info',
  });

  const sqlDist = path.join(packaging, 'node_modules', 'sql.js', 'dist');
  fs.copyFileSync(path.join(sqlDist, 'sql-wasm.js'), path.join(www, 'sql-wasm.js'));
  fs.copyFileSync(path.join(sqlDist, 'sql-wasm.wasm'), path.join(www, 'sql-wasm.wasm'));

  const built = spawnSync(process.execPath, [path.join(appRoot, 'src', 'build.mjs')], {
    cwd: path.join(appRoot, 'src'), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (built.status !== 0) throw new Error('Frontend build failed: ' + built.stderr);
  let html = built.stdout;
  const marker = html.indexOf('window.TIME_SPACE_REFERENCE');
  const scriptStart = marker >= 0 ? html.lastIndexOf('<script>', marker) : -1;
  if (scriptStart < 0) throw new Error('Cannot locate the inline app scripts in the built HTML');
  html = html.slice(0, scriptStart) + '<script src="sql-wasm.js"></script>\n  <script src="runtime.js"></script>\n  ' + html.slice(scriptStart);
  fs.writeFileSync(path.join(www, 'index.html'), html, 'utf8');
  if (!quiet) console.log(`Android runtime bundle written to ${www}`);
  return { www };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildRuntime();
}
