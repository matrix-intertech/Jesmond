import { Prisma } from '@prisma/client';
import { PROCUREMENT_NOTIFICATION_PATTERN, PROCUREMENT_RFQ_PREFIX } from './procurement-notification-rules';

// Keys are fixed literals, never request input. Only JSON strings count as IDs,
// matching ProcurementNotificationAccess.canRead's treatment of legacy metadata.
const value = (key: string) => Prisma.raw(`(CASE WHEN jsonb_typeof(n."metadata"->'${key}') = 'string' THEN n."metadata"->>'${key}' END)`);

/** Database-side equivalent of ProcurementNotificationAccess.canRead for alias n.
 * The shared rules and required differential tests are documented in
 * docs/procurement-notification-authorization.md; update both paths together.
 */
export function notificationVisibilitySql(): Prisma.Sql {
  // The existing JS resolver treats empty direct IDs as absent, unlike empty
  // indirect IDs, which remain invalid references.
  const orderId = Prisma.sql`NULLIF(${value('orderId')}, '')`;
  const rfqId = Prisma.sql`NULLIF(${value('rfqId')}, '')`;
  const paymentId = value('paymentId');
  const invoiceId = value('invoiceId');
  const refundId = value('refundId');
  const reviewId = value('reviewId');
  const responseId = value('responseId');
  const quotationId = value('quotationId');
  const recipientId = value('recipientId');
  const conversationId = value('conversationId');
  const messageId = value('messageId');
  const isRfqEvent = Prisma.sql`left(n."type", length(${PROCUREMENT_RFQ_PREFIX}::text)) = ${PROCUREMENT_RFQ_PREFIX}`;
  const staffCanSee = (branch: Prisma.Sql) => Prisma.sql`(s."role" = 'ADMIN' OR '*' = ANY(s."permissions") OR (${branch} IS NOT NULL AND (s."retailBranchId" = ${branch} OR EXISTS (SELECT 1 FROM "OrgStaffBranch" sb WHERE sb."staffId" = s.id AND sb."branchId" = ${branch}))))`;

  return Prisma.sql`(
    n."type" !~ ${PROCUREMENT_NOTIFICATION_PATTERN}
    OR (n."organizationId" IS NOT NULL AND jsonb_typeof(n."metadata") = 'object' AND EXISTS (
      SELECT 1 FROM "OrgStaff" s
      LEFT JOIN "VendorMessage" msg ON msg.id = ${messageId}
      LEFT JOIN "VendorReviewResponse" resp ON resp.id = ${responseId}
      LEFT JOIN "VendorConversation" conv ON conv.id = ${conversationId}
      LEFT JOIN "VendorAccount" conv_vendor ON conv_vendor.id = conv."vendorAccountId"
      LEFT JOIN "VendorOrderPayment" pay ON pay.id = ${paymentId}
      LEFT JOIN "VendorInvoice" inv ON inv.id = ${invoiceId}
      LEFT JOIN "VendorOrderRefundRecord" refund ON refund.id = ${refundId}
      LEFT JOIN "VendorReview" review ON review.id = ${reviewId}
      LEFT JOIN "VendorQuotation" quote ON quote.id = ${quotationId}
      LEFT JOIN "VendorRfqRecipient" recipient ON recipient.id = CASE WHEN ${isRfqEvent} THEN ${recipientId} END
      CROSS JOIN LATERAL (SELECT
        COALESCE(conv."orderId", ${orderId}, pay."orderId", inv."orderId", refund."orderId", review."orderId") AS oid,
        COALESCE(conv."rfqId", ${rfqId}, quote."rfqId", recipient."rfqId") AS rid
      ) refs
      LEFT JOIN "VendorOrder" ord ON ord.id = refs.oid
      LEFT JOIN "VendorAccount" ord_vendor ON ord_vendor.id = ord."vendorAccountId"
      LEFT JOIN "VendorQuotation" ord_quote ON ord_quote.id = ord."quotationId"
      LEFT JOIN "VendorRfq" rfq ON rfq.id = refs.rid
      WHERE s."userId" = n."recipientId" AND s."organizationId" = n."organizationId" AND s."deletedAt" IS NULL
        AND (${messageId} IS NULL OR (msg.id IS NOT NULL AND ${conversationId} IS NOT NULL AND msg."conversationId" = ${conversationId}))
        AND (${responseId} IS NULL OR (resp.id IS NOT NULL AND ${reviewId} IS NOT NULL AND resp."reviewId" = ${reviewId}))
        AND (${conversationId} IS NULL OR (conv.id IS NOT NULL AND (conv."buyerOrganizationId" = n."organizationId" OR conv_vendor."organizationId" = n."organizationId") AND (${orderId} IS NULL OR ${orderId} = conv."orderId") AND (${rfqId} IS NULL OR ${rfqId} = conv."rfqId")))
        AND (${paymentId} IS NULL OR (pay.id IS NOT NULL AND pay."orderId" = refs.oid))
        AND (${invoiceId} IS NULL OR (inv.id IS NOT NULL AND inv."orderId" = refs.oid))
        AND (${refundId} IS NULL OR (refund.id IS NOT NULL AND refund."orderId" = refs.oid))
        AND (${reviewId} IS NULL OR (review.id IS NOT NULL AND review."orderId" = refs.oid))
        AND (${quotationId} IS NULL OR (quote.id IS NOT NULL AND quote."rfqId" = refs.rid))
        AND (NOT (${isRfqEvent}) OR ${recipientId} IS NULL OR (recipient.id IS NOT NULL AND recipient."rfqId" = refs.rid))
        AND (${orderId} IS NULL OR ${orderId} = refs.oid)
        AND (${rfqId} IS NULL OR ${rfqId} = refs.rid)
        AND (refs.oid IS NOT NULL OR refs.rid IS NOT NULL OR (conv."contextType" = 'GENERAL' AND conv."orderId" IS NULL AND conv."rfqId" IS NULL AND (conv_vendor."organizationId" = n."organizationId" OR s."role" = 'ADMIN' OR '*' = ANY(s."permissions") OR s."retailBranchId" IS NOT NULL OR EXISTS (SELECT 1 FROM "OrgStaffBranch" sb WHERE sb."staffId" = s.id))))
        AND (refs.oid IS NULL OR (ord.id IS NOT NULL AND (refs.rid IS NULL OR ord_quote."rfqId" = refs.rid) AND ((ord."buyerOrganizationId" = n."organizationId" AND ${staffCanSee(Prisma.sql`ord."buyerBranchId"`)}) OR (ord."buyerOrganizationId" <> n."organizationId" AND ord_vendor."organizationId" = n."organizationId"))))
        AND (refs.rid IS NULL OR (rfq.id IS NOT NULL AND ((rfq."buyerOrganizationId" = n."organizationId" AND ${staffCanSee(Prisma.sql`rfq."buyerBranchId"`)}) OR (rfq."buyerOrganizationId" <> n."organizationId" AND EXISTS (SELECT 1 FROM "VendorRfqRecipient" rr JOIN "VendorAccount" va ON va.id = rr."vendorAccountId" WHERE rr."rfqId" = rfq.id AND va."organizationId" = n."organizationId")))))
    ))
  )`;
}

export function notificationBaseSql(userId: string, organizationId?: string, unreadOnly = false): Prisma.Sql {
  return Prisma.sql`n."recipientId" = ${userId} AND n."deletedAt" IS NULL ${organizationId ? Prisma.sql`AND n."organizationId" = ${organizationId}` : Prisma.empty} ${unreadOnly ? Prisma.sql`AND n."isRead" = false` : Prisma.empty}`;
}
