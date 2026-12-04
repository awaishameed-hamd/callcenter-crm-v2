-- Encryption at rest (NIST): search tokens for encrypted names, phones and CNIC, and login limits.
-- Additive only: new columns with defaults and new indexes, nothing changed or removed.

ALTER TABLE "users" ADD COLUMN "failedLogins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "lockedUntil" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "searchIdx" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "customers" ADD COLUMN "searchIdx" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "candidates" ADD COLUMN "searchIdx" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "users_searchIdx_idx" ON "users" USING GIN ("searchIdx");
CREATE INDEX "customers_searchIdx_idx" ON "customers" USING GIN ("searchIdx");
CREATE INDEX "candidates_searchIdx_idx" ON "candidates" USING GIN ("searchIdx");
