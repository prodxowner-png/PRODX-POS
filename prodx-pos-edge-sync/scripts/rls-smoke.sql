-- Run as the dedicated read-only RLS auditor, never as a superuser or BYPASSRLS role.
\set ON_ERROR_STOP on

SELECT current_user, r.rolbypassrls, r.rolsuper
FROM pg_roles r WHERE r.rolname=current_user;

DO $rls_catalog_gate$
DECLARE
  table_name text;
  relation_oid regclass;
  rls_enabled boolean;
  rls_forced boolean;
  tenant_policy_exists boolean;
  required_tables text[] := ARRAY[
    'products','sales','sale_lines','pos_idempotency','inventory_ledger',
    'inventory_balances','audit_logs','tenant_catalog_versions','terminal_sync_state',
    'terminal_devices','pos_stores','store_inventory_settings',
    'terminal_sequence_failures','terminal_sequence_resolutions',
    'terminal_sequence_retry_failures','terminal_sequence_quarantines',
    'terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order'
  ];
BEGIN
  IF current_user <> 'prodx_rls_auditor' THEN
    RAISE EXCEPTION 'RLS_SMOKE_MUST_RUN_AS_PRODX_RLS_AUDITOR';
  END IF;
  IF (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'RLS_AUDITOR_MUST_BE_NOBYPASSRLS_NOSUPERUSER';
  END IF;

  FOREACH table_name IN ARRAY required_tables LOOP
    relation_oid := to_regclass(format('public.%I',table_name));
    IF relation_oid IS NULL THEN
      RAISE EXCEPTION 'RLS_REQUIRED_TABLE_MISSING: %',table_name;
    END IF;
    SELECT c.relrowsecurity,c.relforcerowsecurity
      INTO rls_enabled,rls_forced
      FROM pg_class c WHERE c.oid=relation_oid;
    IF NOT rls_enabled OR NOT rls_forced THEN
      RAISE EXCEPTION 'RLS_ENABLE_FORCE_MISSING: %',table_name;
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM pg_policy p
       WHERE p.polrelid=relation_oid AND p.polname='tenant_isolation'
    ) INTO tenant_policy_exists;
    IF NOT tenant_policy_exists THEN
      RAISE EXCEPTION 'RLS_TENANT_ISOLATION_POLICY_MISSING: %',table_name;
    END IF;
    IF NOT has_table_privilege(current_user,relation_oid,'SELECT') THEN
      RAISE EXCEPTION 'RLS_AUDITOR_SELECT_PRIVILEGE_MISSING: %',table_name;
    END IF;
  END LOOP;
END
$rls_catalog_gate$;

-- A missing tenant context must expose no rows from any tenant-owned table.
BEGIN;
SELECT set_config('app.current_tenant_id','',true);
DO $rls_visibility_gate$
DECLARE
  table_name text;
  visible_rows bigint;
  required_tables text[] := ARRAY[
    'products','sales','sale_lines','pos_idempotency','inventory_ledger',
    'inventory_balances','audit_logs','tenant_catalog_versions','terminal_sync_state',
    'terminal_devices','pos_stores','store_inventory_settings',
    'terminal_sequence_failures','terminal_sequence_resolutions',
    'terminal_sequence_retry_failures','terminal_sequence_quarantines',
    'terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order'
  ];
BEGIN
  FOREACH table_name IN ARRAY required_tables LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I',table_name) INTO visible_rows;
    IF visible_rows <> 0 THEN
      RAISE EXCEPTION 'RLS_LEAK_WITHOUT_TENANT_CONTEXT: % exposed % rows',table_name,visible_rows;
    END IF;
  END LOOP;
END
$rls_visibility_gate$;
ROLLBACK;

SELECT n.nspname AS schema_name,c.relname AS table_name,c.relrowsecurity,c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN (
  'products','sales','sale_lines','pos_idempotency','inventory_ledger',
  'inventory_balances','audit_logs','tenant_catalog_versions','terminal_sync_state',
  'terminal_devices','pos_stores','store_inventory_settings',
  'terminal_sequence_failures','terminal_sequence_resolutions',
  'terminal_sequence_retry_failures','terminal_sequence_quarantines',
  'terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order'
)
ORDER BY c.relname;
