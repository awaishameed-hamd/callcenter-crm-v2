-- Monthly CPL target of an agent, by the month it starts from: {"2026-12": 60} (user, 2026-12-18)
ALTER TABLE "users" ADD COLUMN "cplTargets" JSONB;
