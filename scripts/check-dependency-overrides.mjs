import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function collectOverrides(overrides, parentBunKey = null, parentNpmPath = null, result = []) {
  for (const [name, value] of Object.entries(overrides ?? {})) {
    const bunLockKey = parentBunKey ? `${parentBunKey}/${name}` : name;
    const npmPath = parentNpmPath
      ? `${parentNpmPath}/node_modules/${name}`
      : `node_modules/${name}`;

    if (typeof value === 'string') {
      result.push({ bunLockKey, npmPath, packageName: name, version: value });
      continue;
    }

    assert.ok(value && typeof value === 'object' && !Array.isArray(value),
      `Unsupported override shape for ${bunLockKey}.`);
    collectOverrides(value, bunLockKey, npmPath, result);
  }
  return result;
}

const nestedOverrideRegression = collectOverrides({
  outer: { middle: { leaf: '1.2.3' } },
});
assert.deepEqual(nestedOverrideRegression, [{
  bunLockKey: 'outer/middle/leaf',
  npmPath: 'node_modules/outer/node_modules/middle/node_modules/leaf',
  packageName: 'leaf',
  version: '1.2.3',
}], 'Nested dependency overrides must resolve each npm node_modules boundary.');

function assertManifestLockParity(label, packageJson, npmLock) {
  const lockedRoot = npmLock.packages?.[''];
  assert.ok(lockedRoot, `${label} package-lock.json is missing root package metadata.`);
  assert.deepEqual(
    lockedRoot.dependencies ?? {},
    packageJson.dependencies ?? {},
    `${label} package-lock.json dependencies do not match package.json.`,
  );
  assert.deepEqual(
    lockedRoot.devDependencies ?? {},
    packageJson.devDependencies ?? {},
    `${label} package-lock.json devDependencies do not match package.json.`,
  );
}

function assertOverrideParity(label, packageJson, npmLock, bunLock = null) {
  const overrides = collectOverrides(packageJson.overrides);
  assert.ok(overrides.length > 0, `${label} package.json must define at least one dependency override.`);

  for (const override of overrides) {
    assert.equal(
      npmLock.packages?.[override.npmPath]?.version,
      override.version,
      `${label} package-lock.json does not resolve ${override.bunLockKey} to ${override.version}.`,
    );

    if (bunLock !== null) {
      const expectedBunEntry = `"${override.bunLockKey}": ["${override.packageName}@${override.version}",`;
      assert.ok(
        bunLock.includes(expectedBunEntry),
        `bun.lock does not resolve ${override.bunLockKey} to ${override.version}.`,
      );
    }
  }

  return overrides.length;
}

const rootPackage = JSON.parse(readFileSync('package.json', 'utf8'));
const rootNpmLock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const rootBunLock = readFileSync('bun.lock', 'utf8');
const edgePackage = JSON.parse(readFileSync('prodx-pos-edge-sync/package.json', 'utf8'));
const edgeNpmLock = JSON.parse(readFileSync('prodx-pos-edge-sync/package-lock.json', 'utf8'));

assertManifestLockParity('Root', rootPackage, rootNpmLock);
assertManifestLockParity('Edge', edgePackage, edgeNpmLock);

const rootOverrideCount = assertOverrideParity('Root', rootPackage, rootNpmLock, rootBunLock);
const edgeOverrideCount = assertOverrideParity('Edge', edgePackage, edgeNpmLock);

console.log(
  `Dependency parity verified: root ${rootOverrideCount} overrides (npm + Bun), ` +
  `Edge ${edgeOverrideCount} overrides (npm), and both package-lock manifests match package.json.`,
);
