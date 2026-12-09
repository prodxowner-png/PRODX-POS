-- Serialize sale and quarantine ownership for one tenant/terminal/sequence.
-- The checkpoint row lock protects normal checkout and Recovery VOID, but a
-- first-sequence terminal may not have a checkpoint row yet. A transaction
-- advisory lock gives both INSERT paths the same durable serialization point.
BEGIN;

DO $quarantine_sale_overlap$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.terminal_sequence_quarantines q
      JOIN public.sales s
        ON s.tenant_id=q.tenant_id
       AND s.terminal_id=q.terminal_id
       AND s.terminal_seq_no=q.terminal_seq_no
     WHERE q.terminal_seq_no IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'TERMINAL_QUARANTINE_SALE_OVERLAP_REQUIRES_OPERATOR_REVIEW';
  END IF;
END
$quarantine_sale_overlap$;

CREATE OR REPLACE FUNCTION public.prevent_sale_for_quarantined_sequence()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      NEW.tenant_id::text || ':' || NEW.terminal_id::text || ':' || NEW.terminal_seq_no::text,
      0
    )
  );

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
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.prevent_sale_for_quarantined_sequence() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.prevent_quarantine_for_committed_sequence()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF NEW.terminal_seq_no IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      NEW.tenant_id::text || ':' || NEW.terminal_id::text || ':' || NEW.terminal_seq_no::text,
      0
    )
  );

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
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.prevent_quarantine_for_committed_sequence() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_prevent_quarantine_for_committed_sequence
  ON public.terminal_sequence_quarantines;
CREATE TRIGGER trg_prevent_quarantine_for_committed_sequence
BEFORE INSERT ON public.terminal_sequence_quarantines
FOR EACH ROW EXECUTE FUNCTION public.prevent_quarantine_for_committed_sequence();

COMMIT;
