"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

type InvoiceStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "PARTIALLY_PAID"
  | "PAID"
  | "OVERDUE"
  | "CANCELLED";

type ProcurementPaymentStatus = "UNPAID" | "PARTIALLY_PAID" | "PAID" | "OVERDUE";

interface VendorInvoiceRow {
  id: string;
  invoiceNumber: string;
  orderId: string;
  status: InvoiceStatus;
  effectiveStatus: InvoiceStatus;
  paymentStatus?: ProcurementPaymentStatus;
  isCreditInvoice?: boolean;
  currency: string;
  subtotalMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  balanceDueMinor: number;
  invoiceDate: string;
  dueDate: string;
  notes?: string | null;
  buyerOrganization?: { id: string; name: string; abn?: string | null };
  order?: { id: string; orderNumber: string; status: string };
}

interface InvoiceSummaryCounts {
  total: number;
  draft: number;
  submitted: number;
  partiallyPaid: number;
  paid: number;
  overdue: number;
  cancelled: number;
}

interface EligibleOrder {
  id: string;
  orderNumber: string;
  status: string;
  currency: string;
  totalMinor: number;
  buyerOrganization?: { name: string };
}

const STATUS_BADGE: Record<InvoiceStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700 border-slate-200",
  SUBMITTED: "bg-blue-100 text-blue-800 border-blue-200",
  PARTIALLY_PAID: "bg-amber-100 text-amber-800 border-amber-200",
  PAID: "bg-emerald-100 text-emerald-800 border-emerald-200",
  OVERDUE: "bg-red-100 text-red-800 border-red-200",
  CANCELLED: "bg-rose-100 text-rose-700 border-rose-200",
};

const PAYMENT_STATUS_BADGE: Record<ProcurementPaymentStatus, string> = {
  UNPAID: "bg-slate-100 text-slate-700 border-slate-200",
  PARTIALLY_PAID: "bg-amber-100 text-amber-800 border-amber-200",
  PAID: "bg-emerald-100 text-emerald-800 border-emerald-200",
  OVERDUE: "bg-red-100 text-red-800 border-red-200",
};

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND"]);

function getCurrencyDecimals(currency = "AUD"): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 0 : 2;
}

function formatMoney(minor: number, currency = "AUD") {
  const decimals = getCurrencyDecimals(currency);
  const divisor = 10 ** decimals;
  return `${currency.toUpperCase()} ${(minor / divisor).toFixed(decimals)}`;
}

function parseAmountReceivedMinor(
  raw: string,
  maxMinor: number,
  currency = "AUD",
): { valid: boolean; amountMinor: number; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, amountMinor: 0, error: "" };
  }
  const decimals = getCurrencyDecimals(currency);
  const pattern =
    decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  if (trimmed.startsWith("-")) {
    return {
      valid: false,
      amountMinor: 0,
      error: "Amount received cannot be negative.",
    };
  }
  if (!pattern.test(trimmed)) {
    return {
      valid: false,
      amountMinor: 0,
      error:
        decimals === 0
          ? `Enter a whole number amount for ${currency.toUpperCase()}.`
          : `Enter a valid amount with up to ${decimals} decimal places.`,
    };
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return { valid: false, amountMinor: 0, error: "Invalid payment amount." };
  }
  const amountMinor = Math.round(numeric * 10 ** decimals);
  if (amountMinor > maxMinor) {
    return {
      valid: false,
      amountMinor,
      error: `Amount received cannot exceed invoice total (${formatMoney(maxMinor, currency)}).`,
    };
  }
  return { valid: true, amountMinor, error: "" };
}

function formatDate(val: string) {
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? val : d.toLocaleDateString();
}

export default function VendorInvoicesPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [invoices, setInvoices] = useState<VendorInvoiceRow[]>([]);
  const [summary, setSummary] = useState<InvoiceSummaryCounts>({
    total: 0,
    draft: 0,
    submitted: 0,
    partiallyPaid: 0,
    paid: 0,
    overdue: 0,
    cancelled: 0,
  });
  const [orders, setOrders] = useState<EligibleOrder[]>([]);
  const [eligibleOrders, setEligibleOrders] = useState<EligibleOrder[]>([]);
  const [duplicateConflict, setDuplicateConflict] = useState<{
    id: string;
    invoiceNumber: string;
  } | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [orderFilter, setOrderFilter] = useState<string>("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Create / Edit modal
  const [showCreate, setShowCreate] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<VendorInvoiceRow | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [submitImmediately, setSubmitImmediately] = useState(false);
  const [amountReceivedInput, setAmountReceivedInput] = useState("0");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentDate, setPaymentDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  const selectedOrder =
    eligibleOrders.find((o) => o.id === selectedOrderId) || null;
  const selectedOrderTotalMinor = selectedOrder?.totalMinor ?? 0;
  const selectedOrderCurrency = selectedOrder?.currency || "AUD";
  const parsedPayment = parseAmountReceivedMinor(
    amountReceivedInput,
    selectedOrderTotalMinor,
    selectedOrderCurrency,
  );
  const liveOutstandingMinor = Math.max(
    0,
    selectedOrderTotalMinor - (parsedPayment.valid ? parsedPayment.amountMinor : 0),
  );
  const livePaymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID" =
    !parsedPayment.valid || parsedPayment.amountMinor <= 0
      ? "UNPAID"
      : parsedPayment.amountMinor >= selectedOrderTotalMinor &&
          selectedOrderTotalMinor > 0
        ? "PAID"
        : "PARTIALLY_PAID";
  const liveIsCreditOrder = liveOutstandingMinor > 0;

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      if (orderFilter) params.set("orderId", orderFilter);
      if (fromDate) params.set("fromDate", fromDate);
      if (toDate) params.set("toDate", toDate);

      const headers = buildAuthHeaders();
      const [invRes, ordRes, eligRes] = await Promise.all([
        fetch(
          `${apiBase}/api/v1/vendor/invoices${params.toString() ? `?${params.toString()}` : ""}`,
          { headers, credentials: "include", cache: "no-store" },
        ),
        fetch(`${apiBase}/api/v1/vendor/orders`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
        fetch(`${apiBase}/api/v1/vendor/invoices/eligible-orders`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
      ]);

      if (!invRes.ok) {
        const err = await invRes.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load vendor invoices");
      }
      const invJson = await invRes.json();
      setInvoices(Array.isArray(invJson?.items) ? invJson.items : []);
      if (invJson?.summary) {
        setSummary(invJson.summary);
      }

      if (ordRes.ok) {
        const ordJson = await ordRes.json();
        const rawOrders: EligibleOrder[] = Array.isArray(ordJson?.items)
          ? ordJson.items
          : Array.isArray(ordJson)
            ? ordJson
            : [];
        setOrders(rawOrders);
      }

      if (eligRes.ok) {
        const eligJson = await eligRes.json();
        const rawElig: EligibleOrder[] = Array.isArray(eligJson?.items)
          ? eligJson.items
          : [];
        setEligibleOrders(rawElig);
      } else {
        setEligibleOrders([]);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load invoices");
    } finally {
      setLoading(false);
    }
  }, [apiBase, fromDate, orderFilter, search, statusFilter, toDate]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  const openCreateModal = () => {
    setEditingInvoice(null);
    setSelectedOrderId(eligibleOrders[0]?.id || "");
    const defaultDue = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    setDueDate(defaultDue);
    setNotes("");
    setSubmitImmediately(false);
    setAmountReceivedInput("0");
    setPaymentReference("");
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setShowCreate(true);
    setError("");
    setDuplicateConflict(null);
    setMessage("");
  };

  const openEditModal = (inv: VendorInvoiceRow) => {
    setShowCreate(false);
    setEditingInvoice(inv);
    setDueDate(new Date(inv.dueDate).toISOString().slice(0, 10));
    setNotes(inv.notes || "");
    setError("");
    setMessage("");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const headers = buildAuthHeaders({ "Content-Type": "application/json" });
      if (editingInvoice) {
        const res = await fetch(
          `${apiBase}/api/v1/vendor/invoices/${editingInvoice.id}`,
          {
            method: "PATCH",
            headers,
            credentials: "include",
            body: JSON.stringify({
              dueDate: new Date(`${dueDate}T23:59:59.000Z`).toISOString(),
              notes,
            }),
          },
        );
        const json = await res.json().catch((): null => null);
        if (!res.ok) throw new Error(json?.message || "Failed to update draft invoice");
        setEditingInvoice(null);
        setMessage(`Draft invoice ${editingInvoice.invoiceNumber} updated.`);
      } else {
        if (!parsedPayment.valid) {
          throw new Error(parsedPayment.error || "Invalid payment amount");
        }
        const payload: Record<string, unknown> = {
          orderId: selectedOrderId,
          dueDate: new Date(`${dueDate}T23:59:59.000Z`).toISOString(),
          notes: notes.trim() || undefined,
          submitImmediately,
          amountReceivedMinor: parsedPayment.amountMinor,
        };
        if (parsedPayment.amountMinor > 0) {
          if (paymentReference.trim()) {
            payload.paymentReference = paymentReference.trim();
          }
          if (paymentDate) {
            payload.paymentDate = new Date(
              `${paymentDate}T12:00:00.000Z`,
            ).toISOString();
          }
        }
        const res = await fetch(`${apiBase}/api/v1/vendor/invoices`, {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch((): null => null);
        if (!res.ok) {
          if (res.status === 409 && json?.existingInvoiceId) {
            setDuplicateConflict({
              id: json.existingInvoiceId,
              invoiceNumber: json.existingInvoiceNumber || "Existing Invoice",
            });
          }
          throw new Error(json?.message || "Failed to create invoice");
        }
        setDuplicateConflict(null);
        setShowCreate(false);
        setMessage(`Invoice ${json.invoiceNumber} created.`);
      }
      await loadInvoices();
    } catch (err: any) {
      setError(err?.message || "Unable to save invoice");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInvoice = async (inv: VendorInvoiceRow) => {
    setBusy(true);
    setError("");
    setDuplicateConflict(null);
    setMessage("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/invoices/${inv.id}/cancel`, {
        method: "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({ reason: "Cancelled by vendor" }),
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || "Failed to cancel invoice");
      setMessage(`Invoice ${inv.invoiceNumber} cancelled.`);
      await loadInvoices();
    } catch (err: any) {
      setError(err?.message || "Unable to cancel invoice");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitDraft = async (inv: VendorInvoiceRow) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/invoices/${inv.id}/submit`, {
        method: "POST",
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || "Failed to submit invoice");
      setMessage(`Invoice ${inv.invoiceNumber} submitted to buyer.`);
      await loadInvoices();
    } catch (err: any) {
      setError(err?.message || "Unable to submit invoice");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (inv: VendorInvoiceRow) => {
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/invoices/${inv.id}/pdf`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to download invoice PDF");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${inv.invoiceNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || "Unable to download PDF");
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6" data-testid="vendor-invoices-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Invoice History"
            description="View all procurement invoices, create drafts, submit to buyers, and download PDFs."
          />
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            + Create Invoice
          </button>
        </div>

        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <div className="flex flex-wrap items-center gap-2">
              <span>{error}</span>
              {duplicateConflict ? (
                <Link
                  href={`/vendor/invoices/${duplicateConflict.id}`}
                  className="font-semibold text-red-900 underline hover:text-red-700"
                >
                  View {duplicateConflict.invoiceNumber} →
                </Link>
              ) : null}
            </div>
            <button
              type="button"
              onClick={loadInvoices}
              className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : null}

        {message ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </div>
        ) : null}

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "Total Invoices", value: summary.total, tone: "text-slate-900" },
            { label: "Draft", value: summary.draft, tone: "text-slate-700" },
            { label: "Submitted", value: summary.submitted, tone: "text-blue-700" },
            { label: "Partially Paid", value: summary.partiallyPaid, tone: "text-amber-700" },
            { label: "Paid", value: summary.paid, tone: "text-emerald-700" },
            { label: "Overdue", value: summary.overdue, tone: "text-red-700" },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <p className="text-xs font-medium uppercase text-slate-500">
                {card.label}
              </p>
              <p className={`mt-1.5 text-2xl font-semibold ${card.tone}`}>
                {card.value}
              </p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-5">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice # or buyer..."
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="ALL">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="PARTIALLY_PAID">Partially Paid</option>
            <option value="PAID">Paid</option>
            <option value="OVERDUE">Overdue</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
          <select
            value={orderFilter}
            onChange={(e) => setOrderFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">All Procurement Orders</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        {/* Create / Edit Modal */}
        {(showCreate || editingInvoice) && (
          <form
            onSubmit={handleSave}
            className="space-y-4 rounded-xl border border-indigo-200 bg-white p-6 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingInvoice
                  ? `Edit Draft ${editingInvoice.invoiceNumber}`
                  : "Create Invoice from Procurement Order"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                  setEditingInvoice(null);
                }}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Cancel
              </button>
            </div>

            {!editingInvoice && (
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Procurement Order *
                </label>
                {eligibleOrders.length === 0 ? (
                  <div
                    data-testid="no-eligible-orders-notice"
                    className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
                  >
                    All accepted, in-fulfilment, or completed procurement orders already have an active invoice. Cancel an unpaid invoice or accept a new order to create another invoice.
                  </div>
                ) : (
                  <select
                    required
                    value={selectedOrderId}
                    onChange={(e) => setSelectedOrderId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {eligibleOrders.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.orderNumber} — {o.buyerOrganization?.name || "Buyer"} (
                        {formatMoney(o.totalMinor, o.currency)})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Due Date *
                </label>
                <input
                  type="date"
                  required
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              {!editingInvoice && (
                <div className="flex items-end pb-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={submitImmediately}
                      onChange={(e) => setSubmitImmediately(e.target.checked)}
                    />
                    Submit immediately to buyer
                  </label>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600">
                Notes
              </label>
              <textarea
                rows={2}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="Payment instructions or invoice reference notes..."
              />
            </div>

            {!editingInvoice && selectedOrder && (
              <div
                className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                data-testid="invoice-payment-details-section"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Payment Details
                  </h4>
                  <span
                    data-testid="invoice-payment-status-display"
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      PAYMENT_STATUS_BADGE[livePaymentStatus]
                    }`}
                  >
                    {livePaymentStatus.replace(/_/g, " ")}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label
                      htmlFor="invoice-amount-received"
                      className="block text-xs font-semibold uppercase text-slate-600"
                    >
                      Amount Already Received ({selectedOrderCurrency})
                    </label>
                    <input
                      id="invoice-amount-received"
                      data-testid="invoice-amount-received-input"
                      type="text"
                      inputMode="decimal"
                      value={amountReceivedInput}
                      onChange={(e) => setAmountReceivedInput(e.target.value)}
                      placeholder="0.00"
                      className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm ${
                        parsedPayment.error
                          ? "border-red-400 focus:border-red-500"
                          : "border-slate-300"
                      }`}
                    />
                    {parsedPayment.error ? (
                      <p
                        data-testid="invoice-amount-received-error"
                        className="mt-1 text-xs font-medium text-red-600"
                      >
                        {parsedPayment.error}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500">
                        Max: {formatMoney(selectedOrderTotalMinor, selectedOrderCurrency)}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="invoice-payment-reference"
                      className="block text-xs font-semibold uppercase text-slate-600"
                    >
                      Payment Reference (Optional)
                    </label>
                    <input
                      id="invoice-payment-reference"
                      data-testid="invoice-payment-reference-input"
                      type="text"
                      maxLength={120}
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="e.g. EFT-90210"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>

                  {parsedPayment.valid && parsedPayment.amountMinor > 0 && (
                    <div>
                      <label
                        htmlFor="invoice-payment-date"
                        className="block text-xs font-semibold uppercase text-slate-600"
                      >
                        Payment Date
                      </label>
                      <input
                        id="invoice-payment-date"
                        data-testid="invoice-payment-date-input"
                        type="date"
                        required
                        value={paymentDate}
                        onChange={(e) => setPaymentDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  )}
                </div>

                {/* Live Payment Summary */}
                <div
                  data-testid="invoice-live-payment-summary"
                  className="grid grid-cols-2 gap-3 rounded-lg border border-indigo-100 bg-white p-3 sm:grid-cols-5"
                >
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Invoice Total
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {formatMoney(selectedOrderTotalMinor, selectedOrderCurrency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Amount Received
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-emerald-700">
                      {formatMoney(
                        parsedPayment.valid ? parsedPayment.amountMinor : 0,
                        selectedOrderCurrency,
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Outstanding Balance
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-amber-700">
                      {formatMoney(liveOutstandingMinor, selectedOrderCurrency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Payment Status
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {livePaymentStatus}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Credit Order
                    </p>
                    <p
                      className={`mt-0.5 text-sm font-semibold ${
                        liveIsCreditOrder ? "text-purple-700" : "text-slate-600"
                      }`}
                    >
                      {liveIsCreditOrder ? "YES" : "NO"}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={
                  busy ||
                  (!editingInvoice &&
                    (eligibleOrders.length === 0 || !parsedPayment.valid))
                }
                className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {busy
                  ? "Saving..."
                  : editingInvoice
                    ? "Save Draft"
                    : "Create Invoice"}
              </button>
            </div>
          </form>
        )}

        {/* Invoices Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Loading invoices...
            </div>
          ) : invoices.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No invoices found. Create an invoice from an accepted or completed procurement order.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Buyer / Organization</th>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Invoice Date</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3">Paid</th>
                  <th className="px-4 py-3">Balance Due</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <Link
                        href={`/vendor/invoices/${inv.id}`}
                        className="text-indigo-700 hover:underline"
                      >
                        {inv.invoiceNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {inv.buyerOrganization?.name || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {inv.order?.orderNumber || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {formatDate(inv.invoiceDate)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {formatDate(inv.dueDate)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {formatMoney(inv.totalMinor, inv.currency)}
                    </td>
                    <td className="px-4 py-3 text-emerald-700">
                      {formatMoney(inv.amountPaidMinor, inv.currency)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {formatMoney(inv.balanceDueMinor, inv.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          PAYMENT_STATUS_BADGE[inv.paymentStatus || "UNPAID"]
                        }`}
                      >
                        {(inv.paymentStatus || "UNPAID").replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_BADGE[inv.effectiveStatus] || STATUS_BADGE.DRAFT
                        }`}
                      >
                        {inv.effectiveStatus.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/vendor/invoices/${inv.id}`}
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          View
                        </Link>
                        <button
                          type="button"
                          onClick={() => void handleDownloadPdf(inv)}
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          PDF
                        </button>
                        {inv.status === "DRAFT" && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(inv)}
                              className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSubmitDraft(inv)}
                              className="rounded bg-indigo-600 px-2 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                            >
                              Submit
                            </button>
                          </>
                        )}
                        {(inv.status === "DRAFT" ||
                          (inv.status === "SUBMITTED" && inv.amountPaidMinor === 0)) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCancelInvoice(inv)}
                            className="rounded border border-red-300 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </VendorPortalGuard>
  );
}
