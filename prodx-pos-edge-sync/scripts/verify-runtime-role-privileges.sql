\set ON_ERROR_STOP on

-- Read-only least-privilege verification. Run only after migrations and grant-runtime-role.sql.
DO $least_privilege_gate$
DECLARE
  violation record;
  missing_tables text[];
  owned_table text;
BEGIN
  SELECT array_agg(required.table_name)
    INTO missing_tables
    FROM unnest(ARRAY[
      'products','sales','sale_lines','pos_idempotency','inventory_ledger',
      'inventory_balances','audit_logs','tenant_catalog_versions','terminal_sync_state',
      'terminal_devices','pos_stores','store_inventory_settings',
      'terminal_sequence_failures','terminal_sequence_resolutions',
      'terminal_sequence_retry_failures','terminal_sequence_quarantines','terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order','terminal_sequence_resolution_order_validation'
    ]) AS required(table_name)
   WHERE to_regclass(format('public.%I',required.table_name)) IS NULL;
  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION 'STAGING_REQUIRED_TABLES_MISSING: %',array_to_string(missing_tables,',');
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    JOIN pg_roles member_role ON member_role.oid=m.member
    WHERE member_role.rolname IN (
      'prodx_pos_worker','prodx_pos_recovery','prodx_catalog_writer','prodx_device_admin',
      'prodx_inventory_admin','prodx_rls_auditor','prodx_reconciliation_admin'
    )
  ) THEN
    RAISE EXCEPTION 'STAGING_RUNTIME_ROLE_MEMBERSHIP_NOT_ALLOWED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname IN (
      'prodx_pos_worker','prodx_pos_recovery','prodx_catalog_writer','prodx_device_admin',
      'prodx_inventory_admin','prodx_rls_auditor'
    ) AND (r.rolsuper OR r.rolbypassrls OR NOT r.rolcanlogin OR r.rolinherit
      OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
  ) THEN
    RAISE EXCEPTION 'STAGING_APP_ROLE_ATTRIBUTE_MISMATCH';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname='prodx_reconciliation_admin' AND r.rolcanlogin
      AND NOT r.rolsuper AND r.rolbypassrls AND NOT r.rolinherit
      AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication
  ) THEN
    RAISE EXCEPTION 'STAGING_RECONCILIATION_ROLE_ATTRIBUTE_MISMATCH';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname IN (
      'prodx_pos_worker','prodx_pos_recovery','prodx_catalog_writer','prodx_device_admin',
      'prodx_inventory_admin','prodx_rls_auditor','prodx_reconciliation_admin'
    ) AND (has_schema_privilege(r.rolname,'public','CREATE')
      OR has_database_privilege(r.rolname,current_database(),'CREATE'))
  ) THEN
    RAISE EXCEPTION 'STAGING_RUNTIME_ROLE_DDL_PRIVILEGE_NOT_ALLOWED';
  END IF;

  -- Runtime roles and PUBLIC must never receive grantable table privileges.
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
    WHERE n.nspname='public'
      AND c.relname IN (
        'products','sales','sale_lines','pos_idempotency','inventory_ledger',
        'inventory_balances','audit_logs','tenant_catalog_versions','terminal_sync_state',
        'terminal_devices','pos_stores','store_inventory_settings',
        'terminal_sequence_failures','terminal_sequence_resolutions',
        'terminal_sequence_retry_failures','terminal_sequence_quarantines','terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order','terminal_sequence_resolution_order_validation'
      )
      AND acl.is_grantable
      AND (acl.grantee=0 OR acl.grantee IN (
        SELECT oid FROM pg_roles WHERE rolname IN (
          'prodx_pos_worker','prodx_pos_recovery','prodx_catalog_writer','prodx_device_admin',
          'prodx_inventory_admin','prodx_rls_auditor','prodx_reconciliation_admin'
        )
      ))
  ) THEN
    RAISE EXCEPTION 'STAGING_RUNTIME_ROLE_GRANT_OPTION_NOT_ALLOWED';
  END IF;

  SELECT c.relname INTO owned_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_roles r ON r.oid=c.relowner
  WHERE n.nspname='public' AND c.relkind IN ('r','p')
    AND c.relname IN (
      'products','sales','sale_lines','pos_idempotency','inventory_ledger',
      'inventory_balances','audit_logs','tenant_catalog_versions','terminal_sync_state',
      'terminal_devices','pos_stores','store_inventory_settings',
      'terminal_sequence_failures','terminal_sequence_resolutions',
      'terminal_sequence_retry_failures','terminal_sequence_quarantines','terminal_sequence_quarantine_resolutions','terminal_sequence_resolution_order','terminal_sequence_resolution_order_validation'
    )
    AND r.rolname IN (
      'prodx_pos_worker','prodx_pos_recovery','prodx_catalog_writer','prodx_device_admin',
      'prodx_inventory_admin','prodx_rls_auditor','prodx_reconciliation_admin'
    ) LIMIT 1;
  IF owned_table IS NOT NULL THEN
    RAISE EXCEPTION 'STAGING_RUNTIME_ROLE_MUST_NOT_OWN_TABLE: %',owned_table;
  END IF;

  -- The migration validation watermark is internal control metadata, never runtime data.
  IF EXISTS (
    SELECT 1
      FROM unnest(ARRAY[
        'prodx_pos_worker','prodx_pos_recovery','prodx_catalog_writer','prodx_device_admin',
        'prodx_inventory_admin','prodx_rls_auditor','prodx_reconciliation_admin'
      ]) AS runtime_roles(role_name)
     WHERE has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','SELECT')
        OR has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','INSERT')
        OR has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','UPDATE')
        OR has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','DELETE')
        OR has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','TRUNCATE')
        OR has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','REFERENCES')
        OR has_table_privilege(role_name,'public.terminal_sequence_resolution_order_validation','TRIGGER')
  ) THEN
    RAISE EXCEPTION 'STAGING_RESOLUTION_ORDER_VALIDATION_METADATA_RUNTIME_ACCESS_NOT_ALLOWED';
  END IF;

  -- RLS auditor and cross-tenant reconciliation are read-only on every business table.
  FOR violation IN
    SELECT role_name,table_name,privilege
    FROM (VALUES
      ('prodx_rls_auditor','products'),('prodx_rls_auditor','sales'),
      ('prodx_rls_auditor','sale_lines'),('prodx_rls_auditor','pos_idempotency'),
      ('prodx_rls_auditor','inventory_ledger'),('prodx_rls_auditor','inventory_balances'),
      ('prodx_rls_auditor','audit_logs'),('prodx_rls_auditor','tenant_catalog_versions'),
      ('prodx_rls_auditor','terminal_sync_state'),('prodx_rls_auditor','terminal_devices'),
      ('prodx_rls_auditor','pos_stores'),('prodx_rls_auditor','store_inventory_settings'),
      ('prodx_rls_auditor','terminal_sequence_failures'),('prodx_rls_auditor','terminal_sequence_resolutions'),
      ('prodx_rls_auditor','terminal_sequence_retry_failures'),('prodx_rls_auditor','terminal_sequence_quarantines'),
      ('prodx_rls_auditor','terminal_sequence_quarantine_resolutions'),('prodx_rls_auditor','terminal_sequence_resolution_order'),
      ('prodx_reconciliation_admin','products'),('prodx_reconciliation_admin','sales'),
      ('prodx_reconciliation_admin','sale_lines'),('prodx_reconciliation_admin','pos_idempotency'),
      ('prodx_reconciliation_admin','inventory_ledger'),('prodx_reconciliation_admin','inventory_balances'),
      ('prodx_reconciliation_admin','audit_logs'),('prodx_reconciliation_admin','tenant_catalog_versions'),
      ('prodx_reconciliation_admin','terminal_sync_state'),('prodx_reconciliation_admin','terminal_devices'),
      ('prodx_reconciliation_admin','pos_stores'),('prodx_reconciliation_admin','store_inventory_settings'),
      ('prodx_reconciliation_admin','terminal_sequence_failures'),('prodx_reconciliation_admin','terminal_sequence_resolutions'),
      ('prodx_reconciliation_admin','terminal_sequence_retry_failures'),('prodx_reconciliation_admin','terminal_sequence_quarantines'),
      ('prodx_reconciliation_admin','terminal_sequence_quarantine_resolutions'),('prodx_reconciliation_admin','terminal_sequence_resolution_order')
    ) AS tables(role_name,table_name)
    CROSS JOIN (VALUES ('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) AS privileges(privilege)
    WHERE has_table_privilege(role_name,format('public.%I',table_name),privilege)
  LOOP
    RAISE EXCEPTION 'STAGING_READ_ONLY_ROLE_HAS_WRITE_PRIVILEGE: role %, table %, privilege %',
      violation.role_name,violation.table_name,violation.privilege;
  END LOOP;

  -- POS worker may append financial/audit/recovery records, never rewrite or delete them.
  FOR violation IN
    SELECT table_name,privilege
    FROM (VALUES
      ('sales','UPDATE'),('sales','DELETE'),('sales','TRUNCATE'),('sales','REFERENCES'),('sales','TRIGGER'),
      ('sale_lines','UPDATE'),('sale_lines','DELETE'),('sale_lines','TRUNCATE'),('sale_lines','REFERENCES'),('sale_lines','TRIGGER'),
      ('inventory_ledger','UPDATE'),('inventory_ledger','DELETE'),('inventory_ledger','TRUNCATE'),('inventory_ledger','REFERENCES'),('inventory_ledger','TRIGGER'),
      ('audit_logs','UPDATE'),('audit_logs','DELETE'),('audit_logs','TRUNCATE'),('audit_logs','REFERENCES'),('audit_logs','TRIGGER'),
      ('terminal_sequence_failures','UPDATE'),('terminal_sequence_failures','DELETE'),('terminal_sequence_failures','TRUNCATE'),('terminal_sequence_failures','REFERENCES'),('terminal_sequence_failures','TRIGGER'),
      ('terminal_sequence_resolutions','INSERT'),('terminal_sequence_resolutions','UPDATE'),('terminal_sequence_resolutions','DELETE'),('terminal_sequence_resolutions','TRUNCATE'),('terminal_sequence_resolutions','REFERENCES'),('terminal_sequence_resolutions','TRIGGER'),
      ('terminal_sequence_retry_failures','UPDATE'),('terminal_sequence_retry_failures','DELETE'),('terminal_sequence_retry_failures','TRUNCATE'),('terminal_sequence_retry_failures','REFERENCES'),('terminal_sequence_retry_failures','TRIGGER'),
      ('terminal_sequence_quarantines','UPDATE'),('terminal_sequence_quarantines','DELETE'),('terminal_sequence_quarantines','TRUNCATE'),('terminal_sequence_quarantines','REFERENCES'),('terminal_sequence_quarantines','TRIGGER'),
      ('terminal_sequence_quarantine_resolutions','UPDATE'),('terminal_sequence_quarantine_resolutions','DELETE'),
      ('terminal_sequence_quarantine_resolutions','TRUNCATE'),('terminal_sequence_quarantine_resolutions','REFERENCES'),('terminal_sequence_quarantine_resolutions','TRIGGER'),
      ('terminal_sequence_resolution_order','UPDATE'),('terminal_sequence_resolution_order','DELETE'),('terminal_sequence_resolution_order','TRUNCATE'),('terminal_sequence_resolution_order','REFERENCES'),('terminal_sequence_resolution_order','TRIGGER'),
      ('products','INSERT'),('products','UPDATE'),('products','DELETE'),('products','TRUNCATE'),('products','REFERENCES'),('products','TRIGGER'),
      ('tenant_catalog_versions','INSERT'),('tenant_catalog_versions','UPDATE'),('tenant_catalog_versions','DELETE'),('tenant_catalog_versions','TRUNCATE'),('tenant_catalog_versions','REFERENCES'),('tenant_catalog_versions','TRIGGER'),
      ('terminal_devices','INSERT'),('terminal_devices','UPDATE'),('terminal_devices','DELETE'),('terminal_devices','TRUNCATE'),('terminal_devices','REFERENCES'),('terminal_devices','TRIGGER'),
      ('pos_stores','INSERT'),('pos_stores','UPDATE'),('pos_stores','DELETE'),('pos_stores','TRUNCATE'),('pos_stores','REFERENCES'),('pos_stores','TRIGGER'),
      ('store_inventory_settings','INSERT'),('store_inventory_settings','UPDATE'),('store_inventory_settings','DELETE'),('store_inventory_settings','TRUNCATE'),('store_inventory_settings','REFERENCES'),('store_inventory_settings','TRIGGER'),
      ('inventory_balances','INSERT'),('inventory_balances','UPDATE'),('inventory_balances','DELETE'),('inventory_balances','TRUNCATE'),('inventory_balances','REFERENCES'),('inventory_balances','TRIGGER'),
      ('pos_idempotency','DELETE'),('pos_idempotency','TRUNCATE'),('pos_idempotency','REFERENCES'),('pos_idempotency','TRIGGER'),
      ('terminal_sync_state','DELETE'),('terminal_sync_state','TRUNCATE'),('terminal_sync_state','REFERENCES'),('terminal_sync_state','TRIGGER')
    ) AS forbidden(table_name,privilege)
    WHERE has_table_privilege('prodx_pos_worker',format('public.%I',table_name),privilege)
  LOOP
    RAISE EXCEPTION 'STAGING_POS_WORKER_PRIVILEGE_MISMATCH: table %, privilege %',
      violation.table_name,violation.privilege;
  END LOOP;

  -- Worker cannot create operator resolutions or directly write resolved/VOID checkpoints.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='terminal_sequence_retry_failure_parent_resolution_fk'
       AND conrelid='public.terminal_sequence_retry_failures'::regclass
       AND contype='f'
  ) THEN
    RAISE EXCEPTION 'STAGING_RETRY_FAILURE_PARENT_RESOLUTION_FK_MISSING';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relname='terminal_sequence_quarantines'
       AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relname='terminal_sequence_quarantine_resolutions'
       AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relname='terminal_sequence_resolution_order'
       AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'STAGING_TERMINAL_RECOVERY_ORDER_RLS_NOT_FORCED';
  END IF;

  IF NOT has_table_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','SELECT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','INSERT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','UPDATE')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','DELETE')
     OR NOT has_table_privilege('prodx_pos_worker','public.terminal_sequence_quarantines','INSERT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_quarantines','UPDATE')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_quarantines','DELETE')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_quarantine_resolutions','INSERT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_quarantine_resolutions','UPDATE')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_quarantine_resolutions','DELETE')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_resolutions','INSERT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','INSERT')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','resolution_id','INSERT')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','tenant_id','INSERT')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','terminal_id','INSERT')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','terminal_seq_no','INSERT')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sequence_resolution_order','generation','INSERT')
     OR has_sequence_privilege('prodx_pos_worker','public.terminal_sequence_resolution_generation_seq','USAGE')
     OR has_sequence_privilege('prodx_pos_worker','public.terminal_sequence_resolution_generation_seq','SELECT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sync_state','INSERT')
     OR has_table_privilege('prodx_pos_worker','public.terminal_sync_state','UPDATE')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sync_state','last_resolved_seq_no','INSERT')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sync_state','last_resolved_seq_no','UPDATE')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sync_state','last_resolved_hlc_physical_ms','UPDATE')
     OR has_column_privilege('prodx_pos_worker','public.terminal_sync_state','last_resolved_hlc_logical','UPDATE') THEN
    RAISE EXCEPTION 'STAGING_POS_WORKER_CAN_WRITE_RECOVERY_STATE';
  END IF;
  IF NOT has_column_privilege('prodx_pos_worker','public.terminal_sync_state','last_committed_seq_no','UPDATE')
     OR NOT has_column_privilege('prodx_pos_worker','public.terminal_sync_state','last_committed_seq_no','INSERT')
     OR NOT has_column_privilege('prodx_pos_worker','public.terminal_sync_state','updated_at','INSERT') THEN
    RAISE EXCEPTION 'STAGING_POS_WORKER_COMMITTED_CHECKPOINT_PRIVILEGE_MISSING';
  END IF;

  -- Recovery is a separate NOBYPASSRLS login and cannot write checkout or failure payloads.
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname='prodx_pos_recovery' AND r.rolcanlogin
      AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolinherit
      AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication
  ) THEN
    RAISE EXCEPTION 'STAGING_RECOVERY_ROLE_ATTRIBUTE_MISMATCH';
  END IF;
  IF NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_resolutions','INSERT')
     OR NOT has_table_privilege('prodx_pos_recovery','public.audit_logs','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_failures','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_retry_failures','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.sales','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sync_state','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sync_state','UPDATE')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','last_resolved_seq_no','UPDATE')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','last_resolved_hlc_physical_ms','UPDATE')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','last_resolved_hlc_logical','UPDATE')
     OR has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','last_committed_seq_no','UPDATE')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_resolutions','UPDATE')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_resolutions','DELETE')
     OR has_table_privilege('prodx_pos_recovery','public.audit_logs','UPDATE')
     OR has_table_privilege('prodx_pos_recovery','public.audit_logs','DELETE')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sync_state','SELECT')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_failures','SELECT')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_resolutions','SELECT')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantines','SELECT')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','SELECT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','INSERT')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','resolution_id','INSERT')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','tenant_id','INSERT')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','terminal_id','INSERT')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','terminal_seq_no','INSERT')
     OR has_column_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_order','generation','INSERT')
     OR NOT has_sequence_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_generation_seq','USAGE')
     OR has_sequence_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_generation_seq','SELECT')
     OR has_sequence_privilege('prodx_pos_recovery','public.terminal_sequence_resolution_generation_seq','UPDATE')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','SELECT')
     OR NOT has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantines','INSERT')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','UPDATE')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','DELETE')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','TRUNCATE')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','REFERENCES')
     OR has_table_privilege('prodx_pos_recovery','public.terminal_sequence_quarantine_resolutions','TRIGGER')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','tenant_id','INSERT')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','terminal_id','INSERT')
     OR NOT has_column_privilege('prodx_pos_recovery','public.terminal_sync_state','store_id','INSERT')
     OR NOT has_sequence_privilege('prodx_pos_recovery','public.audit_logs_id_seq','USAGE') THEN
    RAISE EXCEPTION 'STAGING_RECOVERY_ROLE_PRIVILEGE_MISMATCH';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM unnest(ARRAY[
        'prodx_pos_worker','prodx_catalog_writer','prodx_device_admin',
        'prodx_inventory_admin','prodx_rls_auditor','prodx_reconciliation_admin'
      ]) AS runtime_roles(role_name)
     WHERE has_sequence_privilege(role_name,'public.terminal_sequence_resolution_generation_seq','USAGE')
        OR has_sequence_privilege(role_name,'public.terminal_sequence_resolution_generation_seq','SELECT')
        OR has_sequence_privilege(role_name,'public.terminal_sequence_resolution_generation_seq','UPDATE')
  ) THEN
    RAISE EXCEPTION 'STAGING_RESOLUTION_GENERATION_SEQUENCE_NOT_RECOVERY_ONLY';
  END IF;

  -- Recovery may append only resolution/audit records; it cannot mutate financial or failure history.
  FOR violation IN
    SELECT table_name,privilege
    FROM (VALUES
      ('terminal_sequence_resolutions','UPDATE'),('terminal_sequence_resolutions','DELETE'),
      ('terminal_sequence_resolutions','TRUNCATE'),('terminal_sequence_resolutions','REFERENCES'),('terminal_sequence_resolutions','TRIGGER'),
      ('audit_logs','UPDATE'),('audit_logs','DELETE'),('audit_logs','TRUNCATE'),('audit_logs','REFERENCES'),('audit_logs','TRIGGER'),
      ('terminal_sequence_failures','INSERT'),('terminal_sequence_failures','UPDATE'),('terminal_sequence_failures','DELETE'),
      ('terminal_sequence_failures','TRUNCATE'),('terminal_sequence_failures','REFERENCES'),('terminal_sequence_failures','TRIGGER'),
      ('terminal_sequence_retry_failures','INSERT'),('terminal_sequence_retry_failures','UPDATE'),('terminal_sequence_retry_failures','DELETE'),
      ('terminal_sequence_retry_failures','TRUNCATE'),('terminal_sequence_retry_failures','REFERENCES'),('terminal_sequence_retry_failures','TRIGGER'),
      ('terminal_sequence_quarantines','INSERT'),('terminal_sequence_quarantines','UPDATE'),('terminal_sequence_quarantines','DELETE'),('terminal_sequence_quarantines','TRUNCATE'),('terminal_sequence_quarantines','REFERENCES'),('terminal_sequence_quarantines','TRIGGER'),
      ('terminal_sequence_quarantine_resolutions','UPDATE'),('terminal_sequence_quarantine_resolutions','DELETE'),
      ('terminal_sequence_quarantine_resolutions','TRUNCATE'),('terminal_sequence_quarantine_resolutions','REFERENCES'),('terminal_sequence_quarantine_resolutions','TRIGGER'),
      ('terminal_sequence_resolution_order','UPDATE'),('terminal_sequence_resolution_order','DELETE'),
      ('terminal_sequence_resolution_order','TRUNCATE'),('terminal_sequence_resolution_order','REFERENCES'),('terminal_sequence_resolution_order','TRIGGER'),
      ('sales','INSERT'),('sales','UPDATE'),('sales','DELETE'),('sales','TRUNCATE'),('sales','REFERENCES'),('sales','TRIGGER'),
      ('sale_lines','INSERT'),('sale_lines','UPDATE'),('sale_lines','DELETE'),('sale_lines','TRUNCATE'),('sale_lines','REFERENCES'),('sale_lines','TRIGGER'),
      ('pos_idempotency','INSERT'),('pos_idempotency','UPDATE'),('pos_idempotency','DELETE'),('pos_idempotency','TRUNCATE'),
      ('pos_idempotency','REFERENCES'),('pos_idempotency','TRIGGER'),
      ('terminal_sync_state','DELETE'),('terminal_sync_state','TRUNCATE'),
      ('terminal_sync_state','REFERENCES'),('terminal_sync_state','TRIGGER')
    ) AS forbidden(table_name,privilege)
    WHERE has_table_privilege('prodx_pos_recovery',format('public.%I',table_name),privilege)
  LOOP
    RAISE EXCEPTION 'STAGING_RECOVERY_ROLE_APPEND_ONLY_PRIVILEGE_MISMATCH: table %, privilege %',
      violation.table_name,violation.privilege;
  END LOOP;

  IF NOT has_function_privilege('prodx_pos_recovery','public.record_terminal_sequence_resolution_order()','EXECUTE')
     OR has_function_privilege('prodx_pos_worker','public.record_terminal_sequence_resolution_order()','EXECUTE') THEN
    RAISE EXCEPTION 'STAGING_TERMINAL_RESOLUTION_ORDER_FUNCTION_GRANTS_MISMATCH';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid='public.record_terminal_sequence_resolution_order()'::regprocedure
      AND NOT p.prosecdef
      AND EXISTS (
        SELECT 1 FROM unnest(p.proconfig) AS setting(value)
         WHERE replace(setting.value,' ','')='search_path=pg_catalog,public,pg_temp'
      )
  ) THEN
    RAISE EXCEPTION 'STAGING_TERMINAL_RESOLUTION_ORDER_FUNCTION_SECURITY_MISMATCH';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='terminal_sequence_resolutions'
      AND t.tgname='trg_record_terminal_sequence_resolution_order'
      AND NOT t.tgisinternal AND t.tgenabled='O'
      AND t.tgfoid='public.record_terminal_sequence_resolution_order()'::regprocedure
      AND t.tgtype=5
  ) THEN
    RAISE EXCEPTION 'STAGING_TERMINAL_RESOLUTION_ORDER_INSERT_TRIGGER_NOT_ACTIVE_OR_MISCONFIGURED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='terminal_sequence_resolution_order'
      AND t.tgname='trg_terminal_sequence_resolution_order_immutable'
      AND NOT t.tgisinternal AND t.tgenabled='O'
  ) THEN
    RAISE EXCEPTION 'STAGING_TERMINAL_RESOLUTION_ORDER_APPEND_ONLY_TRIGGER_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='terminal_sequence_resolution_order_validation'
      AND t.tgname='trg_terminal_sequence_resolution_order_validation_immutable'
      AND NOT t.tgisinternal AND t.tgenabled='O'
  ) THEN
    RAISE EXCEPTION 'STAGING_RESOLUTION_ORDER_VALIDATION_APPEND_ONLY_TRIGGER_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_proc f ON f.oid=t.tgfoid
    WHERE n.nspname='public' AND c.relname='terminal_sync_state'
      AND t.tgname='trg_guard_terminal_sync_state_role_writes'
      AND NOT t.tgisinternal AND f.prosecdef
  ) THEN
    RAISE EXCEPTION 'STAGING_CHECKPOINT_ROLE_GUARD_TRIGGER_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='sales'
      AND t.tgname='trg_prevent_sale_for_quarantined_sequence'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'STAGING_QUARANTINE_SALE_GUARD_TRIGGER_MISSING';
  END IF;

  -- Catalog writer is fail-closed read-only until an authenticated, audited catalog route exists.
  FOR violation IN
    SELECT table_name,privilege
    FROM (VALUES
      ('products','INSERT'),('products','UPDATE'),('products','DELETE'),('products','TRUNCATE'),('products','REFERENCES'),('products','TRIGGER'),
      ('tenant_catalog_versions','INSERT'),('tenant_catalog_versions','UPDATE'),('tenant_catalog_versions','DELETE'),('tenant_catalog_versions','TRUNCATE'),
      ('tenant_catalog_versions','REFERENCES'),('tenant_catalog_versions','TRIGGER')
    ) AS forbidden(table_name,privilege)
    WHERE has_table_privilege('prodx_catalog_writer',format('public.%I',table_name),privilege)
  LOOP
    RAISE EXCEPTION 'STAGING_CATALOG_WRITER_PRIVILEGE_MISMATCH: table %, privilege %',
      violation.table_name,violation.privilege;
  END LOOP;

  -- Device admin may enroll/update devices, manage stores/policies, and append audit events only.
  FOR violation IN
    SELECT table_name,privilege
    FROM (VALUES
      ('terminal_devices','DELETE'),('terminal_devices','TRUNCATE'),('terminal_devices','REFERENCES'),('terminal_devices','TRIGGER'),
      ('pos_stores','DELETE'),('pos_stores','TRUNCATE'),('pos_stores','REFERENCES'),('pos_stores','TRIGGER'),
      ('store_inventory_settings','INSERT'),('store_inventory_settings','DELETE'),('store_inventory_settings','TRUNCATE'),('store_inventory_settings','REFERENCES'),('store_inventory_settings','TRIGGER'),
      ('audit_logs','UPDATE'),('audit_logs','DELETE'),('audit_logs','TRUNCATE'),('audit_logs','REFERENCES'),('audit_logs','TRIGGER')
    ) AS forbidden(table_name,privilege)
    WHERE has_table_privilege('prodx_device_admin',format('public.%I',table_name),privilege)
  LOOP
    RAISE EXCEPTION 'STAGING_DEVICE_ADMIN_PRIVILEGE_MISMATCH: table %, privilege %',
      violation.table_name,violation.privilege;
  END LOOP;

  -- Inventory admin may append ledger/audit adjustments but cannot rewrite balances, stores, or history.
  FOR violation IN
    SELECT table_name,privilege
    FROM (VALUES
      ('inventory_ledger','UPDATE'),('inventory_ledger','DELETE'),('inventory_ledger','TRUNCATE'),('inventory_ledger','REFERENCES'),('inventory_ledger','TRIGGER'),
      ('inventory_balances','INSERT'),('inventory_balances','UPDATE'),('inventory_balances','DELETE'),('inventory_balances','TRUNCATE'),('inventory_balances','REFERENCES'),('inventory_balances','TRIGGER'),
      ('pos_stores','INSERT'),('pos_stores','UPDATE'),('pos_stores','DELETE'),('pos_stores','TRUNCATE'),('pos_stores','REFERENCES'),('pos_stores','TRIGGER'),
      ('store_inventory_settings','INSERT'),('store_inventory_settings','UPDATE'),('store_inventory_settings','DELETE'),('store_inventory_settings','TRUNCATE'),('store_inventory_settings','REFERENCES'),('store_inventory_settings','TRIGGER'),
      ('audit_logs','UPDATE'),('audit_logs','DELETE'),('audit_logs','TRUNCATE'),('audit_logs','REFERENCES'),('audit_logs','TRIGGER')
    ) AS forbidden(table_name,privilege)
    WHERE has_table_privilege('prodx_inventory_admin',format('public.%I',table_name),privilege)
  LOOP
    RAISE EXCEPTION 'STAGING_INVENTORY_ADMIN_PRIVILEGE_MISMATCH: table %, privilege %',
      violation.table_name,violation.privilege;
  END LOOP;
END $least_privilege_gate$;
