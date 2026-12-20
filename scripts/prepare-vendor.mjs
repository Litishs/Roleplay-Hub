import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { copyWithoutSourceMap } from './lib/strip-source-map.mjs';

const root = process.cwd();
const target = path.join(root, 'assets', 'vendor');
// Start from a clean output directory: this script owns assets/vendor and
// regenerates it wholesale. Without the wipe, files left behind by removed
// features (components.js, localforage.min.js — ~70KB of dead weight) survive
// every rebuild and keep shipping into dist/ and local APKs.
await rm(target, { recursive: true, force: true });
await mkdir(path.join(target, 'fonts'), { recursive: true });

const files = [
  // vue.global.prod.js is not loaded by the main page (the Vite bundle ships
  // its own Vue) but character/index.html still needs the UMD global.
  ['node_modules/vue/dist/vue.global.prod.js', 'vue.global.prod.js'],
  // marked and DOMPurify are bundled by Vite for the main page since arch
  // slimming D1; the standalone pages have no bundler and still read the UMD
  // copies (marked in character/ and novel/, DOMPurify in character/ only).
  ['node_modules/marked/lib/marked.umd.js', 'marked.umd.js'],
  ['node_modules/dompurify/dist/purify.min.js', 'purify.min.js'],
  // jquery is injected at runtime into executable HTML frames (utils.mjs).
  ['node_modules/jquery/dist/jquery.min.js', 'jquery.min.js'],
  ['node_modules/@fontsource-variable/lora/files/lora-latin-wght-normal.woff2', 'fonts/lora-latin-wght-normal.woff2'],
  ['node_modules/@fontsource-variable/lora/files/lora-latin-wght-italic.woff2', 'fonts/lora-latin-wght-italic.woff2']
];

for (const [source, destination] of files) {
  await copyWithoutSourceMap(path.join(root, source), path.join(target, destination));
}
