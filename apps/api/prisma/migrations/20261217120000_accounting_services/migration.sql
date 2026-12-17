-- Services sold, picked on invoice lines so revenue can be reported by service (user, 2026-12-17). Additive only.
CREATE TABLE "service_items" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "service_items_code_key" ON "service_items"("code");

ALTER TABLE "voucher_lines" ADD COLUMN "serviceId" TEXT;
