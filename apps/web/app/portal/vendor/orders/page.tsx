"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorOrdersPage() {
  const apiBase = getApiUrl();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/orders`, {
        headers: buildAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load procurement orders");
      const data = await res.json();
      setOrders(Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load orders");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const transitionOrder = async (
    orderId: string,
    action: "accept" | "reject" | "prepare" | "dispatch" | "complete",
  ) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body =
        action === "reject"
          ? JSON.stringify({ reason: "Rejected by vendor via dashboard" })
          : JSON.stringify({});
      const res = await fetch(
        `${apiBase}/api/v1/vendor/orders/${orderId}/${action}`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body,
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || `Order ${action} failed`);
      setNotice(`Order updated (${action}).`);
      await loadOrders();
    } catch (err: any) {
      setError(err?.message || "Order action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Procurement Orders"
          description="Review incoming B2B orders, manage stock reservations, and update fulfilment statuses."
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
        ) : orders.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No procurement orders received yet.
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => (
              <div
                key={order.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-slate-900">
                      Order #{order.orderNumber}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Buyer: {order.buyerOrganization?.name || order.buyerOrganizationId} ·{" "}
                      {order.currency}{" "}
                      {((order.totalMinor || 0) / 100).toFixed(2)}
                    </p>
                  </div>
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                    {order.status}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {order.status === "PENDING_ACCEPTANCE" ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => transitionOrder(order.id, "accept")}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                      >
                        Accept Order
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => transitionOrder(order.id, "reject")}
                        className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Reject
                      </button>
                    </>
                  ) : null}
                  {order.status === "ACCEPTED" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => transitionOrder(order.id, "prepare")}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      Mark Preparing
                    </button>
                  ) : null}
                  {order.status === "PREPARING" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => transitionOrder(order.id, "dispatch")}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      Mark Dispatched
                    </button>
                  ) : null}
                  {order.status === "DISPATCHED" ||
                  order.status === "READY_FOR_PICKUP" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => transitionOrder(order.id, "complete")}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      Mark Completed
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </VendorPortalGuard>
  );
}
