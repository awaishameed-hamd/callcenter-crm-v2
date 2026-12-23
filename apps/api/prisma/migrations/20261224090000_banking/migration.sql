-- Banking (user, 2026-12-24): reconciliation, statement lines for review, bank rules

-- AlterTable
ALTER TABLE "voucher_lines" ADD COLUMN     "cleared" TEXT NOT NULL DEFAULT 'uncleared',
ADD COLUMN     "reconciliationId" TEXT;

-- CreateTable
CREATE TABLE "bank_reconciliations" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "statementDate" DATE NOT NULL,
    "beginningBalance" DECIMAL(18,2) NOT NULL,
    "endingBalance" DECIMAL(18,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "chargeVoucherId" TEXT,
    "interestVoucherId" TEXT,
    "finishedAt" TIMESTAMP(3),
    "finishedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_connections" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'file',
    "institution" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "settings" JSONB,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_transactions" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference" TEXT,
    "externalId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'review',
    "voucherId" TEXT,
    "matchLineId" TEXT,
    "ruleId" TEXT,
    "batchId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_rules" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "accountId" TEXT,
    "direction" TEXT NOT NULL,
    "textContains" TEXT,
    "minAmount" DECIMAL(18,2),
    "maxAmount" DECIMAL(18,2),
    "action" TEXT NOT NULL DEFAULT 'suggest',
    "categoryId" TEXT,
    "partyId" TEXT,
    "memo" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_reconciliations_accountId_status_statementDate_idx" ON "bank_reconciliations"("accountId", "status", "statementDate");

-- CreateIndex
CREATE UNIQUE INDEX "bank_connections_accountId_key" ON "bank_connections"("accountId");

-- CreateIndex
CREATE INDEX "bank_transactions_accountId_status_date_idx" ON "bank_transactions"("accountId", "status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "bank_transactions_accountId_externalId_key" ON "bank_transactions"("accountId", "externalId");

-- CreateIndex
CREATE INDEX "bank_rules_isActive_priority_idx" ON "bank_rules"("isActive", "priority");

-- CreateIndex
CREATE INDEX "voucher_lines_accountId_cleared_idx" ON "voucher_lines"("accountId", "cleared");

-- AddForeignKey
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One reconciliation in progress per account
CREATE UNIQUE INDEX "bank_reconciliations_one_open" ON "bank_reconciliations"("accountId") WHERE status = 'in_progress';

-- Ticking lines is not a change to the books: it is allowed inside the books lock
CREATE OR REPLACE FUNCTION voucher_lines_books_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lk date := books_lock_date();
  free text[] := ARRAY['updatedAt', 'cleared', 'reconciliationId'];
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

-- A line in a finished reconciliation cannot be changed or deleted until that reconciliation is undone
CREATE OR REPLACE FUNCTION voucher_lines_reconciled() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['updatedAt', 'cleared', 'reconciliationId'];
  vn text;
BEGIN
  IF OLD.cleared <> 'reconciled' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN RETURN NEW; END IF;
  SELECT "voucherNumber" INTO vn FROM vouchers WHERE id = OLD."voucherId";
  RAISE EXCEPTION 'RECONCILED:%', COALESCE(vn, '');
END $$;
CREATE TRIGGER voucher_lines_reconciled BEFORE UPDATE OR DELETE ON "voucher_lines" FOR EACH ROW EXECUTE FUNCTION voucher_lines_reconciled();

-- Ticks are not changes worth a trail row; the reconciliation itself is audited
CREATE OR REPLACE FUNCTION audit_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb;
  n jsonb;
  rid text;
  grp text;
  quiet text[] := ARRAY['updatedAt', 'cleared', 'reconciliationId'];
BEGIN
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND (o - quiet) = (n - quiet) THEN RETURN NULL; END IF;
  rid := COALESCE(n->>'id', o->>'id', n->>'key', o->>'key');
  grp := CASE TG_TABLE_NAME
    WHEN 'voucher_lines' THEN COALESCE(n->>'voucherId', o->>'voucherId')
    WHEN 'voucher_applications' THEN COALESCE(n->>'paymentId', o->>'paymentId')
    WHEN 'payroll_lines' THEN COALESCE(n->>'runId', o->>'runId')
    WHEN 'bank_transactions' THEN COALESCE(n->>'accountId', o->>'accountId')
    ELSE rid END;
  INSERT INTO audit_log (user_id, txid, entity, entity_id, group_id, action, before, after)
  VALUES (NULLIF(current_setting('app.user_id', true), ''), txid_current(), TG_TABLE_NAME, rid, grp, lower(TG_OP), o, n);
  RETURN NULL;
END $$;

CREATE TRIGGER audit_bank_reconciliations AFTER INSERT OR UPDATE OR DELETE ON "bank_reconciliations" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_bank_transactions AFTER INSERT OR UPDATE OR DELETE ON "bank_transactions" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_bank_rules AFTER INSERT OR UPDATE OR DELETE ON "bank_rules" FOR EACH ROW EXECUTE FUNCTION audit_row();

-- Lookups by reconciliation (undo, report), import batch and the entry a statement line became
-- CreateIndex
CREATE INDEX "bank_transactions_batchId_idx" ON "bank_transactions"("batchId");

-- CreateIndex
CREATE INDEX "bank_transactions_voucherId_idx" ON "bank_transactions"("voucherId");

-- CreateIndex
CREATE INDEX "bank_transactions_matchLineId_idx" ON "bank_transactions"("matchLineId");

-- CreateIndex
CREATE INDEX "voucher_lines_reconciliationId_idx" ON "voucher_lines"("reconciliationId");

