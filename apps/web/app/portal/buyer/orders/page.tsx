"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ClipboardList,
  Package,
  RefreshCw,
  X,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

interface BuyerOrderItem {
  id: string;
  offeringId: string;
  offeringName: string;
  sku: string | null;
  unitOfMeasure: string;
  quantity: number;
  unitPriceMinor: number;
  currency: string;
  lineTotalMinor: number;
}

interface BuyerOrderRecord {
  id: string;
  orderNumber: string;
  status: string;
  subtotalMinor: number;
  totalMinor: number;
  currency: string;
  buyerNotes: string | null;
  vendorNotes: string | null;
  createdAt: string;
  vendorAccount?: {
    id: string;
    organization?: { id: string; name: string };
  };
  profile?: { id: string; name: string; slug: string };
  location?: { id: string; name: string } | null;
  items: BuyerOrderItem[];
  statusHistory?: Array<{
    id: string;
    toStatus: string;
    reason?: string | null;
    createdAt: string;
  }>;
}

function formatMoney(minor: number, currency = "AUD") {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

const STATUS_BADGE: Record<string, string> = {
  SUBMITTED: "bg-amber-50 text-amber-800 border-amber-200",
  ACCEPTED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  IN_FULFILMENT: "bg-blue-50 text-blue-700 border-blue-200",
  COMPLETED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REJECTED: "bg-red-50 text-red-700 border-red-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-200",
};

export default function BuyerOrdersPage() {
  const [orders, setOrders] = useState<BuyerOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<BuyerOrderRecord | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [orderInvoices, setOrderInvoices] = useState<any[]>([]);
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [payAmountInput, setPayAmountInput] = useState("");
  const [payMethod, setPayMethod] = useState("BANK_TRANSFER");
  const [payReference, setPayReference] = useState("");
  const [payDate, setPayDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: "1", limit: "25" });
      if (statusFilter) params.set("status", statusFilter);

      const res = await fetch(
        `${getApiUrl()}/api/v1/buyer/vendor/orders?${params.toString()}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || "Failed to load procurement orders.");
      }
      const data = await res.json();
      setOrders(Array.isArray(data?.items) ? data.items : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load procurement orders.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const loadOrderInvoices = useCallback(async (orderId: string) => {
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/procurement/invoices`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        setOrderInvoices([]);
        return;
      }
      const json = await res.json();
      const all = Array.isArray(json?.items) ? json.items : [];
      setOrderInvoices(all.filter((inv: any) => inv.orderId === orderId));
    } catch {
      setOrderInvoices([]);
    }
  }, []);

  const openOrderDetail = async (order: BuyerOrderRecord) => {
    setSelectedOrder(order);
    setPayingInvoiceId(null);
    setPayError(null);
    setPaySuccess(null);
    setLoadingDetail(true);
    try {
      const [ordRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/buyer/vendor/orders/${order.id}`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        }),
        loadOrderInvoices(order.id),
      ]);
      if (ordRes.ok) {
        const detail = await ordRes.json();
        setSelectedOrder(detail);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSubmitBuyerPayment = async (
    e: React.FormEvent,
    order: BuyerOrderRecord,
    invoice: any,
  ) => {
    e.preventDefault();
    setPayError(null);
    setPaySuccess(null);

    const parsed = Number(payAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setPayError("Enter a valid payment amount greater than zero.");
      return;
    }
    const amountMinor = Math.round(parsed * 100);
    if (amountMinor > invoice.balanceDueMinor) {
      setPayError(
        `Amount cannot exceed outstanding balance (${formatMoney(invoice.balanceDueMinor, invoice.currency)}).`,
      );
      return;
    }

    setPayBusy(true);
    try {
      const formData = new FormData();
      formData.append("invoiceId", invoice.id);
      formData.append("amountMinor", String(amountMinor));
      formData.append("currency", invoice.currency || order.currency);
      formData.append("paymentMethod", payMethod);
      formData.append("paidAt", new Date(`${payDate}T12:00:00.000Z`).toISOString());
      if (payReference.trim()) {
        formData.append("externalReference", payReference.trim());
      }

      const res = await fetch(
        `${getApiUrl()}/api/v1/buyer/vendor/orders/${order.id}/payments`,
        {
          method: "POST",
          headers: buildAuthHeaders(),
          credentials: "include",
          body: formData,
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Failed to submit payment.");
      }

      setPayingInvoiceId(null);
      setPayAmountInput("");
      setPayReference("");
      setPaySuccess(
        `Payment submitted for ${invoice.invoiceNumber}. Awaiting vendor confirmation.`,
      );
      await loadOrderInvoices(order.id);
    } catch (err: any) {
      setPayError(err?.message || "Unable to submit payment.");
    } finally {
      setPayBusy(false);
    }
  };

  const handleDownloadBuyerInvoicePdf = async (invoice: any) => {
    try {
      const res = await fetch(
        `${getApiUrl()}/api/v1/procurement/invoices/${invoice.id}/pdf`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (!res.ok) throw new Error("Failed to download PDF");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${invoice.invoiceNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setPayError(err?.message || "Unable to download invoice PDF.");
    }
  };

  return (
    <div className="space-y-6 p-4 sm:p-6" data-testid="buyer-orders-page">
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href="/portal/buyer/discover"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Vendors Directory
            </Link>
            <h1 className="mt-2 font-outfit text-2xl font-bold text-text-primary">
              Vendor Procurement Orders
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Track wholesale orders placed with approved Jesmond suppliers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter orders by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-xs font-semibold text-text-primary focus:border-primary focus:outline-none"
            >
              <option value="">All Statuses</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="IN_FULFILMENT">In Fulfilment</option>
              <option value="COMPLETED">Completed</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <button
              type="button"
              onClick={loadOrders}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-white px-3 py-2 text-xs font-semibold text-text-primary hover:bg-surface-muted"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700"
          data-testid="buyer-orders-error"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={loadOrders}
            className="mt-3 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold hover:bg-red-50"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3" data-testid="buyer-orders-loading">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : !error && orders.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed border-border-subtle bg-white p-12 text-center"
          data-testid="buyer-orders-empty"
        >
          <ClipboardList className="mx-auto h-10 w-10 text-text-secondary/60" />
          <h2 className="mt-3 text-base font-bold text-text-primary">
            No procurement orders yet
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Browse approved suppliers to place your first wholesale order.
          </p>
          <Link
            href="/portal/buyer/discover"
            className="mt-4 inline-flex items-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary/90"
          >
            Browse Vendors
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const supplierName =
              order.profile?.name ||
              order.vendorAccount?.organization?.name ||
              "Supplier";
            const badgeCls =
              STATUS_BADGE[order.status] ||
              "bg-slate-100 text-slate-700 border-slate-200";
            return (
              <div
                key={order.id}
                data-testid={`buyer-order-row-${order.id}`}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-border-subtle bg-white p-5 shadow-sm sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-text-primary">
                      {order.orderNumber}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeCls}`}
                    >
                      {order.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-text-primary">
                    {supplierName}
                  </p>
                  <p className="text-xs text-text-secondary">
                    {new Date(order.createdAt).toLocaleDateString()} •{" "}
                    {order.items?.length || 0}{" "}
                    {order.items?.length === 1 ? "item" : "items"}
                    {order.items?.[0]
                      ? ` (${order.items[0].offeringName} × ${order.items[0].quantity})`
                      : ""}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <div className="text-right">
                    <p className="text-xs text-text-secondary">Total</p>
                    <p className="text-base font-bold text-text-primary">
                      {formatMoney(order.totalMinor, order.currency)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openOrderDetail(order)}
                    className="rounded-xl border border-border-subtle px-3.5 py-2 text-xs font-semibold text-primary hover:bg-surface-muted"
                  >
                    View Details
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          data-testid="buyer-order-detail-modal"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-mono text-lg font-bold text-text-primary">
                  {selectedOrder.orderNumber}
                </h2>
                <p className="text-xs text-text-secondary">
                  {selectedOrder.profile?.name ||
                    selectedOrder.vendorAccount?.organization?.name ||
                    "Supplier"}
                  {selectedOrder.location?.name
                    ? ` • ${selectedOrder.location.name}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Close order details"
                className="rounded-lg p-1 text-text-secondary hover:bg-surface-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingDetail && (
              <p className="mt-2 text-xs text-text-secondary">
                Loading full order details...
              </p>
            )}

            <div className="mt-4 divide-y divide-border-subtle rounded-xl border border-border-subtle">
              {(selectedOrder.items || []).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Package className="h-4 w-4 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-text-primary">
                        {item.offeringName}
                      </p>
                      <p className="text-text-secondary">
                        {item.quantity} {item.unitOfMeasure} ×{" "}
                        {formatMoney(item.unitPriceMinor, item.currency)}
                      </p>
                    </div>
                  </div>
                  <span className="font-bold text-text-primary">
                    {formatMoney(item.lineTotalMinor, item.currency)}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl bg-surface-muted px-4 py-3 text-sm">
              <span className="font-semibold text-text-secondary">Order Total</span>
              <span className="font-bold text-text-primary">
                {formatMoney(selectedOrder.totalMinor, selectedOrder.currency)}
              </span>
            </div>

            {selectedOrder.buyerNotes && (
              <div className="mt-3 rounded-xl border border-border-subtle p-3 text-xs">
                <span className="font-semibold text-text-secondary">Buyer Notes: </span>
                <span className="text-text-primary">{selectedOrder.buyerNotes}</span>
              </div>
            )}
            {selectedOrder.vendorNotes && (
              <div className="mt-2 rounded-xl border border-border-subtle p-3 text-xs">
                <span className="font-semibold text-text-secondary">Vendor Notes: </span>
                <span className="text-text-primary">{selectedOrder.vendorNotes}</span>
              </div>
            )}

            {/* Invoices & Payments */}
            <div className="mt-5 space-y-3 border-t border-border-subtle pt-4">
              <h3 className="text-xs font-bold uppercase tracking-wide text-text-secondary">
                Invoices &amp; Payments
              </h3>

              {payError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {payError}
                </div>
              )}
              {paySuccess && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {paySuccess}
                </div>
              )}

              {orderInvoices.length === 0 ? (
                <p className="text-xs text-text-secondary">
                  No submitted invoices for this order yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {orderInvoices.map((inv) => {
                    const invPayments = (inv.order?.payments || []).filter(
                      (p: any) =>
                        p.invoiceId
                          ? p.invoiceId === inv.id
                          : (inv.order?.invoices || []).length <= 1,
                    );
                    const isPaying = payingInvoiceId === inv.id;

                    return (
                      <div
                        key={inv.id}
                        data-testid={`buyer-invoice-card-${inv.id}`}
                        className="space-y-2.5 rounded-xl border border-border-subtle p-3.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-text-primary">
                              {inv.invoiceNumber}
                            </span>
                            <span className="ml-2 rounded-full border border-border-subtle bg-surface-muted px-2 py-0.5 text-[11px] font-semibold">
                              {String(inv.effectiveStatus || inv.status).replace(/_/g, " ")}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleDownloadBuyerInvoicePdf(inv)}
                              className="rounded-lg border border-border-subtle px-2.5 py-1 font-semibold text-text-primary hover:bg-surface-muted"
                            >
                              PDF
                            </button>
                            {inv.balanceDueMinor > 0 && inv.status !== "CANCELLED" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPayingInvoiceId(isPaying ? null : inv.id);
                                  setPayAmountInput(
                                    (inv.balanceDueMinor / 100).toFixed(2),
                                  );
                                  setPayError(null);
                                }}
                                className="rounded-lg bg-primary px-2.5 py-1 font-semibold text-white hover:opacity-90"
                              >
                                {isPaying ? "Cancel" : "Submit Payment"}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-muted p-2.5 sm:grid-cols-4">
                          <div>
                            <p className="text-[10px] uppercase text-text-secondary">
                              Invoice Total
                            </p>
                            <p className="font-bold text-text-primary">
                              {formatMoney(inv.totalMinor, inv.currency)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-text-secondary">
                              Confirmed
                            </p>
                            <p className="font-bold text-emerald-700">
                              {formatMoney(inv.amountPaidMinor, inv.currency)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-text-secondary">
                              Pending
                            </p>
                            <p className="font-bold text-amber-700">
                              {formatMoney(
                                inv.pendingVerificationMinor || 0,
                                inv.currency,
                              )}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-text-secondary">
                              Outstanding
                            </p>
                            <p className="font-bold text-text-primary">
                              {formatMoney(inv.balanceDueMinor, inv.currency)}
                            </p>
                          </div>
                        </div>

                        {invPayments.length > 0 && (
                          <div className="space-y-1.5">
                            {invPayments.map((p: any) => (
                              <div
                                key={p.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle px-2.5 py-1.5"
                              >
                                <div>
                                  <span className="font-semibold text-text-primary">
                                    {formatMoney(p.amountMinor, p.currency || inv.currency)}
                                  </span>
                                  <span className="ml-1.5 text-[11px] text-text-secondary">
                                    {p.paymentSource === "VENDOR_DIRECT"
                                      ? "Vendor Direct (Confirmed)"
                                      : "Buyer Submitted"}
                                    {p.externalReference
                                      ? ` • Ref: ${p.externalReference}`
                                      : ""}
                                  </span>
                                </div>
                                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold">
                                  {p.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {isPaying && (
                          <form
                            onSubmit={(e) =>
                              void handleSubmitBuyerPayment(e, selectedOrder, inv)
                            }
                            className="grid grid-cols-1 gap-2 rounded-lg border border-border-subtle bg-surface-muted/50 p-3 sm:grid-cols-2"
                          >
                            <div>
                              <label className="block text-[10px] font-semibold uppercase text-text-secondary">
                                Amount ({inv.currency})
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                max={(inv.balanceDueMinor / 100).toFixed(2)}
                                required
                                value={payAmountInput}
                                onChange={(e) => setPayAmountInput(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold uppercase text-text-secondary">
                                Method
                              </label>
                              <select
                                value={payMethod}
                                onChange={(e) => setPayMethod(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-2.5 py-1.5 text-xs"
                              >
                                <option value="BANK_TRANSFER">Bank Transfer</option>
                                <option value="CASH">Cash</option>
                                <option value="CHEQUE">Cheque</option>
                                <option value="UPI">UPI</option>
                                <option value="OTHER">Other</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold uppercase text-text-secondary">
                                Reference
                              </label>
                              <input
                                type="text"
                                value={payReference}
                                onChange={(e) => setPayReference(e.target.value)}
                                placeholder="e.g. EFT-1234"
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold uppercase text-text-secondary">
                                Payment Date
                              </label>
                              <input
                                type="date"
                                required
                                value={payDate}
                                onChange={(e) => setPayDate(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div className="sm:col-span-2 flex justify-end">
                              <button
                                type="submit"
                                disabled={payBusy}
                                className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                              >
                                {payBusy ? "Submitting..." : "Submit Payment for Confirmation"}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
