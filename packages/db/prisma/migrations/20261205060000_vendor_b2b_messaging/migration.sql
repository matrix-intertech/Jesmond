-- CreateEnum
CREATE TYPE "VendorConversationContextType" AS ENUM ('GENERAL', 'ORDER', 'RFQ');

-- CreateEnum
CREATE TYPE "VendorConversationStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateTable
CREATE TABLE "VendorConversation" (
    "id" TEXT NOT NULL,
    "contextType" "VendorConversationContextType" NOT NULL,
    "buyerOrganizationId" TEXT NOT NULL,
    "vendorAccountId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "locationId" TEXT,
    "orderId" TEXT,
    "rfqId" TEXT,
    "rfqRecipientId" TEXT,
    "status" "VendorConversationStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastMessageAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "archivedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorConversationParticipant" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "VendorConversationParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderUserId" TEXT NOT NULL,
    "senderOrganizationId" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorMessageAttachment" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorMessageAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorMessageReadState" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastReadMessageId" TEXT,
    "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorMessageReadState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorConversation_orderId_key" ON "VendorConversation"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorConversation_rfqRecipientId_key" ON "VendorConversation"("rfqRecipientId");

-- CreateIndex
CREATE INDEX "VendorConversation_buyerOrganizationId_lastMessageAt_idx" ON "VendorConversation"("buyerOrganizationId", "lastMessageAt" DESC);

-- CreateIndex
CREATE INDEX "VendorConversation_vendorAccountId_lastMessageAt_idx" ON "VendorConversation"("vendorAccountId", "lastMessageAt" DESC);

-- CreateIndex
CREATE INDEX "VendorConversation_profileId_idx" ON "VendorConversation"("profileId");

-- CreateIndex
CREATE INDEX "VendorConversation_orderId_idx" ON "VendorConversation"("orderId");

-- CreateIndex
CREATE INDEX "VendorConversation_rfqId_vendorAccountId_idx" ON "VendorConversation"("rfqId", "vendorAccountId");

-- CreateIndex
CREATE INDEX "VendorConversation_status_lastMessageAt_idx" ON "VendorConversation"("status", "lastMessageAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "VendorConversation_orderId_buyerOrganizationId_vendorAccoun_key" ON "VendorConversation"("orderId", "buyerOrganizationId", "vendorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorConversation_rfqRecipientId_rfqId_vendorAccountId_pro_key" ON "VendorConversation"("rfqRecipientId", "rfqId", "vendorAccountId", "profileId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorConversation_rfqId_vendorAccountId_key" ON "VendorConversation"("rfqId", "vendorAccountId");

-- CreateIndex
CREATE INDEX "VendorConversationParticipant_organizationId_idx" ON "VendorConversationParticipant"("organizationId");

-- CreateIndex
CREATE INDEX "VendorConversationParticipant_userId_idx" ON "VendorConversationParticipant"("userId");

-- CreateIndex
CREATE INDEX "VendorConversationParticipant_removedAt_idx" ON "VendorConversationParticipant"("removedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VendorConversationParticipant_conversationId_userId_key" ON "VendorConversationParticipant"("conversationId", "userId");

-- CreateIndex
CREATE INDEX "VendorMessage_conversationId_createdAt_idx" ON "VendorMessage"("conversationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorMessage_senderUserId_idx" ON "VendorMessage"("senderUserId");

-- CreateIndex
CREATE INDEX "VendorMessageAttachment_messageId_idx" ON "VendorMessageAttachment"("messageId");

-- CreateIndex
CREATE INDEX "VendorMessageReadState_userId_idx" ON "VendorMessageReadState"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorMessageReadState_conversationId_userId_key" ON "VendorMessageReadState"("conversationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorRfq_id_buyerOrganizationId_key" ON "VendorRfq"("id", "buyerOrganizationId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorRfqRecipient_id_rfqId_vendorAccountId_profileId_key" ON "VendorRfqRecipient"("id", "rfqId", "vendorAccountId", "profileId");

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_vendorAccountId_fkey" FOREIGN KEY ("vendorAccountId") REFERENCES "VendorAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_profileId_vendorAccountId_fkey" FOREIGN KEY ("profileId", "vendorAccountId") REFERENCES "VendorBusinessProfile"("id", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "VendorLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_orderId_buyerOrganizationId_vendorAccou_fkey" FOREIGN KEY ("orderId", "buyerOrganizationId", "vendorAccountId") REFERENCES "VendorOrder"("id", "buyerOrganizationId", "vendorAccountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_rfqId_buyerOrganizationId_fkey" FOREIGN KEY ("rfqId", "buyerOrganizationId") REFERENCES "VendorRfq"("id", "buyerOrganizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_rfqRecipientId_rfqId_vendorAccountId_pr_fkey" FOREIGN KEY ("rfqRecipientId", "rfqId", "vendorAccountId", "profileId") REFERENCES "VendorRfqRecipient"("id", "rfqId", "vendorAccountId", "profileId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_archivedByUserId_fkey" FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversationParticipant" ADD CONSTRAINT "VendorConversationParticipant_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "VendorConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversationParticipant" ADD CONSTRAINT "VendorConversationParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorConversationParticipant" ADD CONSTRAINT "VendorConversationParticipant_userId_organizationId_fkey" FOREIGN KEY ("userId", "organizationId") REFERENCES "OrgStaff"("userId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorMessage" ADD CONSTRAINT "VendorMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "VendorConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorMessage" ADD CONSTRAINT "VendorMessage_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorMessage" ADD CONSTRAINT "VendorMessage_senderOrganizationId_fkey" FOREIGN KEY ("senderOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorMessageAttachment" ADD CONSTRAINT "VendorMessageAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "VendorMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorMessageReadState" ADD CONSTRAINT "VendorMessageReadState_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "VendorConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorMessageReadState" ADD CONSTRAINT "VendorMessageReadState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Partial unique index: at most one ACTIVE GENERAL conversation per (buyerOrganizationId, vendorAccountId, profileId)
CREATE UNIQUE INDEX "VendorConversation_general_active_key"
  ON "VendorConversation" ("buyerOrganizationId", "vendorAccountId", "profileId")
  WHERE "contextType" = 'GENERAL' AND "status" = 'ACTIVE';

-- Context integrity constraint
ALTER TABLE "VendorConversation" ADD CONSTRAINT "VendorConversation_context_chk" CHECK (
  ("contextType" = 'GENERAL' AND "orderId" IS NULL AND "rfqId" IS NULL AND "rfqRecipientId" IS NULL) OR
  ("contextType" = 'ORDER'   AND "orderId" IS NOT NULL AND "rfqId" IS NULL AND "rfqRecipientId" IS NULL) OR
  ("contextType" = 'RFQ'     AND "orderId" IS NULL AND "rfqId" IS NOT NULL AND "rfqRecipientId" IS NOT NULL)
);

-- Attachment size bounds (1 byte to 10 MB)
ALTER TABLE "VendorMessageAttachment" ADD CONSTRAINT "VendorMessageAttachment_size_chk" CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 10485760);