-- Support staff (office boys, guards, cooks): on the payroll only. They do not sign in, and they are
-- present on every working day unless HR marks the day otherwise (user, 2026-12-14). Additive only.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SUPPORT';
