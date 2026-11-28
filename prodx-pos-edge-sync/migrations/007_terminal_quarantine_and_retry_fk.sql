-- Durable evidence for permanently rejected receipts that cannot enter the
-- sequence-recovery ledger. Quarantine rows are immutable and never authorize RETRY.
BEGIN;

CREATE TABLE IF NOT EXISTS public.terminal_sequence_quarantines (
  quarantine_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  terminal_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 200),
  receipt_id uuid,
  terminal_seq_no bigint CHECK (terminal_seq_no BETWEEN 1 AND 9007199254740991),
  payload_hash char(64) CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  failure_code text NOT NULL CHECK (failure_code ~ '^[A-Z0-9_]{1,100}$'),
  failure_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  quarantined_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT terminal_sequence_quarantines_identity_unique
    UNIQUE (tenant_id,terminal_id,idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_terminal_sequence_quarantines_terminal
  ON public.terminal_sequence_quarantines(tenant_id,terminal_id,quarantined_at DESC);

DROP TRIGGER IF EXISTS trg_terminal_sequence_quarantines_immutable
  ON public.terminal_sequence_quarantines;
CREATE TRIGGER trg_terminal_sequence_quarantines_immutable
BEFORE UPDATE OR DELETE ON public.terminal_sequence_quarantines
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_mutation();
ALTER TABLE public.terminal_sequence_quarantines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terminal_sequence_quarantines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.terminal_sequence_quarantines;
CREATE POLICY tenant_isolation ON public.terminal_sequence_quarantines
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id',true),'')::uuid);

-- Bind every retry-failure resolution to the same parent failure in the database.
DO $constraints$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.terminal_sequence_retry_failures rf
      LEFT JOIN public.terminal_sequence_resolutions r
        ON r.failure_id=rf.failure_id AND r.resolution_id=rf.resolution_id
     WHERE r.resolution_id IS NULL
  ) THEN
    RAISE EXCEPTION 'TERMINAL_RETRY_FAILURE_RESOLUTION_PARENT_MISMATCH';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='terminal_sequence_resolutions_failure_resolution_unique'
       AND conrelid='public.terminal_sequence_resolutions'::regclass
  ) THEN
    ALTER TABLE public.terminal_sequence_resolutions
      ADD CONSTRAINT terminal_sequence_resolutions_failure_resolution_unique
      UNIQUE (failure_id,resolution_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='terminal_sequence_retry_failure_parent_resolution_fk'
       AND conrelid='public.terminal_sequence_retry_failures'::regclass
  ) THEN
    ALTER TABLE public.terminal_sequence_retry_failures
      ADD CONSTRAINT terminal_sequence_retry_failure_parent_resolution_fk
      FOREIGN KEY (failure_id,resolution_id)
      REFERENCES public.terminal_sequence_resolutions(failure_id,resolution_id);
  END IF;
END
$constraints$;

COMMIT;
