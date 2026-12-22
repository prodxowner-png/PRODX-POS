-- Enforce separate Worker and Recovery authority over terminal sequence checkpoints.
-- The Worker may advance committed state only; the trigger mirrors a contiguous
-- committed sale into resolved state. Only prodx_pos_recovery may write VOID/resolved fields.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_terminal_sync_state_role_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
BEGIN
  IF session_user = 'prodx_pos_worker' THEN
    IF TG_OP = 'INSERT' THEN
      -- INSERT ... ON CONFLICT invokes BEFORE INSERT even when the row already
      -- exists. Let the subsequent BEFORE UPDATE trigger validate that path;
      -- only a genuinely new checkpoint is constrained to sequence one.
      IF EXISTS (
        SELECT 1 FROM public.terminal_sync_state existing
         WHERE existing.tenant_id=NEW.tenant_id
           AND existing.terminal_id=NEW.terminal_id
      ) THEN
        -- The insert candidate is checked before ON CONFLICT chooses UPDATE.
        -- Keep its resolved tuple constraint-valid; the UPDATE trigger below
        -- still sees the stored OLD tuple and independently validates the step.
        NEW.last_resolved_seq_no := NEW.last_committed_seq_no;
        NEW.last_resolved_hlc_physical_ms := NEW.last_hlc_physical_ms;
        NEW.last_resolved_hlc_logical := NEW.last_hlc_logical;
        RETURN NEW;
      END IF;
      IF NEW.last_committed_seq_no <> 1 THEN
        RAISE EXCEPTION 'POS_WORKER_INITIAL_COMMIT_MUST_START_AT_SEQUENCE_ONE'
          USING ERRCODE='23514';
      END IF;
      NEW.last_resolved_seq_no := NEW.last_committed_seq_no;
      NEW.last_resolved_hlc_physical_ms := NEW.last_hlc_physical_ms;
      NEW.last_resolved_hlc_logical := NEW.last_hlc_logical;
    ELSE
      IF NEW.last_resolved_seq_no IS DISTINCT FROM OLD.last_resolved_seq_no
         OR NEW.last_resolved_hlc_physical_ms IS DISTINCT FROM OLD.last_resolved_hlc_physical_ms
         OR NEW.last_resolved_hlc_logical IS DISTINCT FROM OLD.last_resolved_hlc_logical THEN
        RAISE EXCEPTION 'POS_WORKER_CANNOT_WRITE_RESOLVED_CHECKPOINT'
          USING ERRCODE='42501';
      END IF;

      IF NEW.last_committed_seq_no IS NOT DISTINCT FROM OLD.last_committed_seq_no
         AND (NEW.store_id IS DISTINCT FROM OLD.store_id
           OR NEW.last_hlc_physical_ms IS DISTINCT FROM OLD.last_hlc_physical_ms
           OR NEW.last_hlc_logical IS DISTINCT FROM OLD.last_hlc_logical) THEN
        RAISE EXCEPTION 'POS_WORKER_CHECKPOINT_METADATA_REQUIRES_NEXT_COMMIT'
          USING ERRCODE='23514';
      END IF;

      IF NEW.last_committed_seq_no IS DISTINCT FROM OLD.last_committed_seq_no THEN
        IF NEW.last_committed_seq_no <> OLD.last_resolved_seq_no + 1 THEN
          RAISE EXCEPTION 'POS_WORKER_COMMIT_MUST_ADVANCE_NEXT_RESOLVED_SEQUENCE'
            USING ERRCODE='23514';
        END IF;
        IF (NEW.last_hlc_physical_ms,NEW.last_hlc_logical) <=
           (OLD.last_resolved_hlc_physical_ms,OLD.last_resolved_hlc_logical) THEN
          RAISE EXCEPTION 'POS_WORKER_COMMIT_HLC_MUST_ADVANCE_RESOLVED_CHECKPOINT'
            USING ERRCODE='23514';
        END IF;
        NEW.last_resolved_seq_no := NEW.last_committed_seq_no;
        NEW.last_resolved_hlc_physical_ms := NEW.last_hlc_physical_ms;
        NEW.last_resolved_hlc_logical := NEW.last_hlc_logical;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.guard_terminal_sync_state_role_writes() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_guard_terminal_sync_state_role_writes ON public.terminal_sync_state;
CREATE TRIGGER trg_guard_terminal_sync_state_role_writes
BEFORE INSERT OR UPDATE ON public.terminal_sync_state
FOR EACH ROW EXECUTE FUNCTION public.guard_terminal_sync_state_role_writes();

COMMIT;
