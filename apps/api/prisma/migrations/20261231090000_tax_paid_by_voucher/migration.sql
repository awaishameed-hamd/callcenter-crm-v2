-- One payment entry can pay several withholding tax slips, chosen on the entry itself
DROP INDEX "tax_deposits_voucherId_key";
CREATE INDEX "tax_deposits_voucherId_idx" ON "tax_deposits"("voucherId");

-- An employee as a payee: tax can be withheld from one, and it is kept against their name
ALTER TABLE "accounting_parties" ADD COLUMN "userId" TEXT;
CREATE UNIQUE INDEX "accounting_parties_userId_key" ON "accounting_parties"("userId");
ALTER TABLE "accounting_parties" ADD CONSTRAINT "accounting_parties_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
