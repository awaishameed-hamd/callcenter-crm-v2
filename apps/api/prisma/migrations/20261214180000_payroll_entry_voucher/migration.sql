-- A payroll entry booked from Record Transaction (an advance paid out) remembers its voucher, so editing that
-- entry in Accounting can change the employees, amounts or month too (user, 2026-12-14). Additive only.
ALTER TABLE "payroll_entries" ADD COLUMN IF NOT EXISTS "voucherId" TEXT;
CREATE INDEX IF NOT EXISTS "payroll_entries_voucherId_idx" ON "payroll_entries"("voucherId");
