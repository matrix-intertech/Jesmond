"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

function formatMoney(minor: number, currency = "AUD") {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

function formatDate(val: string) {
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? val : d.toLocaleDateString();
}

export default function VendorInvoiceDetailPage() {
  const params = useParams();
  const invoiceId = String(params?.id || "");
  const apiBase = getApiUrl();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [invoice, setInvoice] = useState<any>(null);

  const loadInvoice = useCallback(async () => {
    if (!invoiceId) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/invoices/${invoiceId}`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load invoice details");
      }
      setInvoice(await res.json());
    } catch (err: any) {
      setError(err?.message || "Unable to load invoice");
    } finally {
      setLoading(false);
    }
  }, [apiBase, invoiceId]);

  useEffect(() => {
    void loadInvoice();
  }, [loadInvoice]);

  const handleAction = async (action: "submit" | "cancel") => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${invoiceId}/${action}`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: action === "cancel" ? JSON.stringify({ reason: "Cancelled by vendor" }) : undefined,
        },
      );
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || `Failed to ${action} invoice`);
      setMessage(
        action === "submit"
          ? "Invoice submitted to buyer."
          : "Invoice cancelled.",
      );
      await loadInvoice();
    } catch (err: any) {
      setError(err?.message || `Unable to ${action} invoice`);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!invoice) return;
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/${invoice.id}/pdf`,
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
      setError(err?.message || "Unable to download PDF");
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6" data-testid="vendor-invoice-detail-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title={invoice ? `Invoice ${invoice.invoiceNumber}` : "Invoice Details"}
            description="Review invoice line items, vendor/buyer details, and offline payment reconciliation."
          />
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/vendor/invoices"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              ← All Invoices
            </Link>
            {invoice && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Download PDF
                </button>
                {invoice.status === "DRAFT" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAction("submit")}
                    className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Submit Invoice
                  </button>
                )}
                {(invoice.status === "DRAFT" ||
                  (invoice.status === "SUBMITTED" && invoice.amountPaidMinor === 0)) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAction("cancel")}
                    className="rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    Cancel Invoice
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </div>
        ) : null}

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl bg-slate-200" />
        ) : invoice ? (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Vendor Business
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  {invoice.profile?.name}
                </p>
                <p className="text-sm text-slate-600">
                  {invoice.vendorAccount?.organization?.name}
                </p>
                {invoice.vendorAccount?.organization?.abn ? (
                  <p className="mt-1 text-xs text-slate-500">
                    ABN: {invoice.vendorAccount.organization.abn}
                  </p>
                ) : null}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Buyer Organization
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  {invoice.buyerOrganization?.name}
                </p>
                {invoice.buyerOrganization?.abn ? (
                  <p className="mt-1 text-xs text-slate-500">
                    ABN: {invoice.buyerOrganization.abn}
                  </p>
                ) : null}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Invoice Metadata
                </p>
                <p className="mt-1 text-sm text-slate-700">
                  Invoice Status:{" "}
                  <span className="font-semibold">
                    {String(invoice.effectiveStatus).replace(/_/g, " ")}
                  </span>
                </p>
                {invoice.paymentStatus ? (
                  <p className="text-sm text-slate-700">
                    Payment Status:{" "}
                    <span className="font-semibold">
                      {String(invoice.paymentStatus).replace(/_/g, " ")}
                    </span>
                  </p>
                ) : null}
                <p className="text-sm text-slate-700">
                  Order:{" "}
                  <span className="font-semibold">
                    {invoice.order?.orderNumber}
                  </span>
                </p>
                <p className="text-sm text-slate-700">
                  Invoice Date: {formatDate(invoice.invoiceDate)}
                </p>
                <p className="text-sm text-slate-700">
                  Due Date: {formatDate(invoice.dueDate)}
                </p>
                {invoice.latestPaymentReference ? (
                  <p className="text-sm text-slate-700">
                    Payment Reference:{" "}
                    <span className="font-semibold">
                      {invoice.latestPaymentReference}
                    </span>
                  </p>
                ) : null}
                {invoice.latestPaymentDate ? (
                  <p className="text-sm text-slate-700">
                    Payment Date: {formatDate(invoice.latestPaymentDate)}
                  </p>
                ) : null}
              </div>
            </div>

            {/* Line Items */}
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">
                  Line Items
                </h2>
              </div>
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Offering</th>
                    <th className="px-4 py-3">Unit</th>
                    <th className="px-4 py-3">Qty</th>
                    <th className="px-4 py-3">Unit Price</th>
                    <th className="px-4 py-3">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(invoice.order?.items || []).map((item: any) => (
                    <tr key={item.id}>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {item.offeringName}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {item.unitOfMeasure}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{item.quantity}</td>
                      <td className="px-4 py-3 text-slate-700">
                        {formatMoney(item.unitPriceMinor, invoice.currency)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {formatMoney(item.lineTotalMinor, invoice.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-col items-end gap-1 border-t border-slate-200 bg-slate-50 px-5 py-4 text-sm">
                <p className="text-slate-600">
                  Subtotal: {formatMoney(invoice.subtotalMinor, invoice.currency)}
                </p>
                <p className="text-base font-bold text-slate-900">
                  Total: {formatMoney(invoice.totalMinor, invoice.currency)}
                </p>
              </div>
            </div>

            {/* Vendor Payments Integration */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Vendor Payments Reconciliation
                  </h2>
                  <p className="text-xs text-slate-500">
                    Payments are settled offline and reconciled via Vendor Payments.
                  </p>
                </div>
                <Link
                  href="/vendor/payments"
                  className="inline-flex rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  Reconcile Vendor Payments →
                </Link>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs uppercase text-slate-500">Invoice Total</p>
                  <p className="mt-1 text-lg font-semibold text-slate-900">
                    {formatMoney(invoice.totalMinor, invoice.currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs uppercase text-slate-500">Amount Received (Confirmed)</p>
                  <p className="mt-1 text-lg font-semibold text-emerald-700">
                    {formatMoney(invoice.amountPaidMinor, invoice.currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs uppercase text-slate-500">Outstanding Balance</p>
                  <p className="mt-1 text-lg font-semibold text-slate-900">
                    {formatMoney(invoice.balanceDueMinor, invoice.currency)}
                  </p>
                </div>
              </div>

              {(() => {
                const activeInvoices = (invoice.order?.invoices || []).filter(
                  (i: any) => i.status !== "CANCELLED",
                );
                const allowUnlinked = activeInvoices.length <= 1;
                const invoicePayments = (invoice.order?.payments || []).filter(
                  (p: any) => {
                    if (p.invoiceId) return p.invoiceId === invoice.id;
                    return allowUnlinked;
                  },
                );

                if (invoicePayments.length === 0) {
                  return (
                    <p className="mt-4 text-sm text-slate-500">
                      No offline payment records have been recorded for this invoice yet.
                    </p>
                  );
                }

                return (
                  <div className="mt-4 space-y-2">
                    {invoicePayments.map((p: any) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">
                            {formatMoney(p.amountMinor, p.currency || invoice.currency)}
                          </span>
                          <span className="ml-2 text-xs text-slate-500">
                            {String(p.paymentMethod).replace(/_/g, " ")} •{" "}
                            {formatDate(p.paidAt)}
                            {p.externalReference ? ` • Ref: ${p.externalReference}` : ""}
                          </span>
                        </div>
                        <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                          {p.status}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </>
        ) : null}
      </div>
    </VendorPortalGuard>
  );
}
