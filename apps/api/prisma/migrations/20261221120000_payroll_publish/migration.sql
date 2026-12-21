-- Pay slips reach the staff only once a month is published (user, 2026-12-21)
ALTER TABLE "payroll_runs" ADD COLUMN "publishedAt" TIMESTAMP(3);

-- Months already approved stay on the staff's Profile, as they were
UPDATE "payroll_runs" SET "publishedAt" = "approvedAt" WHERE "status" = 'approved';
