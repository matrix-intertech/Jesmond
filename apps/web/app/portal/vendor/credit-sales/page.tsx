"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

type CreditSaleStatus = "SUBMITTED" | "PARTIALLY_PAID" | "PAID" | "OVERDUE";

interface CreditSaleRow {
  id: string;
  invoiceNumber: string;
  orderId: string;
  effectiveStatus: CreditSaleStatus;
  paymentStatus?: "UNPAID" | "PARTIALLY_PAID" | "PAID" | "OVERDUE";
  isCreditInvoice?: boolean;
  isOverdue: boolean;
  currency: string;
  totalMinor: number;
  amountPaidMinor: number;
  pendingVerificationMinor: number;
  disputedMinor: number;
  balanceDueMinor: number;
  invoiceDate: string;
  dueDate: string;
  buyerOrganization?: { id: string; name: string };
  order?: { id: string; orderNumber: string; status: string; isCreditOrder?: boolean };
}

interface CreditSalesSummary {
  totalCreditSalesMinor: number;
  totalOutstandingMinor: number;
  partiallyPaidCount: number;
  partiallyPaidBalanceMinor: number;
  overdueAmountMinor: number;
  overdueCount: number;
  fullyPaidCount: number;
  fullyPaidAmountMinor: number;
}

const STATUS_BADGE: Record<CreditSaleStatus, string> = {
  SUBMITTED: "bg-blue-100 text-blue-800 border-blue-200",
  PARTIALLY_PAID: "bg-amber-100 text-amber-800 border-amber-200",
  PAID: "bg-emerald-100 text-emerald-800 border-emerald-200",
  OVERDUE: "bg-red-100 text-red-800 border-red-200",
};

function formatMoney(minor: number, currency = "AUD") {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

function formatDate(val: string) {
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? val : d.toLocaleDateString();
}

export default function VendorCreditSalesPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [items, setItems] = useState<CreditSaleRow[]>([]);
  const [currency, setCurrency] = useState("AUD");
  const [summary, setSummary] = useState<CreditSalesSummary>({
    totalCreditSalesMinor: 0,
    totalOutstandingMinor: 0,
    partiallyPaidCount: 0,
    partiallyPaidBalanceMinor: 0,
    overdueAmountMinor: 0,
    overdueCount: 0,
    fullyPaidCount: 0,
    fullyPaidAmountMinor: 0,
  });

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dueFrom, setDueFrom] = useState("");
  const [dueTo, setDueTo] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  const loadCreditSales = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      if (dueFrom) params.set("dueFrom", dueFrom);
      if (dueTo) params.set("dueTo", dueTo);
      if (overdueOnly) params.set("overdueOnly", "true");

      const res = await fetch(
        `${apiBase}/api/v1/vendor/invoices/credit-sales${params.toString() ? `?${params.toString()}` : ""}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
          cache: "no-store",
        },
      );
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load credit sales");
      }
      const json = await res.json();
      setItems(Array.isArray(json?.items) ? json.items : []);
      if (json?.currency) setCurrency(json.currency);
      if (json?.summary) setSummary(json.summary);
    } catch (err: any) {
      setError(err?.message || "Unable to load credit sales");
    } finally {
      setLoading(false);
    }
  }, [apiBase, dueFrom, dueTo, overdueOnly, search, statusFilter]);

  useEffect(() => {
    void loadCreditSales();
  }, [loadCreditSales]);

  const handleDownloadPdf = async (row: CreditSaleRow) => {
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/invoices/${row.id}/pdf`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to download invoice PDF");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${row.invoiceNumber}.pdf`;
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
      <div className="space-y-6" data-testid="vendor-credit-sales-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Credit Sales"
            description="Track outstanding buyer balances, partial payments, and overdue procurement invoices."
          />
          <div
            data-tutorial="vendor-credit-sales-actions"
            className="flex flex-wrap items-center gap-2"
          >
            <Link
              href="/vendor/invoices"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Invoice History
            </Link>
            <Link
              href="/vendor/payments"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Reconcile Vendor Payments
            </Link>
          </div>
        </div>

        {error ? (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadCreditSales}
              className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : null}

        {/* Summary Cards */}
        <div
          data-tutorial="vendor-credit-sales-summary"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium uppercase text-slate-500">
              Total Credit Sales
            </p>
            <p className="mt-1.5 text-xl font-semibold text-slate-900">
              {formatMoney(summary.totalCreditSalesMinor, currency)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium uppercase text-slate-500">
              Total Outstanding
            </p>
            <p className="mt-1.5 text-xl font-semibold text-amber-700">
              {formatMoney(summary.totalOutstandingMinor, currency)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium uppercase text-slate-500">
              Partially Paid
            </p>
            <p className="mt-1.5 text-xl font-semibold text-amber-700">
              {summary.partiallyPaidCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {formatMoney(summary.partiallyPaidBalanceMinor, currency)} due
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium uppercase text-slate-500">
              Overdue Amount
            </p>
            <p className="mt-1.5 text-xl font-semibold text-red-700">
              {formatMoney(summary.overdueAmountMinor, currency)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {summary.overdueCount} overdue invoice(s)
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium uppercase text-slate-500">
              Fully Paid
            </p>
            <p className="mt-1.5 text-xl font-semibold text-emerald-700">
              {summary.fullyPaidCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {formatMoney(summary.fullyPaidAmountMinor, currency)} settled
            </p>
          </div>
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
            <option value="ALL">All Payment Statuses</option>
            <option value="SUBMITTED">Submitted (Unpaid)</option>
            <option value="PARTIALLY_PAID">Partially Paid</option>
            <option value="OVERDUE">Overdue</option>
            <option value="PAID">Paid</option>
          </select>
          <input
            type="date"
            value={dueFrom}
            onChange={(e) => setDueFrom(e.target.value)}
            aria-label="Due date from"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="date"
            value={dueTo}
            onChange={(e) => setDueTo(e.target.value)}
            aria-label="Due date to"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
            />
            Overdue only
          </label>
        </div>

        {/* Credit Sales Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Loading credit sales...
            </div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No issued credit sales invoices match your filters.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Invoice Number</th>
                  <th className="px-4 py-3">Buyer / Organization</th>
                  <th className="px-4 py-3">Procurement Order</th>
                  <th className="px-4 py-3">Invoice Date</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Invoice Amount</th>
                  <th className="px-4 py-3">Amount Received</th>
                  <th className="px-4 py-3">Outstanding Balance</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3">Credit Status</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <Link
                        href={`/vendor/invoices/${row.id}`}
                        className="text-indigo-700 hover:underline"
                      >
                        {row.invoiceNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {row.buyerOrganization?.name || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {row.order?.orderNumber || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {formatDate(row.invoiceDate)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {formatDate(row.dueDate)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {formatMoney(row.totalMinor, row.currency)}
                    </td>
                    <td className="px-4 py-3 text-emerald-700">
                      {formatMoney(row.amountPaidMinor, row.currency)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {formatMoney(row.balanceDueMinor, row.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_BADGE[row.effectiveStatus] ||
                          STATUS_BADGE.SUBMITTED
                        }`}
                      >
                        {row.effectiveStatus.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          row.balanceDueMinor > 0
                            ? "border-purple-200 bg-purple-50 text-purple-700"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {row.balanceDueMinor > 0 ? "Credit Order" : "Settled"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/vendor/invoices/${row.id}`}
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          View
                        </Link>
                        <button
                          type="button"
                          onClick={() => void handleDownloadPdf(row)}
                          className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          PDF
                        </button>
                        {row.balanceDueMinor > 0 && (
                          <Link
                            href="/vendor/payments"
                            className="rounded bg-indigo-600 px-2 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            Reconcile
                          </Link>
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
