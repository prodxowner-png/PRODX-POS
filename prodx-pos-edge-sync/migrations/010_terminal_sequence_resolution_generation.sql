-- Monotonic insertion order for append-only terminal sequence recovery resolutions.
-- Keep ordering metadata in a separate append-only table so historical resolution
-- rows are never UPDATEd to add a generation column.
BEGIN;

-- FORCE RLS applies to table owners too. Never let an unprivileged migration role
-- silently backfill an invisible subset; fail the transaction instead.
SET LOCAL row_security = off;

-- The legacy ledger records transaction-start timestamps, not serialized INSERT
-- order. Multiple resolutions for one terminal sequence therefore cannot be safely
-- ordered from created_at. Lock writers before the fail-closed preflight/backfill.
LOCK TABLE public.terminal_sequence_resolutions IN SHARE ROW EXCLUSIVE MODE;

DO $legacy_order_preflight$
BEGIN
  IF to_regclass('public.terminal_sequence_resolution_order') IS NOT NULL THEN
    -- A previously completed run is safe to rerun only when its INSERT trigger is
    -- present. A partially/manual-created mapping must not bypass the preflight.
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_trigger
       WHERE tgrelid='public.terminal_sequence_resolutions'::regclass
         AND tgname='trg_record_terminal_sequence_resolution_order'
         AND NOT tgisinternal
    ) OR EXISTS (
      SELECT 1
        FROM public.terminal_sequence_resolutions r
        LEFT JOIN public.terminal_sequence_resolution_order o
          ON o.resolution_id=r.resolution_id
       WHERE o.resolution_id IS NULL
          OR o.tenant_id IS DISTINCT FROM r.tenant_id
          OR o.terminal_id IS DISTINCT FROM r.terminal_id
          OR o.terminal_seq_no IS DISTINCT FROM r.terminal_seq_no
    ) THEN
      RAISE EXCEPTION USING
        ERRCODE='55000',
        MESSAGE='TERMINAL_SEQUENCE_RESOLUTION_ORDER_MAPPING_INCOMPLETE',
        HINT='Reconcile the existing order mapping and INSERT trigger before rerunning migration 010.';
    END IF;
  ELSIF EXISTS (
    SELECT 1
      FROM public.terminal_sequence_resolutions
     GROUP BY tenant_id,terminal_id,terminal_seq_no
    HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE='55000',
      MESSAGE='TERMINAL_SEQUENCE_RESOLUTION_ORDER_BACKFILL_AMBIGUOUS',
      HINT='Multiple legacy resolutions exist for a terminal sequence; reconcile their order from independently verified evidence before applying migration 010.';
  END IF;
END
$legacy_order_preflight$;

CREATE SEQUENCE IF NOT EXISTS public.terminal_sequence_resolution_generation_seq AS bigint;

CREATE TABLE IF NOT EXISTS public.terminal_sequence_resolution_order (
  resolution_id uuid PRIMARY KEY
    REFERENCES public.terminal_sequence_resolutions(resolution_id),
  tenant_id uuid NOT NULL,
  terminal_id uuid NOT NULL,
  terminal_seq_no bigint NOT NULL,
  generation bigint NOT NULL DEFAULT nextval('public.terminal_sequence_resolution_generation_seq'),
  CONSTRAINT terminal_sequence_resolution_order_generation_unique
    UNIQUE (tenant_id,terminal_id,terminal_seq_no,generation)
);

ALTER TABLE public.terminal_sequence_resolution_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terminal_sequence_resolution_order FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.terminal_sequence_resolution_order;
CREATE POLICY tenant_isolation ON public.terminal_sequence_resolution_order
  USING (tenant_id=NULLIF(current_setting('app.current_tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.current_tenant_id',true),'')::uuid);

DROP TRIGGER IF EXISTS trg_terminal_sequence_resolution_order_immutable
  ON public.terminal_sequence_resolution_order;
CREATE TRIGGER trg_terminal_sequence_resolution_order_immutable
BEFORE UPDATE OR DELETE ON public.terminal_sequence_resolution_order
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_mutation();

REVOKE ALL ON TABLE public.terminal_sequence_resolution_order FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.terminal_sequence_resolution_generation_seq FROM PUBLIC;

-- Backfill only unambiguous legacy history without mutating the original
-- append-only resolution ledger. New rows receive a strictly increasing global
-- generation from the dedicated sequence after the INSERT trigger is installed.
WITH ranked AS (
  SELECT r.resolution_id,r.tenant_id,r.terminal_id,r.terminal_seq_no,
         row_number() OVER (ORDER BY r.created_at ASC,r.resolution_id ASC)::bigint AS generation
    FROM public.terminal_sequence_resolutions r
)
INSERT INTO public.terminal_sequence_resolution_order
  (resolution_id,tenant_id,terminal_id,terminal_seq_no,generation)
SELECT resolution_id,tenant_id,terminal_id,terminal_seq_no,generation
  FROM ranked
ON CONFLICT (resolution_id) DO NOTHING;

DO $sequence_sync$
DECLARE
  max_generation bigint;
  sequence_last_value bigint;
  sequence_is_called boolean;
BEGIN
  SELECT COALESCE(MAX(generation),0)
    INTO max_generation
    FROM public.terminal_sequence_resolution_order;
  SELECT last_value,is_called
    INTO sequence_last_value,sequence_is_called
    FROM public.terminal_sequence_resolution_generation_seq;

  -- Never move the sequence backwards: rolled-back INSERTs may have consumed
  -- values that do not appear in the append-only order table.
  IF max_generation>sequence_last_value OR (max_generation>0 AND NOT sequence_is_called) THEN
    PERFORM pg_catalog.setval(
      'public.terminal_sequence_resolution_generation_seq'::regclass,
      GREATEST(max_generation,sequence_last_value),
      true
    );
  END IF;
END
$sequence_sync$;

CREATE OR REPLACE FUNCTION public.record_terminal_sequence_resolution_order()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  INSERT INTO public.terminal_sequence_resolution_order
    (resolution_id,tenant_id,terminal_id,terminal_seq_no)
  VALUES
    (NEW.resolution_id,NEW.tenant_id,NEW.terminal_id,NEW.terminal_seq_no);
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.record_terminal_sequence_resolution_order() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_record_terminal_sequence_resolution_order
  ON public.terminal_sequence_resolutions;
CREATE TRIGGER trg_record_terminal_sequence_resolution_order
AFTER INSERT ON public.terminal_sequence_resolutions
FOR EACH ROW EXECUTE FUNCTION public.record_terminal_sequence_resolution_order();

COMMIT;
