-- Payments no longer wait for the director's approval: each payment records who it paid and how much.
CREATE TABLE "payroll_payment_lines" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "payroll_payment_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "payroll_payment_lines_paymentId_idx" ON "payroll_payment_lines"("paymentId");
CREATE INDEX "payroll_payment_lines_userId_idx" ON "payroll_payment_lines"("userId");

ALTER TABLE "payroll_payment_lines" ADD CONSTRAINT "payroll_payment_lines_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payroll_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
