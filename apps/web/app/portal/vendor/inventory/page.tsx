"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, isBusinessHost } from "@/utils/auth";

type StockStatus = "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";

type AdjustmentReasonOption = {
  value:
    | "STOCK_RECEIVED"
    | "MANUAL_INCREASE"
    | "MANUAL_DECREASE"
    | "DAMAGED_STOCK"
    | "EXPIRED_STOCK"
    | "STOCK_CORRECTION";
  label: string;
  movementType: "IN" | "OUT" | "ADJUSTMENT";
  direction: "INCREASE" | "DECREASE" | "EITHER";
  sensitive: boolean;
};

const ADJUSTMENT_OPTIONS: AdjustmentReasonOption[] = [
  {
    value: "STOCK_RECEIVED",
    label: "Stock received",
    movementType: "IN",
    direction: "INCREASE",
    sensitive: false,
  },
  {
    value: "MANUAL_INCREASE",
    label: "Manual increase",
    movementType: "IN",
    direction: "INCREASE",
    sensitive: false,
  },
  {
    value: "MANUAL_DECREASE",
    label: "Manual decrease",
    movementType: "OUT",
    direction: "DECREASE",
    sensitive: true,
  },
  {
    value: "DAMAGED_STOCK",
    label: "Damaged stock",
    movementType: "OUT",
    direction: "DECREASE",
    sensitive: true,
  },
  {
    value: "EXPIRED_STOCK",
    label: "Expired stock",
    movementType: "OUT",
    direction: "DECREASE",
    sensitive: true,
  },
  {
    value: "STOCK_CORRECTION",
    label: "Stock correction",
    movementType: "ADJUSTMENT",
    direction: "EITHER",
    sensitive: true,
  },
];

function formatActor(actor: any): string {
  if (!actor) return "System";
  const name = [actor.firstName, actor.lastName].filter(Boolean).join(" ").trim();
  return name || actor.email || "User";
}

function statusBadge(status: StockStatus) {
  if (status === "OUT_OF_STOCK") {
    return (
      <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-200">
        Out of Stock
      </span>
    );
  }
  if (status === "LOW_STOCK") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
        Low Stock
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
      In Stock
    </span>
  );
}

function formatMoney(minor: number, currency = "AUD") {
  return `${currency} ${(minor / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function VendorInventoryPage() {
  const apiBase = getApiUrl();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<"stock" | "movements" | "alerts">(
    "stock",
  );
  const [profiles, setProfiles] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [dashboard, setDashboard] = useState<any>(null);
  const [movementsData, setMovementsData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Filters
  const [profileId, setProfileId] = useState(
    searchParams.get("profileId") || "",
  );
  const [locationId, setLocationId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [stockStatus, setStockStatus] = useState<"" | StockStatus>("");
  const [search, setSearch] = useState(searchParams.get("search") || "");
  const [page, setPage] = useState(1);

  // Movement history filters
  const [movType, setMovType] = useState("");
  const [movRefType, setMovRefType] = useState("");
  const [movSearch, setMovSearch] = useState("");
  const [movDateFrom, setMovDateFrom] = useState("");
  const [movDateTo, setMovDateTo] = useState("");
  const [movPage, setMovPage] = useState(1);

  // Adjustment modal state
  const [adjustItem, setAdjustItem] = useState<any>(null);
  const [adjustOption, setAdjustOption] = useState<
    AdjustmentReasonOption["value"]
  >("STOCK_RECEIVED");
  const [adjustQtyInput, setAdjustQtyInput] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustConfirmed, setAdjustConfirmed] = useState(false);

  // Threshold modal state
  const [thresholdItem, setThresholdItem] = useState<any>(null);
  const [thresholdInput, setThresholdInput] = useState("");

  // Initialize untracked offering modal
  const [initOffering, setInitOffering] = useState<any>(null);
  const [initLocationId, setInitLocationId] = useState("");
  const [initQty, setInitQty] = useState("0");
  const [initThreshold, setInitThreshold] = useState("");

  // Item movement drawer/modal
  const [historyItem, setHistoryItem] = useState<any>(null);
  const [itemMovements, setItemMovements] = useState<any[]>([]);
  const [itemHistoryLoading, setItemHistoryLoading] = useState(false);

  const availableLocations = useMemo(() => {
    if (profileId) {
      const p = profiles.find((prof) => prof.id === profileId);
      return Array.isArray(p?.locations) ? p.locations : [];
    }
    return profiles.flatMap((p) =>
      Array.isArray(p.locations)
        ? p.locations.map((l: any) => ({ ...l, profileName: p.name }))
        : [],
    );
  }, [profiles, profileId]);

  const loadContext = useCallback(async () => {
    try {
      const headers = buildAuthHeaders();
      const [profRes, catRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/vendor/profiles`, { headers }),
        fetch(`${apiBase}/api/v1/vendor/categories`, { headers }),
      ]);
      if (profRes.ok) {
        const profJson = await profRes.json();
        setProfiles(Array.isArray(profJson) ? profJson : profJson.items ?? []);
      }
      if (catRes.ok) {
        const catJson = await catRes.json();
        setCategories(Array.isArray(catJson) ? catJson : catJson.items ?? []);
      }
    } catch {
      // handled in dashboard load
    }
  }, [apiBase]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (profileId) qs.set("profileId", profileId);
      if (locationId) qs.set("locationId", locationId);
      if (categoryId) qs.set("categoryId", categoryId);
      if (stockStatus) qs.set("stockStatus", stockStatus);
      if (search.trim()) qs.set("search", search.trim());
      qs.set("page", String(page));
      qs.set("limit", "20");

      const res = await fetch(
        `${apiBase}/api/v1/vendor/inventory?${qs.toString()}`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to load vendor inventory");
      }
      setDashboard(json);
    } catch (err: any) {
      setError(err?.message || "Unable to load inventory");
    } finally {
      setLoading(false);
    }
  }, [apiBase, profileId, locationId, categoryId, stockStatus, search, page]);

  const loadMovements = useCallback(async () => {
    setMovementsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (profileId) qs.set("profileId", profileId);
      if (locationId) qs.set("locationId", locationId);
      if (movType) qs.set("type", movType);
      if (movRefType) qs.set("referenceType", movRefType);
      if (movSearch.trim()) qs.set("search", movSearch.trim());
      if (movDateFrom) qs.set("dateFrom", movDateFrom);
      if (movDateTo) qs.set("dateTo", movDateTo);
      qs.set("page", String(movPage));
      qs.set("limit", "20");

      const res = await fetch(
        `${apiBase}/api/v1/vendor/inventory/movements?${qs.toString()}`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to load movement history");
      }
      setMovementsData(json);
    } catch (err: any) {
      setError(err?.message || "Unable to load stock movement history");
    } finally {
      setMovementsLoading(false);
    }
  }, [
    apiBase,
    profileId,
    locationId,
    movType,
    movRefType,
    movSearch,
    movDateFrom,
    movDateTo,
    movPage,
  ]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (activeTab === "movements") {
      void loadMovements();
    }
  }, [activeTab, loadMovements]);

  const openAdjustModal = (item: any, defaultOption?: AdjustmentReasonOption["value"]) => {
    setAdjustItem(item);
    setAdjustOption(defaultOption || "STOCK_RECEIVED");
    setAdjustQtyInput("");
    setAdjustReason("");
    setAdjustConfirmed(false);
    setError("");
  };

  const selectedAdjMeta = useMemo(
    () =>
      ADJUSTMENT_OPTIONS.find((o) => o.value === adjustOption) ||
      ADJUSTMENT_OPTIONS[0],
    [adjustOption],
  );

  const computedAdjustment = useMemo(() => {
    if (!adjustItem) return null;
    const raw = Number.parseInt(adjustQtyInput, 10);
    if (!Number.isFinite(raw) || raw === 0) return null;

    let delta = raw;
    if (selectedAdjMeta.direction === "INCREASE") {
      delta = Math.abs(raw);
    } else if (selectedAdjMeta.direction === "DECREASE") {
      delta = -Math.abs(raw);
    }

    const previousQty = adjustItem.onHandQty as number;
    const newQty = previousQty + delta;
    const reservedQty = adjustItem.reservedQty as number;
    const invalidNegative = newQty < 0 || newQty < reservedQty;

    return { delta, previousQty, newQty, reservedQty, invalidNegative };
  }, [adjustItem, adjustQtyInput, selectedAdjMeta]);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustItem || !computedAdjustment || computedAdjustment.invalidNegative) {
      return;
    }
    if (!adjustReason.trim()) {
      setError("Please provide a reason for this stock adjustment.");
      return;
    }
    if (selectedAdjMeta.sensitive && !adjustConfirmed) {
      setError("Please confirm this stock reduction or correction.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/inventory/${adjustItem.id}/adjust`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            type: selectedAdjMeta.movementType,
            qtyDelta: computedAdjustment.delta,
            referenceType: selectedAdjMeta.value,
            reason: adjustReason.trim(),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to adjust stock");
      }
      setNotice(
        `Stock updated for ${adjustItem.offering?.name}: ${computedAdjustment.previousQty} -> ${computedAdjustment.newQty} ${adjustItem.unitOfMeasure}.`,
      );
      setAdjustItem(null);
      await loadDashboard();
      if (activeTab === "movements") {
        await loadMovements();
      }
    } catch (err: any) {
      setError(err?.message || "Stock adjustment failed");
    } finally {
      setBusy(false);
    }
  };

  const handleThresholdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thresholdItem) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const val = thresholdInput.trim() === "" ? null : Number.parseInt(thresholdInput, 10);
      if (val !== null && (!Number.isFinite(val) || val < 0)) {
        throw new Error("Threshold must be a non-negative integer or blank.");
      }
      const res = await fetch(
        `${apiBase}/api/v1/vendor/inventory/${thresholdItem.id}/threshold`,
        {
          method: "PATCH",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ lowStockThreshold: val }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to update threshold");
      }
      setNotice(
        `Minimum threshold updated for ${thresholdItem.offering?.name}.`,
      );
      setThresholdItem(null);
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Threshold update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleInitializeInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initOffering) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const initialQty = Number.parseInt(initQty || "0", 10);
      const thresholdVal =
        initThreshold.trim() === "" ? undefined : Number.parseInt(initThreshold, 10);
      const res = await fetch(
        `${apiBase}/api/v1/vendor/offerings/${initOffering.id}/inventory`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            locationId: initLocationId || undefined,
            initialQty: Number.isFinite(initialQty) && initialQty >= 0 ? initialQty : 0,
            lowStockThreshold:
              thresholdVal !== undefined && Number.isFinite(thresholdVal) && thresholdVal >= 0
                ? thresholdVal
                : undefined,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to initialize inventory");
      }
      setNotice(`Inventory initialized for ${initOffering.name}.`);
      setInitOffering(null);
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Failed to initialize inventory");
    } finally {
      setBusy(false);
    }
  };

  const openItemHistory = async (item: any) => {
    setHistoryItem(item);
    setItemMovements([]);
    setItemHistoryLoading(true);
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/inventory/${item.id}/movements?limit=50`,
        { headers: buildAuthHeaders() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to load item movements");
      }
      setItemMovements(Array.isArray(json.items) ? json.items : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load item movement history");
    } finally {
      setItemHistoryLoading(false);
    }
  };

  const summary = dashboard?.summary;
  const items: any[] = dashboard?.items ?? [];
  const untrackedOfferings: any[] = dashboard?.untrackedOfferings ?? [];
  const alertItems = useMemo(
    () =>
      items.filter(
        (i) => i.stockStatus === "LOW_STOCK" || i.stockStatus === "OUT_OF_STOCK",
      ),
    [items],
  );

  return (
    <VendorPortalGuard requiredPermission="vendor.catalogue.view">
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <PageHeader
            title="Vendor Inventory Management"
            description="Monitor stock levels, manage branch inventory, set low-stock thresholds, and audit every stock movement."
          />
          <Link
            href={isBusinessHost() ? "/vendor/catalogue" : "/portal/vendor/catalogue"}
            data-tutorial="vendor-inventory-manage-catalogue"
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Manage Catalogue
          </Link>
        </div>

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

        {/* KPI Cards */}
        {summary ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Catalogue Products</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {summary.totalCatalogueProducts}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {summary.trackedInventoryRecords} tracked records
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Total Stock Units</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {summary.totalOnHandUnits.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">On-hand units</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Available Stock</p>
              <p className="mt-1 text-2xl font-bold text-emerald-700">
                {summary.totalAvailableUnits.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">Ready for orders</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Reserved Stock</p>
              <p className="mt-1 text-2xl font-bold text-indigo-700">
                {summary.totalReservedUnits.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">Accepted orders</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTab("stock");
                setStockStatus(stockStatus === "LOW_STOCK" ? "" : "LOW_STOCK");
                setPage(1);
              }}
              className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-left shadow-sm transition hover:bg-amber-50"
            >
              <p className="text-xs font-medium text-amber-800">Low-Stock Items</p>
              <p className="mt-1 text-2xl font-bold text-amber-900">
                {summary.lowStockCount}
              </p>
              <p className="mt-0.5 text-[11px] text-amber-700">Click to filter</p>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("stock");
                setStockStatus(
                  stockStatus === "OUT_OF_STOCK" ? "" : "OUT_OF_STOCK",
                );
                setPage(1);
              }}
              className="rounded-xl border border-red-200 bg-red-50/50 p-4 text-left shadow-sm transition hover:bg-red-50"
            >
              <p className="text-xs font-medium text-red-700">Out-of-Stock</p>
              <p className="mt-1 text-2xl font-bold text-red-800">
                {summary.outOfStockCount}
              </p>
              <p className="mt-0.5 text-[11px] text-red-600">
                {summary.valuedRecordsCount > 0
                  ? `Value: ${formatMoney(summary.inventoryValueMinor, summary.currency)}`
                  : "Click to filter"}
              </p>
            </button>
          </div>
        ) : null}

        {/* Tabs */}
        <div
          data-tutorial="vendor-inventory-tabs"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2"
        >
          <div className="flex gap-2">
            {[
              { id: "stock", label: "Stock Overview" },
              { id: "movements", label: "Movement History" },
              {
                id: "alerts",
                label: `Low & Out-of-Stock Report (${
                  (summary?.lowStockCount ?? 0) + (summary?.outOfStockCount ?? 0)
                })`,
              },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as any)}
                className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  activeTab === t.id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {summary && summary.valuedRecordsCount > 0 ? (
            <p className="text-xs font-medium text-slate-600">
              Estimated Stock Value (priced items):{" "}
              <span className="font-semibold text-slate-900">
                {formatMoney(summary.inventoryValueMinor, summary.currency)}
              </span>{" "}
              ({summary.valuedRecordsCount} records)
            </p>
          ) : null}
        </div>

        {/* Shared Filters */}
        <div
          data-tutorial="vendor-inventory-filters"
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <select
              aria-label="Filter by Business Profile"
              value={profileId}
              onChange={(e) => {
                setProfileId(e.target.value);
                setLocationId("");
                setPage(1);
                setMovPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">All Business Profiles</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Branch"
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setPage(1);
                setMovPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">All Branches / Locations</option>
              {availableLocations.map((loc: any) => (
                <option key={loc.id} value={loc.id}>
                  {loc.profileName ? `${loc.profileName} — ${loc.name}` : loc.name}
                </option>
              ))}
            </select>

            {activeTab !== "movements" ? (
              <>
                <select
                  aria-label="Filter by Category"
                  value={categoryId}
                  onChange={(e) => {
                    setCategoryId(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">All Categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by Stock Status"
                  value={stockStatus}
                  onChange={(e) => {
                    setStockStatus(e.target.value as any);
                    setPage(1);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">All Stock Statuses</option>
                  <option value="IN_STOCK">In Stock</option>
                  <option value="LOW_STOCK">Low Stock</option>
                  <option value="OUT_OF_STOCK">Out of Stock</option>
                </select>

                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search product name or SKU..."
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </>
            ) : (
              <>
                <select
                  aria-label="Filter by Movement Type"
                  value={movType}
                  onChange={(e) => {
                    setMovType(e.target.value);
                    setMovPage(1);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">All Movement Types</option>
                  <option value="IN">IN (Stock Added)</option>
                  <option value="OUT">OUT (Stock Deducted)</option>
                  <option value="ADJUSTMENT">ADJUSTMENT (Correction)</option>
                </select>

                <select
                  aria-label="Filter by Adjustment Reason Type"
                  value={movRefType}
                  onChange={(e) => {
                    setMovRefType(e.target.value);
                    setMovPage(1);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">All Adjustment Reasons</option>
                  {ADJUSTMENT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                  <option value="VENDOR_ORDER">Procurement Order</option>
                  <option value="INITIAL_STOCK">Initial Stock</option>
                </select>

                <input
                  type="text"
                  value={movSearch}
                  onChange={(e) => {
                    setMovSearch(e.target.value);
                    setMovPage(1);
                  }}
                  placeholder="Search product, SKU, or reason..."
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </>
            )}
          </div>

          {activeTab === "movements" ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="text-xs text-slate-600">
                From:
                <input
                  type="date"
                  value={movDateFrom}
                  onChange={(e) => {
                    setMovDateFrom(e.target.value);
                    setMovPage(1);
                  }}
                  className="ml-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="text-xs text-slate-600">
                To:
                <input
                  type="date"
                  value={movDateTo}
                  onChange={(e) => {
                    setMovDateTo(e.target.value);
                    setMovPage(1);
                  }}
                  className="ml-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </label>
            </div>
          ) : null}
        </div>

        {/* TAB 1: STOCK OVERVIEW */}
        {activeTab === "stock" ? (
          <div className="space-y-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {loading ? (
                <div className="h-48 animate-pulse bg-slate-100" />
              ) : items.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    No inventory records match the current filters.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Initialize stock for an existing catalogue product below, or adjust your filters.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3">Branch</th>
                        <th className="px-4 py-3 text-right">On-Hand</th>
                        <th className="px-4 py-3 text-right">Reserved</th>
                        <th className="px-4 py-3 text-right">Available</th>
                        <th className="px-4 py-3 text-right">Min Threshold</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Procurement</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {items.map((item) => {
                        const procurementReady =
                          item.offering?.isActive &&
                          item.offering?.status === "PUBLISHED" &&
                          (item.offering?.inventoryMode === "BASIC_AVAILABILITY" ||
                            item.availableQty > 0);
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <div className="font-medium text-slate-900">
                                <Link
                                  href={`${isBusinessHost() ? "/vendor/catalogue" : "/portal/vendor/catalogue"}?search=${encodeURIComponent(
                                    item.offering?.name || "",
                                  )}`}
                                  className="hover:text-indigo-600 hover:underline"
                                >
                                  {item.offering?.name}
                                </Link>
                              </div>
                              <div className="text-xs text-slate-500">
                                {item.offering?.sku ? `SKU: ${item.offering.sku} · ` : ""}
                                {item.offering?.profile?.name}
                                {item.offering?.category?.name
                                  ? ` · ${item.offering.category.name}`
                                  : ""}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-700">
                              {item.location?.name || "All / Default"}
                            </td>
                            <td className="px-4 py-3 text-right font-medium text-slate-900">
                              {item.onHandQty} {item.unitOfMeasure}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-600">
                              {item.reservedQty}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-slate-900">
                              {item.availableQty}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-600">
                              {item.lowStockThreshold ?? "—"}
                            </td>
                            <td className="px-4 py-3">{statusBadge(item.stockStatus)}</td>
                            <td className="px-4 py-3 text-xs">
                              {procurementReady ? (
                                <span className="text-emerald-700 font-medium">
                                  Available
                                </span>
                              ) : (
                                <span className="text-slate-500">Unavailable</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex flex-wrap justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openAdjustModal(item)}
                                  className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                                >
                                  Adjust
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setThresholdItem(item);
                                    setThresholdInput(
                                      item.lowStockThreshold !== null &&
                                        item.lowStockThreshold !== undefined
                                        ? String(item.lowStockThreshold)
                                        : "",
                                    );
                                  }}
                                  className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Threshold
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void openItemHistory(item)}
                                  className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  History
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {dashboard?.pagination && dashboard.pagination.totalPages > 1 ? (
                <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                  <span>
                    Page {dashboard.pagination.page} of {dashboard.pagination.totalPages} (
                    {dashboard.pagination.total} items)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= dashboard.pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Untracked Catalogue Products */}
            {untrackedOfferings.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-slate-900">
                  Catalogue Products Without Stock Tracking ({untrackedOfferings.length})
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Initialize inventory balances for existing catalogue products without recreating them.
                </p>
                <div className="mt-3 divide-y divide-slate-100">
                  {untrackedOfferings.map((off) => (
                    <div
                      key={off.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium text-slate-900">{off.name}</p>
                        <p className="text-xs text-slate-500">
                          {off.sku ? `SKU: ${off.sku} · ` : ""}
                          {off.profile?.name} · Unit: {off.unitOfMeasure}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setInitOffering(off);
                          setInitLocationId(locationId || "");
                          setInitQty("0");
                          setInitThreshold("");
                        }}
                        className="rounded-lg border border-indigo-600 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                      >
                        Initialize Stock
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Recent Stock Movements preview */}
            {Array.isArray(dashboard?.recentMovements) &&
            dashboard.recentMovements.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Recent Stock Movements
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab("movements")}
                    className="text-xs font-medium text-indigo-600 hover:underline"
                  >
                    View all movements
                  </button>
                </div>
                <div className="mt-3 divide-y divide-slate-100 text-xs">
                  {dashboard.recentMovements.slice(0, 5).map((m: any) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <div>
                        <span className="font-medium text-slate-900">
                          {m.inventory?.offering?.name}
                        </span>{" "}
                        <span className="text-slate-500">
                          ({m.referenceType || m.type}) — {m.reason || "No reason"}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-slate-600">
                        <span
                          className={`font-semibold ${
                            m.qtyDelta >= 0 ? "text-emerald-700" : "text-red-700"
                          }`}
                        >
                          {m.qtyDelta >= 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                        </span>
                        <span>
                          {m.previousQty} → {m.balanceAfter}
                        </span>
                        <span>{formatActor(m.actorUser)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* TAB 2: MOVEMENT HISTORY */}
        {activeTab === "movements" ? (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            {movementsLoading ? (
              <div className="h-48 animate-pulse bg-slate-100" />
            ) : (movementsData?.items ?? []).length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No stock movements recorded for the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Date &amp; Time</th>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Branch</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3 text-right">Prev</th>
                      <th className="px-4 py-3 text-right">Change</th>
                      <th className="px-4 py-3 text-right">New</th>
                      <th className="px-4 py-3">Reason</th>
                      <th className="px-4 py-3">User</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {movementsData.items.map((m: any) => (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          {new Date(m.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">
                            {m.inventory?.offering?.name}
                          </div>
                          <div className="text-xs text-slate-500">
                            {m.inventory?.offering?.sku || m.inventory?.offering?.profile?.name}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {m.inventory?.location?.name || "All / Default"}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                            {m.referenceType || m.type}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600">
                          {m.previousQty}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-semibold ${
                            m.qtyDelta >= 0 ? "text-emerald-700" : "text-red-700"
                          }`}
                        >
                          {m.qtyDelta >= 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-slate-900">
                          {m.balanceAfter}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {m.reason || "—"}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {formatActor(m.actorUser)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {movementsData?.pagination && movementsData.pagination.totalPages > 1 ? (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                <span>
                  Page {movementsData.pagination.page} of{" "}
                  {movementsData.pagination.totalPages} ({movementsData.pagination.total}{" "}
                  movements)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={movPage <= 1}
                    onClick={() => setMovPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={movPage >= movementsData.pagination.totalPages}
                    onClick={() => setMovPage((p) => p + 1)}
                    className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* TAB 3: LOW & OUT-OF-STOCK REPORT */}
        {activeTab === "alerts" ? (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Low-Stock &amp; Out-of-Stock Replenishment Report
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Items where available stock is zero or at/below the configured minimum stock threshold.
              </p>
            </div>
            {alertItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                All tracked products in this view are currently above their minimum thresholds.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Branch</th>
                      <th className="px-4 py-3 text-right">Available</th>
                      <th className="px-4 py-3 text-right">Min Threshold</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Quick Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {alertItems.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {item.offering?.name}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {item.location?.name || "All / Default"}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900">
                          {item.availableQty} {item.unitOfMeasure}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600">
                          {item.lowStockThreshold ?? "—"}
                        </td>
                        <td className="px-4 py-3">{statusBadge(item.stockStatus)}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openAdjustModal(item, "STOCK_RECEIVED")}
                            className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            Record Restock
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}

        {/* STOCK ADJUSTMENT MODAL */}
        {adjustItem ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="text-lg font-semibold text-slate-900">
                Adjust Stock — {adjustItem.offering?.name}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Profile: {adjustItem.offering?.profile?.name} · Branch:{" "}
                {adjustItem.location?.name || "All / Default"} · Current On-Hand:{" "}
                <strong>{adjustItem.onHandQty}</strong> · Reserved:{" "}
                <strong>{adjustItem.reservedQty}</strong> · Available:{" "}
                <strong>{adjustItem.availableQty}</strong>
              </p>

              <form onSubmit={handleAdjustSubmit} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Adjustment Type
                  </label>
                  <select
                    value={adjustOption}
                    onChange={(e) => {
                      setAdjustOption(e.target.value as any);
                      setAdjustConfirmed(false);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {ADJUSTMENT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    {selectedAdjMeta.direction === "EITHER"
                      ? "Signed Quantity Change (e.g. +5 or -3)"
                      : "Quantity"}
                  </label>
                  <input
                    type="number"
                    required
                    value={adjustQtyInput}
                    onChange={(e) => setAdjustQtyInput(e.target.value)}
                    placeholder={
                      selectedAdjMeta.direction === "EITHER"
                        ? "e.g. -2 or 10"
                        : "Enter positive quantity"
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                {computedAdjustment ? (
                  <div
                    className={`rounded-lg border p-3 text-xs ${
                      computedAdjustment.invalidNegative
                        ? "border-red-200 bg-red-50 text-red-700"
                        : "border-slate-200 bg-slate-50 text-slate-700"
                    }`}
                  >
                    <div className="flex justify-between">
                      <span>Previous On-Hand:</span>
                      <strong>{computedAdjustment.previousQty}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Adjustment:</span>
                      <strong>
                        {computedAdjustment.delta > 0
                          ? `+${computedAdjustment.delta}`
                          : computedAdjustment.delta}
                      </strong>
                    </div>
                    <div className="mt-1 flex justify-between border-t border-slate-200 pt-1">
                      <span>New On-Hand:</span>
                      <strong>{computedAdjustment.newQty}</strong>
                    </div>
                    {computedAdjustment.invalidNegative ? (
                      <p className="mt-1.5 font-medium text-red-700">
                        Resulting stock cannot be negative or below reserved quantity (
                        {computedAdjustment.reservedQty}).
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Reason (required for audit trail)
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    placeholder="e.g. Supplier delivery #PO-412, damaged pallet, cycle count..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                {selectedAdjMeta.sensitive ? (
                  <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <input
                      type="checkbox"
                      checked={adjustConfirmed}
                      onChange={(e) => setAdjustConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm this {selectedAdjMeta.label.toLowerCase()} adjustment is accurate and should be recorded in the permanent stock ledger.
                    </span>
                  </label>
                ) : null}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setAdjustItem(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !computedAdjustment ||
                      computedAdjustment.invalidNegative ||
                      !adjustReason.trim() ||
                      (selectedAdjMeta.sensitive && !adjustConfirmed)
                    }
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {busy ? "Saving..." : "Confirm Adjustment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        {/* THRESHOLD MODAL */}
        {thresholdItem ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="text-lg font-semibold text-slate-900">
                Minimum Stock Threshold
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {thresholdItem.offering?.name} ({thresholdItem.location?.name || "All / Default"})
              </p>
              <form onSubmit={handleThresholdSubmit} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Low-Stock Threshold (leave blank to disable)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                    placeholder="e.g. 10"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setThresholdItem(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {busy ? "Saving..." : "Save Threshold"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        {/* INITIALIZE INVENTORY MODAL */}
        {initOffering ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="text-lg font-semibold text-slate-900">
                Initialize Stock — {initOffering.name}
              </h3>
              <form onSubmit={handleInitializeInventory} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Branch / Location (optional)
                  </label>
                  <select
                    value={initLocationId}
                    onChange={(e) => setInitLocationId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">All / Default Location</option>
                    {(
                      profiles.find((p) => p.id === initOffering.profileId)
                        ?.locations ?? []
                    ).map((loc: any) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Initial Quantity ({initOffering.unitOfMeasure})
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={initQty}
                    onChange={(e) => setInitQty(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Low-Stock Threshold (optional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={initThreshold}
                    onChange={(e) => setInitThreshold(e.target.value)}
                    placeholder="e.g. 5"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setInitOffering(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {busy ? "Initializing..." : "Initialize Stock"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        {/* ITEM MOVEMENT HISTORY MODAL */}
        {historyItem ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-slate-900">
                    Stock Movement History — {historyItem.offering?.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Branch: {historyItem.location?.name || "All / Default"} · Current On-Hand:{" "}
                    {historyItem.onHandQty} {historyItem.unitOfMeasure}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryItem(null)}
                  className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700"
                >
                  Close
                </button>
              </div>
              <div className="mt-4">
                {itemHistoryLoading ? (
                  <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
                ) : itemMovements.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No movements recorded for this inventory item yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {itemMovements.map((m) => (
                      <div
                        key={m.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                      >
                        <div>
                          <p className="font-medium text-slate-900">
                            {m.referenceType || m.type} — {m.reason || "No reason"}
                          </p>
                          <p className="text-slate-500">
                            {new Date(m.createdAt).toLocaleString()} · By{" "}
                            {formatActor(m.actorUser)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p
                            className={`font-semibold ${
                              m.qtyDelta >= 0 ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            {m.qtyDelta >= 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                          </p>
                          <p className="text-slate-500">
                            {m.previousQty} → {m.balanceAfter}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </VendorPortalGuard>
  );
}
