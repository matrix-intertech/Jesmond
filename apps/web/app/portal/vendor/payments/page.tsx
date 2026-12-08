"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorPaymentsPage() {
  const apiBase = getApiUrl();
  const [payments, setPayments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadPayments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/payments`, {
        headers: buildAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load vendor payment records");
      const data = await res.json();
      setPayments(Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []);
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
    } catch (err: any) {
      setError(err?.message || "Payment action failed");
    } finally {
      setBusy(false);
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
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm text-sm"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {p.currency} {((p.amountMinor || 0) / 100).toFixed(2)} ·{" "}
                    {p.paymentMethod}
                  </p>
                  <p className="text-xs text-slate-500">
                    Order #{p.order?.orderNumber || p.orderId} · Ref:{" "}
                    {p.externalReference || p.referenceNumber || "—"} · Status: {p.status}
                  </p>
                  {p.disputeReason ? (
                    <p className="mt-1 text-xs text-red-600">
                      Dispute reason: {p.disputeReason}
                    </p>
                  ) : null}
                </div>
                {p.status === "PENDING_VERIFICATION" ? (
                  <div className="flex gap-2">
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
    </VendorPortalGuard>
  );
}
