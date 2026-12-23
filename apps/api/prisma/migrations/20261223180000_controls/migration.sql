-- AlterTable
ALTER TABLE "users" ADD COLUMN     "recoveryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "totpLastStep" INTEGER,
ADD COLUMN     "totpSecret" TEXT;

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" TEXT,
    "txid" BIGINT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "group_id" TEXT,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_log_at_idx" ON "audit_log"("at");

-- CreateIndex
CREATE INDEX "audit_log_group_id_idx" ON "audit_log"("group_id");

-- CreateIndex
CREATE INDEX "audit_log_entity_entity_id_idx" ON "audit_log"("entity", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_txid_idx" ON "audit_log"("txid");


-- ── Books lock (user, 2026-12-23) ───────────────────────────────────────────
-- The lock date lives in app_settings 'accounting_settings' (JSON, lockDate). Posted or reversed vouchers dated on or
-- before it, and their lines, cannot be added, changed or deleted, by any path (API, WhatsApp worker, crons, scripts).
-- Marking one reversed, putting it in a deposit or linking it changes no figure, so those stay allowed.
CREATE OR REPLACE FUNCTION books_lock_date() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT NULLIF(value::jsonb->>'lockDate', '')::date FROM app_settings WHERE key = 'accounting_settings'
$$;

CREATE OR REPLACE FUNCTION vouchers_books_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lk date := books_lock_date();
  free text[] := ARRAY['status', 'depositId', 'linkedVoucherId', 'updatedAt'];
BEGIN
  IF lk IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('posted', 'reversed') AND NEW.status IN ('posted', 'reversed')
     AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN
    RETURN NEW;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.status IN ('posted', 'reversed') AND OLD.date <= lk THEN
    RAISE EXCEPTION 'BOOKS_LOCKED:%', lk;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.status IN ('posted', 'reversed') AND NEW.date <= lk THEN
    RAISE EXCEPTION 'BOOKS_LOCKED:%', lk;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION voucher_lines_books_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lk date := books_lock_date();
  free text[] := ARRAY['updatedAt'];
  vd date;
  vs text;
BEGIN
  IF lk IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN RETURN NEW; END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT date, status INTO vd, vs FROM vouchers WHERE id = OLD."voucherId";   -- none when the voucher itself is being deleted (already checked)
    IF vs IN ('posted', 'reversed') AND vd <= lk THEN RAISE EXCEPTION 'BOOKS_LOCKED:%', lk; END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT date, status INTO vd, vs FROM vouchers WHERE id = NEW."voucherId";
    IF vs IN ('posted', 'reversed') AND vd <= lk THEN RAISE EXCEPTION 'BOOKS_LOCKED:%', lk; END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER vouchers_books_lock BEFORE INSERT OR UPDATE OR DELETE ON "vouchers" FOR EACH ROW EXECUTE FUNCTION vouchers_books_lock();
CREATE TRIGGER voucher_lines_books_lock BEFORE INSERT OR UPDATE OR DELETE ON "voucher_lines" FOR EACH ROW EXECUTE FUNCTION voucher_lines_books_lock();

-- ── Audit trail (user, 2026-12-23) ──────────────────────────────────────────
-- One row per changed record, written after the change succeeds. An update that changes nothing but updatedAt is skipped.
CREATE OR REPLACE FUNCTION audit_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb;
  n jsonb;
  rid text;
  grp text;
BEGIN
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND (o - 'updatedAt') = (n - 'updatedAt') THEN RETURN NULL; END IF;
  rid := COALESCE(n->>'id', o->>'id', n->>'key', o->>'key');
  grp := CASE TG_TABLE_NAME
    WHEN 'voucher_lines' THEN COALESCE(n->>'voucherId', o->>'voucherId')
    WHEN 'voucher_applications' THEN COALESCE(n->>'paymentId', o->>'paymentId')
    WHEN 'payroll_lines' THEN COALESCE(n->>'runId', o->>'runId')
    ELSE rid END;
  INSERT INTO audit_log (user_id, txid, entity, entity_id, group_id, action, before, after)
  VALUES (NULLIF(current_setting('app.user_id', true), ''), txid_current(), TG_TABLE_NAME, rid, grp, lower(TG_OP), o, n);
  RETURN NULL;
END $$;

CREATE TRIGGER audit_vouchers AFTER INSERT OR UPDATE OR DELETE ON "vouchers" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_voucher_lines AFTER INSERT OR UPDATE OR DELETE ON "voucher_lines" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_voucher_applications AFTER INSERT OR UPDATE OR DELETE ON "voucher_applications" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_accounts AFTER INSERT OR UPDATE OR DELETE ON "accounts" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_accounting_parties AFTER INSERT OR UPDATE OR DELETE ON "accounting_parties" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_exchange_rates AFTER INSERT OR UPDATE OR DELETE ON "exchange_rates" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_fixed_assets AFTER INSERT OR UPDATE OR DELETE ON "fixed_assets" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_fixed_asset_classes AFTER INSERT OR UPDATE OR DELETE ON "fixed_asset_classes" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_payroll_items AFTER INSERT OR UPDATE OR DELETE ON "payroll_items" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_payroll_runs AFTER INSERT OR UPDATE OR DELETE ON "payroll_runs" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_payroll_lines AFTER INSERT OR UPDATE OR DELETE ON "payroll_lines" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_payroll_payments AFTER INSERT OR UPDATE OR DELETE ON "payroll_payments" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_app_settings_write AFTER INSERT OR UPDATE ON "app_settings" FOR EACH ROW WHEN (NEW.key ~ '^(accounting|payroll)') EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_app_settings_delete AFTER DELETE ON "app_settings" FOR EACH ROW WHEN (OLD.key ~ '^(accounting|payroll)') EXECUTE FUNCTION audit_row();

-- The trail is append-only: rows are never changed or removed, by the app or by hand
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_APPEND_ONLY: the audit trail cannot be changed or deleted';
END $$;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
