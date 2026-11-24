// Usage: node infra/scripts/build-lambda.mjs <entry.js> <outName>
// Bundles one handler with esbuild into dist/<outName>/index.js and zips it to dist/<outName>.zip.
import { build } from 'esbuild';
import AdmZip from 'adm-zip';
import { mkdirSync } from 'node:fs';

const [entry, name] = process.argv.slice(2);
if (!entry || !name) {
  console.error('usage: build-lambda.mjs <entry> <name>');
  process.exit(2);
}
const outDir = `dist/${name}`;
mkdirSync(outDir, { recursive: true });
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: `${outDir}/index.js`,
  sourcemap: false,
  minify: false,
});
const zip = new AdmZip();
zip.addLocalFile(`${outDir}/index.js`);
zip.writeZip(`dist/${name}.zip`);
console.log(`built dist/${name}.zip`);
