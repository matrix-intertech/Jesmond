"use client";

import { useCallback, useEffect, useState } from "react";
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
      const [rfqRes, quotRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/vendor/rfqs`, { headers }),
        fetch(`${apiBase}/api/v1/vendor/quotations`, { headers }),
      ]);
      if (!rfqRes.ok) throw new Error("Failed to load RFQ invitations");
      const rfqData = await rfqRes.json();
      setRfqs(Array.isArray(rfqData.items) ? rfqData.items : Array.isArray(rfqData) ? rfqData : []);
      if (quotRes.ok) {
        const quotData = await quotRes.json();
        setQuotations(Array.isArray(quotData.items) ? quotData.items : Array.isArray(quotData) ? quotData : []);
      }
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

  const handleQuotationAction = async (
    quotationId: string,
    action: "submit" | "withdraw",
  ) => {
    setBusy(true);
    setError("");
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
      setNotice(`Quotation ${action}ted.`);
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
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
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
                      {inv.status === "INVITED" ? (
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

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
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
                          Quote #{q.quotationNumber || q.id.slice(0, 8)}
                        </span>
                        <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                          {q.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Total: {q.currency}{" "}
                        {((q.totalMinor || 0) / 100).toFixed(2)}
                      </p>
                      <div className="flex gap-2">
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
                        {q.status === "SUBMITTED" ? (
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
