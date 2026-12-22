import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')) as { buildCommand?: string; outputDirectory?: string };
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: { build?: string } };
const apiEntrypoint = fs.readFileSync(path.join(root, 'api/index.ts'), 'utf8');

test('Vercel build emits the server bundle required by the API entrypoint via esbuild without bun NODE_ENV folding', () => {
  assert.match(apiEntrypoint, /from ['"]\.\.\/server-bundle\.js['"]/);
  assert.equal(vercel.buildCommand, 'npm run build');
  assert.doesNotMatch(vercel.buildCommand ?? '', /\bbun\s+build\b/);
  assert.match(
    pkg.scripts?.build ?? '',
    /esbuild server\/entrypoint\.ts --bundle --platform=node --format=esm --outfile=server-bundle\.js --packages=external/,
  );
  assert.equal(vercel.outputDirectory, 'dist');
  assert.equal(
    fs.existsSync(path.join(root, 'server/entrypoint.js')),
    false,
    'stale generated server/entrypoint.js artifact must not be tracked in the repository',
  );
});
