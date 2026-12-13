import { existsSync } from 'node:fs';
import { Pool, type PoolConfig, type QueryResultRow } from 'pg';
import type { SqlExecutor } from '../auth/postgres-repository.ts';

const LOCAL_POSTGRES_SOCKET = '/tmp/pgrun/.s.PGSQL.5432';
const LOCAL_FALLBACK_DATABASE_URL = 'postgresql://postgres@127.0.0.1:5432/prodx_pos';

const isProductionRuntime = (): boolean =>
  process.env.NODE_ENV === 'production' ||
  (process.env.VERCEL === '1' && process.env.VERCEL_ENV === 'production');

const shouldResolveProductionDatabaseUrl = (): boolean =>
  process.env.VERCEL === '1' && (
    process.env.VERCEL_ENV === 'production' ||
    (process.env.VERCEL_ENV === undefined && process.env.NODE_ENV === 'production')
  );

export const resolveConfiguredDatabaseUrl = (
  rawUrl: string | undefined = process.env.DATABASE_URL,
): string | undefined => {
  const trimmed = rawUrl?.trim();
  if (!trimmed || trimmed === 'postgresql://...' || trimmed === 'postgres://...') {
    if (process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'production') {
      return LOCAL_FALLBACK_DATABASE_URL;
    }
    return undefined;
  }
  return trimmed;
};

export type ProductionDatabaseTarget = 'supabase_session_pooler' | 'other' | 'invalid';

export const classifyProductionDatabaseTarget = (databaseUrl?: string): ProductionDatabaseTarget => {
  if (!databaseUrl) return 'invalid';
  try {
    const parsed = new URL(databaseUrl);
    const username = decodeURIComponent(parsed.username);
    if (
      parsed.hostname === 'aws-0-ap-southeast-1.pooler.supabase.com' &&
      parsed.port === '5432' &&
      parsed.pathname === '/postgres' &&
      username === 'prodx_app.wcyqyiewbzpmrekoljfw' &&
      parsed.searchParams.get('sslmode') !== 'disable'
    ) return 'supabase_session_pooler';
    return 'other';
  } catch {
    return 'invalid';
  }
};

/**
 * Node-postgres lets connection-string SSL options override the explicit SSL object.
 * Remove those query parameters only after the broker URL has passed the approved-target
 * check, then configure TLS with the separately supplied trusted root CA.
 */
export const normalizeApprovedPoolerConnectionString = (databaseUrl: string): string => {
  const parsed = new URL(databaseUrl);
  for (const key of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
    parsed.searchParams.delete(key);
  }
  return parsed.toString();
};

export type DatabaseInitializationStage =
  | 'oidc_token'
  | 'broker_config'
  | 'broker_fetch'
  | 'broker_http'
  | 'broker_response'
  | 'broker_target'
  | 'tls_config';

type DatabaseInitializationError = Error & {
  stage: DatabaseInitializationStage;
  code: string;
  syscall?: 'getaddrinfo' | 'connect' | 'read' | 'write';
  port?: number;
};

const createDatabaseInitializationError = (
  message: string,
  details: {
    stage: DatabaseInitializationStage;
    code: string;
    syscall?: 'getaddrinfo' | 'connect' | 'read' | 'write';
    port?: number;
  },
): DatabaseInitializationError => {
  const error = new Error(message) as DatabaseInitializationError;
  error.stage = details.stage;
  error.code = details.code;
  if (details.syscall) error.syscall = details.syscall;
  if (details.port !== undefined) error.port = details.port;
  return error;
};

const extractSafeNetworkDetails = (
  error: unknown,
): { code?: string; syscall?: 'getaddrinfo' | 'connect' | 'read' | 'write'; port?: number } => {
  const outer = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const cause = outer.cause && typeof outer.cause === 'object' ? outer.cause as Record<string, unknown> : {};
  const rawCode = typeof cause.code === 'string' ? cause.code : typeof outer.code === 'string' ? outer.code : undefined;
  const rawSyscall = cause.syscall ?? outer.syscall;
  const rawPort = cause.port ?? outer.port;

  const result: { code?: string; syscall?: 'getaddrinfo' | 'connect' | 'read' | 'write'; port?: number } = {};
  if (rawCode && /^[A-Z0-9_]{1,40}$/.test(rawCode)) {
    result.code = rawCode;
  }
  if (rawSyscall === 'getaddrinfo' || rawSyscall === 'connect' || rawSyscall === 'read' || rawSyscall === 'write') {
    result.syscall = rawSyscall;
  }
  if (typeof rawPort === 'number' && Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535) {
    result.port = rawPort;
  }
  return result;
};

const DEFAULT_DB_BROKER_TIMEOUT_MS = 5_000;

const resolvePositiveTimeoutEnvMs = (rawValue: string | undefined, fallbackMs: number): number => {
  if (rawValue === undefined || rawValue.trim() === '') return fallbackMs;
  const parsed = Number.parseInt(rawValue, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallbackMs;
};

export const resolveProductionDatabaseUrl = async (
  vercelOidcToken?: string,
): Promise<string | undefined> => {
  if (!shouldResolveProductionDatabaseUrl()) {
    return resolveConfiguredDatabaseUrl(process.env.DATABASE_URL);
  }

  const oidcToken = vercelOidcToken ?? process.env.VERCEL_OIDC_TOKEN;
  if (!oidcToken) {
    throw createDatabaseInitializationError(
      'Vercel OIDC token is required to resolve the production PostgreSQL connection.',
      { stage: 'oidc_token', code: 'OIDC_TOKEN_MISSING' },
    );
  }

  // Require an explicitly approved endpoint; never silently target a retired project.
  const brokerUrl = process.env.PRODX_DB_BROKER_URL?.trim();
  if (!brokerUrl) {
    throw createDatabaseInitializationError(
      'PRODX_DB_BROKER_URL is required to resolve the production PostgreSQL connection.',
      { stage: 'broker_config', code: 'BROKER_URL_MISSING' },
    );
  }
  let parsedBrokerUrl: URL;
  try {
    parsedBrokerUrl = new URL(brokerUrl);
  } catch {
    throw createDatabaseInitializationError(
      'PRODX_DB_BROKER_URL must be a valid HTTPS URL.',
      { stage: 'broker_config', code: 'BROKER_URL_INVALID' },
    );
  }
  if (parsedBrokerUrl.protocol !== 'https:') {
    throw createDatabaseInitializationError(
      'PRODX_DB_BROKER_URL must be a valid HTTPS URL.',
      { stage: 'broker_config', code: 'BROKER_URL_INVALID' },
    );
  }

  const timeoutMs = resolvePositiveTimeoutEnvMs(
    process.env.PRODX_DB_BROKER_TIMEOUT_MS,
    DEFAULT_DB_BROKER_TIMEOUT_MS,
  );
  let response: Response;
  try {
    response = await fetch(brokerUrl, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${oidcToken}`,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error: unknown) {
    const errorName = error && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
    if (errorName === 'TimeoutError' || errorName === 'AbortError') {
      throw createDatabaseInitializationError(
        'Production database broker request timed out.',
        { stage: 'broker_fetch', code: 'BROKER_FETCH_TIMEOUT' },
      );
    }
    const network = extractSafeNetworkDetails(error);
    throw createDatabaseInitializationError(
      'Production database broker request failed.',
      {
        stage: 'broker_fetch',
        code: network.code ?? 'BROKER_FETCH_FAILED',
        syscall: network.syscall,
        port: network.port,
      },
    );
  }

  if (!response.ok) {
    throw createDatabaseInitializationError(
      `Production database broker rejected the request with HTTP ${response.status}.`,
      { stage: 'broker_http', code: `BROKER_HTTP_${response.status}` },
    );
  }

  let payload: { databaseUrl?: unknown };
  try {
    payload = await response.json() as { databaseUrl?: unknown };
  } catch {
    throw createDatabaseInitializationError(
      'Production database broker returned an invalid JSON payload.',
      { stage: 'broker_response', code: 'BROKER_RESPONSE_INVALID' },
    );
  }

  if (!payload || typeof payload !== 'object' || typeof payload.databaseUrl !== 'string' || payload.databaseUrl.length === 0) {
    throw createDatabaseInitializationError(
      'Production database broker returned no database URL.',
      { stage: 'broker_response', code: 'BROKER_DATABASE_URL_MISSING' },
    );
  }
  if (classifyProductionDatabaseTarget(payload.databaseUrl) !== 'supabase_session_pooler') {
    throw createDatabaseInitializationError(
      'Production database broker returned an unapproved database target.',
      { stage: 'broker_target', code: 'BROKER_TARGET_UNAPPROVED' },
    );
  }

  return payload.databaseUrl;
};

const DEFAULT_PG_CONNECTION_TIMEOUT_MS = 10_000;
const DEFAULT_PG_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_PG_STATEMENT_TIMEOUT_MS = 30_000;

const resolveTimeoutEnvMs = (rawValue: string | undefined, fallbackMs: number): number => {
  if (rawValue === undefined || rawValue.trim() === '') return fallbackMs;
  const parsed = Number.parseInt(rawValue, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallbackMs;
};

export const createPostgresPool = (config: PoolConfig = {}): Pool => {
  const connectionString = resolveConfiguredDatabaseUrl(config.connectionString ?? process.env.DATABASE_URL);
  if (!connectionString) {
    console.warn('DATABASE_URL is missing or unconfigured. PostgreSQL pool created in mock/degraded mode.');
    // Return a dummy pool that fails safely on query
    return {
      query: () => Promise.reject(new Error('PostgreSQL is not configured (DATABASE_URL is missing).')),
      on: () => {},
      end: () => Promise.resolve(),
      connect: () => Promise.reject(new Error('PostgreSQL is not configured.')),
    } as unknown as Pool;
  }

  return new Pool({
    ...config,
    connectionString,
    max: config.max ?? (process.env.VERCEL ? 1 : 10),
    connectionTimeoutMillis: config.connectionTimeoutMillis ??
      resolveTimeoutEnvMs(process.env.PG_CONNECTION_TIMEOUT_MS, DEFAULT_PG_CONNECTION_TIMEOUT_MS),
    idleTimeoutMillis: config.idleTimeoutMillis ??
      resolveTimeoutEnvMs(process.env.PG_IDLE_TIMEOUT_MS, DEFAULT_PG_IDLE_TIMEOUT_MS),
    statement_timeout: config.statement_timeout ??
      resolveTimeoutEnvMs(process.env.PG_STATEMENT_TIMEOUT_MS, DEFAULT_PG_STATEMENT_TIMEOUT_MS),
    ssl: config.ssl ?? (isProductionRuntime() ? { rejectUnauthorized: true } : undefined),
  });
};

export const createProductionPostgresPool = async (
  config: PoolConfig = {},
  vercelOidcToken?: string,
): Promise<Pool> => {
  // Production must always resolve the approved database through the authenticated broker.
  // Caller-supplied PoolConfig.connectionString must never bypass this trust boundary.
  const isVercelProduction = shouldResolveProductionDatabaseUrl();
  const resolvedUrl = isVercelProduction
    ? await resolveProductionDatabaseUrl(vercelOidcToken)
    : config.connectionString ?? await resolveProductionDatabaseUrl(vercelOidcToken);

  let connectionString = resolvedUrl;
  let ssl = config.ssl;

  if (isVercelProduction) {
    if (classifyProductionDatabaseTarget(resolvedUrl) !== 'supabase_session_pooler') {
      throw createDatabaseInitializationError(
        'Production database broker returned an unapproved database target.',
        { stage: 'broker_target', code: 'BROKER_TARGET_UNAPPROVED' },
      );
    }

    const ca = process.env.SUPABASE_DB_CA_CERT?.trim();
    if (!ca || !ca.includes('-----BEGIN CERTIFICATE-----') || !ca.includes('-----END CERTIFICATE-----')) {
      throw createDatabaseInitializationError(
        'SUPABASE_DB_CA_CERT must contain the trusted Supabase PostgreSQL root CA certificate.',
        { stage: 'tls_config', code: 'TLS_CA_MISSING' },
      );
    }

    // Explicit CA + strict hostname/chain validation. Never fall back to rejectUnauthorized:false.
    // Strip URL SSL parameters because pg-connection-string otherwise overrides this SSL object.
    connectionString = normalizeApprovedPoolerConnectionString(resolvedUrl!);
    ssl = { ca, rejectUnauthorized: true };
    console.info('PRODX production database target selected', {
      target: 'supabase_session_pooler',
      tls: 'verified_root_ca',
    });
  }

  return createPostgresPool({ ...config, connectionString, ssl });
};

export const asSqlExecutor = (pool: Pick<Pool, 'query'>): SqlExecutor => ({
  async query<T extends Record<string, unknown>>(sql: string, parameters: readonly unknown[] = []) {
    const result = await pool.query<T & QueryResultRow>(sql, [...parameters]);
    return result.rows;
  },
});
