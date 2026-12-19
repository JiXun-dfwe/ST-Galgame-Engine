#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'assets', 'engine');
fs.mkdirSync(outDir, { recursive: true });

const files = [
    'directive-registry.js',
    'constants.js',
    'condition-eval.js',
    'script-parser.js',
];

for (const name of files) {
    const src = path.join(root, 'core', name);
    const dst = path.join(outDir, name);
    fs.copyFileSync(src, dst);
}

console.log(`[sync-docs] Synced ${files.length} core modules -> docs/assets/engine/`);
