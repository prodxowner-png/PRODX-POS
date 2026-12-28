import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')) as {
  buildCommand?: string;
  installCommand?: string;
  outputDirectory?: string;
};
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  scripts?: { build?: string; typecheck?: string };
};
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

test('Vercel installCommand resolves globally installed npm@11.21.2 and enforces strict-allow-scripts across build and native-check sandboxes', () => {
  const install = vercel.installCommand ?? '';
  assert.match(install, /npm install --global npm@11\.21\.2/);
  assert.match(install, /export PATH="\$\(npm prefix -g\)\/bin:\$PATH" && hash -r/);
  assert.match(install, /test "\$\(npm --version\)" = "11\.21\.2"/);
  assert.match(install, /test "\$\(npm config get strict-allow-scripts\)" = "true"/);
  assert.match(install, /npm ci --include=dev --no-fund --no-audit/);
  assert.equal(pkg.scripts?.typecheck, 'tsc --noEmit && tsc -p tsconfig.server.json');
});
