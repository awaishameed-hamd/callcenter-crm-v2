-- Longer numbers (user, 2026-12-19): D001 is D0001, A001 is A00001, BPV-2026-0044 is BPV-2026-00044,
-- and JV00001 is JV-2026-00001, counted per year like the other vouchers. Nothing is deleted: only the
-- zeros (and the JV year) are added, and a clash stops the whole migration.

UPDATE "users" SET "userCode" = 'A' || lpad(substr("userCode", 2), 5, '0') WHERE "userCode" ~ '^A\d{1,4}$';
UPDATE "users" SET "userCode" = left("userCode", 1) || lpad(substr("userCode", 2), 4, '0') WHERE "userCode" ~ '^[DMSI]\d{1,3}$';

-- The staff a WhatsApp entry is for are kept by ID
UPDATE "inbox_items"
SET "ai" = regexp_replace(regexp_replace("ai"::text, '"code": "A(\d{3})"', '"code": "A00\1"', 'g'), '"code": "([DMSI])(\d{3})"', '"code": "\10\2"', 'g')::jsonb
WHERE "ai"::text ~ '"code": "[ADMSI]\d{3}"';

UPDATE "vouchers" SET "voucherNumber" = regexp_replace("voucherNumber", '^([A-Z]+-\d{4}-)(\d{4})$', '\10\2') WHERE "voucherNumber" ~ '^[A-Z]+-\d{4}-\d{4}$';
UPDATE "vouchers" SET "voucherNumber" = 'JV-' || extract(year FROM "date")::int || '-' || substr("voucherNumber", 3) WHERE "voucherNumber" ~ '^JV\d{5,}$';

-- JV counters by year, from the numbers in use; the old all-years counter (fiscalYear 0) is no longer read
INSERT INTO "voucher_sequences" ("id", "voucherType", "fiscalYear", "lastNumber", "updatedAt")
SELECT 'jv-' || y, 'JV', y, n, now()
FROM (SELECT extract(year FROM "date")::int AS y, max(split_part("voucherNumber", '-', 3)::int) AS n FROM "vouchers" WHERE "voucherNumber" ~ '^JV-\d{4}-\d+$' GROUP BY 1) t
ON CONFLICT ("voucherType", "fiscalYear") DO UPDATE SET "lastNumber" = GREATEST("voucher_sequences"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();
