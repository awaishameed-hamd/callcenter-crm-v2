-- AlterTable
ALTER TABLE "accounting_parties" ADD COLUMN     "atlCheckedAt" DATE,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "cnic" TEXT,
ADD COLUMN     "entityType" TEXT,
ADD COLUMN     "exemptFrom" DATE,
ADD COLUMN     "exemptNo" TEXT,
ADD COLUMN     "exemptUntil" DATE,
ADD COLUMN     "onAtl" BOOLEAN,
ADD COLUMN     "salesTaxActive" BOOLEAN,
ADD COLUMN     "salesTaxNo" TEXT,
ADD COLUMN     "stwCodeId" TEXT,
ADD COLUMN     "whtCodeId" TEXT;

-- AlterTable
ALTER TABLE "payroll_lines" ADD COLUMN     "taxDepositId" TEXT;

-- AlterTable
ALTER TABLE "payroll_settlements" ADD COLUMN     "taxDepositId" TEXT;

-- AlterTable
ALTER TABLE "tax_codes" ADD COLUMN     "authority" TEXT,
ADD COLUMN     "basis" TEXT NOT NULL DEFAULT 'amount',
ADD COLUMN     "endsOn" DATE,
ADD COLUMN     "floor" DECIMAL(15,2),
ADD COLUMN     "hints" TEXT,
ADD COLUMN     "levy" TEXT,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "sort" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "tax_code_rates" (
    "id" TEXT NOT NULL,
    "taxCodeId" TEXT NOT NULL,
    "from" DATE NOT NULL,
    "company" DECIMAL(7,4),
    "companyNon" DECIMAL(7,4),
    "other" DECIMAL(7,4),
    "otherNon" DECIMAL(7,4),
    "slabs" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_code_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "withholdings" (
    "id" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "taxCodeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "base" DECIMAL(18,2) NOT NULL,
    "rate" DECIMAL(9,4) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "company" BOOLEAN,
    "filer" BOOLEAN,
    "why" TEXT,
    "pickedBy" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reversesId" TEXT,
    "depositId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "withholdings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_deposits" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "taxCodeId" TEXT,
    "title" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "psid" TEXT,
    "cprNo" TEXT,
    "depositedOn" DATE,
    "voucherId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_code_rates_taxCodeId_from_key" ON "tax_code_rates"("taxCodeId", "from");

-- CreateIndex
CREATE UNIQUE INDEX "withholdings_reversesId_key" ON "withholdings"("reversesId");

-- CreateIndex
CREATE INDEX "withholdings_voucherId_idx" ON "withholdings"("voucherId");

-- CreateIndex
CREATE INDEX "withholdings_partyId_date_idx" ON "withholdings"("partyId", "date");

-- CreateIndex
CREATE INDEX "withholdings_taxCodeId_date_idx" ON "withholdings"("taxCodeId", "date");

-- CreateIndex
CREATE INDEX "withholdings_depositId_idx" ON "withholdings"("depositId");

-- CreateIndex
CREATE UNIQUE INDEX "tax_deposits_cprNo_key" ON "tax_deposits"("cprNo");

-- CreateIndex
CREATE UNIQUE INDEX "tax_deposits_voucherId_key" ON "tax_deposits"("voucherId");

-- CreateIndex
CREATE INDEX "tax_deposits_month_idx" ON "tax_deposits"("month");

-- CreateIndex
CREATE INDEX "tax_deposits_taxCodeId_idx" ON "tax_deposits"("taxCodeId");

-- CreateIndex
CREATE INDEX "payroll_lines_taxDepositId_idx" ON "payroll_lines"("taxDepositId");

-- AddForeignKey
ALTER TABLE "accounting_parties" ADD CONSTRAINT "accounting_parties_whtCodeId_fkey" FOREIGN KEY ("whtCodeId") REFERENCES "tax_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_parties" ADD CONSTRAINT "accounting_parties_stwCodeId_fkey" FOREIGN KEY ("stwCodeId") REFERENCES "tax_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_code_rates" ADD CONSTRAINT "tax_code_rates_taxCodeId_fkey" FOREIGN KEY ("taxCodeId") REFERENCES "tax_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "accounting_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_taxCodeId_fkey" FOREIGN KEY ("taxCodeId") REFERENCES "tax_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "withholdings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_depositId_fkey" FOREIGN KEY ("depositId") REFERENCES "tax_deposits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_deposits" ADD CONSTRAINT "tax_deposits_taxCodeId_fkey" FOREIGN KEY ("taxCodeId") REFERENCES "tax_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_deposits" ADD CONSTRAINT "tax_deposits_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "vouchers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_taxDepositId_fkey" FOREIGN KEY ("taxDepositId") REFERENCES "tax_deposits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_settlements" ADD CONSTRAINT "payroll_settlements_taxDepositId_fkey" FOREIGN KEY ("taxDepositId") REFERENCES "tax_deposits"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A withholding code made before sections: its one rate becomes its rate for everybody, from the start
UPDATE "tax_codes" SET "levy" = 'income' WHERE "kind" = 'wht_deducted';
INSERT INTO "tax_code_rates" ("id", "taxCodeId", "from", "company", "companyNon", "other", "otherNon")
SELECT 'r_' || "id", "id", DATE '2000-01-01', "rate", "rate", "rate", "rate" FROM "tax_codes" WHERE "kind" = 'wht_deducted';

-- Tax already in a deposit (a PSID or a CPR) keeps its figures: the entry changes only after it is taken out of the deposit
CREATE OR REPLACE FUNCTION withholdings_deposited() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['depositId', 'reviewedById', 'reviewedAt'];
BEGIN
  IF OLD."depositId" IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'TAX_DEPOSITED:';
END $$;
CREATE TRIGGER withholdings_deposited BEFORE UPDATE OR DELETE ON "withholdings" FOR EACH ROW EXECUTE FUNCTION withholdings_deposited();

CREATE OR REPLACE FUNCTION payroll_tax_deposited() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['taxDepositId', 'updatedAt', 'paymentId', 'paymentVoucherId'];
BEGIN
  IF OLD."taxDepositId" IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'TAX_DEPOSITED:';
END $$;
CREATE TRIGGER payroll_lines_deposited BEFORE UPDATE OR DELETE ON "payroll_lines" FOR EACH ROW EXECUTE FUNCTION payroll_tax_deposited();
CREATE TRIGGER payroll_settlements_deposited BEFORE UPDATE OR DELETE ON "payroll_settlements" FOR EACH ROW EXECUTE FUNCTION payroll_tax_deposited();

-- Rates and deposits are on the audit trail; the withheld rows follow their entry, which is on it already
CREATE TRIGGER audit_tax_code_rates AFTER INSERT OR UPDATE OR DELETE ON "tax_code_rates" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_tax_deposits AFTER INSERT OR UPDATE OR DELETE ON "tax_deposits" FOR EACH ROW EXECUTE FUNCTION audit_row();
