#!/usr/bin/env bash
set -euo pipefail

: "${ADMIN_DATABASE_URL:?ADMIN_DATABASE_URL must point to a disposable local PostgreSQL admin database}"

# Validate the URI and libpq environment before any CREATE/DROP DATABASE command.
node "$(dirname "${BASH_SOURCE[0]}")/assert-local-postgres-url.mjs" "$ADMIN_DATABASE_URL"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUFFIX="$(printf '%s' "${GITHUB_RUN_ID:-local}_$$" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_')"
SINGLE_DB="prodx_resolution_single_${SUFFIX}"
AMBIGUOUS_DB="prodx_resolution_ambiguous_${SUFFIX}"
LEGACY_AMBIGUOUS_DB="prodx_resolution_legacy_ambiguous_${SUFFIX}"
RLS_GUARD_DB="prodx_resolution_rls_guard_${SUFFIX}"
RLS_GUARD_ROLE="prodx_resolution_rls_guard_${SUFFIX}"

make_database_url() {
  node -e 'const u=new URL(process.env.ADMIN_DATABASE_URL);u.pathname="/"+process.argv[1];process.stdout.write(u.toString())' "$1"
}

cleanup() {
  psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS ${SINGLE_DB} WITH (FORCE)" >/dev/null 2>&1 || true
  psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS ${AMBIGUOUS_DB} WITH (FORCE)" >/dev/null 2>&1 || true
  psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS ${LEGACY_AMBIGUOUS_DB} WITH (FORCE)" >/dev/null 2>&1 || true
  psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS ${RLS_GUARD_DB} WITH (FORCE)" >/dev/null 2>&1 || true
  psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "DROP ROLE IF EXISTS ${RLS_GUARD_ROLE}" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

create_database() {
  local db="$1"
  psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${db} TEMPLATE template0"
}

apply_base_migrations() {
  local url="$1"
  local migration
  for migration in \
    001_pos_ledger.sql \
    002_store_scoped_inventory.sql \
    003_failed_sequence_recovery.sql \
    004_terminal_retry_attempt_audit.sql \
    005_terminal_failure_sale_snapshot.sql \
    006_terminal_recovery_role_separation.sql \
    007_terminal_quarantine_and_retry_fk.sql \
    008_quarantine_void_disposition.sql \
    009_quarantine_sale_insert_serialization.sql; do
    psql "$url" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/$migration"
  done
}

seed_single_resolution() {
  psql "$1" -X -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO public.pos_stores(id,tenant_id,name)
VALUES ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','single-order-fixture');
INSERT INTO public.terminal_sequence_failures(
  id,tenant_id,terminal_id,store_id,terminal_seq_no,sale_id,idempotency_key,
  receipt_id,payload_hash,hlc_physical_ms,hlc_logical,failure_code
) VALUES (
  '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001',1,
  '10000000-0000-4000-8000-000000000005','single-order-idempotency-0001',
  '10000000-0000-4000-8000-000000000006',repeat('a',64),1,0,'INSUFFICIENT_STOCK'
);
INSERT INTO public.terminal_sequence_resolutions(
  resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,
  payload_hash,disposition,request_id,actor_id,actor_subject,reason,created_at
) VALUES (
  '10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000004',1,
  '10000000-0000-4000-8000-000000000003','single-order-idempotency-0001',repeat('a',64),
  'RETRY','10000000-0000-4000-8000-000000000008',
  '10000000-0000-4000-8000-000000000009','fixture-operator','single legacy resolution',
  '2026-01-02 00:00:00+00'
);
SQL
}

seed_ambiguous_resolutions() {
  psql "$1" -X -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO public.pos_stores(id,tenant_id,name)
VALUES ('20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','ambiguous-order-fixture');
INSERT INTO public.terminal_sequence_failures(
  id,tenant_id,terminal_id,store_id,terminal_seq_no,sale_id,idempotency_key,
  receipt_id,payload_hash,hlc_physical_ms,hlc_logical,failure_code
) VALUES (
  '20000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000001',1,
  '20000000-0000-4000-8000-000000000005','ambiguous-order-idempotency-0001',
  '20000000-0000-4000-8000-000000000006',repeat('b',64),1,0,'INSUFFICIENT_STOCK'
);
-- Insert A first but give it a later transaction timestamp; insert B second with
-- an earlier timestamp. created_at therefore cannot prove the serialized order.
INSERT INTO public.terminal_sequence_resolutions(
  resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,
  payload_hash,disposition,request_id,actor_id,actor_subject,reason,created_at
) VALUES (
  '20000000-0000-4000-8000-000000000007','20000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000004',1,
  '20000000-0000-4000-8000-000000000003','ambiguous-order-idempotency-0001',repeat('b',64),
  'RETRY','20000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000009','fixture-operator','first inserted later timestamp',
  '2026-01-02 00:00:00+00'
);
INSERT INTO public.terminal_sequence_resolutions(
  resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,
  payload_hash,disposition,request_id,actor_id,actor_subject,reason,created_at
) VALUES (
  '20000000-0000-4000-8000-00000000000a','20000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000004',1,
  '20000000-0000-4000-8000-000000000003','ambiguous-order-idempotency-0001',repeat('b',64),
  'RETRY','20000000-0000-4000-8000-00000000000b',
  '20000000-0000-4000-8000-000000000009','fixture-operator','second inserted earlier timestamp',
  '2026-01-01 00:00:00+00'
);
SQL
}

assert_scalar() {
  local url="$1" sql="$2" expected="$3" actual
  actual="$(psql "$url" -X -v ON_ERROR_STOP=1 -Atq -c "$sql")"
  if [[ "$actual" != "$expected" ]]; then
    printf 'ASSERTION_FAILED expected=%s actual=%s sql=%s\n' "$expected" "$actual" "$sql" >&2
    return 1
  fi
}

# A DDL-capable table owner without BYPASSRLS must not validate an invisible subset.
# Both migrations must fail transactionally instead of backfilling or validating
# a partial view of FORCE-RLS source rows.
create_database "$RLS_GUARD_DB"
RLS_GUARD_URL="$(make_database_url "$RLS_GUARD_DB")"
apply_base_migrations "$RLS_GUARD_URL"
seed_single_resolution "$RLS_GUARD_URL"
psql "$RLS_GUARD_URL" -X -v ON_ERROR_STOP=1 -q <<SQL
CREATE ROLE $RLS_GUARD_ROLE NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE,CREATE ON SCHEMA public TO $RLS_GUARD_ROLE;
GRANT EXECUTE ON FUNCTION public.prevent_ledger_mutation() TO $RLS_GUARD_ROLE;
ALTER TABLE public.terminal_sequence_resolutions OWNER TO $RLS_GUARD_ROLE;
SQL
ERROR_LOG="$(mktemp)"
if psql "$RLS_GUARD_URL" -X -v ON_ERROR_STOP=1 -q -c "SET ROLE $RLS_GUARD_ROLE" -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: migration 010 accepted a non-BYPASSRLS role with FORCE-RLS source tables.' >&2
  exit 1
fi
if ! grep -q 'query would be affected by row-level security policy' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: migration 010 non-BYPASSRLS role failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
assert_scalar "$RLS_GUARD_URL" "SELECT to_regclass('public.terminal_sequence_resolution_order') IS NULL" "t"
assert_scalar "$RLS_GUARD_URL" "SELECT to_regclass('public.terminal_sequence_resolution_generation_seq') IS NULL" "t"
assert_scalar "$RLS_GUARD_URL" "SELECT count(*) FROM public.terminal_sequence_resolutions" "1"
printf '%s\n' 'PASS: migration 010 fails closed for a non-BYPASSRLS role and rolls back its mapping and sequence.'

# Apply 010 as the disposable-database administrator, then make the same role own
# both FORCE-RLS tables to verify migration 011 cannot validate a filtered subset.
psql "$RLS_GUARD_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql"
psql "$RLS_GUARD_URL" -X -v ON_ERROR_STOP=1 -q <<SQL
ALTER TABLE public.terminal_sequence_resolution_order OWNER TO $RLS_GUARD_ROLE;
GRANT SELECT ON SEQUENCE public.terminal_sequence_resolution_generation_seq TO $RLS_GUARD_ROLE;
SQL
ERROR_LOG="$(mktemp)"
if psql "$RLS_GUARD_URL" -X -v ON_ERROR_STOP=1 -q -c "SET ROLE $RLS_GUARD_ROLE" -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: migration 011 accepted a non-BYPASSRLS role with FORCE-RLS source tables.' >&2
  exit 1
fi
if ! grep -q 'query would be affected by row-level security policy' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: migration 011 non-BYPASSRLS role failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
assert_scalar "$RLS_GUARD_URL" "SELECT to_regclass('public.terminal_sequence_resolution_order_validation') IS NULL" "t"
assert_scalar "$RLS_GUARD_URL" "SELECT count(*) FROM public.terminal_sequence_resolutions" "1"
assert_scalar "$RLS_GUARD_URL" "SELECT count(*) FROM public.terminal_sequence_resolution_order" "1"
printf '%s\n' 'PASS: migration 011 fails closed for a non-BYPASSRLS role and rolls back the watermark.'

create_database "$SINGLE_DB"
SINGLE_URL="$(make_database_url "$SINGLE_DB")"
apply_base_migrations "$SINGLE_URL"
seed_single_resolution "$SINGLE_URL"
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql"
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql"
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql"
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql"

# The validation watermark is internal append-only control metadata.
ERROR_LOG="$(mktemp)"
if psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -c "UPDATE public.terminal_sequence_resolution_order_validation SET validated_through_generation=0 WHERE id=true" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: validation watermark UPDATE unexpectedly succeeded.' >&2
  exit 1
fi
if ! grep -q 'append-only table: mutation is forbidden' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: validation watermark UPDATE failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
ERROR_LOG="$(mktemp)"
if psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -c "DELETE FROM public.terminal_sequence_resolution_order_validation WHERE id=true" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: validation watermark DELETE unexpectedly succeeded.' >&2
  exit 1
fi
if ! grep -q 'append-only table: mutation is forbidden' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: validation watermark DELETE failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
assert_scalar "$SINGLE_URL" "SELECT validated_through_generation FROM public.terminal_sequence_resolution_order_validation WHERE id=true" "1"
assert_scalar "$SINGLE_URL" "SELECT count(*) FROM public.terminal_sequence_resolution_order" "1"
assert_scalar "$SINGLE_URL" "SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='10000000-0000-4000-8000-000000000007'" "1"

# A post-migration resolution with an intentionally older created_at must still
# receive a strictly newer generation from the INSERT trigger.
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO public.terminal_sequence_resolutions(
  resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,
  payload_hash,disposition,request_id,actor_id,actor_subject,reason,created_at
) VALUES (
  '10000000-0000-4000-8000-00000000000a','10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000004',1,
  '10000000-0000-4000-8000-000000000003','single-order-idempotency-0001',repeat('a',64),
  'RETRY','10000000-0000-4000-8000-00000000000b',
  '10000000-0000-4000-8000-000000000009','fixture-operator','post-migration insert',
  '2000-01-01 00:00:00+00'
);
SQL
assert_scalar "$SINGLE_URL" "SELECT (SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='10000000-0000-4000-8000-00000000000a') > (SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='10000000-0000-4000-8000-000000000007')" "t"
# A legitimate retry appended after the validated watermark remains ordered and
# does not make migration 011 fail on an idempotent rerun.
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql"
assert_scalar "$SINGLE_URL" "SELECT count(*) FROM public.terminal_sequence_resolution_order_validation WHERE id=true" "1"
assert_scalar "$SINGLE_URL" "SELECT (SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='10000000-0000-4000-8000-00000000000a') > (SELECT validated_through_generation FROM public.terminal_sequence_resolution_order_validation WHERE id=true)" "t"

# A disabled or replica-only source trigger must fail closed: PostgreSQL origin
# transactions would otherwise stop appending monotonic resolution generations.
for trigger_mode in disabled replica; do
  if [[ "$trigger_mode" == disabled ]]; then
    psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -c 'ALTER TABLE public.terminal_sequence_resolutions DISABLE TRIGGER trg_record_terminal_sequence_resolution_order'
    expected_enabled_state='D'
  else
    psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -c 'ALTER TABLE public.terminal_sequence_resolutions ENABLE REPLICA TRIGGER trg_record_terminal_sequence_resolution_order'
    expected_enabled_state='R'
  fi

  ERROR_LOG="$(mktemp)"
  if psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 --set=VERBOSITY=verbose -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql" >"$ERROR_LOG" 2>&1; then
    cat "$ERROR_LOG" >&2
    rm -f "$ERROR_LOG"
    echo "FAIL: migration 011 accepted a source trigger in '$trigger_mode' mode." >&2
    exit 1
  fi
  if ! grep -q 'TERMINAL_SEQUENCE_RESOLUTION_ORDER_TRIGGER_NOT_ACTIVE_OR_MISCONFIGURED' "$ERROR_LOG" || ! grep -q '55000' "$ERROR_LOG"; then
    cat "$ERROR_LOG" >&2
    rm -f "$ERROR_LOG"
    echo "FAIL: inactive source trigger failed for an unexpected reason ('$trigger_mode')." >&2
    exit 1
  fi
  rm -f "$ERROR_LOG"
  assert_scalar "$SINGLE_URL" "SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.terminal_sequence_resolutions'::regclass AND tgname='trg_record_terminal_sequence_resolution_order'" "$expected_enabled_state"
done

psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -c 'ALTER TABLE public.terminal_sequence_resolutions ENABLE TRIGGER trg_record_terminal_sequence_resolution_order'
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql"
assert_scalar "$SINGLE_URL" "SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.terminal_sequence_resolutions'::regclass AND tgname='trg_record_terminal_sequence_resolution_order'" "O"
printf '%s\n' 'PASS: migration 011 rejects disabled and replica-only resolution-order triggers.'

# A pre-existing mapping must still match its source resolution. Simulate catalog
# corruption as the disposable-database admin while bypassing the immutable trigger.
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q <<'SQL'
ALTER TABLE public.terminal_sequence_resolution_order DISABLE TRIGGER trg_terminal_sequence_resolution_order_immutable;
UPDATE public.terminal_sequence_resolution_order
   SET terminal_seq_no=terminal_seq_no+1
 WHERE resolution_id='10000000-0000-4000-8000-000000000007';
ALTER TABLE public.terminal_sequence_resolution_order ENABLE TRIGGER trg_terminal_sequence_resolution_order_immutable;
SQL
ERROR_LOG="$(mktemp)"
if psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 --set=VERBOSITY=verbose -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: mismatched existing mapping unexpectedly migrated.' >&2
  exit 1
fi
if ! grep -q 'TERMINAL_SEQUENCE_RESOLUTION_ORDER_MAPPING_INCOMPLETE' "$ERROR_LOG" || ! grep -q '55000' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: mismatched mapping failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q <<'SQL'
ALTER TABLE public.terminal_sequence_resolution_order DISABLE TRIGGER trg_terminal_sequence_resolution_order_immutable;
UPDATE public.terminal_sequence_resolution_order
   SET terminal_seq_no=1
 WHERE resolution_id='10000000-0000-4000-8000-000000000007';
ALTER TABLE public.terminal_sequence_resolution_order ENABLE TRIGGER trg_terminal_sequence_resolution_order_immutable;
SQL

# A pre-existing mapping with a missing INSERT trigger is not accepted as a
# completed migration; otherwise a rerun could silently stop recording order.
psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 -q -c 'DROP TRIGGER trg_record_terminal_sequence_resolution_order ON public.terminal_sequence_resolutions'
ERROR_LOG="$(mktemp)"
if psql "$SINGLE_URL" -X -v ON_ERROR_STOP=1 --set=VERBOSITY=verbose -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: incomplete existing mapping unexpectedly migrated.' >&2
  exit 1
fi
if ! grep -q 'TERMINAL_SEQUENCE_RESOLUTION_ORDER_MAPPING_INCOMPLETE' "$ERROR_LOG" || ! grep -q '55000' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: incomplete mapping failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
assert_scalar "$SINGLE_URL" "SELECT count(*) FROM public.terminal_sequence_resolution_order" "2"
printf '%s\n' 'PASS: single legacy row backfills; rerun is idempotent; new inserts use generation order; incomplete mapping fails closed.'

create_database "$AMBIGUOUS_DB"
AMBIGUOUS_URL="$(make_database_url "$AMBIGUOUS_DB")"
apply_base_migrations "$AMBIGUOUS_URL"
seed_ambiguous_resolutions "$AMBIGUOUS_URL"
ERROR_LOG="$(mktemp)"
if psql "$AMBIGUOUS_URL" -X -v ON_ERROR_STOP=1 --set=VERBOSITY=verbose -f "$ROOT_DIR/migrations/010_terminal_sequence_resolution_generation.sql" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: ambiguous legacy history unexpectedly migrated.' >&2
  exit 1
fi
if ! grep -q 'TERMINAL_SEQUENCE_RESOLUTION_ORDER_BACKFILL_AMBIGUOUS' "$ERROR_LOG" || ! grep -q '55000' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: migration failed for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
assert_scalar "$AMBIGUOUS_URL" "SELECT count(*) FROM public.terminal_sequence_resolutions" "2"
assert_scalar "$AMBIGUOUS_URL" "SELECT to_regclass('public.terminal_sequence_resolution_order') IS NULL" "t"
assert_scalar "$AMBIGUOUS_URL" "SELECT to_regclass('public.terminal_sequence_resolution_generation_seq') IS NULL" "t"
assert_scalar "$AMBIGUOUS_URL" "SELECT count(*) FROM pg_trigger WHERE tgrelid='public.terminal_sequence_resolutions'::regclass AND tgname='trg_record_terminal_sequence_resolution_order'" "0"
printf '%s\n' 'PASS: ambiguous multi-resolution legacy history fails closed with complete transactional rollback.'

# Simulate a database that already ran the original migration 010: the mapping
# table and INSERT trigger exist before multiple resolutions are present. The
# forward migration must reject this unprovable legacy ordering without changing
# either append-only ledger.
create_database "$LEGACY_AMBIGUOUS_DB"
LEGACY_AMBIGUOUS_URL="$(make_database_url "$LEGACY_AMBIGUOUS_DB")"
apply_base_migrations "$LEGACY_AMBIGUOUS_URL"
seed_ambiguous_resolutions "$LEGACY_AMBIGUOUS_URL"
# Reproduce the exact legacy migration 010 already present in the parent stack.
psql "$LEGACY_AMBIGUOUS_URL" -X -v ON_ERROR_STOP=1 -q -f "$ROOT_DIR/scripts/fixtures/010_legacy_terminal_sequence_resolution_generation.sql"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT count(*) FROM public.terminal_sequence_resolutions" "2"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT count(*) FROM public.terminal_sequence_resolution_order" "2"
# The second inserted row has the earlier created_at and was incorrectly ranked first.
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='20000000-0000-4000-8000-000000000007'" "2"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='20000000-0000-4000-8000-00000000000a'" "1"
ERROR_LOG="$(mktemp)"
if psql "$LEGACY_AMBIGUOUS_URL" -X -v ON_ERROR_STOP=1 --set=VERBOSITY=verbose -f "$ROOT_DIR/migrations/011_terminal_sequence_resolution_legacy_order_guard.sql" >"$ERROR_LOG" 2>&1; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: forward migration accepted ambiguous pre-existing resolution ordering.' >&2
  exit 1
fi
if ! grep -q 'TERMINAL_SEQUENCE_RESOLUTION_ORDER_LEGACY_AMBIGUOUS' "$ERROR_LOG" || ! grep -q '55000' "$ERROR_LOG"; then
  cat "$ERROR_LOG" >&2
  rm -f "$ERROR_LOG"
  echo 'FAIL: forward migration rejected ambiguous history for an unexpected reason.' >&2
  exit 1
fi
rm -f "$ERROR_LOG"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT count(*) FROM public.terminal_sequence_resolutions" "2"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT count(*) FROM public.terminal_sequence_resolution_order" "2"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT to_regclass('public.terminal_sequence_resolution_order_validation') IS NULL" "t"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='20000000-0000-4000-8000-000000000007'" "2"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT generation FROM public.terminal_sequence_resolution_order WHERE resolution_id='20000000-0000-4000-8000-00000000000a'" "1"
assert_scalar "$LEGACY_AMBIGUOUS_URL" "SELECT count(*) FROM pg_trigger WHERE tgrelid='public.terminal_sequence_resolutions'::regclass AND tgname='trg_record_terminal_sequence_resolution_order' AND NOT tgisinternal" "1"
printf '%s\n' 'PASS: forward migration rejects ambiguous pre-existing mappings without mutating either append-only ledger.'
