-- Forward guard for databases that already applied the original migration 010.
-- The original backfill ordered historical rows by transaction-start created_at;
-- that timestamp cannot prove serialized INSERT order when a terminal sequence
-- has multiple resolutions. Do not rewrite the append-only ledger or its mappings:
-- block the migration until every ambiguous history has independent reconciliation.
BEGIN;

LOCK TABLE public.terminal_sequence_resolutions IN SHARE ROW EXCLUSIVE MODE;

DO $legacy_resolution_order_guard$
BEGIN
  IF to_regclass('public.terminal_sequence_resolution_order') IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE='55000',
      MESSAGE='TERMINAL_SEQUENCE_RESOLUTION_ORDER_TABLE_MISSING',
      HINT='Apply the terminal sequence resolution generation migration before migration 011.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger
     WHERE tgrelid='public.terminal_sequence_resolutions'::regclass
       AND tgname='trg_record_terminal_sequence_resolution_order'
       AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE='55000',
      MESSAGE='TERMINAL_SEQUENCE_RESOLUTION_ORDER_TRIGGER_MISSING',
      HINT='Restore the resolution-order INSERT trigger before applying migration 011.';
  END IF;

  -- A previously populated order table has no durable marker that distinguishes
  -- rows assigned by the old created_at backfill from rows appended by the trigger.
  -- Therefore any sequence with multiple historical resolutions is unprovable:
  -- fail closed rather than selecting a potentially incorrect RETRY generation.
  IF EXISTS (
    SELECT 1
      FROM public.terminal_sequence_resolutions
     GROUP BY tenant_id,terminal_id,terminal_seq_no
    HAVING count(*) > 1
  ) OR EXISTS (
    SELECT 1
      FROM public.terminal_sequence_resolution_order
     GROUP BY tenant_id,terminal_id,terminal_seq_no
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE='55000',
      MESSAGE='TERMINAL_SEQUENCE_RESOLUTION_ORDER_LEGACY_AMBIGUOUS',
      HINT='Stop recovery for affected terminal sequences and reconcile ordering from independently verified evidence; do not infer order from created_at or mutate append-only resolution rows.';
  END IF;

  -- Require a complete one-to-one mapping and exact immutable source identity.
  IF EXISTS (
    SELECT 1
      FROM public.terminal_sequence_resolutions r
      LEFT JOIN public.terminal_sequence_resolution_order o
        ON o.resolution_id=r.resolution_id
     WHERE o.resolution_id IS NULL
        OR o.tenant_id IS DISTINCT FROM r.tenant_id
        OR o.terminal_id IS DISTINCT FROM r.terminal_id
        OR o.terminal_seq_no IS DISTINCT FROM r.terminal_seq_no
  ) OR EXISTS (
    SELECT 1
      FROM public.terminal_sequence_resolution_order o
      LEFT JOIN public.terminal_sequence_resolutions r
        ON r.resolution_id=o.resolution_id
     WHERE r.resolution_id IS NULL
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE='55000',
      MESSAGE='TERMINAL_SEQUENCE_RESOLUTION_ORDER_MAPPING_INCOMPLETE',
      HINT='Reconcile missing, orphaned, or mismatched resolution-order mappings before applying migration 011.';
  END IF;
END
$legacy_resolution_order_guard$;

COMMIT;
