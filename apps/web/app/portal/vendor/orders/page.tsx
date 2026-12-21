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
  const [orderInvoices, setOrderInvoices] = useState<any[]>([]);
  const [orderRefunds, setOrderRefunds] = useState<any[]>([]);
  const [showRefundForm, setShowRefundForm] = useState(false);
  const [refundPaymentId, setRefundPaymentId] = useState("");
  const [refundInvoiceId, setRefundInvoiceId] = useState("");
  const [refundAmountInput, setRefundAmountInput] = useState("");
  const [refundMethod, setRefundMethod] = useState("BANK_TRANSFER");
  const [refundDate, setRefundDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [refundReference, setRefundReference] = useState("");
  const [refundNotes, setRefundNotes] = useState("");
  const [refundError, setRefundError] = useState("");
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
    setShowRefundForm(false);
    setRefundError("");
    setRefundPaymentId("");
    setRefundInvoiceId("");
    setRefundAmountInput("");
    setLoadingDetail(true);
    try {
      const [ordRes, invRes, refRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/vendor/orders/${order.id}`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        }),
        fetch(`${apiBase}/api/v1/vendor/invoices?orderId=${order.id}`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        }),
        fetch(`${apiBase}/api/v1/vendor/orders/${order.id}/refunds`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        }),
      ]);
      if (ordRes.ok) {
        const detail = await ordRes.json();
        setSelectedOrder(detail);
      }
      if (invRes.ok) {
        const invJson = await invRes.json();
        setOrderInvoices(Array.isArray(invJson?.items) ? invJson.items : []);
      } else {
        setOrderInvoices([]);
      }
      if (refRes.ok) {
        const refJson = await refRes.json();
        setOrderRefunds(Array.isArray(refJson) ? refJson : Array.isArray(refJson?.items) ? refJson.items : []);
      } else {
        setOrderRefunds([]);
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

  const eligibleRefundInvoices = orderInvoices
    .filter((inv) => inv.status !== "CANCELLED" && (inv.amountPaidMinor || 0) > 0)
    .map((inv) => {
      const confirmedPaidMinor = inv.amountPaidMinor || 0;
      const recordedOrConfirmedRefunded = orderRefunds
        .filter(
          (r) =>
            r.invoiceId === inv.id &&
            (r.status === "RECORDED" || r.status === "CONFIRMED_BY_BUYER"),
        )
        .reduce((sum, r) => sum + (r.amountMinor || 0), 0);
      const alreadyRefundedMinor = Math.max(
        inv.refundedMinor || 0,
        recordedOrConfirmedRefunded,
      );
      const remainingRefundableMinor = Math.max(
        0,
        confirmedPaidMinor - alreadyRefundedMinor,
      );
      return {
        ...inv,
        confirmedPaidMinor,
        alreadyRefundedMinor,
        remainingRefundableMinor,
      };
    })
    .filter((inv) => inv.remainingRefundableMinor > 0);

  const selectedRefundInvoice =
    eligibleRefundInvoices.find((inv) => inv.id === refundInvoiceId) ||
    (eligibleRefundInvoices.length === 1 && !refundPaymentId
      ? eligibleRefundInvoices[0]
      : null);

  const selectedRefundPayment = selectedOrder?.payments?.find(
    (p: any) => p.id === refundPaymentId,
  );

  const selectedPaymentRemainingMinor = selectedRefundPayment
    ? Math.max(
        0,
        (selectedRefundPayment.amountMinor || 0) -
          orderRefunds
            .filter(
              (r) =>
                r.paymentId === selectedRefundPayment.id &&
                (r.status === "RECORDED" || r.status === "CONFIRMED_BY_BUYER"),
            )
            .reduce((s, r) => s + (r.amountMinor || 0), 0),
      )
    : 0;

  const orderMaxRefundableMinor = selectedOrder
    ? Math.max(
        0,
        (typeof selectedOrder.confirmedPaidMinor === "number"
          ? selectedOrder.confirmedPaidMinor
          : (selectedOrder.payments || []).reduce(
              (s: number, p: any) => s + (p.amountMinor || 0),
              0,
            )) -
          orderRefunds
            .filter(
              (r) =>
                r.status === "RECORDED" || r.status === "CONFIRMED_BY_BUYER",
            )
            .reduce((s, r) => s + (r.amountMinor || 0), 0),
      )
    : 0;

  const maxRefundableMinor = refundPaymentId
    ? selectedPaymentRemainingMinor
    : selectedRefundInvoice
      ? selectedRefundInvoice.remainingRefundableMinor
      : orderMaxRefundableMinor;

  const openRefundModal = () => {
    setRefundError("");
    setRefundPaymentId("");
    if (eligibleRefundInvoices.length === 1) {
      setRefundInvoiceId(eligibleRefundInvoices[0].id);
    } else {
      setRefundInvoiceId("");
    }
    setRefundAmountInput("");
    setRefundMethod("BANK_TRANSFER");
    setRefundDate(new Date().toISOString().slice(0, 10));
    setRefundReference("");
    setRefundNotes("");
    setShowRefundForm(true);
  };

  const handleRecordRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setRefundError("");

    if (!refundPaymentId && eligibleRefundInvoices.length > 1 && !refundInvoiceId) {
      setRefundError("Please select the invoice to refund.");
      return;
    }

    const parsed = Number(refundAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setRefundError("Enter a valid refund amount greater than zero.");
      return;
    }
    const amountMinor = Math.round(parsed * 100);
    if (amountMinor > maxRefundableMinor) {
      setRefundError(
        `Refund amount cannot exceed remaining refundable amount (${selectedOrder.currency} ${(maxRefundableMinor / 100).toFixed(2)}).`,
      );
      return;
    }

    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        amountMinor,
        refundMethod,
        refundedAt: new Date(`${refundDate}T12:00:00.000Z`).toISOString(),
      };
      if (refundPaymentId) {
        payload.paymentId = refundPaymentId;
      } else if (selectedRefundInvoice?.id) {
        payload.invoiceId = selectedRefundInvoice.id;
      }
      if (refundReference.trim()) {
        payload.externalReference = refundReference.trim();
      }
      if (refundNotes.trim()) {
        payload.notes = refundNotes.trim();
      }

      const res = await fetch(
        `${apiBase}/api/v1/vendor/orders/${selectedOrder.id}/refunds`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Failed to record refund.");
      }

      setShowRefundForm(false);
      setNotice("Offline refund recorded. Awaiting buyer confirmation.");
      await loadOrders();
      await openOrderDetail(selectedOrder);
    } catch (err: any) {
      setRefundError(err?.message || "Unable to record refund.");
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
          <div
            data-tutorial="vendor-orders-list"
            className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500"
          >
            No procurement orders received yet.
          </div>
        ) : (
          <div data-tutorial="vendor-orders-list" className="space-y-4">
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

              {canVendorPerm("vendor.payments.confirm") &&
                selectedOrder.status !== "REJECTED" &&
                selectedOrder.status !== "CANCELLED" &&
                orderMaxRefundableMinor > 0 && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                          Refunds
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Record an offline refund linked to a confirmed payment or invoice.
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="open-record-refund-btn"
                        onClick={() =>
                          showRefundForm ? setShowRefundForm(false) : openRefundModal()
                        }
                        className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                      >
                        {showRefundForm ? "Cancel Refund" : "+ Record Refund"}
                      </button>
                    </div>

                    {showRefundForm && (
                      <form
                        onSubmit={handleRecordRefund}
                        data-testid="record-refund-form"
                        className="space-y-3 border-t border-slate-100 pt-3 text-xs"
                      >
                        {refundError && (
                          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                            {refundError}
                          </div>
                        )}

                        {Array.isArray(selectedOrder.payments) &&
                          selectedOrder.payments.length > 0 && (
                            <div>
                              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                                Confirmed Payment (Optional)
                              </label>
                              <select
                                data-testid="refund-payment-select"
                                value={refundPaymentId}
                                onChange={(e) => {
                                  setRefundPaymentId(e.target.value);
                                  setRefundError("");
                                }}
                                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                              >
                                <option value="">
                                  Select by invoice instead (no specific payment)
                                </option>
                                {selectedOrder.payments.map((p: any) => (
                                  <option key={p.id} value={p.id}>
                                    {selectedOrder.currency}{" "}
                                    {((p.amountMinor || 0) / 100).toFixed(2)} — Payment{" "}
                                    {p.id.slice(0, 8)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                        {!refundPaymentId && eligibleRefundInvoices.length > 0 && (
                          <div>
                            <label className="block text-[11px] font-semibold uppercase text-slate-600">
                              Invoice{" "}
                              {eligibleRefundInvoices.length > 1 ? "*" : "(Auto-selected)"}
                            </label>
                            {eligibleRefundInvoices.length > 1 ? (
                              <select
                                required
                                data-testid="refund-invoice-select"
                                value={refundInvoiceId}
                                onChange={(e) => {
                                  setRefundInvoiceId(e.target.value);
                                  setRefundError("");
                                }}
                                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                              >
                                <option value="">Select an invoice to refund...</option>
                                {eligibleRefundInvoices.map((inv) => (
                                  <option key={inv.id} value={inv.id}>
                                    {inv.invoiceNumber} — Total {inv.currency}{" "}
                                    {(inv.totalMinor / 100).toFixed(2)} · Paid{" "}
                                    {(inv.confirmedPaidMinor / 100).toFixed(2)} · Refunded{" "}
                                    {(inv.alreadyRefundedMinor / 100).toFixed(2)} · Remaining{" "}
                                    {(inv.remainingRefundableMinor / 100).toFixed(2)}
                                  </option>
                                ))}
                              </select>
                            ) : null}

                            {selectedRefundInvoice && (
                              <div
                                data-testid="refund-invoice-summary"
                                className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-5"
                              >
                                <div>
                                  <p className="text-[10px] uppercase text-slate-500">Invoice</p>
                                  <p className="font-semibold text-slate-900">
                                    {selectedRefundInvoice.invoiceNumber}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] uppercase text-slate-500">Total</p>
                                  <p className="font-semibold text-slate-900">
                                    {selectedRefundInvoice.currency}{" "}
                                    {(selectedRefundInvoice.totalMinor / 100).toFixed(2)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] uppercase text-slate-500">
                                    Confirmed Paid
                                  </p>
                                  <p className="font-semibold text-emerald-700">
                                    {selectedRefundInvoice.currency}{" "}
                                    {(selectedRefundInvoice.confirmedPaidMinor / 100).toFixed(2)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] uppercase text-slate-500">
                                    Already Refunded
                                  </p>
                                  <p className="font-semibold text-slate-700">
                                    {selectedRefundInvoice.currency}{" "}
                                    {(selectedRefundInvoice.alreadyRefundedMinor / 100).toFixed(2)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] uppercase text-slate-500">
                                    Remaining Refundable
                                  </p>
                                  <p className="font-bold text-indigo-700">
                                    {selectedRefundInvoice.currency}{" "}
                                    {(selectedRefundInvoice.remainingRefundableMinor / 100).toFixed(2)}
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="block text-[11px] font-semibold uppercase text-slate-600">
                              Refund Amount ({selectedOrder.currency}) *
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              max={(maxRefundableMinor / 100).toFixed(2)}
                              required
                              data-testid="refund-amount-input"
                              value={refundAmountInput}
                              onChange={(e) => setRefundAmountInput(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                            <p className="mt-0.5 text-[10px] text-slate-500">
                              Max: {selectedOrder.currency}{" "}
                              {(maxRefundableMinor / 100).toFixed(2)}
                            </p>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold uppercase text-slate-600">
                              Refund Method *
                            </label>
                            <select
                              value={refundMethod}
                              onChange={(e) => setRefundMethod(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            >
                              <option value="BANK_TRANSFER">Bank Transfer</option>
                              <option value="CASH">Cash</option>
                              <option value="CARD_TERMINAL_OFFLINE">Card Terminal</option>
                              <option value="CHEQUE">Cheque</option>
                              <option value="UPI">UPI</option>
                              <option value="OTHER">Other</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold uppercase text-slate-600">
                              Refund Date *
                            </label>
                            <input
                              type="date"
                              required
                              value={refundDate}
                              onChange={(e) => setRefundDate(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <input
                            type="text"
                            maxLength={128}
                            value={refundReference}
                            onChange={(e) => setRefundReference(e.target.value)}
                            placeholder="External reference (optional)"
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            maxLength={1000}
                            value={refundNotes}
                            onChange={(e) => setRefundNotes(e.target.value)}
                            placeholder="Refund notes (optional)"
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={
                              busy ||
                              (!refundPaymentId &&
                                eligibleRefundInvoices.length > 1 &&
                                !refundInvoiceId)
                            }
                            data-testid="submit-refund-btn"
                            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {busy ? "Recording..." : "Submit Refund"}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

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
