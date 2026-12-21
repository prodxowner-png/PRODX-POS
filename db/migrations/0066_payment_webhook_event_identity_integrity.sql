-- 0066: Detect signed webhook event-ID identity collisions without applying duplicate effects.
-- A provider event ID is immutable identity: event type, raw payload hash, and provider reference
-- must all match the first accepted envelope. Collisions are recorded in a private append-only log.

CREATE TABLE IF NOT EXISTS public.prodx_payment_webhook_integrity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_row_id UUID NOT NULL
    REFERENCES public.prodx_payment_webhook_events(id) ON DELETE RESTRICT,
  organization_id UUID,
  store_id UUID,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  stored_event_type TEXT NOT NULL,
  incoming_event_type TEXT NOT NULL,
  stored_payload_sha256 TEXT NOT NULL,
  incoming_payload_sha256 TEXT NOT NULL,
  stored_provider_reference TEXT,
  incoming_provider_reference TEXT,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT prodx_payment_webhook_integrity_events_tenant_pair_valid
    CHECK ((organization_id IS NULL) = (store_id IS NULL)),
  CONSTRAINT prodx_payment_webhook_integrity_events_store_org_fk
    FOREIGN KEY (store_id, organization_id)
    REFERENCES public.prodx_stores(id, organization_id) ON DELETE RESTRICT,
  CONSTRAINT prodx_payment_webhook_integrity_events_provider_valid
    CHECK (length(btrim(provider)) > 0),
  CONSTRAINT prodx_payment_webhook_integrity_events_event_id_valid
    CHECK (length(btrim(provider_event_id)) > 0),
  CONSTRAINT prodx_payment_webhook_integrity_events_stored_hash_valid
    CHECK (stored_payload_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT prodx_payment_webhook_integrity_events_incoming_hash_valid
    CHECK (incoming_payload_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT prodx_payment_webhook_integrity_events_identity_unique
    UNIQUE (provider, provider_event_id, incoming_payload_sha256)
);

CREATE INDEX IF NOT EXISTS prodx_payment_webhook_integrity_events_event_idx
  ON public.prodx_payment_webhook_integrity_events
     (provider, provider_event_id, detected_at DESC);

ALTER TABLE public.prodx_payment_webhook_integrity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prodx_payment_webhook_integrity_events FORCE ROW LEVEL SECURITY;

-- Dedicated non-login writer: no role membership, no login, no inheritance, no RLS bypass.
DO $writer_role$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'prodx_webhook_integrity_writer'
  ) THEN
    EXECUTE 'CREATE ROLE prodx_webhook_integrity_writer NOLOGIN NOINHERIT NOBYPASSRLS';
  ELSE
    EXECUTE 'ALTER ROLE prodx_webhook_integrity_writer NOLOGIN NOINHERIT NOBYPASSRLS';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles r ON r.oid = m.roleid
     WHERE r.rolname = 'prodx_webhook_integrity_writer'
        OR m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'prodx_webhook_integrity_writer')
  ) THEN
    RAISE EXCEPTION 'prodx_webhook_integrity_writer must not have role memberships';
  END IF;
END;
$writer_role$;

CREATE SCHEMA IF NOT EXISTS prodx_webhook_internal;
REVOKE ALL ON SCHEMA prodx_webhook_internal FROM PUBLIC;
GRANT USAGE ON SCHEMA prodx_webhook_internal TO prodx_app, prodx_webhook_integrity_writer;
GRANT USAGE ON SCHEMA public TO prodx_webhook_integrity_writer;
GRANT CREATE ON SCHEMA prodx_webhook_internal TO prodx_webhook_integrity_writer;

GRANT SELECT, INSERT ON TABLE public.prodx_payment_webhook_events TO prodx_webhook_integrity_writer;
GRANT INSERT ON TABLE public.prodx_payment_webhook_integrity_events TO prodx_webhook_integrity_writer;

DROP POLICY IF EXISTS prodx_webhook_integrity_writer_select
  ON public.prodx_payment_webhook_events;
CREATE POLICY prodx_webhook_integrity_writer_select
  ON public.prodx_payment_webhook_events
  FOR SELECT TO prodx_webhook_integrity_writer
  USING (current_user = 'prodx_webhook_integrity_writer');

DROP POLICY IF EXISTS prodx_webhook_integrity_writer_insert
  ON public.prodx_payment_webhook_events;
CREATE POLICY prodx_webhook_integrity_writer_insert
  ON public.prodx_payment_webhook_events
  FOR INSERT TO prodx_webhook_integrity_writer
  WITH CHECK (current_user = 'prodx_webhook_integrity_writer');

-- Match the existing 0036 tenant-table classifier and keep runtime tenant access restrictive.
DROP POLICY IF EXISTS prodx_app_tenant_isolation
  ON public.prodx_payment_webhook_integrity_events;
CREATE POLICY prodx_app_tenant_isolation
  ON public.prodx_payment_webhook_integrity_events
  FOR ALL TO prodx_app
  USING (
    organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
    AND store_id = NULLIF(current_setting('app.store_id', true), '')::uuid
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
    AND store_id = NULLIF(current_setting('app.store_id', true), '')::uuid
  );

DROP POLICY IF EXISTS prodx_payment_webhook_integrity_events_tenant_guard
  ON public.prodx_payment_webhook_integrity_events;
CREATE POLICY prodx_payment_webhook_integrity_events_tenant_guard
  ON public.prodx_payment_webhook_integrity_events
  AS RESTRICTIVE
  FOR ALL TO prodx_app
  USING (
    organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
    AND store_id = NULLIF(current_setting('app.store_id', true), '')::uuid
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
    AND store_id = NULLIF(current_setting('app.store_id', true), '')::uuid
  );

DROP POLICY IF EXISTS prodx_payment_webhook_integrity_events_writer_insert
  ON public.prodx_payment_webhook_integrity_events;
CREATE POLICY prodx_payment_webhook_integrity_events_writer_insert
  ON public.prodx_payment_webhook_integrity_events
  FOR INSERT TO prodx_webhook_integrity_writer
  WITH CHECK (current_user = 'prodx_webhook_integrity_writer');

REVOKE ALL ON TABLE public.prodx_payment_webhook_integrity_events FROM PUBLIC;
DO $table_revoke$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'prodx_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON TABLE public.prodx_payment_webhook_integrity_events FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END;
$table_revoke$;
GRANT INSERT ON TABLE public.prodx_payment_webhook_integrity_events TO prodx_webhook_integrity_writer;

CREATE OR REPLACE FUNCTION public.prodx_payment_webhook_integrity_events_reject_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $trigger$
BEGIN
  RAISE EXCEPTION 'prodx_payment_webhook_integrity_events is append-only; % is forbidden', TG_OP
    USING ERRCODE = '42501';
END;
$trigger$;

REVOKE ALL ON FUNCTION public.prodx_payment_webhook_integrity_events_reject_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS prodx_payment_webhook_integrity_events_immutable_guard
  ON public.prodx_payment_webhook_integrity_events;
CREATE TRIGGER prodx_payment_webhook_integrity_events_immutable_guard
  BEFORE UPDATE OR DELETE ON public.prodx_payment_webhook_integrity_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prodx_payment_webhook_integrity_events_reject_mutation();
ALTER TABLE public.prodx_payment_webhook_integrity_events
  ENABLE ALWAYS TRIGGER prodx_payment_webhook_integrity_events_immutable_guard;

DROP TRIGGER IF EXISTS prodx_payment_webhook_integrity_events_no_truncate_guard
  ON public.prodx_payment_webhook_integrity_events;
CREATE TRIGGER prodx_payment_webhook_integrity_events_no_truncate_guard
  BEFORE TRUNCATE ON public.prodx_payment_webhook_integrity_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prodx_payment_webhook_integrity_events_reject_mutation();
ALTER TABLE public.prodx_payment_webhook_integrity_events
  ENABLE ALWAYS TRIGGER prodx_payment_webhook_integrity_events_no_truncate_guard;

-- Version the extended result contract; the public two-column wrapper remains compatible with 0065.
CREATE OR REPLACE FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(
  p_provider TEXT,
  p_provider_event_id TEXT,
  p_event_type TEXT,
  p_payload_sha256 TEXT,
  p_provider_reference TEXT DEFAULT NULL
)
RETURNS TABLE(event_row_id UUID, inserted BOOLEAN, identity_conflict BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_id UUID;
  v_provider TEXT := btrim(COALESCE(p_provider, ''));
  v_event_id TEXT := btrim(COALESCE(p_provider_event_id, ''));
  v_event_type TEXT := btrim(COALESCE(p_event_type, ''));
  v_provider_reference TEXT := NULLIF(btrim(COALESCE(p_provider_reference, '')), '');
  v_stored_organization_id UUID;
  v_stored_store_id UUID;
  v_stored_event_type TEXT;
  v_stored_payload_sha256 TEXT;
  v_stored_provider_reference TEXT;
  v_constraint_name TEXT;
BEGIN
  IF v_provider = ''
     OR v_event_id = ''
     OR v_event_type = ''
     OR p_payload_sha256 IS NULL
     OR length(p_payload_sha256) <> 64
     OR p_payload_sha256 !~ '^[0-9a-f]{64}' THEN
    RAISE EXCEPTION 'Invalid payment webhook event payload' USING ERRCODE = '22023';
  END IF;

  IF current_user <> 'prodx_webhook_integrity_writer'
     OR NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'INSERT')
     OR NOT has_table_privilege(current_user, 'public.prodx_payment_webhook_integrity_events', 'INSERT') THEN
    RAISE EXCEPTION
      'Webhook identity writer context invalid: role %, public_usage %, inbox_select %, inbox_insert %, integrity_insert %',
      current_user,
      has_schema_privilege(current_user, 'public', 'USAGE'),
      has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'SELECT'),
      has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'INSERT'),
      has_table_privilege(current_user, 'public.prodx_payment_webhook_integrity_events', 'INSERT')
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.prodx_payment_webhook_events (
    provider,
    provider_event_id,
    event_type,
    payload_sha256,
    provider_reference,
    status
  )
  VALUES (
    v_provider,
    v_event_id,
    v_event_type,
    p_payload_sha256,
    v_provider_reference,
    'received'
  )
  ON CONFLICT (provider, provider_event_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, TRUE, FALSE;
    RETURN;
  END IF;

  SELECT e.id, e.organization_id, e.store_id, e.event_type, e.payload_sha256, e.provider_reference
    INTO v_id, v_stored_organization_id, v_stored_store_id,
         v_stored_event_type, v_stored_payload_sha256, v_stored_provider_reference
    FROM public.prodx_payment_webhook_events e
   WHERE e.provider = v_provider
     AND e.provider_event_id = v_event_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Conflicting payment webhook event disappeared during deduplication'
      USING ERRCODE = '40001';
  END IF;

  IF v_stored_event_type IS DISTINCT FROM v_event_type
     OR v_stored_payload_sha256 IS DISTINCT FROM p_payload_sha256
     OR v_stored_provider_reference IS DISTINCT FROM v_provider_reference THEN
    BEGIN
      INSERT INTO public.prodx_payment_webhook_integrity_events (
        event_row_id,
        organization_id,
        store_id,
        provider,
        provider_event_id,
        stored_event_type,
        incoming_event_type,
        stored_payload_sha256,
        incoming_payload_sha256,
        stored_provider_reference,
        incoming_provider_reference
      )
      VALUES (
        v_id,
        v_stored_organization_id,
        v_stored_store_id,
        v_provider,
        v_event_id,
        v_stored_event_type,
        v_event_type,
        v_stored_payload_sha256,
        p_payload_sha256,
        v_stored_provider_reference,
        v_provider_reference
      );
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
      IF v_constraint_name IS DISTINCT FROM 'prodx_payment_webhook_integrity_events_identity_unique' THEN
        RAISE;
      END IF;
    END;

    RETURN QUERY SELECT v_id, FALSE, TRUE;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_id, FALSE, FALSE;
END;
$function$;

ALTER FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT)
  OWNER TO prodx_webhook_integrity_writer;
REVOKE CREATE ON SCHEMA prodx_webhook_internal FROM prodx_webhook_integrity_writer;

-- Preserve the historical two-column RPC contract as an invoker-only wrapper.
CREATE OR REPLACE FUNCTION public.prodx_payment_webhook_record_event(
  p_provider TEXT,
  p_provider_event_id TEXT,
  p_event_type TEXT,
  p_payload_sha256 TEXT,
  p_provider_reference TEXT DEFAULT NULL
)
RETURNS TABLE(event_row_id UUID, inserted BOOLEAN)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, prodx_webhook_internal
AS $compat$
BEGIN
  RETURN QUERY
    SELECT event.event_row_id, event.inserted
      FROM prodx_webhook_internal.prodx_payment_webhook_record_event_v2(
        p_provider, p_provider_event_id, p_event_type, p_payload_sha256, p_provider_reference
      ) AS event;
END;
$compat$;

REVOKE ALL ON FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prodx_payment_webhook_record_event(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
DO $rpc_revoke$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT) FROM %I',
        role_name
      );
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.prodx_payment_webhook_record_event(TEXT, TEXT, TEXT, TEXT, TEXT) FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END;
$rpc_revoke$;
GRANT EXECUTE ON FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT) TO prodx_app;
GRANT EXECUTE ON FUNCTION public.prodx_payment_webhook_record_event(TEXT, TEXT, TEXT, TEXT, TEXT) TO prodx_app;

COMMENT ON TABLE public.prodx_payment_webhook_integrity_events IS
  'Private append-only evidence of signed provider webhook event-ID identity collisions. Contains hashes and envelope metadata only; never raw payloads.';

INSERT INTO public.prodx_schema_migrations(version)
VALUES ('0066_payment_webhook_event_identity_integrity')
ON CONFLICT (version) DO NOTHING;
 THEN
    RAISE EXCEPTION 'Invalid payment webhook event payload' USING ERRCODE = '22023';
  END IF;

  IF current_user <> 'prodx_webhook_integrity_writer'
     OR NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'INSERT')
     OR NOT has_table_privilege(current_user, 'public.prodx_payment_webhook_integrity_events', 'INSERT') THEN
    RAISE EXCEPTION
      'Webhook identity writer context invalid: role %, public_usage %, inbox_select %, inbox_insert %, integrity_insert %',
      current_user,
      has_schema_privilege(current_user, 'public', 'USAGE'),
      has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'SELECT'),
      has_table_privilege(current_user, 'public.prodx_payment_webhook_events', 'INSERT'),
      has_table_privilege(current_user, 'public.prodx_payment_webhook_integrity_events', 'INSERT')
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.prodx_payment_webhook_events (
    provider,
    provider_event_id,
    event_type,
    payload_sha256,
    provider_reference,
    status
  )
  VALUES (
    v_provider,
    v_event_id,
    v_event_type,
    p_payload_sha256,
    v_provider_reference,
    'received'
  )
  ON CONFLICT (provider, provider_event_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, TRUE, FALSE;
    RETURN;
  END IF;

  SELECT e.id, e.organization_id, e.store_id, e.event_type, e.payload_sha256, e.provider_reference
    INTO v_id, v_stored_organization_id, v_stored_store_id,
         v_stored_event_type, v_stored_payload_sha256, v_stored_provider_reference
    FROM public.prodx_payment_webhook_events e
   WHERE e.provider = v_provider
     AND e.provider_event_id = v_event_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Conflicting payment webhook event disappeared during deduplication'
      USING ERRCODE = '40001';
  END IF;

  IF v_stored_event_type IS DISTINCT FROM v_event_type
     OR v_stored_payload_sha256 IS DISTINCT FROM p_payload_sha256
     OR v_stored_provider_reference IS DISTINCT FROM v_provider_reference THEN
    INSERT INTO public.prodx_payment_webhook_integrity_events (
      event_row_id,
      organization_id,
      store_id,
      provider,
      provider_event_id,
      stored_event_type,
      incoming_event_type,
      stored_payload_sha256,
      incoming_payload_sha256,
      stored_provider_reference,
      incoming_provider_reference
    )
    VALUES (
      v_id,
      v_stored_organization_id,
      v_stored_store_id,
      v_provider,
      v_event_id,
      v_stored_event_type,
      v_event_type,
      v_stored_payload_sha256,
      p_payload_sha256,
      v_stored_provider_reference,
      v_provider_reference
    )
    ON CONFLICT (provider, provider_event_id, incoming_payload_sha256) DO NOTHING;

    RETURN QUERY SELECT v_id, FALSE, TRUE;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_id, FALSE, FALSE;
END;
$function$;

ALTER FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT)
  OWNER TO prodx_webhook_integrity_writer;
REVOKE CREATE ON SCHEMA prodx_webhook_internal FROM prodx_webhook_integrity_writer;

-- Preserve the historical two-column RPC contract as an invoker-only wrapper.
CREATE OR REPLACE FUNCTION public.prodx_payment_webhook_record_event(
  p_provider TEXT,
  p_provider_event_id TEXT,
  p_event_type TEXT,
  p_payload_sha256 TEXT,
  p_provider_reference TEXT DEFAULT NULL
)
RETURNS TABLE(event_row_id UUID, inserted BOOLEAN)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, prodx_webhook_internal
AS $compat$
BEGIN
  RETURN QUERY
    SELECT event.event_row_id, event.inserted
      FROM prodx_webhook_internal.prodx_payment_webhook_record_event_v2(
        p_provider, p_provider_event_id, p_event_type, p_payload_sha256, p_provider_reference
      ) AS event;
END;
$compat$;

REVOKE ALL ON FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prodx_payment_webhook_record_event(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
DO $rpc_revoke$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT) FROM %I',
        role_name
      );
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.prodx_payment_webhook_record_event(TEXT, TEXT, TEXT, TEXT, TEXT) FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END;
$rpc_revoke$;
GRANT EXECUTE ON FUNCTION prodx_webhook_internal.prodx_payment_webhook_record_event_v2(TEXT, TEXT, TEXT, TEXT, TEXT) TO prodx_app;
GRANT EXECUTE ON FUNCTION public.prodx_payment_webhook_record_event(TEXT, TEXT, TEXT, TEXT, TEXT) TO prodx_app;

COMMENT ON TABLE public.prodx_payment_webhook_integrity_events IS
  'Private append-only evidence of signed provider webhook event-ID identity collisions. Contains hashes and envelope metadata only; never raw payloads.';

INSERT INTO public.prodx_schema_migrations(version)
VALUES ('0066_payment_webhook_event_identity_integrity')
ON CONFLICT (version) DO NOTHING;
