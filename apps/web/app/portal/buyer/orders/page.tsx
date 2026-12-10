"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ClipboardList,
  Package,
  RefreshCw,
  X,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

interface BuyerOrderItem {
  id: string;
  offeringId: string;
  offeringName: string;
  sku: string | null;
  unitOfMeasure: string;
  quantity: number;
  unitPriceMinor: number;
  currency: string;
  lineTotalMinor: number;
}

interface BuyerOrderRecord {
  id: string;
  orderNumber: string;
  status: string;
  subtotalMinor: number;
  totalMinor: number;
  currency: string;
  buyerNotes: string | null;
  vendorNotes: string | null;
  createdAt: string;
  vendorAccount?: {
    id: string;
    organization?: { id: string; name: string };
  };
  profile?: { id: string; name: string; slug: string };
  location?: { id: string; name: string } | null;
  items: BuyerOrderItem[];
  statusHistory?: Array<{
    id: string;
    toStatus: string;
    reason?: string | null;
    createdAt: string;
  }>;
}

function formatMoney(minor: number, currency = "AUD") {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

const STATUS_BADGE: Record<string, string> = {
  SUBMITTED: "bg-amber-50 text-amber-800 border-amber-200",
  ACCEPTED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  IN_FULFILMENT: "bg-blue-50 text-blue-700 border-blue-200",
  COMPLETED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REJECTED: "bg-red-50 text-red-700 border-red-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-200",
};

export default function BuyerOrdersPage() {
  const [orders, setOrders] = useState<BuyerOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<BuyerOrderRecord | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: "1", limit: "25" });
      if (statusFilter) params.set("status", statusFilter);

      const res = await fetch(
        `${getApiUrl()}/api/v1/buyer/vendor/orders?${params.toString()}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || "Failed to load procurement orders.");
      }
      const data = await res.json();
      setOrders(Array.isArray(data?.items) ? data.items : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load procurement orders.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const openOrderDetail = async (order: BuyerOrderRecord) => {
    setSelectedOrder(order);
    setLoadingDetail(true);
    try {
      const res = await fetch(
        `${getApiUrl()}/api/v1/buyer/vendor/orders/${order.id}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (res.ok) {
        const detail = await res.json();
        setSelectedOrder(detail);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  return (
    <div className="space-y-6 p-4 sm:p-6" data-testid="buyer-orders-page">
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href="/portal/buyer/discover"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Vendors Directory
            </Link>
            <h1 className="mt-2 font-outfit text-2xl font-bold text-text-primary">
              Vendor Procurement Orders
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Track wholesale orders placed with approved Jesmond suppliers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter orders by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-xs font-semibold text-text-primary focus:border-primary focus:outline-none"
            >
              <option value="">All Statuses</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="IN_FULFILMENT">In Fulfilment</option>
              <option value="COMPLETED">Completed</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <button
              type="button"
              onClick={loadOrders}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-white px-3 py-2 text-xs font-semibold text-text-primary hover:bg-surface-muted"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700"
          data-testid="buyer-orders-error"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={loadOrders}
            className="mt-3 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold hover:bg-red-50"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3" data-testid="buyer-orders-loading">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : !error && orders.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed border-border-subtle bg-white p-12 text-center"
          data-testid="buyer-orders-empty"
        >
          <ClipboardList className="mx-auto h-10 w-10 text-text-secondary/60" />
          <h2 className="mt-3 text-base font-bold text-text-primary">
            No procurement orders yet
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Browse approved suppliers to place your first wholesale order.
          </p>
          <Link
            href="/portal/buyer/discover"
            className="mt-4 inline-flex items-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary/90"
          >
            Browse Vendors
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const supplierName =
              order.profile?.name ||
              order.vendorAccount?.organization?.name ||
              "Supplier";
            const badgeCls =
              STATUS_BADGE[order.status] ||
              "bg-slate-100 text-slate-700 border-slate-200";
            return (
              <div
                key={order.id}
                data-testid={`buyer-order-row-${order.id}`}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-border-subtle bg-white p-5 shadow-sm sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-text-primary">
                      {order.orderNumber}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeCls}`}
                    >
                      {order.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-text-primary">
                    {supplierName}
                  </p>
                  <p className="text-xs text-text-secondary">
                    {new Date(order.createdAt).toLocaleDateString()} •{" "}
                    {order.items?.length || 0}{" "}
                    {order.items?.length === 1 ? "item" : "items"}
                    {order.items?.[0]
                      ? ` (${order.items[0].offeringName} × ${order.items[0].quantity})`
                      : ""}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <div className="text-right">
                    <p className="text-xs text-text-secondary">Total</p>
                    <p className="text-base font-bold text-text-primary">
                      {formatMoney(order.totalMinor, order.currency)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openOrderDetail(order)}
                    className="rounded-xl border border-border-subtle px-3.5 py-2 text-xs font-semibold text-primary hover:bg-surface-muted"
                  >
                    View Details
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          data-testid="buyer-order-detail-modal"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-mono text-lg font-bold text-text-primary">
                  {selectedOrder.orderNumber}
                </h2>
                <p className="text-xs text-text-secondary">
                  {selectedOrder.profile?.name ||
                    selectedOrder.vendorAccount?.organization?.name ||
                    "Supplier"}
                  {selectedOrder.location?.name
                    ? ` • ${selectedOrder.location.name}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Close order details"
                className="rounded-lg p-1 text-text-secondary hover:bg-surface-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingDetail && (
              <p className="mt-2 text-xs text-text-secondary">
                Loading full order details...
              </p>
            )}

            <div className="mt-4 divide-y divide-border-subtle rounded-xl border border-border-subtle">
              {(selectedOrder.items || []).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Package className="h-4 w-4 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-text-primary">
                        {item.offeringName}
                      </p>
                      <p className="text-text-secondary">
                        {item.quantity} {item.unitOfMeasure} ×{" "}
                        {formatMoney(item.unitPriceMinor, item.currency)}
                      </p>
                    </div>
                  </div>
                  <span className="font-bold text-text-primary">
                    {formatMoney(item.lineTotalMinor, item.currency)}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl bg-surface-muted px-4 py-3 text-sm">
              <span className="font-semibold text-text-secondary">Order Total</span>
              <span className="font-bold text-text-primary">
                {formatMoney(selectedOrder.totalMinor, selectedOrder.currency)}
              </span>
            </div>

            {selectedOrder.buyerNotes && (
              <div className="mt-3 rounded-xl border border-border-subtle p-3 text-xs">
                <span className="font-semibold text-text-secondary">Buyer Notes: </span>
                <span className="text-text-primary">{selectedOrder.buyerNotes}</span>
              </div>
            )}
            {selectedOrder.vendorNotes && (
              <div className="mt-2 rounded-xl border border-border-subtle p-3 text-xs">
                <span className="font-semibold text-text-secondary">Vendor Notes: </span>
                <span className="text-text-primary">{selectedOrder.vendorNotes}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
