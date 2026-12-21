"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  Clock,
  Maximize2,
  Minimize2,
  RefreshCw,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { buildApiEndpointUrl } from "@/utils/api";
import {
  buildAuthHeaders,
  getCurrentUser,
  getHostAwareDashboardRouteForUser,
} from "@/utils/auth";
import { canUseBusinessCapability } from "@/utils/capabilities";

interface KdsOrderItem {
  id: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

interface KdsOrder {
  id: string;
  orderNumber: string;
  status: "PENDING" | "ACCEPTED" | "PREPARING" | "READY" | "COMPLETED" | "CANCELLED" | string;
  fulfillmentType: string;
  deliveryAddress?: { street?: string; suburb?: string; notes?: string } | null;
  total: number;
  createdAt: string;
  updatedAt?: string;
  branch?: { name: string } | null;
  user?: { firstName?: string; lastName?: string; phone?: string } | null;
  items: KdsOrderItem[];
}

const POLL_INTERVAL_MS = 8000;
const DELAY_WARNING_SECONDS = 15 * 60;
const SOUND_PREF_KEY = "jesmond_kds_sound_enabled";

function formatElapsed(createdAtIso: string, nowMs: number): {
  label: string;
  seconds: number;
} {
  const createdMs = new Date(createdAtIso).getTime();
  const diffSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return { label: `${hrs}h ${mins}m`, seconds: diffSec };
  }
  return {
    label: `${mins}m ${String(secs).padStart(2, "0")}s`,
    seconds: diffSec,
  };
}

function playNewOrderChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
    setTimeout(() => {
      void ctx.close().catch((): void => undefined);
    }, 500);
  } catch {
    // Ignore autoplay/WebAudio restrictions
  }
}

export default function KitchenDisplayPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [orders, setOrders] = useState<KdsOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showArchive, setShowArchive] = useState(false);

  const inFlightRef = useRef(false);
  const initialLoadDoneRef = useRef(false);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(SOUND_PREF_KEY);
    if (saved === "true") {
      setSoundEnabled(true);
    }
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
    };
  }, []);

  useEffect(() => {
    const user = getCurrentUser();
    if (!user) {
      router.replace("/login");
      return;
    }
    if (
      user.role !== "ORG_STAFF" ||
      (user.businessCategory || "").toUpperCase() !== "FOOD" ||
      !canUseBusinessCapability(user.businessCategory as any, "ORDERS")
    ) {
      router.replace(getHostAwareDashboardRouteForUser(user));
      return;
    }
    setAuthorized(true);
  }, [router]);

  const fetchOrders = useCallback(async (isInitial = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }

    try {
      const url = buildApiEndpointUrl("/api/v1/food/business/orders", {
        limit: 100,
      });
      const res = await fetch(url, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.message || `Unable to load kitchen orders (${res.status})`,
        );
      }

      const incoming: KdsOrder[] = Array.isArray(json.data) ? json.data : [];
      if (initialLoadDoneRef.current) {
        const hasNewActiveOrder = incoming.some(
          (o) =>
            (o.status === "PENDING" || o.status === "ACCEPTED") &&
            !seenOrderIdsRef.current.has(o.id),
        );
        if (hasNewActiveOrder && soundEnabledRef.current) {
          playNewOrderChime();
        }
      }
      for (const o of incoming) {
        seenOrderIdsRef.current.add(o.id);
      }
      initialLoadDoneRef.current = true;
      setOrders(incoming);
      setLastUpdatedAt(new Date());
      setError("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load kitchen orders.",
      );
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!authorized) return;
    void fetchOrders(true);

    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchOrders(false);
      }
    }, POLL_INTERVAL_MS);

    const tickTimer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => {
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
    };
  }, [authorized, fetchOrders]);

  const handleStatusTransition = async (
    orderId: string,
    nextStatus: "ACCEPTED" | "PREPARING" | "READY" | "COMPLETED" | "CANCELLED",
  ) => {
    if (updatingOrderId) return;
    if (
      nextStatus === "CANCELLED" &&
      !window.confirm("Cancel this kitchen order?")
    ) {
      return;
    }

    setUpdatingOrderId(orderId);
    setError("");
    setNotice("");
    try {
      const url = buildApiEndpointUrl(
        `/api/v1/food/business/orders/${orderId}/status`,
      );
      const res = await fetch(url, {
        method: "PATCH",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) {
          await fetchOrders(false);
        }
        throw new Error(
          json.message || `Failed to update order (${res.status})`,
        );
      }

      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, ...json } : o)),
      );
      setNotice(`Order ${json.orderNumber || ""} moved to ${nextStatus}.`);
      setLastUpdatedAt(new Date());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update order status.",
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SOUND_PREF_KEY, String(next));
    }
    if (next) {
      playNewOrderChime();
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in restricted browsers
    }
  };

  const { newOrders, preparingOrders, readyOrders, archivedOrders } =
    useMemo(() => {
      const byOldest = [...orders].sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      return {
        newOrders: byOldest.filter(
          (o) => o.status === "PENDING" || o.status === "ACCEPTED",
        ),
        preparingOrders: byOldest.filter((o) => o.status === "PREPARING"),
        readyOrders: byOldest.filter((o) => o.status === "READY"),
        archivedOrders: [...orders]
          .filter((o) => o.status === "COMPLETED" || o.status === "CANCELLED")
          .sort(
            (a, b) =>
              new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          ),
      };
    }, [orders]);

  const renderOrderCard = (order: KdsOrder) => {
    const elapsed = formatElapsed(order.createdAt, nowMs);
    const isActivePrep =
      order.status === "PENDING" ||
      order.status === "ACCEPTED" ||
      order.status === "PREPARING";
    const isDelayed = isActivePrep && elapsed.seconds >= DELAY_WARNING_SECONDS;
    const isBusy = updatingOrderId === order.id;

    return (
      <article
        key={order.id}
        data-testid={`kds-card-${order.orderNumber}`}
        className={`rounded-xl border p-4 shadow-sm transition-colors ${
          isDelayed
            ? "border-red-500/70 bg-red-950/30"
            : "border-purple-500/30 bg-gradient-to-br from-slate-900 via-[#171333] to-slate-950"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-base font-bold text-slate-100">
                {order.orderNumber}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                  order.status === "PENDING"
                    ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                    : order.status === "ACCEPTED"
                      ? "border-sky-400/50 bg-sky-500/15 text-sky-300"
                      : order.status === "PREPARING"
                        ? "border-purple-400/50 bg-purple-500/20 text-purple-200"
                        : "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                }`}
              >
                {order.status}
              </span>
              {isDelayed && (
                <span className="inline-flex items-center gap-1 rounded-full border border-red-400/60 bg-red-500/20 px-2 py-0.5 text-[11px] font-bold text-red-200">
                  <AlertTriangle className="h-3 w-3" />
                  DELAYED
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {order.branch?.name || "Branch"} • {order.fulfillmentType}
              {order.user?.firstName
                ? ` • ${order.user.firstName} ${order.user.lastName || ""}`
                : ""}
            </p>
          </div>

          <div className="text-right text-xs">
            <div
              className={`inline-flex items-center gap-1 font-mono font-semibold ${
                isDelayed ? "text-red-300" : "text-amber-300"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>{elapsed.label}</span>
            </div>
            <div className="mt-0.5 text-slate-400">
              {new Date(order.createdAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          </div>
        </div>

        <ul className="my-3 space-y-2">
          {order.items.map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-2 rounded-lg bg-slate-900/75 px-3 py-2 text-sm"
            >
              <span className="font-semibold text-slate-100">
                <span className="mr-2 inline-block rounded bg-purple-500/25 px-1.5 py-0.5 font-mono text-xs text-purple-200">
                  {item.quantity}x
                </span>
                {item.itemName}
              </span>
            </li>
          ))}
        </ul>

        {order.deliveryAddress?.notes && (
          <p className="mb-3 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Note: {order.deliveryAddress.notes}
          </p>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          {order.status === "PENDING" && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleStatusTransition(order.id, "ACCEPTED")}
              className="min-h-[44px] flex-1 rounded-lg bg-amber-500 px-3 py-2 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {isBusy ? "Updating..." : "Accept Order"}
            </button>
          )}
          {order.status === "ACCEPTED" && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleStatusTransition(order.id, "PREPARING")}
              className="min-h-[44px] flex-1 rounded-lg bg-purple-600 px-3 py-2 text-sm font-bold text-white transition hover:bg-purple-500 disabled:opacity-50"
            >
              {isBusy ? "Updating..." : "Start Preparing"}
            </button>
          )}
          {order.status === "PREPARING" && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleStatusTransition(order.id, "READY")}
              className="min-h-[44px] flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
            >
              {isBusy ? "Updating..." : "Mark Ready"}
            </button>
          )}
          {order.status === "READY" && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleStatusTransition(order.id, "COMPLETED")}
              className="min-h-[44px] flex-1 rounded-lg bg-slate-100 px-3 py-2 text-sm font-bold text-slate-950 transition hover:bg-white disabled:opacity-50"
            >
              {isBusy ? "Updating..." : "Complete / Bump"}
            </button>
          )}
          {isActivePrep && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleStatusTransition(order.id, "CANCELLED")}
              className="min-h-[44px] rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-900/50 disabled:opacity-50"
            >
              Cancel
            </button>
          )}
        </div>
      </article>
    );
  };

  if (!authorized) {
    return (
      <main className="p-6 text-sm text-slate-300">
        Checking kitchen authorization...
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 p-4 text-slate-100 sm:p-6">
      <header className="mb-6 flex flex-col gap-4 border-b border-purple-500/25 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <Link
            href="/portal/business/orders"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-purple-300 transition-colors hover:text-amber-300"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Food Orders</span>
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-purple-400/30 bg-purple-500/15 text-amber-300">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-100">
                Kitchen Display System
              </h1>
              <p className="text-xs text-slate-400 sm:text-sm">
                Auto-syncs every 8s •{" "}
                {lastUpdatedAt
                  ? `Last updated ${lastUpdatedAt.toLocaleTimeString()}`
                  : "Connecting..."}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void fetchOrders(false)}
            disabled={refreshing}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-purple-500/30 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:border-purple-400/60 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={soundEnabled}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-medium transition ${
              soundEnabled
                ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                : "border-slate-700 bg-slate-900 text-slate-300"
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
            <span>Sound: {soundEnabled ? "ON" : "OFF"}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-purple-500/30 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:border-purple-400/60"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
            <span>{isFullscreen ? "Exit Fullscreen" : "Fullscreen"}</span>
          </button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/40 p-4 text-sm text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((col) => (
            <div
              key={col}
              className="h-64 animate-pulse rounded-xl border border-purple-500/20 bg-slate-900/60"
            />
          ))}
        </div>
      ) : (
        <div
          data-tutorial="food-kds-board"
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
        >
          <section className="space-y-3 rounded-xl border border-amber-500/25 bg-slate-900/50 p-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h2 className="text-base font-bold text-amber-300">
                New ({newOrders.length})
              </h2>
              <span className="text-xs text-slate-400">
                Pending &amp; Accepted
              </span>
            </div>
            {newOrders.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No new kitchen orders.
              </p>
            ) : (
              newOrders.map(renderOrderCard)
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-purple-500/25 bg-slate-900/50 p-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h2 className="text-base font-bold text-purple-300">
                Preparing ({preparingOrders.length})
              </h2>
              <span className="text-xs text-slate-400">In Kitchen</span>
            </div>
            {preparingOrders.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No orders currently preparing.
              </p>
            ) : (
              preparingOrders.map(renderOrderCard)
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-emerald-500/25 bg-slate-900/50 p-4 md:col-span-2 xl:col-span-1">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h2 className="text-base font-bold text-emerald-300">
                Ready ({readyOrders.length})
              </h2>
              <span className="text-xs text-slate-400">
                Ready for Pickup / Dispatch
              </span>
            </div>
            {readyOrders.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No orders waiting for pickup.
              </p>
            ) : (
              readyOrders.map(renderOrderCard)
            )}
          </section>
        </div>
      )}

      <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <button
          type="button"
          onClick={() => setShowArchive((v) => !v)}
          className="flex w-full items-center justify-between text-left text-sm font-semibold text-slate-300"
        >
          <span>
            Completed &amp; Cancelled Orders ({archivedOrders.length})
          </span>
          <span className="text-xs text-purple-300">
            {showArchive ? "Hide" : "Show"}
          </span>
        </button>

        {showArchive && (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {archivedOrders.length === 0 ? (
              <p className="text-xs text-slate-500">
                No completed or cancelled orders yet.
              </p>
            ) : (
              archivedOrders.slice(0, 12).map((o) => (
                <div
                  key={o.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-200">
                      {o.orderNumber}
                    </span>
                    <span className="ml-2 text-slate-400">
                      {o.branch?.name || ""}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold ${
                      o.status === "COMPLETED"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-red-500/15 text-red-300"
                    }`}
                  >
                    {o.status === "CANCELLED" && (
                      <XCircle className="h-3 w-3" />
                    )}
                    {o.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </main>
  );
}
