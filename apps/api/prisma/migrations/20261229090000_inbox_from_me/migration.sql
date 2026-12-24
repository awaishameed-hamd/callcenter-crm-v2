-- Who may give WhatsApp commands: only messages sent from the linked WhatsApp itself (key.fromMe),
-- not anyone whose display name happens to be "Me". Additive, defaults false for existing rows.
ALTER TABLE "inbox_items" ADD COLUMN "fromMe" BOOLEAN NOT NULL DEFAULT false;
