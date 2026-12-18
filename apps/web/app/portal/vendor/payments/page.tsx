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
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No vendor payment records submitted yet.
          </div>
        ) : (
          <div className="space-y-3">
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
                {p.status === "PENDING_VERIFICATION" ? (
                  <div
                    className="flex gap-2"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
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
                      onClick={() => handlePaymentAction(p.id, "dispute")}
                      className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Dispute
                    </button>
                  </div>
                ) : null}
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
                    onClick={() => handlePaymentAction(detail.id, "dispute")}
                    className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Dispute
                  </button>
                </div>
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
    </VendorPortalGuard>
  );
}
