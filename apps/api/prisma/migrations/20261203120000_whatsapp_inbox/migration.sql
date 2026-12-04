-- WhatsApp Inbox (user, 2026-12-03): new tables only, nothing existing changes.
-- CreateTable
CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "wa_chats" (
    "id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isGroup" BOOLEAN NOT NULL DEFAULT false,
    "linked" BOOLEAN NOT NULL DEFAULT false,
    "linkedAt" TIMESTAMP(3),
    "answers" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_chats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbox_items" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "chatName" TEXT NOT NULL,
    "senderName" TEXT,
    "kind" TEXT NOT NULL,
    "text" TEXT,
    "fileKey" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "fileSize" INTEGER,
    "fileHash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'reading',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextTryAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ai" JSONB,
    "source" TEXT,
    "ruleId" TEXT,
    "confidence" DOUBLE PRECISION,
    "direction" TEXT,
    "date" DATE,
    "amount" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'PKR',
    "exchangeRate" DECIMAL(15,6) NOT NULL DEFAULT 1,
    "payee" TEXT,
    "payeeKey" TEXT,
    "partyId" TEXT,
    "paymentAccountId" TEXT,
    "reference" TEXT,
    "memo" TEXT,
    "duplicateOfId" TEXT,
    "voucherId" TEXT,
    "reviewedById" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbox_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbox_lines" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "accountId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "description" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inbox_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wa_chats_jid_key" ON "wa_chats"("jid");

-- CreateIndex
CREATE UNIQUE INDEX "inbox_items_messageId_key" ON "inbox_items"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "inbox_items_voucherId_key" ON "inbox_items"("voucherId");

-- CreateIndex
CREATE INDEX "inbox_items_status_receivedAt_idx" ON "inbox_items"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "inbox_items_payeeKey_status_idx" ON "inbox_items"("payeeKey", "status");

-- CreateIndex
CREATE INDEX "inbox_items_fileHash_idx" ON "inbox_items"("fileHash");

-- CreateIndex
CREATE INDEX "inbox_lines_itemId_idx" ON "inbox_lines"("itemId");

-- AddForeignKey
ALTER TABLE "inbox_lines" ADD CONSTRAINT "inbox_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inbox_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CreateTable
CREATE TABLE "inbox_rules" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "direction" TEXT,
    "payeeContains" TEXT,
    "textContains" TEXT,
    "minAmount" DECIMAL(18,2),
    "maxAmount" DECIMAL(18,2),
    "accountId" TEXT,
    "paymentAccountId" TEXT,
    "partyId" TEXT,
    "memo" TEXT,
    "autoAdd" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbox_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inbox_rules_isActive_priority_idx" ON "inbox_rules"("isActive", "priority");
