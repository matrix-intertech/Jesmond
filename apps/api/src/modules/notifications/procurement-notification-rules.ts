/** Shared event classification. Resolution and authorization remain separately
 * implemented in SQL and TypeScript; see the rule specification and parity tests.
 * This deliberately uses the common regex subset understood by JS and PostgreSQL.
 */
export const PROCUREMENT_NOTIFICATION_PATTERN = '^VENDOR_(ORDER_|PAYMENT_|DIRECT_PAYMENT_|INVOICE_|REFUND_|REVIEW_|RFQ_|QUOTATION_|MESSAGE_)';
export const PROCUREMENT_RFQ_PREFIX = 'VENDOR_RFQ_';
const procurementPattern = new RegExp(PROCUREMENT_NOTIFICATION_PATTERN);

export function isProcurementNotification(type: unknown): boolean {
  return typeof type === 'string' && procurementPattern.test(type);
}
