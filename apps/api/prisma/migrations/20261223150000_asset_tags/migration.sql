-- AlterTable
ALTER TABLE "fixed_assets" ADD COLUMN     "tagToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "fixed_assets_tagToken_key" ON "fixed_assets"("tagToken");

