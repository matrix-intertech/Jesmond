"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorRfqsPage() {
  const apiBase = getApiUrl();
  const [rfqs, setRfqs] = useState<any[]>([]);
  const [quotations, setQuotations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = buildAuthHeaders();
      const fetchAll = async (path: string, label: string) => {
        let page = 1;
        let pages = 1;
        const all: any[] = [];
        do {
          const response = await fetch(`${apiBase}/api/v1/vendor/${path}?limit=100&page=${page}`, { headers });
          if (!response.ok) throw new Error(`Failed to load ${label}`);
          const data = await response.json();
          all.push(...(Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []));
          pages = data.pagination?.totalPages || 1;
          page++;
        } while (page <= pages);
        return all;
      };
      const [invitations, quotes] = await Promise.all([
        fetchAll("rfqs", "RFQ invitations"),
        fetchAll("quotations", "quotations"),
      ]);
      setRfqs(invitations);
      setQuotations(quotes);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load RFQs & quotations");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInvitation = async (
    recipientId: string,
    action: "accept" | "decline",
  ) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/rfqs/invitations/${recipientId}/${action}`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body:
            action === "decline"
              ? JSON.stringify({ reason: "Declined by vendor" })
              : JSON.stringify({}),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || `Failed to ${action} RFQ`);
      setNotice(`RFQ invitation ${action}ed.`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "RFQ action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleQuotationPdf = async (
    quotationId: string,
    quoteNumber: string,
    disposition: "inline" | "attachment",
  ) => {
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/quotations/${quotationId}/pdf?disposition=${disposition}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || "Failed to generate quotation PDF");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (disposition === "inline") {
        window.open(url, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = `${quoteNumber || "quotation"}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to open quotation PDF");
    }
  };

  const handleQuotationAction = async (
    quotationId: string,
    action: "submit" | "withdraw",
  ) => {
    if (action === "withdraw" && !window.confirm("Withdraw this quotation? The buyer will no longer be able to accept it.")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/quotations/${quotationId}/${action}`,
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
      if (!res.ok) throw new Error(json.message || `Quotation ${action} failed`);
      setNotice(action === "withdraw" ? "Quotation withdrawn." : "Quotation submitted.");
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Quotation action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <PageHeader
          title="Vendor RFQs & Quotations"
          description="Respond to buyer RFQ invitations and manage submitted quotations."
        />

        {error ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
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
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div
              data-tutorial="vendor-rfqs-invitations"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Received RFQ Invitations ({rfqs.length})
              </h2>
              {rfqs.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No RFQ invitations received yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {rfqs.map((inv) => (
                    <div
                      key={inv.id}
                      className="rounded-lg border border-slate-200 p-4 space-y-2 text-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {inv.rfq?.title || inv.rfqId}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {inv.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        RFQ #{inv.rfq?.rfqNumber || "—"} · Expires:{" "}
                        {inv.rfq?.expiresAt
                          ? new Date(inv.rfq.expiresAt).toLocaleDateString()
                          : "None"}
                      </p>
                      <Link className="inline-block text-indigo-700 underline" href={`/vendor/rfqs/${inv.rfqId}?recipientId=${encodeURIComponent(inv.id)}`}>View RFQ{inv.status === "ACCEPTED_TO_QUOTE" ? " and prepare quotation" : ""}</Link>
                      {["INVITED", "VIEWED"].includes(inv.status) ? (
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleInvitation(inv.id, "accept")}
                            className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                          >
                            Accept to Quote
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleInvitation(inv.id, "decline")}
                            className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Decline
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div
              data-tutorial="vendor-rfqs-quotations"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Your Quotations ({quotations.length})
              </h2>
              {quotations.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No quotations created yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {quotations.map((q) => (
                    <div
                      key={q.id}
                      className="rounded-lg border border-slate-200 p-4 space-y-2 text-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          Quote #{q.quoteNumber || q.id.slice(0, 8)}
                        </span>
                        <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                          {q.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Total: {q.currency}{" "}
                        {q.currency === "AUD" ? ((q.totalMinor || 0) / 100).toFixed(2) : `${q.totalMinor || 0} minor units (unsupported currency)`}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuotationPdf(
                              q.id,
                              q.quoteNumber || q.id.slice(0, 8),
                              "inline",
                            )
                          }
                          className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          View PDF
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuotationPdf(
                              q.id,
                              q.quoteNumber || q.id.slice(0, 8),
                              "attachment",
                            )
                          }
                          className="rounded border border-indigo-300 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          Download PDF
                        </button>
                        {q.status === "DRAFT" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQuotationAction(q.id, "submit")}
                            className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                          >
                            Submit Quote
                          </button>
                        ) : null}
                        {["DRAFT", "SUBMITTED", "VIEWED"].includes(q.status) ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleQuotationAction(q.id, "withdraw")
                            }
                            className="rounded border border-amber-500 px-3 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
                          >
                            Withdraw
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </VendorPortalGuard>
  );
}
