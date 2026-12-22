-- Bonus types, Arrears apart, entries that wait for approval, and automatic rules (user, 2026-12-22). Additive only.
ALTER TABLE "payroll_items" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'other';
ALTER TABLE "payroll_items" ADD COLUMN "needsApproval" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "payroll_entries" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE "payroll_entries" ADD COLUMN "decidedById" TEXT;
ALTER TABLE "payroll_entries" ADD COLUMN "decidedAt" TIMESTAMP(3);
ALTER TABLE "payroll_entries" ADD COLUMN "decisionNote" TEXT;
CREATE INDEX "payroll_entries_status_idx" ON "payroll_entries"("status");

CREATE TABLE "payroll_rules" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "agentTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "period" TEXT NOT NULL DEFAULT 'month',
    "days" INTEGER,
    "measure" TEXT NOT NULL,
    "min" DECIMAL(12,2),
    "max" DECIMAL(12,2),
    "amount" DECIMAL(12,2),
    "per" TEXT NOT NULL DEFAULT 'fixed',
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payroll_rules_pkey" PRIMARY KEY ("id")
);

-- The seeded columns get their tab; the ids stay, so every past entry and payroll keeps pointing at them
UPDATE "payroll_items" SET "category" = 'arrears' WHERE "id" = 'payroll_item_arrears';
UPDATE "payroll_items" SET "category" = 'bonus' WHERE "id" = 'payroll_item_bonus';
UPDATE "payroll_items" SET "category" = 'dock' WHERE "id" = 'payroll_item_qa_dock';
UPDATE "payroll_items" SET "category" = 'fine' WHERE "id" = 'payroll_item_fine';
UPDATE "payroll_items" SET "category" = 'advance' WHERE "id" = 'payroll_item_advance';
-- Bonus is now Performance Bonus: the name only
UPDATE "payroll_items" SET "name" = 'Performance Bonus' WHERE "id" = 'payroll_item_bonus' AND "name" = 'Bonus'
  AND NOT EXISTS (SELECT 1 FROM "payroll_items" WHERE lower("name") = 'performance bonus');

-- More bonus types, and a deduction for the shortfall rule
INSERT INTO "payroll_items" ("id", "name", "kind", "method", "category", "isSystem", "sortOrder", "updatedAt")
SELECT v.id, v.name, v.kind, 'manual', v.category, false, v.sort, CURRENT_TIMESTAMP
FROM (VALUES
  ('payroll_item_attendance_bonus', 'Attendance Bonus', 'earning', 'bonus', 2),
  ('payroll_item_target_bonus', 'Target Achievement Bonus', 'earning', 'bonus', 2),
  ('payroll_item_target_short', 'Target Shortfall', 'deduction', 'dock', 3)
) AS v(id, name, kind, category, sort)
WHERE NOT EXISTS (SELECT 1 FROM "payroll_items" i WHERE lower(i."name") = lower(v.name));

-- Draft rules from the user's examples, switched off until reviewed in Payroll, Settings, Auto Rules
INSERT INTO "payroll_rules" ("id", "name", "itemId", "agentTypes", "period", "days", "measure", "min", "max", "amount", "per", "isActive", "sortOrder", "updatedAt")
SELECT v.* FROM (VALUES
  ('payroll_rule_target_hit',  'Target hit',                 'payroll_item_target_bonus', ARRAY['Verifier','Fronter','Closer','Self Closer']::TEXT[], 'month', NULL::INTEGER, 'target_pct',   100::DECIMAL, NULL::DECIMAL, 5000::DECIMAL,  'fixed',      false, 1, CURRENT_TIMESTAMP),
  ('payroll_rule_target_80',   '80% of target',              'payroll_item_target_bonus', ARRAY['Verifier','Fronter','Closer','Self Closer']::TEXT[], 'month', NULL, 'target_pct',   80,   100,  3000,  'fixed',      false, 2, CURRENT_TIMESTAMP),
  ('payroll_rule_over_target', 'Over target by 40 or more',  'payroll_item_target_bonus', ARRAY['Verifier','Fronter','Closer','Self Closer']::TEXT[], 'month', NULL, 'over_target',  40,   NULL, 1000,  'per_sale',   false, 3, CURRENT_TIMESTAMP),
  ('payroll_rule_daily_15',    '15 sales in a day',          'payroll_item_bonus',        ARRAY['Verifier']::TEXT[],                               'day',   NULL, 'sales',        15,   NULL, 10000, 'fixed',      false, 4, CURRENT_TIMESTAMP),
  ('payroll_rule_short',       'Short of target',            'payroll_item_target_short', ARRAY['Verifier','Fronter','Closer','Self Closer']::TEXT[], 'month', NULL, 'short_target', 1,    NULL, NULL,  'basic_rate', false, 5, CURRENT_TIMESTAMP)
) AS v(id, name, "itemId", "agentTypes", period, days, measure, min, max, amount, per, "isActive", "sortOrder", "updatedAt")
WHERE EXISTS (SELECT 1 FROM "payroll_items" i WHERE i.id = v."itemId");
