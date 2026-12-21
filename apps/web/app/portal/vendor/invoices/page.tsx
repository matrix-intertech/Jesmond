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
  pendingVerificationMinor?: number;
  balanceDueMinor: number;
  invoiceDate: string;
  dueDate: string;
  notes?: string | null;
  buyerOrganization?: { id: string; name: string; abn?: string | null };
  order?: { id: string; orderNumber: string; status: string };
  activeDispute?: {
    id: string;
    status: string;
    category: string;
    reason: string;
    description?: string | null;
    disputedAmountMinor?: number | null;
    vendorResponse?: string | null;
    respondedAt?: string | null;
    resolutionReason?: string | null;
    closedReason?: string | null;
    createdAt: string;
  } | null;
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
  invoicedMinor?: number;
  remainingInvoicableMinor?: number;
  confirmedPaidMinor?: number;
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

function parseCurrencyAmountMinor(
  raw: string,
  maxMinor: number,
  currency = "AUD",
  options: { allowZero?: boolean; label?: string } = {},
): { valid: boolean; amountMinor: number; error: string } {
  const { allowZero = true, label = "Amount" } = options;
  const trimmed = raw.trim();
  if (!trimmed) {
    return allowZero
      ? { valid: true, amountMinor: 0, error: "" }
      : { valid: false, amountMinor: 0, error: `${label} is required.` };
  }
  const decimals = getCurrencyDecimals(currency);
  const pattern =
    decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  if (trimmed.startsWith("-")) {
    return {
      valid: false,
      amountMinor: 0,
      error: `${label} cannot be negative.`,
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
    return { valid: false, amountMinor: 0, error: `Invalid ${label.toLowerCase()}.` };
  }
  const amountMinor = Math.round(numeric * 10 ** decimals);
  if (!allowZero && amountMinor <= 0) {
    return {
      valid: false,
      amountMinor,
      error: `${label} must be greater than zero.`,
    };
  }
  if (amountMinor > maxMinor) {
    return {
      valid: false,
      amountMinor,
      error: `${label} cannot exceed ${formatMoney(maxMinor, currency)}.`,
    };
  }
  return { valid: true, amountMinor, error: "" };
}

function formatMinorInput(minor: number, currency = "AUD"): string {
  const decimals = getCurrencyDecimals(currency);
  return (minor / 10 ** decimals).toFixed(decimals);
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
  const [invoiceAmountInput, setInvoiceAmountInput] = useState("");
  const [amountReceivedInput, setAmountReceivedInput] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("BANK_TRANSFER");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentDate, setPaymentDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [confirmDirectPayment, setConfirmDirectPayment] = useState(false);

  // Record Payment modal (for existing unpaid / partially paid invoices)
  const [recordingPaymentInvoice, setRecordingPaymentInvoice] =
    useState<VendorInvoiceRow | null>(null);
  const [recordPayAmountInput, setRecordPayAmountInput] = useState("");
  const [recordPayMethod, setRecordPayMethod] = useState("BANK_TRANSFER");
  const [recordPayReference, setRecordPayReference] = useState("");
  const [recordPayDate, setRecordPayDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [recordPayError, setRecordPayError] = useState("");

  // Invoice dispute details & response modal
  const [disputeInvoice, setDisputeInvoice] = useState<VendorInvoiceRow | null>(null);
  const [invoiceDispute, setInvoiceDispute] = useState<any>(null);
  const [invoiceDisputeLoading, setInvoiceDisputeLoading] = useState(false);
  const [invoiceDisputeError, setInvoiceDisputeError] = useState("");
  const [vendorDisputeResponse, setVendorDisputeResponse] = useState("");
  const [invResolveChoice, setInvResolveChoice] = useState<"RESOLVED" | "CLOSED">("RESOLVED");
  const [invResolveReason, setInvResolveReason] = useState("");

  const selectedOrder =
    eligibleOrders.find((o) => o.id === selectedOrderId) || null;
  const selectedOrderCurrency = selectedOrder?.currency || "AUD";
  const remainingInvoicableMinor =
    selectedOrder?.remainingInvoicableMinor ?? selectedOrder?.totalMinor ?? 0;
  const parsedInvoiceAmount = parseCurrencyAmountMinor(
    invoiceAmountInput,
    remainingInvoicableMinor,
    selectedOrderCurrency,
    { allowZero: false, label: "Invoice amount" },
  );
  const effectiveInvoiceTotalMinor = parsedInvoiceAmount.valid
    ? parsedInvoiceAmount.amountMinor
    : remainingInvoicableMinor;
  const parsedPayment = parseCurrencyAmountMinor(
    amountReceivedInput,
    effectiveInvoiceTotalMinor,
    selectedOrderCurrency,
    { allowZero: true, label: "Amount received" },
  );
  const liveOutstandingMinor = Math.max(
    0,
    effectiveInvoiceTotalMinor -
      (parsedPayment.valid ? parsedPayment.amountMinor : 0),
  );
  const livePaymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID" =
    !parsedPayment.valid || parsedPayment.amountMinor <= 0
      ? "UNPAID"
      : parsedPayment.amountMinor >= effectiveInvoiceTotalMinor &&
          effectiveInvoiceTotalMinor > 0
        ? "PAID"
        : "PARTIALLY_PAID";
  const liveIsCreditOrder = liveOutstandingMinor > 0;
  const needsDirectConfirmation =
    parsedPayment.valid && parsedPayment.amountMinor > 0;
  const directConfirmationValid =
    !needsDirectConfirmation || confirmDirectPayment;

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
    const firstOrder = eligibleOrders[0];
    setSelectedOrderId(firstOrder?.id || "");
    const firstRemaining =
      firstOrder?.remainingInvoicableMinor ?? firstOrder?.totalMinor ?? 0;
    setInvoiceAmountInput(
      firstOrder ? formatMinorInput(firstRemaining, firstOrder.currency) : "",
    );
    const defaultDue = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    setDueDate(defaultDue);
    setNotes("");
    setSubmitImmediately(false);
    setAmountReceivedInput("0");
    setPaymentMethod("BANK_TRANSFER");
    setPaymentReference("");
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setConfirmDirectPayment(false);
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
        if (!parsedInvoiceAmount.valid) {
          throw new Error(parsedInvoiceAmount.error || "Invalid invoice amount");
        }
        if (!parsedPayment.valid) {
          throw new Error(parsedPayment.error || "Invalid payment amount");
        }
        if (!directConfirmationValid) {
          throw new Error(
            "Please confirm that the direct payment has already been received.",
          );
        }
        const payload: Record<string, unknown> = {
          orderId: selectedOrderId,
          dueDate: new Date(`${dueDate}T23:59:59.000Z`).toISOString(),
          notes: notes.trim() || undefined,
          submitImmediately,
          invoiceAmountMinor: parsedInvoiceAmount.amountMinor,
          amountReceivedMinor: parsedPayment.amountMinor,
        };
        if (parsedPayment.amountMinor > 0) {
          payload.paymentMethod = paymentMethod;
          payload.confirmDirectPayment = true;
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

  const openRecordPaymentModal = (inv: VendorInvoiceRow) => {
    setRecordingPaymentInvoice(inv);
    setRecordPayAmountInput(
      formatMinorInput(inv.balanceDueMinor, inv.currency),
    );
    setRecordPayMethod("BANK_TRANSFER");
    setRecordPayReference("");
    setRecordPayDate(new Date().toISOString().slice(0, 10));
    setRecordPayError("");
    setError("");
    setMessage("");
  };

  const parsedRecordPayment = recordingPaymentInvoice
    ? parseCurrencyAmountMinor(
        recordPayAmountInput,
        recordingPaymentInvoice.balanceDueMinor,
        recordingPaymentInvoice.currency,
        { allowZero: false, label: "Amount received" },
      )
    : { valid: true, amountMinor: 0, error: "" };

  const handleRecordInvoicePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recordingPaymentInvoice) return;
    setRecordPayError("");

    if (!parsedRecordPayment.valid) {
      setRecordPayError(
        parsedRecordPayment.error || "Enter a valid payment amount.",
      );
      return;
    }

    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        amountMinor: parsedRecordPayment.amountMinor,
        paymentMethod: recordPayMethod,
      };
      if (recordPayReference.trim()) {
        payload.paymentReference = recordPayReference.trim();
      }
      if (recordPayDate) {
        payload.paymentDate = new Date(
          `${recordPayDate}T12:00:00.000Z`,
        ).toISOString();
      }

      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${recordingPaymentInvoice.id}/payments`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json().catch((): null => null);
      if (!res.ok) {
        throw new Error(json?.message || "Failed to record payment");
      }

      const invNum = recordingPaymentInvoice.invoiceNumber;
      const cur = recordingPaymentInvoice.currency;
      setRecordingPaymentInvoice(null);
      setMessage(
        `Recorded ${formatMoney(parsedRecordPayment.amountMinor, cur)} payment on ${invNum}.`,
      );
      await loadInvoices();
    } catch (err: any) {
      setRecordPayError(err?.message || "Unable to record payment");
    } finally {
      setBusy(false);
    }
  };

  const openInvoiceDisputeModal = async (inv: VendorInvoiceRow) => {
    setDisputeInvoice(inv);
    setInvoiceDispute(null);
    setInvoiceDisputeError("");
    setVendorDisputeResponse("");
    setInvResolveReason("");
    setInvoiceDisputeLoading(true);
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${inv.id}/dispute`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Failed to load invoice dispute");
      }
      setInvoiceDispute(json);
    } catch (err: any) {
      setInvoiceDisputeError(err?.message || "Unable to load invoice dispute");
    } finally {
      setInvoiceDisputeLoading(false);
    }
  };

  const handleInvoiceDisputeReview = async () => {
    if (!disputeInvoice) return;
    setBusy(true);
    setInvoiceDisputeError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${disputeInvoice.id}/dispute/review`,
        {
          method: "POST",
          headers: { ...buildAuthHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Failed to mark under review");
      setInvoiceDispute(json);
      await loadInvoices();
    } catch (err: any) {
      setInvoiceDisputeError(err?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleInvoiceDisputeRespond = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeInvoice || !vendorDisputeResponse.trim()) return;
    setBusy(true);
    setInvoiceDisputeError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${disputeInvoice.id}/dispute/respond`,
        {
          method: "POST",
          headers: { ...buildAuthHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ response: vendorDisputeResponse.trim() }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Failed to submit response");
      setInvoiceDispute(json);
      setVendorDisputeResponse("");
      setMessage("Invoice dispute response sent to buyer.");
      await loadInvoices();
    } catch (err: any) {
      setInvoiceDisputeError(err?.message || "Failed to submit response");
    } finally {
      setBusy(false);
    }
  };

  const handleInvoiceDisputeResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeInvoice || !invResolveReason.trim()) return;
    setBusy(true);
    setInvoiceDisputeError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${disputeInvoice.id}/dispute/resolve`,
        {
          method: "POST",
          headers: { ...buildAuthHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({
            resolution: invResolveChoice,
            reason: invResolveReason.trim(),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Failed to resolve dispute");
      setInvoiceDispute(json);
      setInvResolveReason("");
      setMessage(`Invoice dispute ${invResolveChoice.toLowerCase()}.`);
      await loadInvoices();
    } catch (err: any) {
      setInvoiceDisputeError(err?.message || "Resolution failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadInvoiceDisputeEvidence = async (invoiceId: string) => {
    setInvoiceDisputeError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${invoiceId}/dispute/evidence/download`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.downloadUrl) {
        throw new Error(json?.message || "Unable to download evidence");
      }
      window.open(json.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setInvoiceDisputeError(err?.message || "Unable to download evidence");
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
            data-tutorial="vendor-invoices-create-btn"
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
        <div
          data-tutorial="vendor-invoices-summary"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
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
        <div
          data-tutorial="vendor-invoices-filters"
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-5"
        >
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-tutorial="vendor-invoices-search"
            placeholder="Search invoice # or buyer..."
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            data-tutorial="vendor-invoices-status-filter"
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
            data-tutorial="vendor-invoices-order-filter"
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
            data-tutorial="vendor-invoices-date-from"
            aria-label="From date"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            data-tutorial="vendor-invoices-date-to"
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
                    All accepted, in-fulfilment, or completed procurement orders are already fully invoiced or paid. Cancel an unpaid invoice or accept a new order to create another invoice.
                  </div>
                ) : (
                  <>
                    <select
                      required
                      value={selectedOrderId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedOrderId(nextId);
                        const nextOrder = eligibleOrders.find((o) => o.id === nextId);
                        if (nextOrder) {
                          const rem =
                            nextOrder.remainingInvoicableMinor ?? nextOrder.totalMinor;
                          setInvoiceAmountInput(
                            formatMinorInput(rem, nextOrder.currency),
                          );
                        }
                        setAmountReceivedInput("0");
                        setConfirmDirectPayment(false);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      {eligibleOrders.map((o) => {
                        const rem = o.remainingInvoicableMinor ?? o.totalMinor;
                        return (
                          <option key={o.id} value={o.id}>
                            {o.orderNumber} — {o.buyerOrganization?.name || "Buyer"} (Order{" "}
                            {formatMoney(o.totalMinor, o.currency)} · Remaining{" "}
                            {formatMoney(rem, o.currency)})
                          </option>
                        );
                      })}
                    </select>
                    {selectedOrder && (
                      <p className="mt-1 text-xs text-slate-500">
                        Order Total:{" "}
                        <span className="font-semibold text-slate-700">
                          {formatMoney(selectedOrder.totalMinor, selectedOrderCurrency)}
                        </span>{" "}
                        · Already Invoiced:{" "}
                        <span className="font-semibold text-slate-700">
                          {formatMoney(
                            selectedOrder.invoicedMinor ?? 0,
                            selectedOrderCurrency,
                          )}
                        </span>{" "}
                        · Remaining Uninvoiced:{" "}
                        <span className="font-semibold text-indigo-700">
                          {formatMoney(remainingInvoicableMinor, selectedOrderCurrency)}
                        </span>
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {!editingInvoice && selectedOrder && (
              <div>
                <label
                  htmlFor="invoice-amount-input"
                  className="block text-xs font-semibold uppercase text-slate-600"
                >
                  Invoice Amount ({selectedOrderCurrency}) *
                </label>
                <input
                  id="invoice-amount-input"
                  data-testid="invoice-amount-input"
                  type="text"
                  inputMode="decimal"
                  required
                  value={invoiceAmountInput}
                  onChange={(e) => setInvoiceAmountInput(e.target.value)}
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${
                    parsedInvoiceAmount.error
                      ? "border-red-400"
                      : "border-slate-300"
                  }`}
                />
                {parsedInvoiceAmount.error ? (
                  <p className="mt-1 text-xs font-medium text-red-600">
                    {parsedInvoiceAmount.error}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">
                    You can invoice a partial amount up to{" "}
                    {formatMoney(remainingInvoicableMinor, selectedOrderCurrency)} and
                    create additional invoices later.
                  </p>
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
                        Max: {formatMoney(effectiveInvoiceTotalMinor, selectedOrderCurrency)}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="invoice-payment-method"
                      className="block text-xs font-semibold uppercase text-slate-600"
                    >
                      Payment Method
                    </label>
                    <select
                      id="invoice-payment-method"
                      data-testid="invoice-payment-method-select"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="CASH">Cash</option>
                      <option value="CARD_TERMINAL_OFFLINE">Card Terminal (Offline)</option>
                      <option value="CHEQUE">Cheque</option>
                      <option value="UPI">UPI</option>
                      <option value="OTHER">Other</option>
                    </select>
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
                </div>

                {needsDirectConfirmation && (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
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
                    <div className="flex items-end">
                      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900">
                        <input
                          type="checkbox"
                          data-testid="invoice-confirm-direct-payment-checkbox"
                          checked={confirmDirectPayment}
                          onChange={(e) => setConfirmDirectPayment(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          I confirm this payment was already received directly from the
                          buyer. It will be marked <strong>CONFIRMED</strong> and the
                          buyer will be notified.
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Live Payment Summary */}
                <div
                  data-testid="invoice-live-payment-summary"
                  className="grid grid-cols-2 gap-3 rounded-lg border border-indigo-100 bg-white p-3 sm:grid-cols-6"
                >
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Invoice Total
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {formatMoney(effectiveInvoiceTotalMinor, selectedOrderCurrency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase text-slate-500">
                      Confirmed Received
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
                      Pending Confirmation
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-600">
                      {formatMoney(0, selectedOrderCurrency)}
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
                    (eligibleOrders.length === 0 ||
                      !parsedInvoiceAmount.valid ||
                      !parsedPayment.valid ||
                      !directConfirmationValid))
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
            <table data-tutorial="vendor-invoices-table" className="min-w-full divide-y divide-slate-200 text-left text-sm">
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
                      <div>{formatMoney(inv.amountPaidMinor, inv.currency)}</div>
                      {(inv.pendingVerificationMinor ?? 0) > 0 && (
                        <div className="text-[11px] font-medium text-amber-700">
                          +{formatMoney(inv.pendingVerificationMinor ?? 0, inv.currency)} pending
                        </div>
                      )}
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
                      {inv.activeDispute ? (
                        <div className="mt-1">
                          <span className="inline-flex rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                            Dispute: {inv.activeDispute.status.replace(/_/g, " ")}
                          </span>
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/vendor/invoices/${inv.id}`}
                          data-tutorial="vendor-invoices-view-action"
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          View
                        </Link>
                        <button
                          type="button"
                          onClick={() => void handleDownloadPdf(inv)}
                          data-tutorial="vendor-invoices-pdf-action"
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          PDF
                        </button>
                        {inv.activeDispute ? (
                          <button
                            type="button"
                            onClick={() => void openInvoiceDisputeModal(inv)}
                            className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            View Dispute
                          </button>
                        ) : null}
                        {inv.status !== "CANCELLED" && inv.balanceDueMinor > 0 && (
                          <button
                            type="button"
                            data-testid={`record-payment-btn-${inv.id}`}
                            onClick={() => openRecordPaymentModal(inv)}
                            className="rounded bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Record Payment
                          </button>
                        )}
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

        {/* Record Payment Modal */}
        {recordingPaymentInvoice && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            data-testid="record-invoice-payment-modal"
          >
            <form
              onSubmit={handleRecordInvoicePayment}
              className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Record Payment — {recordingPaymentInvoice.invoiceNumber}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Order: {recordingPaymentInvoice.order?.orderNumber || "—"} ·{" "}
                    {recordingPaymentInvoice.buyerOrganization?.name || "Buyer"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRecordingPaymentInvoice(null)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4">
                <div>
                  <p className="text-[11px] uppercase text-slate-500">Invoice Total</p>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {formatMoney(
                      recordingPaymentInvoice.totalMinor,
                      recordingPaymentInvoice.currency,
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase text-slate-500">Confirmed Paid</p>
                  <p className="mt-0.5 font-semibold text-emerald-700">
                    {formatMoney(
                      recordingPaymentInvoice.amountPaidMinor,
                      recordingPaymentInvoice.currency,
                    )}
                  </p>
                </div>
                {(recordingPaymentInvoice.pendingVerificationMinor ?? 0) > 0 && (
                  <div>
                    <p className="text-[11px] uppercase text-slate-500">Pending</p>
                    <p className="mt-0.5 font-semibold text-amber-700">
                      {formatMoney(
                        recordingPaymentInvoice.pendingVerificationMinor ?? 0,
                        recordingPaymentInvoice.currency,
                      )}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-[11px] uppercase text-slate-500">
                    Outstanding Balance
                  </p>
                  <p className="mt-0.5 font-bold text-indigo-700">
                    {formatMoney(
                      recordingPaymentInvoice.balanceDueMinor,
                      recordingPaymentInvoice.currency,
                    )}
                  </p>
                </div>
              </div>

              {recordPayError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {recordPayError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Amount Received Now ({recordingPaymentInvoice.currency}) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    data-testid="record-payment-amount-input"
                    value={recordPayAmountInput}
                    onChange={(e) => {
                      setRecordPayAmountInput(e.target.value);
                      setRecordPayError("");
                    }}
                    className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${
                      parsedRecordPayment.error
                        ? "border-red-400"
                        : "border-slate-300"
                    }`}
                  />
                  {parsedRecordPayment.error ? (
                    <p className="mt-1 text-xs font-medium text-red-600">
                      {parsedRecordPayment.error}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">
                      Max:{" "}
                      {formatMoney(
                        recordingPaymentInvoice.balanceDueMinor,
                        recordingPaymentInvoice.currency,
                      )}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Payment Method *
                  </label>
                  <select
                    data-testid="record-payment-method-select"
                    value={recordPayMethod}
                    onChange={(e) => setRecordPayMethod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                    <option value="CARD_TERMINAL_OFFLINE">Card Terminal (Offline)</option>
                    <option value="CHEQUE">Cheque</option>
                    <option value="UPI">UPI</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Payment Reference (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    data-testid="record-payment-reference-input"
                    value={recordPayReference}
                    onChange={(e) => setRecordPayReference(e.target.value)}
                    placeholder="e.g. EFT-2026-002"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Payment Date *
                  </label>
                  <input
                    type="date"
                    required
                    data-testid="record-payment-date-input"
                    value={recordPayDate}
                    onChange={(e) => setRecordPayDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRecordingPaymentInvoice(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !parsedRecordPayment.valid}
                  data-testid="submit-record-payment-btn"
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? "Recording..." : "Confirm & Record Payment"}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Vendor Invoice Dispute Details & Response Modal */}
        {disputeInvoice && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            onClick={() => setDisputeInvoice(null)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="vendor-invoice-dispute-title"
          >
            <div
              className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="vendor-invoice-dispute-title"
                    className="text-lg font-semibold text-slate-900"
                  >
                    Invoice Dispute — {disputeInvoice.invoiceNumber}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Buyer: {disputeInvoice.buyerOrganization?.name || "Buyer"} · Order #
                    {disputeInvoice.order?.orderNumber || disputeInvoice.orderId} · Total:{" "}
                    {formatMoney(disputeInvoice.totalMinor, disputeInvoice.currency)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDisputeInvoice(null)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700"
                >
                  Close
                </button>
              </div>

              {invoiceDisputeError ? (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {invoiceDisputeError}
                </div>
              ) : null}

              {invoiceDisputeLoading ? (
                <div className="mt-4 h-32 animate-pulse rounded-xl bg-slate-100" />
              ) : !invoiceDispute ? (
                <p className="mt-4 text-sm text-slate-500">
                  No dispute details found for this invoice.
                </p>
              ) : (
                <div className="mt-4 space-y-4 text-xs">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        Category: {invoiceDispute.category?.replace(/_/g, " ")}
                      </span>
                      <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-800">
                        {invoiceDispute.status?.replace(/_/g, " ")}
                      </span>
                    </div>
                    <p className="text-slate-800">
                      <strong>Buyer Reason:</strong> {invoiceDispute.reason}
                    </p>
                    {invoiceDispute.description ? (
                      <p className="text-slate-700">{invoiceDispute.description}</p>
                    ) : null}
                    {invoiceDispute.disputedAmountMinor ? (
                      <p className="text-slate-700">
                        <strong>Disputed Amount:</strong>{" "}
                        {formatMoney(invoiceDispute.disputedAmountMinor, disputeInvoice.currency)}
                      </p>
                    ) : null}
                    {invoiceDispute.hasEvidence ? (
                      <button
                        type="button"
                        onClick={() => void handleDownloadInvoiceDisputeEvidence(disputeInvoice.id)}
                        className="font-medium text-indigo-600 hover:underline"
                      >
                        Download Evidence ({invoiceDispute.evidenceFileName || "attachment"})
                      </button>
                    ) : null}
                  </div>

                  {invoiceDispute.vendorResponse ? (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                      <p className="font-semibold text-indigo-900">Vendor Response</p>
                      <p className="mt-1 text-indigo-800">{invoiceDispute.vendorResponse}</p>
                    </div>
                  ) : null}

                  {invoiceDispute.status === "OPEN" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleInvoiceDisputeReview()}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Mark Under Review
                    </button>
                  ) : null}

                  {(invoiceDispute.status === "OPEN" ||
                    invoiceDispute.status === "UNDER_REVIEW") && (
                    <form onSubmit={handleInvoiceDisputeRespond} className="space-y-2 border-t border-slate-200 pt-3">
                      <label className="block font-semibold text-slate-900">
                        Respond to Buyer Dispute
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={vendorDisputeResponse}
                        onChange={(e) => setVendorDisputeResponse(e.target.value)}
                        placeholder="Provide clarification or supporting explanation..."
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={busy || !vendorDisputeResponse.trim()}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        Send Response
                      </button>
                    </form>
                  )}

                  {invoiceDispute.status !== "RESOLVED" &&
                  invoiceDispute.status !== "CLOSED" ? (
                    <form onSubmit={handleInvoiceDisputeResolve} className="space-y-2 border-t border-slate-200 pt-3">
                      <p className="font-semibold text-slate-900">Resolve or Close Dispute</p>
                      <div className="flex gap-2">
                        <select
                          value={invResolveChoice}
                          onChange={(e) => setInvResolveChoice(e.target.value as any)}
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        >
                          <option value="RESOLVED">Resolve</option>
                          <option value="CLOSED">Close</option>
                        </select>
                        <input
                          type="text"
                          required
                          value={invResolveReason}
                          onChange={(e) => setInvResolveReason(e.target.value)}
                          placeholder="Resolution / closure note..."
                          className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          Submit
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                      <p className="font-semibold text-emerald-900">
                        {invoiceDispute.status} Note
                      </p>
                      <p className="mt-1 text-emerald-800">
                        {invoiceDispute.resolutionReason || invoiceDispute.closedReason}
                      </p>
                    </div>
                  )}

                  {Array.isArray(invoiceDispute.history) && invoiceDispute.history.length > 0 ? (
                    <div className="border-t border-slate-200 pt-3">
                      <p className="font-semibold text-slate-700">Audit History</p>
                      <ul className="mt-2 space-y-1.5">
                        {invoiceDispute.history.map((h: any) => (
                          <li key={h.id} className="flex justify-between gap-2 text-slate-600">
                            <span>
                              <strong>{h.newStatus?.replace(/_/g, " ")}</strong>
                              {h.note ? ` — ${h.note}` : ""}
                              {h.actor?.name ? ` (${h.actor.name})` : ""}
                            </span>
                            <span>{new Date(h.createdAt).toLocaleString()}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </VendorPortalGuard>
  );
}
