-- AlterTable
ALTER TABLE "vouchers" ADD COLUMN     "payload" JSONB,
ADD COLUMN     "recurringNext" DATE,
ADD COLUMN     "remindedAt" TIMESTAMP(3),
ADD COLUMN     "sentAt" TIMESTAMP(3),
ADD COLUMN     "sentTo" TEXT,
ADD COLUMN     "sourceId" TEXT;

-- CreateIndex
CREATE INDEX "vouchers_sourceId_idx" ON "vouchers"("sourceId");

-- AddForeignKey
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "vouchers"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Emailing or reminding an invoice in a locked month changes no figure: those columns are free, as status is
CREATE OR REPLACE FUNCTION vouchers_books_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lk date := books_lock_date();
  free text[] := ARRAY['status', 'depositId', 'linkedVoucherId', 'updatedAt', 'sentAt', 'sentTo', 'remindedAt'];
BEGIN
  IF lk IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('posted', 'reversed') AND NEW.status IN ('posted', 'reversed')
     AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN
    RETURN NEW;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.status IN ('posted', 'reversed') AND OLD.date <= lk THEN
    RAISE EXCEPTION 'BOOKS_LOCKED:%', lk;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.status IN ('posted', 'reversed') AND NEW.date <= lk THEN
    RAISE EXCEPTION 'BOOKS_LOCKED:%', lk;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
