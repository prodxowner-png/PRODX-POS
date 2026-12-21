import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../../db/migrations/0066_payment_webhook_event_identity_integrity.sql', import.meta.url),
  'utf8',
);

test('0066 records immutable webhook event identity collisions without storing raw payloads', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.prodx_payment_webhook_integrity_events/);
  assert.match(migration, /event_row_id UUID NOT NULL[\s\S]*?REFERENCES public\.prodx_payment_webhook_events\(id\) ON DELETE RESTRICT/);
  assert.match(migration, /organization_id UUID,[\s\S]*?store_id UUID/);
  assert.match(migration, /FOREIGN KEY \(store_id, organization_id\)[\s\S]*?REFERENCES public\.prodx_stores\(id, organization_id\)/);
  assert.match(migration, /stored_event_type TEXT NOT NULL/);
  assert.match(migration, /incoming_event_type TEXT NOT NULL/);
  assert.match(migration, /stored_payload_sha256 TEXT NOT NULL/);
  assert.match(migration, /incoming_payload_sha256 TEXT NOT NULL/);
  assert.match(migration, /UNIQUE \(provider, provider_event_id, incoming_payload_sha256\)/);
  assert.doesNotMatch(migration, /raw_payload|request_body|payload_json/i);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS prodx_payment_webhook_integrity_events_event_idx/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /CREATE POLICY prodx_payment_webhook_integrity_events_tenant_guard[\s\S]*?AS RESTRICTIVE[\s\S]*?FOR ALL TO prodx_app/);
  assert.match(migration, /CREATE POLICY prodx_app_tenant_isolation[\s\S]*?FOR ALL TO prodx_app/);
  assert.match(migration, /CREATE POLICY prodx_payment_webhook_integrity_events_writer_insert[\s\S]*?FOR INSERT TO prodx_webhook_integrity_writer[\s\S]*?current_user = 'prodx_webhook_integrity_writer'/);
  assert.doesNotMatch(migration, /FOR INSERT TO PUBLIC[\s\S]*?WITH CHECK \(true\)/);
  assert.match(migration, /GRANT INSERT ON TABLE public\.prodx_payment_webhook_integrity_events TO prodx_webhook_integrity_writer/);
});

test('0066 protects integrity evidence against UPDATE, DELETE, and TRUNCATE', () => {
  assert.match(migration, /BEFORE UPDATE OR DELETE ON public\.prodx_payment_webhook_integrity_events/);
  assert.match(migration, /BEFORE TRUNCATE ON public\.prodx_payment_webhook_integrity_events/);
  assert.match(migration, /ENABLE ALWAYS TRIGGER prodx_payment_webhook_integrity_events_immutable_guard/);
  assert.match(migration, /ENABLE ALWAYS TRIGGER prodx_payment_webhook_integrity_events_no_truncate_guard/);
  assert.match(migration, /RAISE EXCEPTION 'prodx_payment_webhook_integrity_events is append-only/);
  assert.equal((migration.match(/DROP TRIGGER IF EXISTS/g) ?? []).length, 2);
  assert.match(migration, /DROP POLICY IF EXISTS prodx_app_tenant_isolation/);
  assert.match(migration, /DROP POLICY IF EXISTS prodx_payment_webhook_integrity_events_writer_insert/);
});

test('0066 atomically compares the complete event identity and records mismatches in the same transaction', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION prodx_webhook_internal\.prodx_payment_webhook_record_event_v2/);
  assert.match(migration, /current_user <> 'prodx_webhook_integrity_writer'[\s\S]*?has_table_privilege\(current_user, 'public\.prodx_payment_webhook_integrity_events', 'INSERT'\)/);
  assert.match(migration, /RETURNS TABLE\(event_row_id UUID, inserted BOOLEAN, identity_conflict BOOLEAN\)/);
  assert.match(migration, /ON CONFLICT \(provider, provider_event_id\) DO NOTHING/);
  assert.match(migration, /EXCEPTION WHEN unique_violation THEN[\s\S]*?GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME[\s\S]*?prodx_payment_webhook_integrity_events_identity_unique/);
  assert.match(migration, /v_stored_event_type IS DISTINCT FROM v_event_type/);
  assert.match(migration, /v_stored_payload_sha256 IS DISTINCT FROM p_payload_sha256/);
  assert.match(migration, /v_stored_provider_reference IS DISTINCT FROM v_provider_reference/);
  assert.match(migration, /INSERT INTO public\.prodx_payment_webhook_integrity_events/);
  assert.match(migration, /RETURN QUERY SELECT v_id, FALSE, TRUE/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION prodx_webhook_internal\.prodx_payment_webhook_record_event_v2[\s\S]*?TO prodx_app/);
  assert.match(migration, /SECURITY INVOKER[\s\S]*?SET search_path = pg_catalog, public, prodx_webhook_internal/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.prodx_payment_webhook_record_event\([\s\S]*?RETURNS TABLE\(event_row_id UUID, inserted BOOLEAN\)/);
  assert.match(migration, /ALTER FUNCTION prodx_webhook_internal\.prodx_payment_webhook_record_event_v2[\s\S]*?OWNER TO prodx_webhook_integrity_writer/);
  assert.doesNotMatch(migration, /DROP FUNCTION public\.prodx_payment_webhook_record_event/);
  assert.match(migration, /VALUES \('0066_payment_webhook_event_identity_integrity'\)/);
});

test('0066 keeps the new integrity table and RPC least-privileged and replay-safe', () => {
  assert.match(migration, /REVOKE ALL ON TABLE public\.prodx_payment_webhook_integrity_events FROM PUBLIC/);
  assert.match(migration, /FOREACH role_name IN ARRAY ARRAY\['anon', 'authenticated', 'service_role', 'prodx_app'\][\s\S]*?REVOKE ALL ON TABLE public\.prodx_payment_webhook_integrity_events FROM %I/);
  assert.match(migration, /REVOKE ALL ON FUNCTION prodx_webhook_internal\.prodx_payment_webhook_record_event_v2[\s\S]*?FROM PUBLIC/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.prodx_payment_webhook_record_event\([\s\S]*?FROM PUBLIC/);
  assert.ok(migration.includes("ARRAY['anon', 'authenticated', 'service_role']"));
  assert.match(migration, /CREATE ROLE prodx_webhook_integrity_writer NOSUPERUSER NOCREATEDB NOCREATEROLE NOLOGIN NOINHERIT NOREPLICATION NOBYPASSRLS/);
  assert.match(migration, /ALTER ROLE prodx_webhook_integrity_writer NOSUPERUSER NOCREATEDB NOCREATEROLE NOLOGIN NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD NULL/);
  assert.match(migration, /CREATE SCHEMA IF NOT EXISTS prodx_webhook_internal/);
  assert.match(migration, /REVOKE CREATE ON SCHEMA prodx_webhook_internal FROM prodx_webhook_integrity_writer/);
  assert.match(migration, /GRANT USAGE ON SCHEMA prodx_webhook_internal TO prodx_app, prodx_webhook_integrity_writer/);
  assert.match(migration, /GRANT USAGE ON SCHEMA public TO prodx_webhook_integrity_writer/);
  assert.match(migration, /OR m.member = \(SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'prodx_webhook_integrity_writer'\)/);
});
