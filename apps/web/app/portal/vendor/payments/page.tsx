"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileText, X } from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

function formatMoney(minor: number | null | undefined, currency = "AUD") {
  const val = typeof minor === "number" ? minor : 0;
  return `${(currency || "AUD").toUpperCase()} ${(val / 100).toLocaleString(
    "en-AU",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  )}`;
}

function formatDateTime(val?: string | null) {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString("en-AU", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(val?: string | null) {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString("en-AU", {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

function statusBadge(status: string) {
  if (status === "CONFIRMED") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
        Confirmed
      </span>
    );
  }
  if (status === "DISPUTED") {
    return (
      <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200">
        Disputed
      </span>
    );
  }
  if (status === "PENDING_VERIFICATION") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
        Pending Verification
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
      {status.replace(/_/g, " ")}
    </span>
  );
}

const PAYMENT_DISPUTE_CATEGORIES = [
  { value: "INCORRECT_PAYMENT_AMOUNT", label: "Incorrect Payment Amount" },
  { value: "TRANSACTION_REFERENCE_MISMATCH", label: "Transaction Reference Mismatch" },
  { value: "PAYMENT_NOT_RECEIVED", label: "Payment Not Received" },
  { value: "DUPLICATE_PAYMENT", label: "Duplicate Payment" },
  { value: "INCORRECT_PAYMENT_METHOD", label: "Incorrect Payment Method" },
  { value: "OTHER", label: "Other" },
] as const;

export default function VendorPaymentsPage() {
  const apiBase = getApiUrl();
  const [payments, setPayments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Payment detail modal state
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Raise payment dispute modal state
  const [disputingPayment, setDisputingPayment] = useState<any>(null);
  const [disputeCategory, setDisputeCategory] = useState<string>("INCORRECT_PAYMENT_AMOUNT");
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeDescription, setDisputeDescription] = useState("");
  const [disputeEvidence, setDisputeEvidence] = useState<File | null>(null);
  const [disputeFormError, setDisputeFormError] = useState("");

  // View/manage payment dispute modal state
  const [viewingDisputePayment, setViewingDisputePayment] = useState<any>(null);
  const [disputeRecord, setDisputeRecord] = useState<any>(null);
  const [disputeLoading, setDisputeLoading] = useState(false);
  const [disputeModalError, setDisputeModalError] = useState("");
  const [resolveChoice, setResolveChoice] = useState<"RESOLVED" | "CLOSED">("RESOLVED");
  const [resolveReason, setResolveReason] = useState("");

  const loadPayments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/payments`, {
        headers: buildAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load vendor payment records");
      const data = await res.json();
      setPayments(
        Array.isArray(data.items)
          ? data.items
          : Array.isArray(data)
            ? data
            : [],
      );
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load payments");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  const loadPaymentDetail = useCallback(
    async (paymentId: string) => {
      setSelectedPaymentId(paymentId);
      setDetail(null);
      setDetailError("");
      setDetailLoading(true);
      try {
        const res = await fetch(
          `${apiBase}/api/v1/vendor/payments/${paymentId}`,
          { headers: buildAuthHeaders() },
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.message || "Failed to load payment details");
        }
        setDetail(json);
      } catch (err: any) {
        setDetailError(err?.message || "Unable to load payment details");
      } finally {
        setDetailLoading(false);
      }
    },
    [apiBase],
  );

  const closeDetailModal = useCallback(() => {
    setSelectedPaymentId(null);
    setDetail(null);
    setDetailError("");
    setDownloadingPdf(false);
  }, []);

  useEffect(() => {
    if (!selectedPaymentId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeDetailModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedPaymentId, closeDetailModal]);

  const openDisputeModal = (payment: any) => {
    setDisputingPayment(payment);
    setDisputeCategory("INCORRECT_PAYMENT_AMOUNT");
    setDisputeReason("");
    setDisputeDescription("");
    setDisputeEvidence(null);
    setDisputeFormError("");
  };

  const handleSubmitPaymentDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputingPayment) return;
    if (!disputeReason.trim()) {
      setDisputeFormError("Dispute reason is required.");
      return;
    }
    setBusy(true);
    setDisputeFormError("");
    setError("");
    setNotice("");
    try {
      const formData = new FormData();
      formData.append("category", disputeCategory);
      formData.append("reason", disputeReason.trim());
      if (disputeDescription.trim()) {
        formData.append("description", disputeDescription.trim());
      }
      if (disputeEvidence) {
        formData.append("evidence", disputeEvidence);
      }
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${disputingPayment.id}/dispute`,
        {
          method: "POST",
          headers: buildAuthHeaders(),
          body: formData,
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Failed to submit payment dispute");
      }
      setNotice("Payment dispute submitted.");
      const disputedId = disputingPayment.id;
      setDisputingPayment(null);
      await loadPayments();
      if (selectedPaymentId === disputedId) {
        await loadPaymentDetail(disputedId);
      }
    } catch (err: any) {
      setDisputeFormError(err?.message || "Unable to submit payment dispute");
    } finally {
      setBusy(false);
    }
  };

  const openDisputeDetailsModal = async (payment: any) => {
    setViewingDisputePayment(payment);
    setDisputeRecord(null);
    setDisputeModalError("");
    setResolveReason("");
    setDisputeLoading(true);
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${payment.id}/dispute`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Failed to load dispute details");
      }
      setDisputeRecord(json);
    } catch (err: any) {
      setDisputeModalError(err?.message || "Unable to load dispute details");
    } finally {
      setDisputeLoading(false);
    }
  };

  const handleMarkDisputeUnderReview = async () => {
    if (!viewingDisputePayment) return;
    setBusy(true);
    setDisputeModalError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${viewingDisputePayment.id}/dispute/review`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Failed to mark under review");
      setDisputeRecord(json);
      await loadPayments();
    } catch (err: any) {
      setDisputeModalError(err?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleResolveDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingDisputePayment) return;
    if (!resolveReason.trim()) {
      setDisputeModalError("Resolution reason is required.");
      return;
    }
    setBusy(true);
    setDisputeModalError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${viewingDisputePayment.id}/dispute/resolve`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            resolution: resolveChoice,
            reason: resolveReason.trim(),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Failed to resolve dispute");
      setDisputeRecord(json);
      setResolveReason("");
      setNotice(`Payment dispute ${resolveChoice.toLowerCase()}.`);
      await loadPayments();
    } catch (err: any) {
      setDisputeModalError(err?.message || "Resolution failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadDisputeEvidence = async (paymentId: string) => {
    setDisputeModalError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${paymentId}/dispute/evidence/download`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.downloadUrl) {
        throw new Error(json?.message || "Unable to download evidence");
      }
      window.open(json.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setDisputeModalError(err?.message || "Unable to download evidence");
    }
  };

  const handlePaymentAction = async (
    paymentId: string,
    action: "confirm" | "dispute",
  ) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${paymentId}/${action}`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body:
            action === "dispute"
              ? JSON.stringify({
                  reason: "Disputed by vendor via dashboard",
                })
              : JSON.stringify({}),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || `Payment ${action} failed`);
      setNotice(`Vendor payment ${action}ed.`);
      await loadPayments();
      if (selectedPaymentId === paymentId) {
        await loadPaymentDetail(paymentId);
      }
    } catch (err: any) {
      setError(err?.message || "Payment action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (paymentId: string) => {
    setDownloadingPdf(true);
    setDetailError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/payments/${paymentId}/receipt/pdf`,
        { headers: buildAuthHeaders() },
      );
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(
          errJson?.message || "Failed to generate payment receipt PDF",
        );
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = /filename="?([^"]+)"?/i.exec(disposition);
      const filename =
        match?.[1] || `Jesmond-Payment-Receipt-${paymentId.slice(0, 8)}.pdf`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      setDetailError(err?.message || "Unable to download PDF receipt");
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Payments"
          description="Confirm or dispute buyer-recorded bank transfers, partial payments, and cash settlements for your procurement orders."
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
        ) : payments.length === 0 ? (
          <div
            data-tutorial="vendor-payments-list"
            className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500"
          >
            No vendor payment records submitted yet.
          </div>
        ) : (
          <div data-tutorial="vendor-payments-list" className="space-y-3">
            {payments.map((p) => (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => void loadPaymentDetail(p.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void loadPaymentDetail(p.id);
                  }
                }}
                data-testid={`vendor-payment-card-${p.id}`}
                className="flex cursor-pointer flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-sm shadow-sm transition hover:border-indigo-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-slate-900">
                      {p.currency} {((p.amountMinor || 0) / 100).toFixed(2)} ·{" "}
                      {p.paymentMethod}
                    </p>
                    {statusBadge(p.status)}
                    {p.activeDispute ? (
                      <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 ring-1 ring-inset ring-rose-200">
                        Dispute: {p.activeDispute.status.replace(/_/g, " ")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Order #{p.order?.orderNumber || p.orderId} · Ref:{" "}
                    {p.externalReference || p.referenceNumber || "—"} · Click to view details &amp; receipt
                  </p>
                  {p.disputeReason ? (
                    <p className="mt-1 text-xs text-red-600">
                      Dispute reason: {p.disputeReason}
                    </p>
                  ) : null}
                </div>
                <div
                  className="flex flex-wrap gap-2"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {p.status === "PENDING_VERIFICATION" ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handlePaymentAction(p.id, "confirm")}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        Confirm Receipt
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openDisputeModal(p)}
                        className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Dispute Payment
                      </button>
                    </>
                  ) : p.status === "DISPUTED" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void openDisputeDetailsModal(p)}
                      className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                    >
                      View Dispute Details
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Payment Details Modal */}
      {selectedPaymentId ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={closeDetailModal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="payment-detail-title"
          data-testid="vendor-payment-detail-modal"
        >
          <div
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                  <FileText className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="payment-detail-title"
                    className="text-base font-semibold text-slate-900"
                  >
                    Payment Details
                  </h2>
                  <p className="text-xs text-slate-500">
                    Record ID: {selectedPaymentId.slice(0, 8).toUpperCase()}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {detail ? (
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadPdf(selectedPaymentId)}
                    data-testid="download-payment-receipt-pdf"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" />
                    {downloadingPdf ? "Generating PDF..." : "Download PDF"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={closeDetailModal}
                  aria-label="Close payment details"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 space-y-5 overflow-y-auto p-6 text-sm">
              {detailLoading ? (
                <div className="space-y-3">
                  <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
                  <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
                  <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
                </div>
              ) : detailError && !detail ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                  <p>{detailError}</p>
                  <button
                    type="button"
                    onClick={() => void loadPaymentDetail(selectedPaymentId)}
                    className="mt-2 rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    Retry
                  </button>
                </div>
              ) : !detail ? (
                <p className="text-sm text-slate-500">
                  Payment details unavailable.
                </p>
              ) : (
                <>
                  {detailError ? (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {detailError}
                    </div>
                  ) : null}

                  {/* Disputed banner */}
                  {detail.status === "DISPUTED" ? (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
                      <p className="font-semibold">Disputed Payment</p>
                      <p className="mt-0.5">
                        This payment is currently under dispute and is not counted toward settled order or invoice balances.
                      </p>
                    </div>
                  ) : null}

                  {/* A. Payment Summary */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                          Payment Amount
                        </p>
                        <p className="mt-1 text-2xl font-bold text-slate-900">
                          {formatMoney(detail.amountMinor, detail.currency)}
                        </p>
                      </div>
                      {statusBadge(detail.status)}
                    </div>
                    <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-slate-500">Payment Method</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {detail.paymentMethod?.replace(/_/g, " ") || "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Payment Date &amp; Time</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {formatDateTime(detail.paidAt)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Transaction / Reference</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {detail.externalReference || "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Payment Record ID</dt>
                        <dd className="mt-0.5 font-mono text-[11px] text-slate-700">
                          {detail.id}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* B. Buyer Information */}
                  {detail.buyerOrganization ? (
                    <div className="rounded-xl border border-slate-200 p-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Buyer Information
                      </h3>
                      <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="text-slate-500">Buyer Organization</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {detail.buyerOrganization.name}
                          </dd>
                        </div>
                        {detail.order?.buyerBranch ? (
                          <div>
                            <dt className="text-slate-500">Buyer Branch</dt>
                            <dd className="mt-0.5 font-medium text-slate-900">
                              {detail.order.buyerBranch.name}
                              {detail.order.buyerBranch.address
                                ? ` · ${detail.order.buyerBranch.address}`
                                : ""}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                  ) : null}

                  {/* C. Procurement Order Information */}
                  {detail.orderSummary ? (
                    <div className="rounded-xl border border-slate-200 p-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Procurement Order Information
                      </h3>
                      <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="text-slate-500">Order Number</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {detail.orderSummary.orderNumber}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Order Status</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {detail.orderSummary.status?.replace(/_/g, " ")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Order Date</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {formatDate(detail.orderSummary.orderDate)}
                          </dd>
                        </div>
                        {detail.order?.profile ? (
                          <div>
                            <dt className="text-slate-500">Vendor Profile</dt>
                            <dd className="mt-0.5 font-medium text-slate-900">
                              {detail.order.profile.name}
                              {detail.order.location?.name
                                ? ` (${detail.order.location.name})`
                                : ""}
                            </dd>
                          </div>
                        ) : null}
                        <div>
                          <dt className="text-slate-500">Order Total</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {formatMoney(
                              detail.orderSummary.totalMinor,
                              detail.orderSummary.currency,
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Order Outstanding Balance</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {formatMoney(
                              detail.orderSummary.outstandingMinor,
                              detail.orderSummary.currency,
                            )}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ) : null}

                  {/* D. Linked Invoice Information */}
                  {detail.invoiceSummary ? (
                    <div className="rounded-xl border border-slate-200 p-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Related Invoice
                      </h3>
                      <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="text-slate-500">Invoice Number</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {detail.invoiceSummary.invoiceNumber}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Invoice Date</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {formatDate(detail.invoiceSummary.invoiceDate)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Invoice Amount</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {formatMoney(
                              detail.invoiceSummary.totalMinor,
                              detail.invoiceSummary.currency,
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">
                            Covered by This Payment
                          </dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {formatMoney(
                              detail.invoiceSummary.coveredByThisPaymentMinor,
                              detail.invoiceSummary.currency,
                            )}
                            {!detail.invoiceSummary.isConfirmedContribution
                              ? " (Pending / Unconfirmed)"
                              : ""}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">
                            Remaining Invoice Balance
                          </dt>
                          <dd className="mt-0.5 font-semibold text-slate-900">
                            {formatMoney(
                              detail.invoiceSummary.remainingBalanceMinor,
                              detail.invoiceSummary.currency,
                            )}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ) : null}

                  {/* E. Payment Verification */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Payment Verification
                    </h3>
                    <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-slate-500">Confirmation Status</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {detail.status?.replace(/_/g, " ")}
                        </dd>
                      </div>
                      {detail.verifiedAt ? (
                        <div>
                          <dt className="text-slate-500">Confirmed At</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {formatDateTime(detail.verifiedAt)}
                          </dd>
                        </div>
                      ) : null}
                      {detail.verifiedBy ? (
                        <div>
                          <dt className="text-slate-500">Confirmed By</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {detail.verifiedBy.name}
                          </dd>
                        </div>
                      ) : null}
                      {detail.externalReference ? (
                        <div>
                          <dt className="text-slate-500">Bank / Transfer Ref</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {detail.externalReference}
                          </dd>
                        </div>
                      ) : null}
                    </dl>

                    {Array.isArray(detail.statusHistory) &&
                    detail.statusHistory.length > 0 ? (
                      <div className="mt-3 border-t border-slate-100 pt-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Verification History
                        </p>
                        <ul className="mt-2 space-y-1.5 text-xs">
                          {detail.statusHistory.map((h: any) => (
                            <li
                              key={h.id}
                              className="flex flex-wrap items-center justify-between gap-2 text-slate-700"
                            >
                              <span>
                                <strong>{h.newStatus?.replace(/_/g, " ")}</strong>
                                {h.reason ? ` — ${h.reason}` : ""}
                                {h.actor?.name ? ` (${h.actor.name})` : ""}
                              </span>
                              <span className="text-slate-500">
                                {formatDateTime(h.createdAt)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>

                  {/* F. Dispute Information */}
                  {detail.disputeInfo ? (
                    <div className="rounded-xl border border-red-200 bg-red-50/50 p-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-red-700">
                        Dispute Information
                      </h3>
                      <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                        {detail.disputeInfo.disputeReason ? (
                          <div className="sm:col-span-2">
                            <dt className="text-red-700/80">Dispute Reason</dt>
                            <dd className="mt-0.5 font-medium text-red-900">
                              {detail.disputeInfo.disputeReason}
                            </dd>
                          </div>
                        ) : null}
                        <div>
                          <dt className="text-red-700/80">Dispute Status</dt>
                          <dd className="mt-0.5 font-medium text-red-900">
                            {detail.disputeInfo.status?.replace(/_/g, " ")}
                          </dd>
                        </div>
                        {detail.disputeInfo.disputedAt ? (
                          <div>
                            <dt className="text-red-700/80">Disputed At</dt>
                            <dd className="mt-0.5 font-medium text-red-900">
                              {formatDateTime(detail.disputeInfo.disputedAt)}
                            </dd>
                          </div>
                        ) : null}
                        {detail.disputeInfo.resolutionReason ? (
                          <div className="sm:col-span-2">
                            <dt className="text-red-700/80">Resolution</dt>
                            <dd className="mt-0.5 font-medium text-red-900">
                              {detail.disputeInfo.resolutionReason}
                            </dd>
                          </div>
                        ) : null}
                        {detail.disputeInfo.resolvedAt ? (
                          <div>
                            <dt className="text-red-700/80">Resolved At</dt>
                            <dd className="mt-0.5 font-medium text-red-900">
                              {formatDateTime(detail.disputeInfo.resolvedAt)}
                            </dd>
                          </div>
                        ) : null}
                        {detail.disputeInfo.resolvedBy ? (
                          <div>
                            <dt className="text-red-700/80">Resolved By</dt>
                            <dd className="mt-0.5 font-medium text-red-900">
                              {detail.disputeInfo.resolvedBy.name}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
              {detail?.status === "PENDING_VERIFICATION" ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handlePaymentAction(detail.id, "confirm")}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Confirm Receipt
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openDisputeModal(detail)}
                    className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Dispute Payment
                  </button>
                </div>
              ) : detail?.status === "DISPUTED" ? (
                <button
                  type="button"
                  onClick={() => void openDisputeDetailsModal(detail)}
                  className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  View Dispute Details
                </button>
              ) : (
                <span className="text-xs text-slate-500">
                  Official Jesmond Payment Receipt
                </span>
              )}
              <button
                type="button"
                onClick={closeDetailModal}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Raise Payment Dispute Modal */}
      {disputingPayment ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setDisputingPayment(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="raise-payment-dispute-title"
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="raise-payment-dispute-title"
              className="text-lg font-semibold text-slate-900"
            >
              Dispute Payment
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {formatMoney(disputingPayment.amountMinor, disputingPayment.currency)} ·{" "}
              {disputingPayment.paymentMethod} · Ref:{" "}
              {disputingPayment.externalReference || "—"} · Order #
              {disputingPayment.order?.orderNumber || disputingPayment.orderId} · Buyer:{" "}
              {disputingPayment.buyerOrganization?.name || "Buyer"}
            </p>

            {disputeFormError ? (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {disputeFormError}
              </div>
            ) : null}

            <form onSubmit={handleSubmitPaymentDispute} className="mt-4 space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Dispute Category
                </label>
                <select
                  value={disputeCategory}
                  onChange={(e) => setDisputeCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {PAYMENT_DISPUTE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Dispute Reason *
                </label>
                <input
                  type="text"
                  required
                  maxLength={1000}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="Brief summary of the payment issue"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Detailed Explanation
                </label>
                <textarea
                  rows={3}
                  maxLength={3000}
                  value={disputeDescription}
                  onChange={(e) => setDisputeDescription(e.target.value)}
                  placeholder="Provide bank statement or reconciliation details..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Supporting Evidence (optional, max 10 MB)
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => setDisputeEvidence(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full text-xs text-slate-600"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDisputingPayment(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {busy ? "Submitting..." : "Submit Dispute"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* View & Manage Payment Dispute Details Modal */}
      {viewingDisputePayment ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setViewingDisputePayment(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="view-payment-dispute-title"
        >
          <div
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="view-payment-dispute-title"
                  className="text-lg font-semibold text-slate-900"
                >
                  Payment Dispute Details
                </h3>
                <p className="text-xs text-slate-500">
                  Order #{viewingDisputePayment.order?.orderNumber || viewingDisputePayment.orderId} ·{" "}
                  {formatMoney(viewingDisputePayment.amountMinor, viewingDisputePayment.currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingDisputePayment(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {disputeModalError ? (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {disputeModalError}
              </div>
            ) : null}

            {disputeLoading ? (
              <div className="mt-4 h-32 animate-pulse rounded-xl bg-slate-100" />
            ) : !disputeRecord ? (
              <p className="mt-4 text-sm text-slate-500">
                Dispute details not found.
              </p>
            ) : (
              <div className="mt-4 space-y-4 text-xs">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      Category: {disputeRecord.category?.replace(/_/g, " ")}
                    </span>
                    <span className="rounded-full bg-red-100 px-2.5 py-0.5 font-semibold text-red-800">
                      {disputeRecord.status?.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="text-slate-800">
                    <strong>Reason:</strong> {disputeRecord.reason}
                  </p>
                  {disputeRecord.description ? (
                    <p className="text-slate-700">{disputeRecord.description}</p>
                  ) : null}
                  {disputeRecord.hasEvidence ? (
                    <button
                      type="button"
                      onClick={() => void handleDownloadDisputeEvidence(viewingDisputePayment.id)}
                      className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline"
                    >
                      Download Evidence ({disputeRecord.evidenceFileName || "attachment"})
                    </button>
                  ) : null}
                </div>

                {disputeRecord.buyerResponse ? (
                  <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
                    <p className="font-semibold text-blue-900">Buyer Response</p>
                    <p className="mt-1 text-blue-800">{disputeRecord.buyerResponse}</p>
                    <p className="mt-1 text-[11px] text-blue-700">
                      {formatDateTime(disputeRecord.respondedAt)}
                    </p>
                  </div>
                ) : null}

                {disputeRecord.resolutionReason || disputeRecord.closedReason ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="font-semibold text-emerald-900">
                      {disputeRecord.status} Note
                    </p>
                    <p className="mt-1 text-emerald-800">
                      {disputeRecord.resolutionReason || disputeRecord.closedReason}
                    </p>
                  </div>
                ) : null}

                {disputeRecord.status === "OPEN" ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleMarkDisputeUnderReview()}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Mark Under Review
                  </button>
                ) : null}

                {disputeRecord.status !== "RESOLVED" && disputeRecord.status !== "CLOSED" ? (
                  <form onSubmit={handleResolveDispute} className="space-y-2 border-t border-slate-200 pt-3">
                    <p className="font-semibold text-slate-900">Resolve or Close Dispute</p>
                    <div className="flex gap-2">
                      <select
                        value={resolveChoice}
                        onChange={(e) => setResolveChoice(e.target.value as any)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      >
                        <option value="RESOLVED">Resolve</option>
                        <option value="CLOSED">Close</option>
                      </select>
                      <input
                        type="text"
                        required
                        value={resolveReason}
                        onChange={(e) => setResolveReason(e.target.value)}
                        placeholder="Resolution / closure reason..."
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
                ) : null}

                {Array.isArray(disputeRecord.history) && disputeRecord.history.length > 0 ? (
                  <div className="border-t border-slate-200 pt-3">
                    <p className="font-semibold text-slate-700">Audit History</p>
                    <ul className="mt-2 space-y-1.5">
                      {disputeRecord.history.map((h: any) => (
                        <li key={h.id} className="flex justify-between gap-2 text-slate-600">
                          <span>
                            <strong>{h.newStatus?.replace(/_/g, " ")}</strong>
                            {h.note ? ` — ${h.note}` : ""}
                            {h.actor?.name ? ` (${h.actor.name})` : ""}
                          </span>
                          <span>{formatDateTime(h.createdAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </VendorPortalGuard>
  );
}
