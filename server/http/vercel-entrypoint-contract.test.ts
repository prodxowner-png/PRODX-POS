import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const apiEntry = await readFile(new URL('../../api/index.ts', import.meta.url), 'utf8');
const productionEntry = await readFile(new URL('../entrypoint.ts', import.meta.url), 'utf8');
const bundleDeclaration = await readFile(new URL('../../server-bundle.d.ts', import.meta.url), 'utf8');

test('Vercel API entrypoint imports runtime helpers from the bundled server artifact', () => {
  assert.match(
    apiEntry,
    /import \{ createProductionApp, createRetryableInitialization \} from ['"]\.\.\/server-bundle\.js['"]/,
  );
  assert.doesNotMatch(apiEntry, /from ['"]\.\.\/server\/.*\.ts['"]/);
  assert.match(
    productionEntry,
    /export \{ createRetryableInitialization \} from ['"]\.\/http\/retryable-initialization\.ts['"]/,
  );
  assert.match(bundleDeclaration, /export declare const createRetryableInitialization:/);
});

test('Vercel API entrypoint retrieves runtime OIDC using the supported helper', () => {
  assert.match(apiEntry, /import \{ getVercelOidcToken \} from ['"]@vercel\/oidc['"]/);
  assert.match(apiEntry, /vercelOidcToken:\s*await getVercelOidcToken\(\)/);
  assert.doesNotMatch(apiEntry, /x-vercel-oidc-token/i);
  assert.doesNotMatch(apiEntry, /process\.env\.VERCEL_OIDC_TOKEN/);
});

test('Vercel API entrypoint separates liveness from startup and tags OIDC failures via bundled helpers', () => {
  assert.match(apiEntry, /createVercelApiHandler/);
  assert.match(apiEntry, /tagStartupError\(error,\s*['"]oidc_token['"],\s*['"]OIDC_TOKEN_FETCH_FAILED['"]\)/);
  assert.match(
    productionEntry,
    /export \{ createVercelApiHandler, tagStartupError \} from ['"]\.\/http\/vercel-handler\.ts['"]/,
  );
  assert.match(bundleDeclaration, /export declare const createVercelApiHandler:/);
  assert.match(bundleDeclaration, /export declare const tagStartupError:/);
});
