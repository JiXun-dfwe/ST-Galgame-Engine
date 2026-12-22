import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYNCED_FILES = [
    'directive-registry.js',
    'constants.js',
    'condition-eval.js',
    'script-parser.js',
];

describe('docs/assets/engine sync', () => {
    for (const name of SYNCED_FILES) {
        it(`keeps docs/assets/engine/${name} in sync with core/${name}`, () => {
            const src = fs.readFileSync(path.join(root, 'core', name));
            const dst = fs.readFileSync(path.join(root, 'docs', 'assets', 'engine', name));
            assert.equal(
                Buffer.compare(src, dst),
                0,
                `docs/assets/engine/${name} is out of sync with core/${name}; run "node scripts/sync-docs.mjs"`,
            );
        });
    }
});
