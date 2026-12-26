import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { logger as defaultLogger, safeErrorDiagnostic, type StructuredLogger } from '../observability/logger.ts';

export type VercelApiHandlerDependencies = {
  initializeApp: () => Promise<{ app: Express }>;
  logger?: StructuredLogger;
};

type TaggedStartupError = Error & {
  stage: string;
  code: string;
  syscall?: string;
  port?: number;
};

const extractRequestId = (request: IncomingMessage): string => {
  const rawRequestId = request.headers['x-request-id'];
  if (typeof rawRequestId === 'string') {
    const trimmed = rawRequestId.trim();
    if (trimmed.length > 0 && trimmed.length <= 128) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
};

const extractPathname = (url: string | undefined): string => {
  if (!url) return '/';
  const queryIndex = url.indexOf('?');
  return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
};

/**
 * Wraps an untagged startup failure in a sanitized error carrying allowlisted diagnostic
 * metadata (stage + code) without copying raw provider messages or secret material.
 */
export const tagStartupError = (
  error: unknown,
  stage: string,
  fallbackCode: string,
): TaggedStartupError => {
  const diagnostic = safeErrorDiagnostic(error);
  const tagged = new Error(`Server startup failed at stage ${stage}.`) as TaggedStartupError;
  tagged.stage = typeof diagnostic.stage === 'string' ? diagnostic.stage : stage;
  tagged.code = typeof diagnostic.code === 'string' ? diagnostic.code : fallbackCode;
  if (typeof diagnostic.syscall === 'string') tagged.syscall = diagnostic.syscall;
  if (typeof diagnostic.port === 'number') tagged.port = diagnostic.port;
  return tagged;
};

/**
 * Separates process liveness (/api/v1/healthz) from dependency-backed readiness (/api/v1/readyz)
 * and application routes so liveness answers whether the serverless runtime is alive while
 * readiness and all business routes remain strictly fail-closed when OIDC, broker, TLS, or
 * PostgreSQL initialization fails.
 */
export const createVercelApiHandler = (dependencies: VercelApiHandlerDependencies) => {
  const log = dependencies.logger ?? defaultLogger;

  return async function vercelApiHandler(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const pathname = extractPathname(request.url);
    const method = (request.method ?? 'GET').toUpperCase();

    if ((method === 'GET' || method === 'HEAD') && pathname === '/api/v1/healthz') {
      const requestId = extractRequestId(request);
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.setHeader('cache-control', 'no-store');
      response.setHeader('x-request-id', requestId);
      if (method === 'HEAD') {
        response.end();
      } else {
        response.end(JSON.stringify({ status: 'ok' }));
      }
      return;
    }

    try {
      const { app } = await dependencies.initializeApp();
      app(request as never, response as never);
    } catch (error: unknown) {
      const requestId = extractRequestId(request);
      log.error('serverless.startup_failed', {
        requestId,
        method,
        path: pathname,
        status: 503,
        ...safeErrorDiagnostic(error),
      });
      response.statusCode = 503;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.setHeader('cache-control', 'no-store');
      response.setHeader('x-request-id', requestId);
      response.end(JSON.stringify({
        error: {
          code: 'NOT_READY',
          message: 'The service is not ready.',
          requestId,
        },
      }));
    }
  };
};
