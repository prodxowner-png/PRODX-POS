import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
const npmLock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const bunLock = readFileSync('bun.lock', 'utf8');

function collectOverrides(overrides, parent = null, result = []) {
  for (const [name, value] of Object.entries(overrides ?? {})) {
    if (typeof value === 'string') {
      const bunLockKey = parent ? `${parent}/${name}` : name;
      const npmPath = parent
        ? `node_modules/${parent}/node_modules/${name}`
        : `node_modules/${name}`;
      result.push({ bunLockKey, npmPath, packageName: name, version: value });
      continue;
    }

    assert.ok(value && typeof value === 'object' && !Array.isArray(value),
      `Unsupported override shape for ${parent ? `${parent}/` : ''}${name}.`);
    collectOverrides(value, parent ? `${parent}/${name}` : name, result);
  }
  return result;
}

const overrides = collectOverrides(packageJson.overrides);
assert.ok(overrides.length > 0, 'package.json must define at least one dependency override.');

for (const override of overrides) {
  assert.equal(
    npmLock.packages[override.npmPath]?.version,
    override.version,
    `package-lock.json does not resolve ${override.bunLockKey} to ${override.version}.`,
  );

  const expectedBunEntry = `"${override.bunLockKey}": ["${override.packageName}@${override.version}",`;
  assert.ok(
    bunLock.includes(expectedBunEntry),
    `bun.lock does not resolve ${override.bunLockKey} to ${override.version}.`,
  );
}

console.log(`Dependency override parity verified for ${overrides.length} overrides across package.json, package-lock.json, and bun.lock.`);
