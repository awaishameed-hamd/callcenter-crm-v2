-- AlterTable
ALTER TABLE "voucher_lines" ADD COLUMN     "assetEvent" TEXT,
ADD COLUMN     "assetId" TEXT;

-- CreateTable
CREATE TABLE "asset_sub_locations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "locationId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_sub_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_asset_classes" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "accDepAccountId" TEXT,
    "expenseAccountId" TEXT,
    "model" TEXT NOT NULL DEFAULT 'cost',
    "method" TEXT NOT NULL DEFAULT 'slm',
    "lifeMonths" INTEGER,
    "rate" DECIMAL(9,4),
    "transferSurplus" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fixed_asset_classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_assets" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "accountId" TEXT NOT NULL,
    "locationId" TEXT,
    "subLocationId" TEXT,
    "projectId" TEXT,
    "expenseSplit" JSONB,
    "serialNo" TEXT,
    "purchaseDate" DATE,
    "availableDate" DATE,
    "method" TEXT NOT NULL DEFAULT 'slm',
    "lifeMonths" INTEGER,
    "rate" DECIMAL(9,4),
    "totalUnits" DECIMAL(18,2),
    "residual" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "parentId" TEXT,
    "heldForSaleAt" DATE,
    "fairValue" DECIMAL(18,2),
    "fairValueDate" DATE,
    "sourceVoucherId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fixed_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_asset_changes" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "lifeMonths" INTEGER,
    "rate" DECIMAL(9,4),
    "totalUnits" DECIMAL(18,2),
    "residual" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "voucherId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fixed_asset_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_asset_usage" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "units" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "fixed_asset_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_asset_runs" (
    "id" TEXT NOT NULL,
    "periodEnd" DATE NOT NULL,
    "voucherId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fixed_asset_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_sub_locations_locationId_name_key" ON "asset_sub_locations"("locationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "fixed_asset_classes_accountId_key" ON "fixed_asset_classes"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "fixed_assets_code_key" ON "fixed_assets"("code");

-- CreateIndex
CREATE INDEX "fixed_assets_accountId_idx" ON "fixed_assets"("accountId");

-- CreateIndex
CREATE INDEX "fixed_asset_changes_assetId_idx" ON "fixed_asset_changes"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "fixed_asset_usage_assetId_month_key" ON "fixed_asset_usage"("assetId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "fixed_asset_runs_periodEnd_key" ON "fixed_asset_runs"("periodEnd");

-- CreateIndex
CREATE INDEX "voucher_lines_assetId_idx" ON "voucher_lines"("assetId");

-- AddForeignKey
ALTER TABLE "voucher_lines" ADD CONSTRAINT "voucher_lines_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "fixed_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_subLocationId_fkey" FOREIGN KEY ("subLocationId") REFERENCES "asset_sub_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "fixed_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_asset_changes" ADD CONSTRAINT "fixed_asset_changes_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "fixed_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_asset_usage" ADD CONSTRAINT "fixed_asset_usage_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "fixed_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

