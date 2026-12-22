-- Read-only tenant-isolation smoke for the dedicated Recovery login.
-- Run with STAGING_RECOVERY_DATABASE_URL; never use a superuser or BYPASSRLS role.
\set ON_ERROR_STOP on

SELECT current_user, r.rolbypassrls, r.rolsuper
FROM pg_roles r WHERE r.rolname=current_user;

DO $recovery_rls_catalog_gate$
DECLARE
  table_name text;
  relation_oid regclass;
  rls_enabled boolean;
  rls_forced boolean;
  tenant_policy_exists boolean;
  required_tables text[] := ARRAY[
    'sales','terminal_sync_state','terminal_devices','pos_stores',
    'terminal_sequence_failures','terminal_sequence_resolutions',
    'terminal_sequence_retry_failures','terminal_sequence_quarantines',
    'terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order'
  ];
BEGIN
  IF current_user <> 'prodx_pos_recovery' THEN
    RAISE EXCEPTION 'RECOVERY_RLS_SMOKE_MUST_RUN_AS_PRODX_POS_RECOVERY';
  END IF;
  IF (SELECT rolbypassrls OR rolsuper OR rolinherit FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'RECOVERY_ROLE_MUST_BE_NOBYPASSRLS_NOSUPERUSER_NOINHERIT';
  END IF;

  FOREACH table_name IN ARRAY required_tables LOOP
    relation_oid := to_regclass(format('public.%I',table_name));
    IF relation_oid IS NULL THEN
      RAISE EXCEPTION 'RECOVERY_RLS_REQUIRED_TABLE_MISSING: %',table_name;
    END IF;
    SELECT c.relrowsecurity,c.relforcerowsecurity
      INTO rls_enabled,rls_forced
      FROM pg_class c WHERE c.oid=relation_oid;
    IF NOT rls_enabled OR NOT rls_forced THEN
      RAISE EXCEPTION 'RECOVERY_RLS_ENABLE_FORCE_MISSING: %',table_name;
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM pg_policy p
       WHERE p.polrelid=relation_oid AND p.polname='tenant_isolation'
    ) INTO tenant_policy_exists;
    IF NOT tenant_policy_exists THEN
      RAISE EXCEPTION 'RECOVERY_RLS_TENANT_POLICY_MISSING: %',table_name;
    END IF;
    IF NOT has_table_privilege(current_user,relation_oid,'SELECT') THEN
      RAISE EXCEPTION 'RECOVERY_RLS_SELECT_PRIVILEGE_MISSING: %',table_name;
    END IF;
  END LOOP;
END
$recovery_rls_catalog_gate$;

-- No tenant context must expose no Recovery-readable tenant rows.
BEGIN;
SELECT set_config('app.current_tenant_id','',true);
DO $recovery_rls_visibility_gate$
DECLARE
  table_name text;
  visible_rows bigint;
  required_tables text[] := ARRAY[
    'sales','terminal_sync_state','terminal_devices','pos_stores',
    'terminal_sequence_failures','terminal_sequence_resolutions',
    'terminal_sequence_retry_failures','terminal_sequence_quarantines',
    'terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order'
  ];
BEGIN
  FOREACH table_name IN ARRAY required_tables LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I',table_name) INTO visible_rows;
    IF visible_rows <> 0 THEN
      RAISE EXCEPTION 'RECOVERY_RLS_LEAK_WITHOUT_TENANT_CONTEXT: % exposed % rows',table_name,visible_rows;
    END IF;
  END LOOP;
END
$recovery_rls_visibility_gate$;
ROLLBACK;
