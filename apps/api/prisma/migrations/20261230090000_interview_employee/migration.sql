-- The employee made from an interview, so a profile traces back to it
ALTER TABLE "interviews" ADD COLUMN "employeeId" TEXT;
CREATE UNIQUE INDEX "interviews_employeeId_key" ON "interviews"("employeeId");
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
