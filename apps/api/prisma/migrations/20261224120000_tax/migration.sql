-- AlterTable
ALTER TABLE "voucher_lines" ADD COLUMN     "isTax" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxAmount" DECIMAL(18,2),
ADD COLUMN     "taxCodeId" TEXT;

-- AlterTable
ALTER TABLE "vouchers" ADD COLUMN     "amountsAre" TEXT NOT NULL DEFAULT 'none';

-- CreateTable
CREATE TABLE "tax_codes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rate" DECIMAL(7,4) NOT NULL,
    "section" TEXT,
    "accountId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_codes_name_key" ON "tax_codes"("name");

-- CreateIndex
CREATE INDEX "tax_codes_accountId_idx" ON "tax_codes"("accountId");

-- CreateIndex
CREATE INDEX "voucher_lines_taxCodeId_idx" ON "voucher_lines"("taxCodeId");

-- AddForeignKey
ALTER TABLE "voucher_lines" ADD CONSTRAINT "voucher_lines_taxCodeId_fkey" FOREIGN KEY ("taxCodeId") REFERENCES "tax_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_codes" ADD CONSTRAINT "tax_codes_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Changes to tax codes are on the audit trail
CREATE TRIGGER audit_tax_codes AFTER INSERT OR UPDATE OR DELETE ON "tax_codes" FOR EACH ROW EXECUTE FUNCTION audit_row();
