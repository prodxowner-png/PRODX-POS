-- Forward-only audited VOID disposition for non-recovery-eligible quarantined receipts.
-- Existing quarantine evidence is never rewritten. Rows lacking trusted identity remain
-- quarantined and cannot advance a terminal checkpoint.
BEGIN;

ALTER TABLE public.terminal_sequence_quarantines
  ADD COLUMN IF NOT EXISTS store_id uuid,
  ADD COLUMN IF NOT EXISTS sale_id uuid,
  ADD COLUMN IF NOT EXISTS hlc_physical_ms bigint,
  ADD COLUMN IF NOT EXISTS hlc_logical integer,
  ADD COLUMN IF NOT EXISTS edge_received_at timestamptz;

DO $quarantine_constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='terminal_sequence_quarantine_store_fk'
                 AND conrelid='public.terminal_sequence_quarantines'::regclass) THEN
    ALTER TABLE public.terminal_sequence_quarantines
      ADD CONSTRAINT terminal_sequence_quarantine_store_fk
      FOREIGN KEY (tenant_id,store_id) REFERENCES public.pos_stores(tenant_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='terminal_sequence_quarantine_hlc_shape'
                 AND conrelid='public.terminal_sequence_quarantines'::regclass) THEN
    ALTER TABLE public.terminal_sequence_quarantines
      ADD CONSTRAINT terminal_sequence_quarantine_hlc_shape
      CHECK ((hlc_physical_ms IS NULL AND hlc_logical IS NULL) OR
             (hlc_physical_ms IS NOT NULL AND hlc_logical IS NOT NULL
              AND hlc_physical_ms BETWEEN 0 AND 9007199254740991 AND hlc_logical >= 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='terminal_sequence_quarantine_identity_unique'
                 AND conrelid='public.terminal_sequence_quarantines'::regclass) THEN
    ALTER TABLE public.terminal_sequence_quarantines
      ADD CONSTRAINT terminal_sequence_quarantine_identity_unique
      UNIQUE (tenant_id,terminal_id,quarantine_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='terminal_sequence_quarantine_sequence_identity_unique'
                 AND conrelid='public.terminal_sequence_quarantines'::regclass) THEN
    ALTER TABLE public.terminal_sequence_quarantines
      ADD CONSTRAINT terminal_sequence_quarantine_sequence_identity_unique
      UNIQUE (tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key);
  END IF;
END
$quarantine_constraints$;

CREATE TABLE IF NOT EXISTS public.terminal_sequence_quarantine_resolutions (
  resolution_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  terminal_id uuid NOT NULL,
  quarantine_id uuid NOT NULL,
  terminal_seq_no bigint NOT NULL CHECK (terminal_seq_no BETWEEN 1 AND 9007199254740991),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 200),
  request_id uuid NOT NULL,
  disposition text NOT NULL DEFAULT 'VOID' CHECK (disposition='VOID'),
  actor_id uuid NOT NULL,
  actor_subject text NOT NULL CHECK (length(btrim(actor_subject)) BETWEEN 1 AND 255),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT terminal_sequence_quarantine_resolution_parent_fk
    FOREIGN KEY (tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key)
    REFERENCES public.terminal_sequence_quarantines(tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key),
  CONSTRAINT terminal_sequence_quarantine_resolution_request_unique UNIQUE (tenant_id,request_id),
  CONSTRAINT terminal_sequence_quarantine_resolution_quarantine_unique UNIQUE (quarantine_id)
);

DO $quarantine_sequence_preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.terminal_sequence_quarantines
     WHERE terminal_seq_no IS NOT NULL
     GROUP BY tenant_id,terminal_id,terminal_seq_no HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'TERMINAL_QUARANTINE_SEQUENCE_DUPLICATE_REQUIRES_OPERATOR_REVIEW';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.terminal_sequence_quarantines q
    JOIN public.sales s ON s.tenant_id=q.tenant_id AND s.terminal_id=q.terminal_id
                       AND s.terminal_seq_no=q.terminal_seq_no
  ) THEN
    RAISE EXCEPTION 'TERMINAL_QUARANTINE_SALE_OVERLAP_REQUIRES_OPERATOR_REVIEW';
  END IF;
END
$quarantine_sequence_preflight$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_terminal_sequence_quarantine_sequence
  ON public.terminal_sequence_quarantines(tenant_id,terminal_id,terminal_seq_no)
  WHERE terminal_seq_no IS NOT NULL;

-- A quarantined sequence can never later be committed as a sale. The checkpoint
-- lock serializes this guard with the Recovery VOID transaction.
CREATE OR REPLACE FUNCTION public.prevent_sale_for_quarantined_sequence()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.terminal_sequence_quarantines q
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
DROP TRIGGER IF EXISTS trg_prevent_sale_for_quarantined_sequence ON public.sales;
CREATE TRIGGER trg_prevent_sale_for_quarantined_sequence
BEFORE INSERT ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.prevent_sale_for_quarantined_sequence();

CREATE INDEX IF NOT EXISTS idx_terminal_sequence_quarantine_resolutions_terminal
  ON public.terminal_sequence_quarantine_resolutions(tenant_id,terminal_id,terminal_seq_no,created_at DESC);

DROP TRIGGER IF EXISTS trg_terminal_sequence_quarantine_resolutions_immutable
  ON public.terminal_sequence_quarantine_resolutions;
CREATE TRIGGER trg_terminal_sequence_quarantine_resolutions_immutable
BEFORE UPDATE OR DELETE ON public.terminal_sequence_quarantine_resolutions
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_mutation();

ALTER TABLE public.terminal_sequence_quarantine_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terminal_sequence_quarantine_resolutions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.terminal_sequence_quarantine_resolutions;
CREATE POLICY tenant_isolation ON public.terminal_sequence_quarantine_resolutions
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id',true),'')::uuid);

COMMIT;
