import type { Pool } from 'pg';

type SafeReadinessError = Error & {
  code?: string;
  syscall?: string;
  stage: 'database_query';
};

type ReadinessRow = {
  ok: number;
  schema_ready: boolean;
};

const PRODUCTION_SCHEMA_CONTRACT_SQL = `
SELECT
  1 AS ok,
  (
    to_regclass('public.prodx_discount_policies') IS NOT NULL
    AND to_regclass('public.prodx_webauthn_credentials') IS NOT NULL
    AND to_regclass('public.prodx_webauthn_challenges') IS NOT NULL
    AND to_regclass('public.prodx_payment_webhook_events') IS NOT NULL
    AND to_regclass('public.prodx_payment_webhook_integrity_events') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM pg_attribute
       WHERE attrelid = to_regclass('public.prodx_orders')
         AND attname = 'idempotency_payload_hash'
         AND NOT attisdropped
    )
    AND EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = to_regclass('public.prodx_payments')
         AND conname = 'prodx_payments_status_valid'
         AND pg_get_constraintdef(oid) ILIKE '%authorized%'
         AND pg_get_constraintdef(oid) ILIKE '%settled%'
         AND pg_get_constraintdef(oid) ILIKE '%voided%'
    )
    AND to_regprocedure('public.prodx_validate_order_financial_invariants()') IS NOT NULL
    AND to_regprocedure('public.prodx_enforce_refund_item_allocation()') IS NOT NULL
    AND (
      SELECT count(DISTINCT permission_key) = 11
        FROM public.prodx_permissions
       WHERE permission_key IN (
         'branch.manage', 'customer.read', 'customer.write', 'org.manage', 'org.read',
         'pos.discount', 'pos.price_override', 'report.read', 'settings.manage',
         'terminal.manage', 'pos.discount.approve'
       )
    )
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_permissions'), 'SELECT')
    AND to_regprocedure('public.prodx_record_supervisor_authorization_event(uuid,uuid,uuid,uuid,text,jsonb)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_record_supervisor_authorization_event(uuid,uuid,uuid,uuid,text,jsonb)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_supervisor_find_credential(uuid,uuid,text)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_supervisor_find_credential(uuid,uuid,text)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_supervisor_record_failed_attempt(uuid,uuid,uuid)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_supervisor_record_failed_attempt(uuid,uuid,uuid)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_supervisor_reset_failed_attempts(uuid,uuid,uuid,text)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_supervisor_reset_failed_attempts(uuid,uuid,uuid,text)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_auth_find_supervisor_by_supabase_subject(uuid,uuid,uuid)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_auth_find_supervisor_by_supabase_subject(uuid,uuid,uuid)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_record_security_audit_event(uuid,uuid,uuid,text,jsonb)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_record_security_audit_event(uuid,uuid,uuid,text,jsonb)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_seed_discount_policy_for_store()') IS NOT NULL
    AND NOT has_function_privilege('prodx_app', to_regprocedure('public.prodx_seed_discount_policy_for_store()'), 'EXECUTE')
    AND to_regprocedure('public.prodx_auth_find_supervisor_credential(uuid,uuid,text)') IS NOT NULL
    AND NOT has_function_privilege('prodx_app', to_regprocedure('public.prodx_auth_find_supervisor_credential(uuid,uuid,text)'), 'EXECUTE')
    AND to_regprocedure('public.prodx_reject_security_audit_event_mutation()') IS NOT NULL
    AND NOT has_function_privilege('prodx_app', to_regprocedure('public.prodx_reject_security_audit_event_mutation()'), 'EXECUTE')
    AND to_regprocedure('public.prodx_auth_renew_supabase_session(uuid,text,uuid,timestamptz)') IS NOT NULL
    AND has_function_privilege('prodx_app', to_regprocedure('public.prodx_auth_renew_supabase_session(uuid,text,uuid,timestamptz)'), 'EXECUTE')
    AND (
      SELECT count(DISTINCT p.proname) = 13
         AND COALESCE(bool_and(has_function_privilege('prodx_app', p.oid, 'EXECUTE')), false)
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname LIKE 'prodx_webauthn_%'
    )
    AND (
      SELECT count(DISTINCT p.proname) = 3
         AND COALESCE(bool_and(has_function_privilege('prodx_app', p.oid, 'EXECUTE')), false)
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN (
           'prodx_payment_webhook_record_event',
           'prodx_payment_webhook_resolve_target',
           'prodx_payment_webhook_update_status'
         )
    )
    AND to_regprocedure('prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)') IS NOT NULL
    AND has_function_privilege(
      'prodx_app',
      to_regprocedure('prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)'),
      'EXECUTE'
    )
    AND EXISTS (
      SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_roles r ON r.oid = p.proowner
       WHERE n.nspname = 'prodx_webhook_internal'
         AND p.proname = 'prodx_payment_webhook_record_event_v2'
         AND p.prosecdef
         AND r.rolname = 'prodx_webhook_integrity_writer'
    )
    AND has_schema_privilege('prodx_app', 'prodx_webhook_internal', 'USAGE')
    AND NOT has_schema_privilege('prodx_app', 'prodx_webhook_internal', 'CREATE')
    AND CASE WHEN EXISTS (
      SELECT 1 FROM pg_roles r
       WHERE r.rolname = 'prodx_webhook_integrity_writer'
         AND NOT r.rolsuper
         AND NOT r.rolcreatedb
         AND NOT r.rolcreaterole
         AND NOT r.rolcanlogin
         AND NOT r.rolinherit
         AND NOT r.rolreplication
         AND NOT r.rolbypassrls
    ) THEN (
      NOT EXISTS (
        SELECT 1
          FROM pg_auth_members m
          JOIN pg_roles r ON r.rolname = 'prodx_webhook_integrity_writer'
         WHERE m.roleid = r.oid OR m.member = r.oid
      )
      AND has_schema_privilege('prodx_webhook_integrity_writer', 'prodx_webhook_internal', 'USAGE')
      AND NOT has_schema_privilege('prodx_webhook_integrity_writer', 'prodx_webhook_internal', 'CREATE')
      AND has_schema_privilege('prodx_webhook_integrity_writer', 'public', 'USAGE')
      AND NOT has_schema_privilege('prodx_webhook_integrity_writer', 'public', 'CREATE')
    ) ELSE false END
    AND EXISTS (
      SELECT 1
        FROM pg_proc p
       WHERE p.oid = to_regprocedure('public.prodx_payment_webhook_record_event(text,text,text,text,text)')
         AND NOT p.prosecdef
    )
    AND (
      SELECT count(*) = 4
         AND COALESCE(bool_and(c.relrowsecurity AND c.relforcerowsecurity), false)
        FROM pg_class c
       WHERE c.oid IN (
         to_regclass('public.prodx_discount_policies'),
         to_regclass('public.prodx_payment_webhook_events'),
         to_regclass('public.prodx_payment_webhook_integrity_events'),
         to_regclass('public.prodx_supervisor_authorizations')
       )
    )
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_discount_policies'), 'SELECT')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_discount_policies'), 'UPDATE')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_supervisor_authorizations'), 'SELECT')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_supervisor_authorizations'), 'INSERT')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_supervisor_authorizations'), 'UPDATE')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_events'), 'SELECT')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_events'), 'INSERT')
    AND has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_events'), 'UPDATE')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'SELECT')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'INSERT')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'UPDATE')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'DELETE')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'TRUNCATE')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'REFERENCES')
    AND NOT has_table_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'TRIGGER')
    AND NOT has_any_column_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'SELECT')
    AND NOT has_any_column_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'INSERT')
    AND NOT has_any_column_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'UPDATE')
    AND NOT has_any_column_privilege('prodx_app', to_regclass('public.prodx_payment_webhook_integrity_events'), 'REFERENCES')
    AND NOT EXISTS (
      SELECT 1
        FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS api_roles(role_name)
        LEFT JOIN pg_roles api_role ON api_role.rolname = api_roles.role_name
       WHERE CASE WHEN api_role.oid IS NULL THEN false ELSE
         has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'SELECT')
         OR has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'INSERT')
         OR has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'UPDATE')
         OR has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'DELETE')
         OR has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'TRUNCATE')
         OR has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'REFERENCES')
         OR has_table_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'TRIGGER')
         OR has_any_column_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'SELECT')
         OR has_any_column_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'INSERT')
         OR has_any_column_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'UPDATE')
         OR has_any_column_privilege(api_roles.role_name, to_regclass('public.prodx_payment_webhook_integrity_events'), 'REFERENCES')
       END
    )
    AND CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prodx_webhook_integrity_writer') THEN (
      has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'SELECT')
      AND has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'INSERT')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'UPDATE')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'DELETE')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'TRUNCATE')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'REFERENCES')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'TRIGGER')
      AND NOT has_any_column_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'UPDATE')
      AND NOT has_any_column_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_events'), 'REFERENCES')
      AND has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'INSERT')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'SELECT')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'UPDATE')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'DELETE')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'TRUNCATE')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'REFERENCES')
      AND NOT has_table_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'TRIGGER')
      AND NOT has_any_column_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'SELECT')
      AND NOT has_any_column_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'UPDATE')
      AND NOT has_any_column_privilege('prodx_webhook_integrity_writer', to_regclass('public.prodx_payment_webhook_integrity_events'), 'REFERENCES')
    ) ELSE false END
    AND NOT EXISTS (
      SELECT 1
        FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS api_roles(role_name)
        LEFT JOIN pg_roles api_role ON api_role.rolname = api_roles.role_name
       WHERE CASE WHEN api_role.oid IS NULL THEN false ELSE
         has_function_privilege(api_roles.role_name, to_regprocedure('prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)'), 'EXECUTE')
         OR has_schema_privilege(api_roles.role_name, 'prodx_webhook_internal', 'USAGE')
       END
    )
    AND EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.tablename = 'prodx_payment_webhook_events'
         AND p.policyname = 'prodx_app_tenant_isolation'
         AND p.cmd = 'ALL'
         AND p.permissive = 'PERMISSIVE'
         AND 'prodx_app' = ANY(p.roles)
         AND p.qual ILIKE '%app.organization_id%'
         AND p.qual ILIKE '%app.store_id%'
         AND p.with_check ILIKE '%app.organization_id%'
         AND p.with_check ILIKE '%app.store_id%'
    )
    AND EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.tablename = 'prodx_payment_webhook_events'
         AND p.policyname = 'prodx_webhook_integrity_writer_select'
         AND p.cmd = 'SELECT'
         AND 'prodx_webhook_integrity_writer' = ANY(p.roles)
         AND p.qual ILIKE '%current_user%'
         AND p.qual ILIKE '%prodx_webhook_integrity_writer%'
    )
    AND EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.tablename = 'prodx_payment_webhook_events'
         AND p.policyname = 'prodx_webhook_integrity_writer_insert'
         AND p.cmd = 'INSERT'
         AND 'prodx_webhook_integrity_writer' = ANY(p.roles)
         AND p.with_check ILIKE '%current_user%'
         AND p.with_check ILIKE '%prodx_webhook_integrity_writer%'
    )
    AND EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.tablename = 'prodx_payment_webhook_integrity_events'
         AND p.policyname = 'prodx_app_tenant_isolation'
         AND p.cmd = 'ALL'
         AND p.permissive = 'PERMISSIVE'
         AND 'prodx_app' = ANY(p.roles)
         AND p.qual ILIKE '%app.organization_id%'
         AND p.qual ILIKE '%app.store_id%'
         AND p.with_check ILIKE '%app.organization_id%'
         AND p.with_check ILIKE '%app.store_id%'
    )
    AND EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.tablename = 'prodx_payment_webhook_integrity_events'
         AND p.policyname = 'prodx_payment_webhook_integrity_events_tenant_guard'
         AND p.cmd = 'ALL'
         AND p.permissive = 'RESTRICTIVE'
         AND 'prodx_app' = ANY(p.roles)
         AND p.qual ILIKE '%app.organization_id%'
         AND p.qual ILIKE '%app.store_id%'
         AND p.with_check ILIKE '%app.organization_id%'
         AND p.with_check ILIKE '%app.store_id%'
    )
    AND EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public'
         AND p.tablename = 'prodx_payment_webhook_integrity_events'
         AND p.policyname = 'prodx_payment_webhook_integrity_events_writer_insert'
         AND p.cmd = 'INSERT'
         AND 'prodx_webhook_integrity_writer' = ANY(p.roles)
         AND p.with_check ILIKE '%current_user%'
         AND p.with_check ILIKE '%prodx_webhook_integrity_writer%'
    )
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.prodx_payment_webhook_events')
         AND t.tgname = 'prodx_payment_webhook_events_no_delete_guard'
         AND t.tgenabled IN ('O', 'A')
         AND NOT t.tgisinternal
    )
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.prodx_payment_webhook_events')
         AND t.tgname = 'prodx_payment_webhook_events_update_guard'
         AND t.tgenabled IN ('O', 'A')
         AND NOT t.tgisinternal
    )
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.prodx_payment_webhook_integrity_events')
         AND t.tgname = 'prodx_payment_webhook_integrity_events_immutable_guard'
         AND t.tgenabled = 'A'
         AND NOT t.tgisinternal
    )
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.prodx_payment_webhook_integrity_events')
         AND t.tgname = 'prodx_payment_webhook_integrity_events_no_truncate_guard'
         AND t.tgenabled = 'A'
         AND NOT t.tgisinternal
    )
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.prodx_security_audit_events')
         AND t.tgname = 'prodx_security_audit_events_immutable_guard'
         AND t.tgenabled = 'A'
         AND NOT t.tgisinternal
    )
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.prodx_security_audit_events')
         AND t.tgname = 'prodx_security_audit_events_no_truncate_guard'
         AND t.tgenabled = 'A'
         AND NOT t.tgisinternal
    )
  ) AS schema_ready
`;

const toSafeReadinessError = (error: unknown): SafeReadinessError => {
  const candidate = error && typeof error === 'object'
    ? error as { code?: unknown; syscall?: unknown }
    : {};
  const failure = new Error('PostgreSQL readiness check failed.') as SafeReadinessError;
  failure.stage = 'database_query';

  if (typeof candidate.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(candidate.code)) {
    failure.code = candidate.code;
  }
  if (candidate.syscall === 'getaddrinfo' || candidate.syscall === 'connect' ||
      candidate.syscall === 'read' || candidate.syscall === 'write') {
    failure.syscall = candidate.syscall;
  }

  return failure;
};

/**
 * Checks connectivity and the critical schema/privilege contract used by deployed
 * routes. It reads PostgreSQL catalogs plus the public permission catalog only;
 * the restricted prodx_app role never reads the private migration ledger.
 */
export const assertPostgresReady = async (pool: Pick<Pool, 'query'>): Promise<void> => {
  try {
    const result = await pool.query<ReadinessRow>(PRODUCTION_SCHEMA_CONTRACT_SQL);
    if (result.rows[0]?.ok !== 1) {
      const error = new Error('PostgreSQL readiness probe returned an unexpected result.') as Error & { code: string };
      error.code = 'READINESS_PROBE_FAILED';
      throw error;
    }
    if (result.rows[0]?.schema_ready !== true) {
      const error = new Error('PostgreSQL schema contract is incomplete.') as Error & { code: string };
      error.code = 'SCHEMA_CONTRACT_MISMATCH';
      throw error;
    }
  } catch (error: unknown) {
    throw toSafeReadinessError(error);
  }
};
