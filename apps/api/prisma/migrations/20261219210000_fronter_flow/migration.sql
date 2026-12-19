-- A fronter's sale waits with the verifiers before it reaches a manager (user, 2026-12-19)
ALTER TYPE "CustomerStatus" ADD VALUE 'WITH_VERIFIER';
ALTER TYPE "CustomerStatus" ADD VALUE 'VERIFIER_REJECTED';

ALTER TABLE "customers" ADD COLUMN "fronterId" TEXT;
ALTER TABLE "customers" ADD CONSTRAINT "customers_fronterId_fkey" FOREIGN KEY ("fronterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "customers_fronterId_createdAt_idx" ON "customers"("fronterId", "createdAt");
