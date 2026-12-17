-- Half day: came in for half the day; half a day of basic is cut in payroll (user, 2026-12-17)
ALTER TABLE "attendances" ADD COLUMN "halfDay" BOOLEAN NOT NULL DEFAULT false;
