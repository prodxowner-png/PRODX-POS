import { getVercelOidcToken } from '@vercel/oidc';
import { createProductionApp, createRetryableInitialization } from '../server-bundle.js';
import { createVercelApiHandler, logger, tagStartupError } from '../server-bundle.js';

// Use Vercel's supported helper so the runtime request-context token is retrieved safely and
// refreshed according to the platform lifecycle. Never read or cache the raw OIDC token directly.
const initializeProductionApp = createRetryableInitialization(async () => {
  let oidcResolved = false;
  try {
    const options = {
      vercelOidcToken: await getVercelOidcToken(),
    };
    oidcResolved = true;
    return await createProductionApp(options);
  } catch (error: unknown) {
    if (!oidcResolved) {
      throw tagStartupError(error, 'oidc_token', 'OIDC_TOKEN_FETCH_FAILED');
    }
    throw error;
  }
});

export default createVercelApiHandler({
  initializeApp: initializeProductionApp,
  logger,
});
