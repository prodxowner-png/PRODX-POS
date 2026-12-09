-- Serialize quarantine and sale INSERTs for the same terminal sequence.
-- Advisory-lock hash collisions only over-serialize unrelated keys; they cannot
-- permit duplicate ownership. Both insert directions use the identical lock key.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_terminal_sequence_cross_ledger()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp
AS $function$
DECLARE
  ownership_lock_key bigint;
BEGIN
  IF NEW.terminal_seq_no IS NULL THEN
    RETURN NEW;
  END IF;

  ownership_lock_key := pg_catalog.hashtextextended(
    NEW.tenant_id::text || ':' || NEW.terminal_id::text || ':' || NEW.terminal_seq_no::text,
    0::bigint
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(ownership_lock_key);

  IF TG_TABLE_NAME = 'sales' THEN
    IF EXISTS (
      SELECT 1
        FROM public.terminal_sequence_quarantines q
       WHERE q.tenant_id=NEW.tenant_id
         AND q.terminal_id=NEW.terminal_id
         AND q.terminal_seq_no=NEW.terminal_seq_no
    ) THEN
      RAISE EXCEPTION 'POS_SALE_SEQUENCE_QUARANTINED'
        USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'terminal_sequence_quarantines' THEN
    IF EXISTS (
      SELECT 1
        FROM public.sales s
       WHERE s.tenant_id=NEW.tenant_id
         AND s.terminal_id=NEW.terminal_id
         AND s.terminal_seq_no=NEW.terminal_seq_no
    ) THEN
      RAISE EXCEPTION 'POS_QUARANTINE_SEQUENCE_ALREADY_COMMITTED'
        USING ERRCODE='23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'UNSUPPORTED_TERMINAL_SEQUENCE_OWNERSHIP_TABLE';
  END IF;

  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.guard_terminal_sequence_cross_ledger() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_prevent_sale_for_quarantined_sequence ON public.sales;
DROP TRIGGER IF EXISTS trg_guard_terminal_sequence_cross_ledger_sales ON public.sales;
CREATE TRIGGER trg_guard_terminal_sequence_cross_ledger_sales
BEFORE INSERT ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.guard_terminal_sequence_cross_ledger();

DROP TRIGGER IF EXISTS trg_guard_terminal_sequence_cross_ledger_quarantines
  ON public.terminal_sequence_quarantines;
CREATE TRIGGER trg_guard_terminal_sequence_cross_ledger_quarantines
BEFORE INSERT ON public.terminal_sequence_quarantines
FOR EACH ROW EXECUTE FUNCTION public.guard_terminal_sequence_cross_ledger();

COMMIT;
