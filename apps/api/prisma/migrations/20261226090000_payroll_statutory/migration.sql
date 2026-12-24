-- AlterTable
ALTER TABLE "payroll_items" ADD COLUMN     "expenseAccountId" TEXT;

-- CreateTable
CREATE TABLE "payroll_loans" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "instalment" DECIMAL(12,2) NOT NULL,
    "startMonth" TEXT NOT NULL,
    "skipMonths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "voucherId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_loan_repayments" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "voucherId" TEXT,
    "settlementId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_loan_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_settlements" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastDay" DATE NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "inputs" JSONB NOT NULL,
    "data" JSONB NOT NULL,
    "net" DECIMAL(12,2) NOT NULL,
    "voucherId" TEXT,
    "paymentVoucherId" TEXT,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payroll_loans_userId_idx" ON "payroll_loans"("userId");

-- CreateIndex
CREATE INDEX "payroll_loan_repayments_loanId_idx" ON "payroll_loan_repayments"("loanId");

-- CreateIndex
CREATE INDEX "payroll_loan_repayments_settlementId_idx" ON "payroll_loan_repayments"("settlementId");

-- CreateIndex
CREATE INDEX "payroll_settlements_userId_idx" ON "payroll_settlements"("userId");

-- CreateIndex
CREATE INDEX "payroll_settlements_month_idx" ON "payroll_settlements"("month");

-- AddForeignKey
ALTER TABLE "payroll_loans" ADD CONSTRAINT "payroll_loans_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_loan_repayments" ADD CONSTRAINT "payroll_loan_repayments_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "payroll_loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_loan_repayments" ADD CONSTRAINT "payroll_loan_repayments_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "payroll_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_settlements" ADD CONSTRAINT "payroll_settlements_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Loans and final settlements are on the audit trail
CREATE TRIGGER audit_payroll_loans AFTER INSERT OR UPDATE OR DELETE ON "payroll_loans" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_payroll_loan_repayments AFTER INSERT OR UPDATE OR DELETE ON "payroll_loan_repayments" FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_payroll_settlements AFTER INSERT OR UPDATE OR DELETE ON "payroll_settlements" FOR EACH ROW EXECUTE FUNCTION audit_row();
