-- Payroll (additive: new tables only)

-- CreateTable
CREATE TABLE "payroll_items" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'manual',
    "amount" DECIMAL(12,2),
    "roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "departments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "accountId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_entries" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "overrides" JSONB,
    "settings" JSONB,
    "columns" JSONB,
    "totals" JSONB,
    "returnNote" TEXT,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "voucherId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_lines" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "net" DECIMAL(12,2) NOT NULL,
    "paymentId" TEXT,

    CONSTRAINT "payroll_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_payments" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "paymentAccountId" TEXT NOT NULL,
    "reference" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "voucherId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_items_name_key" ON "payroll_items"("name");

-- CreateIndex
CREATE INDEX "payroll_entries_month_idx" ON "payroll_entries"("month");

-- CreateIndex
CREATE INDEX "payroll_entries_userId_month_idx" ON "payroll_entries"("userId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_month_key" ON "payroll_runs"("month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_lines_runId_userId_key" ON "payroll_lines"("runId", "userId");

-- CreateIndex
CREATE INDEX "payroll_lines_paymentId_idx" ON "payroll_lines"("paymentId");

-- CreateIndex
CREATE INDEX "payroll_payments_runId_idx" ON "payroll_payments"("runId");

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "payroll_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payroll_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The columns the Excel payroll had, entered month by month; Advance recoveries post to Advances to Employees
INSERT INTO "payroll_items" ("id", "name", "kind", "method", "accountId", "isSystem", "sortOrder", "updatedAt") VALUES
  ('payroll_item_arrears', 'Arrears', 'earning',   'manual', NULL, true, 1, CURRENT_TIMESTAMP),
  ('payroll_item_bonus',   'Bonus',   'earning',   'manual', NULL, true, 2, CURRENT_TIMESTAMP),
  ('payroll_item_qa_dock', 'QA Dock', 'deduction', 'manual', NULL, true, 3, CURRENT_TIMESTAMP),
  ('payroll_item_fine',    'Fine',    'deduction', 'manual', NULL, true, 4, CURRENT_TIMESTAMP),
  ('payroll_item_advance', 'Advance', 'deduction', 'manual', (SELECT "id" FROM "accounts" WHERE "accountCode" = '126000001'), true, 5, CURRENT_TIMESTAMP);
