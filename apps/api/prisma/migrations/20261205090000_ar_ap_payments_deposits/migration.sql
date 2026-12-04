-- AlterTable
ALTER TABLE "accounting_parties" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'PKR',
ADD COLUMN     "termsDays" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "vouchers" ADD COLUMN     "depositId" TEXT,
ADD COLUMN     "dueDate" DATE,
ADD COLUMN     "total" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "voucher_applications" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voucher_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "voucher_applications_targetId_idx" ON "voucher_applications"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "voucher_applications_paymentId_targetId_key" ON "voucher_applications"("paymentId", "targetId");

-- CreateIndex
CREATE INDEX "vouchers_partyId_voucherType_idx" ON "vouchers"("partyId", "voucherType");

-- CreateIndex
CREATE INDEX "vouchers_depositId_idx" ON "vouchers"("depositId");

-- AddForeignKey
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_depositId_fkey" FOREIGN KEY ("depositId") REFERENCES "vouchers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voucher_applications" ADD CONSTRAINT "voucher_applications_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voucher_applications" ADD CONSTRAINT "voucher_applications_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

