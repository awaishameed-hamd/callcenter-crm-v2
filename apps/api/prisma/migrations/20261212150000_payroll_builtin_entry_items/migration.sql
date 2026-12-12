-- Fines & Bonuses can add to the built-in salary columns too (user, 2026-12-12): an entry under one of
-- these is added to that person's Travelling, Other allowance or Late coming. Hidden from Settings > Columns.
INSERT INTO "payroll_items" ("id", "name", "kind", "method", "isActive", "isSystem", "sortOrder", "createdAt", "updatedAt") VALUES
  ('payroll_item_travelling', 'Travelling allowance', 'earning', 'manual', true, true, 90, NOW(), NOW()),
  ('payroll_item_other', 'Other allowance', 'earning', 'manual', true, true, 91, NOW(), NOW()),
  ('payroll_item_late', 'Late coming', 'deduction', 'manual', true, true, 92, NOW(), NOW())
ON CONFLICT DO NOTHING;
