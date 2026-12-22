#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  cat <<'EOF' >&2
Usage: scripts/verify-postgres-backup-restore.sh [options]

Options:
  --source <url>               Source PostgreSQL URL (default: $SOURCE_DATABASE_URL or $DATABASE_URL)
  --target <url>               Target PostgreSQL URL (default: $TARGET_DATABASE_URL)
  --report <path>              Optional file path to write sanitized JSON drill report
  --docker-container <name>    Optional Docker container running PostgreSQL (default: $PG_DOCKER_CONTAINER)
  (Guard counts follow applied migrations: 36/1/4 baseline; 37/2/5 at 0065; 38/3/7 at 0066)
  --allow-non-local            Explicitly allow non-local database hosts (unsafe for production)
  -h, --help                   Show this help message
EOF
}

SOURCE_URL="${SOURCE_DATABASE_URL:-${DATABASE_URL:-}}"
TARGET_URL="${TARGET_DATABASE_URL:-}"
REPORT_PATH=""
DOCKER_CONTAINER="${PG_DOCKER_CONTAINER:-}"
ALLOW_NON_LOCAL="${PRODX_DRILL_ALLOW_NON_LOCAL:-false}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --source)
      SOURCE_URL="${2:-}"
      shift 2
      ;;
    --target)
      TARGET_URL="${2:-}"
      shift 2
      ;;
    --report)
      REPORT_PATH="${2:-}"
      shift 2
      ;;
    --docker-container)
      DOCKER_CONTAINER="${2:-}"
      shift 2
      ;;
    --allow-non-local)
      ALLOW_NON_LOCAL="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 2
      ;;
  esac
done

if [[ -z "${SOURCE_URL}" || -z "${TARGET_URL}" ]]; then
  echo "ERROR: Both source (--source / SOURCE_DATABASE_URL / DATABASE_URL) and target (--target / TARGET_DATABASE_URL) are required." >&2
  exit 2
fi

if [[ "${SOURCE_URL}" == "${TARGET_URL}" ]]; then
  echo "ERROR: Source and target database URLs must be different." >&2
  exit 2
fi

extract_host() {
  local url="$1"
  local authority="${url#*://}"
  authority="${authority%%/*}"
  authority="${authority%%\?*}"
  authority="${authority##*@}"
  if [[ "${authority}" == \[*\]* ]]; then
    authority="${authority#\[}"
    echo "${authority%%\]*}"
  else
    echo "${authority%%:*}"
  fi
}

is_local_host() {
  local host="$1"
  case "${host}" in
    localhost|127.0.0.1|::1|host.docker.internal)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

SOURCE_HOST="$(extract_host "${SOURCE_URL}")"
TARGET_HOST="$(extract_host "${TARGET_URL}")"

if [[ "${ALLOW_NON_LOCAL}" != "true" ]]; then
  if ! is_local_host "${SOURCE_HOST}" || ! is_local_host "${TARGET_HOST}"; then
    echo "ERROR: Refusing to run backup/restore drill against non-local database host without --allow-non-local." >&2
    exit 2
  fi
fi

# When executing inside a Docker container, localhost:<mapped_port> maps to 127.0.0.1:5432 inside the container.
rewrite_url_for_docker() {
  local url="$1"
  local proto="${url%%://*}"
  local rest="${url#*://}"
  local authority="${rest%%/*}"
  local path_and_query="${rest#*/}"
  local userinfo=""
  local hostport="${authority}"
  if [[ "${authority}" == *@* ]]; then
    userinfo="${authority%@*}@"
    hostport="${authority##*@}"
  fi
  local host="${hostport%%:*}"
  if [[ "${host}" == "127.0.0.1" || "${host}" == "localhost" ]]; then
    echo "${proto}://${userinfo}127.0.0.1:5432/${path_and_query}"
  else
    echo "${url}"
  fi
}

EXEC_SOURCE_URL="${SOURCE_URL}"
EXEC_TARGET_URL="${TARGET_URL}"
DUMP_FILE=""

if [[ -z "${DOCKER_CONTAINER}" ]] && command -v docker >/dev/null 2>&1; then
  SOURCE_AUTHORITY="${SOURCE_URL#*://}"
  SOURCE_AUTHORITY="${SOURCE_AUTHORITY%%/*}"
  SOURCE_AUTHORITY="${SOURCE_AUTHORITY%%\?*}"
  SOURCE_AUTHORITY="${SOURCE_AUTHORITY##*@}"
  SOURCE_PORT="5432"
  if [[ "${SOURCE_AUTHORITY}" == *:* ]]; then
    SOURCE_PORT="${SOURCE_AUTHORITY##*:}"
  fi
  DETECTED_CONTAINER="$(docker ps --format '{{.Names}}\t{{.Ports}}' 2>/dev/null | awk -F'\t' -v pat=":${SOURCE_PORT}->5432/tcp" '$2 ~ pat { print $1; exit }')"
  if [[ -n "${DETECTED_CONTAINER}" ]]; then
    DOCKER_CONTAINER="${DETECTED_CONTAINER}"
  fi
fi

if [[ -n "${DOCKER_CONTAINER}" ]]; then
  EXEC_SOURCE_URL="$(rewrite_url_for_docker "${SOURCE_URL}")"
  EXEC_TARGET_URL="$(rewrite_url_for_docker "${TARGET_URL}")"
  DUMP_FILE="/tmp/prodx-dr-drill-$$.dump"
else
  for bin in pg_dump pg_restore psql; do
    if ! command -v "${bin}" >/dev/null 2>&1; then
      echo "ERROR: Required command '${bin}' not found on PATH. Install postgresql-client or pass --docker-container <name>." >&2
      exit 2
    fi
  done
  WORK_DIR="$(mktemp -d "${TMPDIR:-/var/tmp}/prodx-dr-drill.XXXXXX")"
  DUMP_FILE="${WORK_DIR}/prodx-dr-drill.dump"
fi

cleanup() {
  if [[ -n "${DOCKER_CONTAINER}" ]]; then
    docker exec "${DOCKER_CONTAINER}" rm -f "${DUMP_FILE}" >/dev/null 2>&1 || true
  elif [[ -n "${WORK_DIR:-}" && -d "${WORK_DIR}" ]]; then
    rm -rf "${WORK_DIR}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

run_pg() {
  if [[ -n "${DOCKER_CONTAINER}" ]]; then
    docker exec -i "${DOCKER_CONTAINER}" "$@"
  else
    "$@"
  fi
}

psql_scalar() {
  local db_url="$1"
  local sql="$2"
  run_pg psql "${db_url}" --tuples-only --no-align --set ON_ERROR_STOP=1 --command "${sql}" | tr -d '[:space:]'
}

now_ms() {
  if date +%s%3N >/dev/null 2>&1 && [[ "$(date +%s%3N)" =~ ^[0-9]+$ ]]; then
    date +%s%3N
  else
    echo "$(( $(date +%s) * 1000 ))"
  fi
}

# Detect migration 0065 from the authoritative migration ledger, not a manually-created table.
HAS_0065="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM public.prodx_schema_migrations WHERE version = '0065_payment_webhook_inbox_and_discount_force_rls';")"
WEBHOOK_TABLE_EXISTS="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'prodx_payment_webhook_events';")"
if [[ "${HAS_0065}" -ne "${WEBHOOK_TABLE_EXISTS}" ]]; then
  echo "ERROR: Migration 0065 ledger state and prodx_payment_webhook_events table presence do not match." >&2
  exit 1
fi
INTEGRITY_TABLE_EXISTS="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'prodx_payment_webhook_integrity_events';")"
HAS_0066="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM public.prodx_schema_migrations WHERE version = '0066_payment_webhook_event_identity_integrity';")"
if [[ "${HAS_0066}" -ne "${INTEGRITY_TABLE_EXISTS}" ]]; then
  echo "ERROR: Migration 0066 ledger state and integrity event table presence do not match." >&2
  exit 1
fi
if [[ "${HAS_0066}" -eq 1 && "${HAS_0065}" -ne 1 ]]; then
  echo "ERROR: Migration 0066 cannot be present without migration 0065." >&2
  exit 1
fi

# pg_dump --no-owner/--no-acl does not carry cluster roles. Ensure role names exist
# on the restore target before pg_restore creates policies that reference them.
run_pg psql "${EXEC_TARGET_URL}" --set ON_ERROR_STOP=1 <<'SQL'
DO $restore_roles$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY[
    'anon', 'authenticated', 'service_role', 'prodx_app', 'prodx_webhook_integrity_writer'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT NOBYPASSRLS', role_name);
    END IF;
  END LOOP;
END;
$restore_roles$;
SQL

SOURCE_FORCE_RLS_COUNT="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('prodx_discount_policies','prodx_payment_webhook_events','prodx_payment_webhook_integrity_events') AND c.relforcerowsecurity IS TRUE;")"

# 1. Dump source database
DUMP_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
DUMP_START_MS="$(now_ms)"
run_pg pg_dump "${EXEC_SOURCE_URL}" \
  --format=custom \
  --no-owner \
  --no-acl \
  --file "${DUMP_FILE}"
DUMP_END_MS="$(now_ms)"
DUMP_FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
DUMP_DURATION_MS="$((DUMP_END_MS - DUMP_START_MS))"

if [[ -n "${DOCKER_CONTAINER}" ]]; then
  DUMP_BYTES="$(docker exec "${DOCKER_CONTAINER}" sh -c "wc -c < '${DUMP_FILE}'" | tr -d '[:space:]')"
else
  DUMP_BYTES="$(wc -c < "${DUMP_FILE}" | tr -d '[:space:]')"
fi

if [[ -z "${DUMP_BYTES}" || "${DUMP_BYTES}" -le 0 ]]; then
  echo "ERROR: Dump file is empty." >&2
  exit 1
fi

# 2. Restore into target database
RESTORE_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
RESTORE_START_MS="$(now_ms)"
run_pg pg_restore \
  --dbname="${EXEC_TARGET_URL}" \
  --clean \
  --if-exists \
  --no-owner \
  --no-acl \
  --exit-on-error \
  "${DUMP_FILE}"

# Restore 0066 ownership/ACLs after --no-owner/--no-acl restored the database objects.
if [[ "${HAS_0066}" -eq 1 ]]; then
  MIGRATION_0066_FILE="${REPO_ROOT}/db/migrations/0066_payment_webhook_event_identity_integrity.sql"
  if [[ ! -f "${MIGRATION_0066_FILE}" ]]; then
    echo "ERROR: Source has migration 0066 but its local SQL file is missing." >&2
    exit 1
  fi
  run_pg psql "${EXEC_TARGET_URL}" --set ON_ERROR_STOP=1 < "${MIGRATION_0066_FILE}"
fi

RESTORE_END_MS="$(now_ms)"
RESTORE_FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
RESTORE_DURATION_MS="$((RESTORE_END_MS - RESTORE_START_MS))"

# 3. Verify schema, migrations, RLS, FORCE RLS, and immutable triggers
PUBLIC_TABLE_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")"
SOURCE_MIGRATION_COUNT="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM public.prodx_schema_migrations;")"
TARGET_MIGRATION_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM public.prodx_schema_migrations;")"

if [[ "${TARGET_MIGRATION_COUNT}" -lt 40 || "${TARGET_MIGRATION_COUNT}" -ne "${SOURCE_MIGRATION_COUNT}" ]]; then
  echo "ERROR: Migration count mismatch or below threshold (source=${SOURCE_MIGRATION_COUNT}, target=${TARGET_MIGRATION_COUNT})." >&2
  exit 1
fi

UNPROTECTED_PRODX_TABLES="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND left(c.relname, 6) = 'prodx_' AND NOT c.relrowsecurity;")"
if [[ "${UNPROTECTED_PRODX_TABLES}" -ne 0 ]]; then
  echo "ERROR: Expected 0 unprotected public.prodx_* tables after restore, found ${UNPROTECTED_PRODX_TABLES}." >&2
  exit 1
fi

BASELINE_RLS_TABLES_SQL="'prodx_organizations','prodx_stores','prodx_users','prodx_user_credentials','prodx_roles','prodx_role_permissions','prodx_store_memberships','prodx_user_roles','prodx_devices','prodx_sessions','prodx_security_audit_events','prodx_categories','prodx_products','prodx_registers','prodx_shifts','prodx_orders','prodx_order_items','prodx_payments','prodx_inventory_ledger','prodx_cash_movements','prodx_audit_log','prodx_refunds','prodx_refund_items','prodx_payment_attempts','prodx_supervisor_authorizations','prodx_shift_operations','prodx_voids','prodx_inventory_adjustments','prodx_timeclock_credentials','prodx_timeclock_records','prodx_timeclock_operations','prodx_timeclock_auth_attempts','prodx_catalog_pricing_operations','prodx_catalog_import_operations','prodx_tasks','prodx_discount_policies'"
ALL_37_RLS_TABLES_SQL="${BASELINE_RLS_TABLES_SQL},'prodx_payment_webhook_events'"
ALL_38_RLS_TABLES_SQL="${ALL_37_RLS_TABLES_SQL},'prodx_payment_webhook_integrity_events'"

if [[ "${HAS_0065}" -eq 1 ]]; then
  EXPECTED_RLS_COUNT=37
  RLS_QUERY_LIST="${ALL_37_RLS_TABLES_SQL}"
else
  EXPECTED_RLS_COUNT=36
  RLS_QUERY_LIST="${BASELINE_RLS_TABLES_SQL}"
fi
if [[ "${HAS_0066}" -eq 1 ]]; then
  EXPECTED_RLS_COUNT=38
  RLS_QUERY_LIST="${ALL_38_RLS_TABLES_SQL}"
fi

RLS_ENABLED_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN (${RLS_QUERY_LIST}) AND c.relrowsecurity IS TRUE;")"
if [[ "${RLS_ENABLED_COUNT}" -ne "${EXPECTED_RLS_COUNT}" ]]; then
  echo "ERROR: Expected ${EXPECTED_RLS_COUNT} tenant-sensitive tables with RLS enabled after restore, found ${RLS_ENABLED_COUNT}." >&2
  exit 1
fi

FORCE_RLS_ENABLED_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('prodx_discount_policies','prodx_payment_webhook_events','prodx_payment_webhook_integrity_events') AND c.relforcerowsecurity IS TRUE;")"
if [[ "${FORCE_RLS_ENABLED_COUNT}" -ne "${SOURCE_FORCE_RLS_COUNT}" ]]; then
  echo "ERROR: FORCE ROW LEVEL SECURITY table count mismatch between source (${SOURCE_FORCE_RLS_COUNT}) and target (${FORCE_RLS_ENABLED_COUNT})." >&2
  exit 1
fi

if [[ "${HAS_0065}" -eq 1 ]]; then
  EXPECTED_FORCE_RLS_COUNT=2
else
  EXPECTED_FORCE_RLS_COUNT=1
fi
if [[ "${HAS_0066}" -eq 1 ]]; then
  EXPECTED_FORCE_RLS_COUNT=3
fi

FORCE_RLS_EXPECTED_UNIT="tables"
if [[ "${EXPECTED_FORCE_RLS_COUNT}" -eq 1 ]]; then
  FORCE_RLS_EXPECTED_UNIT="table"
fi
if [[ "${FORCE_RLS_ENABLED_COUNT}" -ne "${EXPECTED_FORCE_RLS_COUNT}" ]]; then
  echo "ERROR: Expected ${EXPECTED_FORCE_RLS_COUNT} ${FORCE_RLS_EXPECTED_UNIT} with FORCE ROW LEVEL SECURITY enabled after restore, found ${FORCE_RLS_ENABLED_COUNT}." >&2
  exit 1
fi

DISCOUNT_FORCE_RLS="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'prodx_discount_policies' AND c.relforcerowsecurity IS TRUE;")"
if [[ "${DISCOUNT_FORCE_RLS}" -ne 1 ]]; then
  echo "ERROR: Expected FORCE ROW LEVEL SECURITY enabled on prodx_discount_policies after restore." >&2
  exit 1
fi

if [[ "${HAS_0065}" -eq 1 ]]; then
  EXPECTED_IMMUTABLE_TRIGGER_COUNT=5
  IMMUTABLE_TRIGGER_VALUES="('prodx_audit_log_immutable_guard','prodx_audit_log'),('prodx_security_audit_events_immutable_guard','prodx_security_audit_events'),('prodx_refund_immutable_guard','prodx_refunds'),('prodx_void_immutable_guard','prodx_voids'),('prodx_payment_webhook_events_no_delete_guard','prodx_payment_webhook_events')"
else
  EXPECTED_IMMUTABLE_TRIGGER_COUNT=4
  IMMUTABLE_TRIGGER_VALUES="('prodx_audit_log_immutable_guard','prodx_audit_log'),('prodx_security_audit_events_immutable_guard','prodx_security_audit_events'),('prodx_refund_immutable_guard','prodx_refunds'),('prodx_void_immutable_guard','prodx_voids')"
fi
if [[ "${HAS_0066}" -eq 1 ]]; then
  EXPECTED_IMMUTABLE_TRIGGER_COUNT=7
  IMMUTABLE_TRIGGER_VALUES="${IMMUTABLE_TRIGGER_VALUES},('prodx_payment_webhook_integrity_events_immutable_guard','prodx_payment_webhook_integrity_events'),('prodx_payment_webhook_integrity_events_no_truncate_guard','prodx_payment_webhook_integrity_events')"
fi

IMMUTABLE_TRIGGER_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM (VALUES ${IMMUTABLE_TRIGGER_VALUES}) AS expected(tgname, relname) WHERE EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class rel ON rel.oid = t.tgrelid JOIN pg_namespace n ON n.oid = rel.relnamespace WHERE n.nspname = 'public' AND t.tgname = expected.tgname AND rel.relname = expected.relname AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A'));" )"
if [[ "${IMMUTABLE_TRIGGER_COUNT}" -ne "${EXPECTED_IMMUTABLE_TRIGGER_COUNT}" ]]; then
  echo "ERROR: Expected ${EXPECTED_IMMUTABLE_TRIGGER_COUNT} append-only immutability triggers enabled after restore, found ${IMMUTABLE_TRIGGER_COUNT}." >&2
  exit 1
fi

WEBHOOK_WRITER_VERIFIED=0
if [[ "${HAS_0066}" -eq 1 ]]; then
  WRITER_ROLE_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_roles WHERE rolname = 'prodx_webhook_integrity_writer' AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolcanlogin AND NOT rolinherit AND NOT rolreplication AND NOT rolbypassrls AND NOT EXISTS (SELECT 1 FROM pg_authid WHERE rolname = 'prodx_webhook_integrity_writer' AND rolpassword IS NOT NULL);")"
  WRITER_MEMBERSHIP_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_auth_members WHERE roleid = (SELECT oid FROM pg_roles WHERE rolname = 'prodx_webhook_integrity_writer') OR member = (SELECT oid FROM pg_roles WHERE rolname = 'prodx_webhook_integrity_writer');")"
  WRITER_FUNCTION_OWNER_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner WHERE n.nspname = 'prodx_webhook_internal' AND p.proname = 'prodx_payment_webhook_record_event_v2' AND p.prosecdef IS TRUE AND r.rolname = 'prodx_webhook_integrity_writer';")"
  WRITER_PUBLIC_USAGE="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT CASE WHEN has_schema_privilege('prodx_webhook_integrity_writer', 'public', 'USAGE') THEN 1 ELSE 0 END;")"
  WRITER_SCHEMA_CREATE="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT CASE WHEN has_schema_privilege('prodx_webhook_integrity_writer', 'prodx_webhook_internal', 'CREATE') THEN 1 ELSE 0 END;")"
  WRITER_PRIVILEGES_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT CASE WHEN has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'SELECT') AND has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'INSERT') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'UPDATE') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'DELETE') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'TRUNCATE') AND has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'INSERT') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'SELECT') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'UPDATE') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'DELETE') AND NOT has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'TRUNCATE') THEN 1 ELSE 0 END;")"
  API_TABLE_GRANTS="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM (VALUES ('anon'),('authenticated'),('service_role'),('prodx_app')) AS api_roles(role_name) WHERE has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'SELECT') OR has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'INSERT') OR has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'UPDATE') OR has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'DELETE') OR has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'TRUNCATE') OR has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'REFERENCES') OR has_table_privilege(role_name, 'public.prodx_payment_webhook_integrity_events', 'TRIGGER');")"
  APP_V2_EXECUTE_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT CASE WHEN has_schema_privilege('prodx_app', 'prodx_webhook_internal', 'USAGE') AND has_function_privilege('prodx_app', 'prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)', 'EXECUTE') THEN 1 ELSE 0 END;")"
  LEGACY_WRAPPER_INVOKER_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'prodx_payment_webhook_record_event' AND NOT p.prosecdef;")"
  LEGACY_WRAPPER_EXECUTE_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT CASE WHEN has_function_privilege('prodx_app', 'public.prodx_payment_webhook_record_event(text,text,text,text,text)', 'EXECUTE') THEN 1 ELSE 0 END;")"
  WRITER_POLICY_OK="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT CASE WHEN count(*) = 3 AND count(*) FILTER (WHERE (qual IS NULL OR lower(btrim(qual)) NOT IN ('true','(true)')) AND (with_check IS NULL OR lower(btrim(with_check)) NOT IN ('true','(true)'))) = 3 AND count(*) FILTER (WHERE 'public' = ANY(roles)) = 0 THEN 1 ELSE 0 END FROM pg_policies WHERE schemaname = 'public' AND 'prodx_webhook_integrity_writer'::name = ANY(roles);")"
  if [[ "${WRITER_ROLE_OK}" -ne 1 || "${WRITER_MEMBERSHIP_COUNT}" -ne 0 || "${WRITER_FUNCTION_OWNER_OK}" -ne 1 || "${WRITER_PUBLIC_USAGE}" -ne 1 || "${WRITER_SCHEMA_CREATE}" -ne 0 || "${WRITER_PRIVILEGES_OK}" -ne 1 || "${API_TABLE_GRANTS}" -ne 0 || "${APP_V2_EXECUTE_OK}" -ne 1 || "${LEGACY_WRAPPER_INVOKER_OK}" -ne 1 || "${LEGACY_WRAPPER_EXECUTE_OK}" -ne 1 || "${WRITER_POLICY_OK}" -ne 1 ]]; then
    echo "ERROR: Restored webhook integrity writer role, ownership, or least-privilege grants failed verification." >&2
    exit 1
  fi
  WEBHOOK_WRITER_VERIFIED=1
fi

RLS_VERIFIED_TABLES_JSON="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT COALESCE(json_agg(c.relname ORDER BY c.relname)::text, '[]') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN (${RLS_QUERY_LIST}) AND c.relrowsecurity IS TRUE;")"
FORCE_RLS_VERIFIED_TABLES_JSON="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT COALESCE(json_agg(c.relname ORDER BY c.relname)::text, '[]') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('prodx_discount_policies','prodx_payment_webhook_events','prodx_payment_webhook_integrity_events') AND c.relforcerowsecurity IS TRUE;")"

# 4. Verify row count parity across key domain tables
TABLES=(
  prodx_organizations
  prodx_stores
  prodx_products
  prodx_orders
  prodx_order_items
  prodx_payments
  prodx_inventory_ledger
  prodx_audit_log
  prodx_security_audit_events
  prodx_discount_policies
  prodx_supervisor_authorizations
)

if [[ "${HAS_0065}" -eq 1 ]]; then
  TABLES+=(prodx_payment_webhook_events)
fi
if [[ "${HAS_0066}" -eq 1 ]]; then
  TABLES+=(prodx_payment_webhook_integrity_events)
fi

ROW_COUNTS_JSON=""
for tbl in "${TABLES[@]}"; do
  src_cnt="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT count(*) FROM public.${tbl};")"
  tgt_cnt="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM public.${tbl};")"
  if [[ "${src_cnt}" -ne "${tgt_cnt}" ]]; then
    echo "ERROR: Row count mismatch on ${tbl} (source=${src_cnt}, target=${tgt_cnt})." >&2
    exit 1
  fi
  if [[ -n "${ROW_COUNTS_JSON}" ]]; then
    ROW_COUNTS_JSON="${ROW_COUNTS_JSON},"
  fi
  ROW_COUNTS_JSON="${ROW_COUNTS_JSON}\"${tbl}\":${tgt_cnt}"
done

# 5. Verify inventory ledger & financial reconciliation
SOURCE_INVENTORY_DELTA_SUM="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT COALESCE(SUM(quantity_delta), 0)::bigint FROM public.prodx_inventory_ledger;")"
TARGET_INVENTORY_DELTA_SUM="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT COALESCE(SUM(quantity_delta), 0)::bigint FROM public.prodx_inventory_ledger;")"
if [[ "${SOURCE_INVENTORY_DELTA_SUM}" != "${TARGET_INVENTORY_DELTA_SUM}" ]]; then
  echo "ERROR: Inventory ledger SUM(quantity_delta) mismatch (source=${SOURCE_INVENTORY_DELTA_SUM}, target=${TARGET_INVENTORY_DELTA_SUM})." >&2
  exit 1
fi

INVENTORY_MISMATCH_COUNT="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT count(*) FROM (SELECT l.organization_id, l.store_id, l.product_id, SUM(l.quantity_delta) AS ledger_sum FROM public.prodx_inventory_ledger l GROUP BY 1, 2, 3) agg JOIN public.prodx_products p ON p.organization_id = agg.organization_id AND p.store_id = agg.store_id AND p.id = agg.product_id WHERE p.current_stock <> agg.ledger_sum;")"
if [[ "${INVENTORY_MISMATCH_COUNT}" -ne 0 ]]; then
  echo "ERROR: Restored product current_stock does not reconcile with SUM(prodx_inventory_ledger.quantity_delta) for ${INVENTORY_MISMATCH_COUNT} products." >&2
  exit 1
fi

SOURCE_ORDERS_TOTAL="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT COALESCE(SUM(grand_total_amount), 0)::numeric(18,2) FROM public.prodx_orders;")"
TARGET_ORDERS_TOTAL="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT COALESCE(SUM(grand_total_amount), 0)::numeric(18,2) FROM public.prodx_orders;")"
if [[ "${SOURCE_ORDERS_TOTAL}" != "${TARGET_ORDERS_TOTAL}" ]]; then
  echo "ERROR: Orders SUM(grand_total_amount) mismatch (source=${SOURCE_ORDERS_TOTAL}, target=${TARGET_ORDERS_TOTAL})." >&2
  exit 1
fi

SOURCE_PAYMENTS_TOTAL="$(psql_scalar "${EXEC_SOURCE_URL}" "SELECT COALESCE(SUM(amount), 0)::numeric(18,2) FROM public.prodx_payments;")"
TARGET_PAYMENTS_TOTAL="$(psql_scalar "${EXEC_TARGET_URL}" "SELECT COALESCE(SUM(amount), 0)::numeric(18,2) FROM public.prodx_payments;")"
if [[ "${SOURCE_PAYMENTS_TOTAL}" != "${TARGET_PAYMENTS_TOTAL}" ]]; then
  echo "ERROR: Payments SUM(amount) mismatch (source=${SOURCE_PAYMENTS_TOTAL}, target=${TARGET_PAYMENTS_TOTAL})." >&2
  exit 1
fi

VERIFIED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
REPORT_JSON="$(cat <<EOF
{
  "status": "PASS",
  "verifiedAt": "${VERIFIED_AT}",
  "mode": "$( [[ -n "${DOCKER_CONTAINER}" ]] && echo "docker" || echo "native" )",
  "dump": {
    "startedAt": "${DUMP_STARTED_AT}",
    "finishedAt": "${DUMP_FINISHED_AT}",
    "durationMs": ${DUMP_DURATION_MS},
    "bytes": ${DUMP_BYTES}
  },
  "restore": {
    "startedAt": "${RESTORE_STARTED_AT}",
    "finishedAt": "${RESTORE_FINISHED_AT}",
    "durationMs": ${RESTORE_DURATION_MS}
  },
  "verification": {
    "publicTableCount": ${PUBLIC_TABLE_COUNT},
    "sourceMigrationCount": ${SOURCE_MIGRATION_COUNT},
    "restoredMigrationCount": ${TARGET_MIGRATION_COUNT},
    "unprotectedProdxTableCount": ${UNPROTECTED_PRODX_TABLES},
    "rlsEnabledCoreTableCount": ${RLS_ENABLED_COUNT},
    "rlsExpectedCoreTableCount": ${EXPECTED_RLS_COUNT},
    "rlsVerifiedTables": ${RLS_VERIFIED_TABLES_JSON},
    "forceRlsEnabledTableCount": ${FORCE_RLS_ENABLED_COUNT},
    "forceRlsExpectedTableCount": ${EXPECTED_FORCE_RLS_COUNT},
    "forceRlsVerifiedTables": ${FORCE_RLS_VERIFIED_TABLES_JSON},
    "immutableTriggerCount": ${IMMUTABLE_TRIGGER_COUNT},
    "immutableTriggerExpectedCount": ${EXPECTED_IMMUTABLE_TRIGGER_COUNT},
    "webhookIntegrityWriterVerified": ${WEBHOOK_WRITER_VERIFIED},
    "rowCounts": {${ROW_COUNTS_JSON}},
    "reconciliation": {
      "inventoryLedgerDeltaSum": ${TARGET_INVENTORY_DELTA_SUM},
      "inventoryLedgerMismatchCount": ${INVENTORY_MISMATCH_COUNT},
      "ordersGrandTotalAmount": "${TARGET_ORDERS_TOTAL}",
      "paymentsAmountSum": "${TARGET_PAYMENTS_TOTAL}"
    }
  }
}
EOF
)"

if [[ -n "${REPORT_PATH}" ]]; then
  mkdir -p "$(dirname "${REPORT_PATH}")"
  printf '%s\n' "${REPORT_JSON}" > "${REPORT_PATH}"
fi

printf '%s\n' "${REPORT_JSON}"
