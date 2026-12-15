import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PROCUREMENT_NOTIFICATION_PATTERN, PROCUREMENT_RFQ_PREFIX } from './procurement-notification-rules';

// Diagnostics are sampled independently of authorization. No notification or
// procurement identifiers are written to logs. A process inspects at most 100
// rows per recipient per minute, advancing through the history; records are never changed.
export class ProcurementNotificationDiagnostics {
  private readonly logger = new Logger(ProcurementNotificationDiagnostics.name);
  private readonly next = new Map<string, { at: number; cursor?: { createdAt: Date; id: string } }>();
  private inFlight = 0;
  constructor(private readonly prisma: PrismaService) {}

  schedule(userId: string, organizationId?: string): void {
    const key = JSON.stringify([userId, organizationId ?? null]);
    const now = Date.now();
    const previous = this.next.get(key);
    if ((previous?.at ?? 0) > now || this.inFlight >= 2) return;
    if (this.next.size >= 512) this.next.delete(this.next.keys().next().value!);
    const state = { at: now + 60_000, cursor: previous?.cursor };
    this.next.set(key, state);
    this.inFlight++;
    setImmediate(() => {
      void this.inspect(userId, organizationId, state.cursor).then(result => {
        if (this.next.get(key) === state) state.cursor = result.cursor;
      }).catch(() => {
        this.logger.warn(JSON.stringify({ event: 'procurement_notification_diagnostics_failed' }));
      }).finally(() => { this.inFlight--; });
    });
  }

  async inspect(userId: string, organizationId?: string, cursor?: { createdAt: Date; id: string }): Promise<{ examined: number; missing: number; inconsistent: number; cursor?: { createdAt: Date; id: string } }> {
    const rows = await this.prisma.$queryRaw<Array<{ examined: bigint; missing: bigint; inconsistent: bigint; lastCreatedAt: Date | null; lastId: string | null }>>`
      WITH sample AS MATERIALIZED (
        SELECT * FROM "Notification" n
        WHERE n."recipientId" = ${userId}
          ${cursor ? Prisma.sql`AND (n."createdAt", n.id) < (${cursor.createdAt}, ${cursor.id})` : Prisma.empty}
        ORDER BY n."createdAt" DESC, n.id DESC LIMIT 100
      ), refs AS (
        SELECT n.*, p.id AS pid, p."orderId" AS po, i.id AS iid, i."orderId" AS io,
          f.id AS fid, f."orderId" AS fo, v.id AS vid, v."orderId" AS vo,
          q.id AS qid, q."rfqId" AS qr, r.id AS ridi, r."rfqId" AS rr,
          c.id AS cid, c."orderId" AS co, c."rfqId" AS cr, c."contextType" AS ct,
          m.id AS mid, m."conversationId" AS mc, x.id AS xid, x."reviewId" AS xr
        FROM sample n
        LEFT JOIN "VendorOrderPayment" p ON p.id = CASE WHEN jsonb_typeof(n.metadata->'paymentId') = 'string' THEN n.metadata->>'paymentId' END
        LEFT JOIN "VendorInvoice" i ON i.id = CASE WHEN jsonb_typeof(n.metadata->'invoiceId') = 'string' THEN n.metadata->>'invoiceId' END
        LEFT JOIN "VendorOrderRefundRecord" f ON f.id = CASE WHEN jsonb_typeof(n.metadata->'refundId') = 'string' THEN n.metadata->>'refundId' END
        LEFT JOIN "VendorReview" v ON v.id = CASE WHEN jsonb_typeof(n.metadata->'reviewId') = 'string' THEN n.metadata->>'reviewId' END
        LEFT JOIN "VendorQuotation" q ON q.id = CASE WHEN jsonb_typeof(n.metadata->'quotationId') = 'string' THEN n.metadata->>'quotationId' END
        LEFT JOIN "VendorRfqRecipient" r ON r.id = CASE WHEN left(n.type,length(${PROCUREMENT_RFQ_PREFIX}::text)) = ${PROCUREMENT_RFQ_PREFIX} AND jsonb_typeof(n.metadata->'recipientId') = 'string' THEN n.metadata->>'recipientId' END
        LEFT JOIN "VendorConversation" c ON c.id = CASE WHEN jsonb_typeof(n.metadata->'conversationId') = 'string' THEN n.metadata->>'conversationId' END
        LEFT JOIN "VendorMessage" m ON m.id = CASE WHEN jsonb_typeof(n.metadata->'messageId') = 'string' THEN n.metadata->>'messageId' END
        LEFT JOIN "VendorReviewResponse" x ON x.id = CASE WHEN jsonb_typeof(n.metadata->'responseId') = 'string' THEN n.metadata->>'responseId' END
        WHERE n."deletedAt" IS NULL
          ${organizationId ? Prisma.sql`AND n."organizationId" = ${organizationId}` : Prisma.empty}
          AND n.type ~ ${PROCUREMENT_NOTIFICATION_PATTERN}
      ), resolved AS (
        SELECT refs.*, coalesce(co, nullif(CASE WHEN jsonb_typeof(metadata->'orderId')='string' THEN metadata->>'orderId' END,''), po, io, fo, vo) AS oid,
          coalesce(cr, nullif(CASE WHEN jsonb_typeof(metadata->'rfqId')='string' THEN metadata->>'rfqId' END,''), qr, rr) AS rid
        FROM refs
      ), classified AS (
        SELECT a.*,
          (a."organizationId" IS NULL OR jsonb_typeof(a.metadata) IS DISTINCT FROM 'object'
            OR (jsonb_typeof(a.metadata->'paymentId')='string' AND pid IS NULL)
            OR (jsonb_typeof(a.metadata->'invoiceId')='string' AND iid IS NULL)
            OR (jsonb_typeof(a.metadata->'refundId')='string' AND fid IS NULL)
            OR (jsonb_typeof(a.metadata->'reviewId')='string' AND vid IS NULL)
            OR (jsonb_typeof(a.metadata->'quotationId')='string' AND qid IS NULL)
            OR (left(a.type,length(${PROCUREMENT_RFQ_PREFIX}::text))=${PROCUREMENT_RFQ_PREFIX} AND jsonb_typeof(a.metadata->'recipientId')='string' AND ridi IS NULL)
            OR (jsonb_typeof(a.metadata->'conversationId')='string' AND cid IS NULL)
            OR (jsonb_typeof(a.metadata->'messageId')='string' AND mid IS NULL)
            OR (jsonb_typeof(a.metadata->'responseId')='string' AND xid IS NULL)
            OR (oid IS NOT NULL AND o.id IS NULL) OR (rid IS NOT NULL AND rf.id IS NULL)
            OR (oid IS NULL AND rid IS NULL AND NOT coalesce(ct='GENERAL' AND co IS NULL AND cr IS NULL, false))) AS missing,
          (coalesce(po<>oid,false) OR coalesce(io<>oid,false) OR coalesce(fo<>oid,false) OR coalesce(vo<>oid,false)
            OR coalesce(qr<>rid,false) OR coalesce(rr<>rid,false)
            OR (cid IS NOT NULL AND ((jsonb_typeof(a.metadata->'orderId')='string' AND nullif(a.metadata->>'orderId','') IS NOT NULL AND a.metadata->>'orderId' IS DISTINCT FROM co) OR (jsonb_typeof(a.metadata->'rfqId')='string' AND nullif(a.metadata->>'rfqId','') IS NOT NULL AND a.metadata->>'rfqId' IS DISTINCT FROM cr)))
            OR (mid IS NOT NULL AND mc IS DISTINCT FROM a.metadata->>'conversationId')
            OR (xid IS NOT NULL AND xr IS DISTINCT FROM a.metadata->>'reviewId')
            OR (oid IS NOT NULL AND rid IS NOT NULL AND oq."rfqId" IS DISTINCT FROM rid)) AS inconsistent
        FROM resolved a LEFT JOIN "VendorOrder" o ON o.id=a.oid
        LEFT JOIN "VendorQuotation" oq ON oq.id=o."quotationId"
        LEFT JOIN "VendorRfq" rf ON rf.id=a.rid
      )
      SELECT (SELECT count(*) FROM sample) AS examined,
        count(*) FILTER (WHERE missing) AS missing,
        count(*) FILTER (WHERE inconsistent) AS inconsistent,
        (SELECT "createdAt" FROM sample ORDER BY "createdAt" ASC, id ASC LIMIT 1) AS "lastCreatedAt",
        (SELECT id FROM sample ORDER BY "createdAt" ASC, id ASC LIMIT 1) AS "lastId" FROM classified`;
    const result = { examined: Number(rows[0]?.examined ?? 0), missing: Number(rows[0]?.missing ?? 0), inconsistent: Number(rows[0]?.inconsistent ?? 0), cursor: rows[0]?.examined === 100n && rows[0]?.lastCreatedAt && rows[0]?.lastId ? { createdAt: rows[0].lastCreatedAt, id: rows[0].lastId } : undefined };
    if (result.missing || result.inconsistent) this.logger.warn(JSON.stringify({ event: 'procurement_notification_linkage_diagnostic', examined: result.examined, missing: result.missing, inconsistent: result.inconsistent }));
    return result;
  }
}
