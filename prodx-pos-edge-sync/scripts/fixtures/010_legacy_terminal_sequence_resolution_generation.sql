-- Test-only fixture: verbatim legacy migration 010 from the parent stack.
-- This intentionally preserves the old created_at backfill so the regression
-- proves migration 011 rejects the exact already-migrated ambiguous state.
-- Monotonic insertion order for append-only terminal sequence recovery resolutions.
-- Keep ordering metadata in a separate append-only table so historical resolution
-- rows are never UPDATEd to add a generation column.
BEGIN;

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

-- Prevent concurrent resolution INSERTs from slipping between backfill and
-- installation of the AFTER INSERT mapping trigger.
LOCK TABLE public.terminal_sequence_resolutions IN SHARE ROW EXCLUSIVE MODE;

-- Backfill order without mutating the original append-only resolution ledger.
-- Existing rows preserve the previous created_at/resolution_id order; new rows
-- receive a strictly increasing global generation from the dedicated sequence.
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
