-- A column deleted in Settings while it had amounts is hidden, not removed, so past payrolls keep it
ALTER TABLE "payroll_items" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- Fine starts switched off (user, 2026-12-12); Arrears and Bonus are core and always on
UPDATE "payroll_items" SET "isActive" = false WHERE "id" = 'payroll_item_fine';
UPDATE "payroll_items" SET "isActive" = true WHERE "id" IN ('payroll_item_arrears', 'payroll_item_bonus');
