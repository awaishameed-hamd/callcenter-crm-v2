-- FBR digital invoicing (user, 2026-12-24). Additive: new columns are empty, and nothing is sent until it is switched on.
ALTER TABLE "accounting_parties" ADD COLUMN "province" TEXT, ADD COLUMN "fbrRegistered" BOOLEAN;
ALTER TABLE "service_items" ADD COLUMN "hsCode" TEXT, ADD COLUMN "saleType" TEXT, ADD COLUMN "uom" TEXT;
ALTER TABLE "tax_codes" ADD COLUMN "fbrCode" TEXT;

CREATE TABLE "fbr_invoices" (
    "id" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "fbrNumber" TEXT,
    "error" TEXT,
    "request" TEXT,
    "response" JSONB,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fbr_invoices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fbr_invoices_voucherId_key" ON "fbr_invoices"("voucherId");
CREATE UNIQUE INDEX "fbr_invoices_fbrNumber_key" ON "fbr_invoices"("fbrNumber");
CREATE INDEX "fbr_invoices_status_idx" ON "fbr_invoices"("status");
ALTER TABLE "fbr_invoices" ADD CONSTRAINT "fbr_invoices_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER audit_fbr_invoices AFTER INSERT OR UPDATE OR DELETE ON "fbr_invoices" FOR EACH ROW EXECUTE FUNCTION audit_row();

-- An invoice FBR holds (or may hold) does not change: not edited, reversed or deleted, by any path. What is only ours
-- (when it was emailed, its memo, its due date) still can. Sandbox tests lock nothing.
CREATE OR REPLACE FUNCTION voucher_at_fbr() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['updatedAt', 'sentAt', 'sentTo', 'remindedAt', 'dueDate', 'memo', 'depositId', 'cleared', 'reconciliationId'];
  vid text;
  num text;
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'vouchers' THEN vid := OLD.id;
  ELSIF TG_OP = 'INSERT' THEN vid := NEW."voucherId";
  ELSE vid := OLD."voucherId"; END IF;
  SELECT COALESCE("fbrNumber", '') INTO num FROM "fbr_invoices" WHERE "voucherId" = vid AND "mode" = 'production' AND "status" <> 'failed';
  IF FOUND THEN RAISE EXCEPTION 'AT_FBR:%', num; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER vouchers_at_fbr BEFORE UPDATE OR DELETE ON "vouchers" FOR EACH ROW EXECUTE FUNCTION voucher_at_fbr();
CREATE TRIGGER voucher_lines_at_fbr BEFORE INSERT OR UPDATE OR DELETE ON "voucher_lines" FOR EACH ROW EXECUTE FUNCTION voucher_at_fbr();
