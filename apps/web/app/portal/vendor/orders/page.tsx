"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, getCurrentUser } from "@/utils/auth";

type PaymentStatus = "UNPAID" | "PARTIALLY_PAID" | "PAID" | "OVERDUE";

const PAYMENT_STATUS_BADGE: Record<PaymentStatus, string> = {
  UNPAID: "bg-slate-100 text-slate-700 border-slate-200",
  PARTIALLY_PAID: "bg-amber-50 text-amber-800 border-amber-200",
  PAID: "bg-emerald-50 text-emerald-700 border-emerald-200",
  OVERDUE: "bg-red-50 text-red-700 border-red-200",
};

const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  UNPAID: "Unpaid",
  PARTIALLY_PAID: "Partially Paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
};

export default function VendorOrdersPage() {
  const apiBase = getApiUrl();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [paymentDrafts, setPaymentDrafts] = useState<Record<string, PaymentStatus>>({});
  const currentUser = typeof window !== "undefined" ? getCurrentUser() : null;
  const canVendorPerm = (perm: string) => {
    if (!currentUser) return true;
    if (currentUser.isVendorOwner) return true;
    const perms = currentUser.vendorPermissions || [];
    return perms.includes("*") || perms.includes("vendor.*") || perms.includes(perm);
  };

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/orders`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to load procurement orders");
      const data = await res.json();
      const list = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
      setOrders(list);
      const nextDrafts: Record<string, PaymentStatus> = {};
      for (const o of list) {
        nextDrafts[o.id] = (o.paymentStatus as PaymentStatus) || "UNPAID";
      }
      setPaymentDrafts(nextDrafts);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load orders");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const openOrderDetail = async (order: any) => {
    setSelectedOrder(order);
    setLoadingDetail(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/orders/${order.id}`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (res.ok) {
        const detail = await res.json();
        setSelectedOrder(detail);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const transitionOrder = async (
    orderId: string,
    action: "accept" | "reject" | "fulfilment" | "complete" | "cancel",
  ) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body =
        action === "reject"
          ? JSON.stringify({ reason: "Rejected by vendor via dashboard" })
          : action === "cancel"
            ? JSON.stringify({ reason: "Cancelled by vendor via dashboard" })
            : JSON.stringify({});
      const res = await fetch(
        `${apiBase}/api/v1/vendor/orders/${orderId}/${action}`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          credentials: "include",
          body,
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || `Order ${action} failed`);
      setNotice(`Order updated (${action}).`);
      await loadOrders();
    } catch (err: any) {
      setError(err?.message || "Order action failed");
    } finally {
      setBusy(false);
    }
  };

  const updatePaymentStatus = async (orderId: string, paymentStatus: PaymentStatus) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/orders/${orderId}/payment-status`,
        {
          method: "PATCH",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ paymentStatus }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Failed to update payment status");
      setNotice(`Payment status updated to ${PAYMENT_STATUS_LABEL[paymentStatus]}.`);
      await loadOrders();
      if (selectedOrder?.id === orderId) {
        await openOrderDetail({ ...selectedOrder, paymentStatus });
      }
    } catch (err: any) {
      setError(err?.message || "Failed to update payment status");
    } finally {
      setBusy(false);
    }
  };

  const toggleCreditOrder = async (orderId: string, nextCredit: boolean) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/orders/${orderId}/credit-order`,
        {
          method: "PATCH",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ isCreditOrder: nextCredit }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Failed to update credit designation");
      setNotice(nextCredit ? "Marked as Credit Order." : "Marked as Non-Credit Order.");
      await loadOrders();
      if (selectedOrder?.id === orderId) {
        await openOrderDetail({ ...selectedOrder, isCreditOrder: nextCredit });
      }
    } catch (err: any) {
      setError(err?.message || "Failed to update credit designation");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Procurement Orders"
          description="Review incoming B2B orders, manage fulfilment, and track payment and credit order statuses."
        />

        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        ) : null}

        {loading ? (
          <div className="h-40 animate-pulse rounded-xl bg-slate-200" />
        ) : orders.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No procurement orders received yet.
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => {
              const paymentStatus: PaymentStatus =
                (order.paymentStatus as PaymentStatus) || "UNPAID";
              const isCredit = Boolean(order.isCreditOrder);
              const isClosed =
                order.status === "REJECTED" || order.status === "CANCELLED";
              const confirmedPaidMinor =
                typeof order.confirmedPaidMinor === "number"
                  ? order.confirmedPaidMinor
                  : Array.isArray(order.payments)
                    ? order.payments.reduce((s: number, p: any) => s + (p.amountMinor || 0), 0)
                    : 0;
              const outstandingMinor =
                typeof order.outstandingMinor === "number"
                  ? order.outstandingMinor
                  : Math.max(0, (order.totalMinor || 0) - confirmedPaidMinor);
              const latestInvoice = Array.isArray(order.invoices)
                ? order.invoices[0]
                : null;
              const selectedDraft = paymentDrafts[order.id] ?? paymentStatus;

              return (
                <div
                  key={order.id}
                  data-testid={`vendor-order-card-${order.id}`}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-slate-900">
                        Order #{order.orderNumber}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Buyer: {order.buyerOrganization?.name || order.buyerOrganizationId} ·{" "}
                        Total {order.currency}{" "}
                        {((order.totalMinor || 0) / 100).toFixed(2)} · Confirmed Paid{" "}
                        {order.currency} {(confirmedPaidMinor / 100).toFixed(2)}
                        {isCredit && latestInvoice?.dueDate
                          ? ` · Due ${new Date(latestInvoice.dueDate).toLocaleDateString()}`
                          : ""}
                      </p>
                      {(isCredit || outstandingMinor > 0) && (
                        <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                          Outstanding Balance: {order.currency}{" "}
                          {(outstandingMinor / 100).toFixed(2)}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid={`order-fulfilment-badge-${order.id}`}
                        className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"
                      >
                        {order.status}
                      </span>
                      <span
                        data-testid={`order-payment-badge-${order.id}`}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                          PAYMENT_STATUS_BADGE[paymentStatus] ||
                          PAYMENT_STATUS_BADGE.UNPAID
                        }`}
                      >
                        {PAYMENT_STATUS_LABEL[paymentStatus] || paymentStatus}
                      </span>
                      <span
                        data-testid={`order-credit-badge-${order.id}`}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                          isCredit
                            ? "border-purple-200 bg-purple-50 text-purple-700"
                            : "border-slate-200 bg-slate-50 text-slate-600"
                        }`}
                      >
                        {isCredit ? "Credit Order" : "Non-Credit Order"}
                      </span>
                    </div>
                  </div>

                  {/* Fulfilment Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                    <div className="flex flex-wrap gap-2">
                      {order.status === "PENDING_VENDOR_ACCEPTANCE" ? (
                        <>
                          {canVendorPerm("vendor.orders.accept") && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => transitionOrder(order.id, "accept")}
                              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                            >
                              Accept Order
                            </button>
                          )}
                          {canVendorPerm("vendor.orders.reject") && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => transitionOrder(order.id, "reject")}
                              className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              Reject
                            </button>
                          )}
                        </>
                      ) : null}
                      {order.status === "ACCEPTED" && canVendorPerm("vendor.orders.update") ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionOrder(order.id, "fulfilment")}
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            Mark Preparing
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionOrder(order.id, "complete")}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Mark Completed
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionOrder(order.id, "cancel")}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            Cancel Order
                          </button>
                        </>
                      ) : null}
                      {order.status === "IN_FULFILMENT" && canVendorPerm("vendor.orders.update") ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionOrder(order.id, "complete")}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Mark Completed
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => transitionOrder(order.id, "cancel")}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            Cancel Order
                          </button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => openOrderDetail(order)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Order Details
                      </button>
                    </div>

                    {/* Payment & Credit Controls (available across active/completed fulfilment stages) */}
                    {!isClosed && (
                      <div className="flex flex-wrap items-center gap-2">
                        {canVendorPerm("vendor.orders.payment.update") && (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Payment status for ${order.orderNumber}`}
                              value={selectedDraft}
                              disabled={busy}
                              onChange={(e) =>
                                setPaymentDrafts((prev) => ({
                                  ...prev,
                                  [order.id]: e.target.value as PaymentStatus,
                                }))
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                            >
                              <option value="UNPAID">Unpaid</option>
                              <option value="PARTIALLY_PAID">Partially Paid</option>
                              <option value="PAID">Paid</option>
                              <option value="OVERDUE">Overdue</option>
                            </select>
                            <button
                              type="button"
                              disabled={busy || selectedDraft === paymentStatus}
                              onClick={() => updatePaymentStatus(order.id, selectedDraft)}
                              className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
                            >
                              Update Payment
                            </button>
                          </div>
                        )}
                        {canVendorPerm("vendor.orders.credit.update") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => toggleCreditOrder(order.id, !isCredit)}
                            className="rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1.5 text-xs font-semibold text-purple-700 hover:bg-purple-100 disabled:opacity-50"
                          >
                            {isCredit ? "Set Non-Credit" : "Mark Credit Order"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {selectedOrder && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            data-testid="vendor-order-detail-modal"
          >
            <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Order #{selectedOrder.orderNumber}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Buyer: {selectedOrder.buyerOrganization?.name || selectedOrder.buyerOrganizationId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>

              {loadingDetail && (
                <p className="text-xs text-slate-500">Refreshing order details...</p>
              )}

              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
                <div>
                  <span className="text-slate-500">Fulfilment Status</span>
                  <p className="mt-0.5 font-bold text-slate-900">{selectedOrder.status}</p>
                </div>
                <div>
                  <span className="text-slate-500">Payment Status</span>
                  <p className="mt-0.5 font-bold text-slate-900">
                    {PAYMENT_STATUS_LABEL[(selectedOrder.paymentStatus as PaymentStatus) || "UNPAID"]}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Credit Designation</span>
                  <p className="mt-0.5 font-bold text-slate-900">
                    {selectedOrder.isCreditOrder ? "Credit Order" : "Non-Credit Order"}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Order Total</span>
                  <p className="mt-0.5 font-bold text-slate-900">
                    {selectedOrder.currency} {((selectedOrder.totalMinor || 0) / 100).toFixed(2)}
                  </p>
                </div>
                {selectedOrder.invoices?.[0] && (
                  <div className="col-span-2 border-t border-slate-200 pt-2">
                    <span className="text-slate-500">Linked Invoice & Due Date: </span>
                    <span className="font-semibold text-slate-900">
                      {selectedOrder.invoices[0].invoiceNumber} · Due{" "}
                      {new Date(selectedOrder.invoices[0].dueDate).toLocaleDateString()}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Payment & Credit Audit History
                </h3>
                {Array.isArray(selectedOrder.paymentAuditHistory) &&
                selectedOrder.paymentAuditHistory.length > 0 ? (
                  <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs">
                    {selectedOrder.paymentAuditHistory.map((h: any) => (
                      <div key={h.id} className="px-3 py-2 space-y-0.5">
                        <div className="flex items-center justify-between font-semibold text-slate-800">
                          <span>
                            {h.previousPaymentStatus !== h.newPaymentStatus
                              ? `Payment: ${h.previousPaymentStatus || "NONE"} → ${h.newPaymentStatus}`
                              : `Credit: ${h.previousIsCreditOrder ? "Credit" : "Non-Credit"} → ${h.newIsCreditOrder ? "Credit" : "Non-Credit"}`}
                          </span>
                          <span className="text-[11px] font-normal text-slate-500">
                            {new Date(h.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Updated by:{" "}
                          {h.actorUser
                            ? `${h.actorUser.firstName || ""} ${h.actorUser.lastName || ""}`.trim() ||
                              h.actorUser.email
                            : h.actorUserId}
                          {h.reason ? ` · ${h.reason}` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    No payment or credit changes recorded yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </VendorPortalGuard>
  );
}
