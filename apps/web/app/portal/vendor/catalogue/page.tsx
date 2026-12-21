"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, isBusinessHost } from "@/utils/auth";

export default function VendorCataloguePage() {
  const apiBase = getApiUrl();
  const [profiles, setProfiles] = useState<any[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [categories, setCategories] = useState<any[]>([]);
  const [offerings, setOfferings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [name, setName] = useState("");
  const [type, setType] = useState("PRODUCT");
  const [pricingModel, setPricingModel] = useState("FIXED");
  const [basePriceAud, setBasePriceAud] = useState("");
  const [unitOfMeasure, setUnitOfMeasure] = useState("UNIT");
  const [categoryId, setCategoryId] = useState("");

  const loadProfilesAndCategories = useCallback(async () => {
    try {
      const headers = buildAuthHeaders();
      const [profRes, catRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/vendor/profiles`, { headers }),
        fetch(`${apiBase}/api/v1/vendor/categories`, { headers }),
      ]);
      if (!profRes.ok) throw new Error("Failed to load vendor profiles");
      const profData = await profRes.json();
      const profList = Array.isArray(profData)
        ? profData
        : profData.items ?? [];
      setProfiles(profList);
      if (profList.length > 0 && !selectedProfileId) {
        setSelectedProfileId(profList[0].id);
      }
      if (catRes.ok) {
        const catData = await catRes.json();
        const catList = Array.isArray(catData) ? catData : catData.items ?? [];
        setCategories(catList);
        if (catList.length > 0 && !categoryId) setCategoryId(catList[0].id);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load catalogue context");
    } finally {
      setLoading(false);
    }
  }, [apiBase, categoryId, selectedProfileId]);

  const loadOfferings = useCallback(async () => {
    if (!selectedProfileId) return;
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/profiles/${selectedProfileId}/offerings`,
        { headers: buildAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to load offerings");
      const data = await res.json();
      setOfferings(Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load offerings");
    }
  }, [apiBase, selectedProfileId]);

  useEffect(() => {
    void loadProfilesAndCategories();
  }, [loadProfilesAndCategories]);

  useEffect(() => {
    void loadOfferings();
  }, [loadOfferings]);

  const handleCreateOffering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfileId || !name.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const priceMinor =
        pricingModel === "QUOTE_REQUIRED" || !basePriceAud.trim()
          ? undefined
          : Math.round(Number.parseFloat(basePriceAud) * 100);
      const res = await fetch(
        `${apiBase}/api/v1/vendor/profiles/${selectedProfileId}/offerings`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: name.trim(),
            type,
            pricingModel,
            basePriceMinor: priceMinor,
            currency: "AUD",
            unitOfMeasure: unitOfMeasure.trim() || "UNIT",
            categoryId: categoryId || undefined,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Failed to create offering");
      setName("");
      setBasePriceAud("");
      setNotice("Offering created.");
      await loadOfferings();
    } catch (err: any) {
      setError(err?.message || "Failed to create offering");
    } finally {
      setBusy(false);
    }
  };

  const handleLifecycle = async (
    offeringId: string,
    action: "publish" | "unpublish" | "archive",
  ) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/offerings/${offeringId}/${action}`,
        { method: "POST", headers: buildAuthHeaders() },
      );
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || `Failed to ${action} offering`);
      }
      setNotice(`Offering ${action}ed.`);
      await loadOfferings();
    } catch (err: any) {
      setError(err?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <PageHeader
            title="Vendor Catalogue & Inventory"
            description="Create offerings, manage pricing models, and publish items for B2B buyers."
          />
          <Link
            href={isBusinessHost() ? "/vendor/inventory" : "/portal/vendor/inventory"}
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Open Inventory Management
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

        {loading ? (
          <div className="h-40 animate-pulse rounded-xl bg-slate-200" />
        ) : (
          <>
            <form
              onSubmit={handleCreateOffering}
              data-tutorial="vendor-catalogue-form"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Add Offering
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <select
                  value={selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Offering name"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="PRODUCT">PRODUCT</option>
                  <option value="SERVICE">SERVICE</option>
                  <option value="ADDITIONAL_ITEM">ADDITIONAL_ITEM</option>
                </select>
                <select
                  value={pricingModel}
                  onChange={(e) => setPricingModel(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="FIXED">FIXED</option>
                  <option value="TIERED">TIERED</option>
                  <option value="QUOTE_REQUIRED">QUOTE_REQUIRED</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={pricingModel === "QUOTE_REQUIRED"}
                  value={basePriceAud}
                  onChange={(e) => setBasePriceAud(e.target.value)}
                  placeholder="Base price (AUD)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
                <input
                  type="text"
                  value={unitOfMeasure}
                  onChange={(e) => setUnitOfMeasure(e.target.value)}
                  placeholder="Unit (e.g. UNIT, CARTON)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={busy || !name.trim()}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {busy ? "Saving..." : "Create Offering"}
                </button>
              </div>
            </form>

            <div
              data-tutorial="vendor-catalogue-list"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Offerings ({offerings.length})
              </h2>
              {offerings.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">
                  No offerings found for this profile.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-slate-100">
                  {offerings.map((item) => {
                    const invs: any[] = Array.isArray(item.inventories)
                      ? item.inventories
                      : [];
                    const totalAvailable = invs.reduce(
                      (acc, inv) => acc + ((inv.onHandQty ?? 0) - (inv.reservedQty ?? 0)),
                      0,
                    );
                    const totalReserved = invs.reduce(
                      (acc, inv) => acc + (inv.reservedQty ?? 0),
                      0,
                    );
                    const isLowStock = invs.some(
                      (inv) =>
                        inv.lowStockThreshold !== null &&
                        inv.lowStockThreshold !== undefined &&
                        (inv.onHandQty ?? 0) - (inv.reservedQty ?? 0) <= inv.lowStockThreshold &&
                        (inv.onHandQty ?? 0) - (inv.reservedQty ?? 0) > 0,
                    );
                    return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {item.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {item.type} · {item.pricingModel} ·{" "}
                          {item.basePriceMinor != null
                            ? `${item.currency} ${(item.basePriceMinor / 100).toFixed(2)}`
                            : "Quote Required"}{" "}
                          · Status: {item.status}
                          {item.type === "PRODUCT" ? (
                            <>
                              {" · "}
                              {invs.length === 0 ? (
                                <span className="text-slate-500">
                                  Stock: Not tracked ({item.inventoryMode})
                                </span>
                              ) : totalAvailable <= 0 ? (
                                <span className="font-medium text-red-700">
                                  Out of Stock (Reserved: {totalReserved})
                                </span>
                              ) : isLowStock ? (
                                <span className="font-medium text-amber-700">
                                  Low Stock: {totalAvailable} {item.unitOfMeasure} available
                                </span>
                              ) : (
                                <span className="font-medium text-emerald-700">
                                  In Stock: {totalAvailable} {item.unitOfMeasure} available
                                </span>
                              )}
                            </>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {item.type === "PRODUCT" ? (
                          <Link
                            href={`${isBusinessHost() ? "/vendor/inventory" : "/portal/vendor/inventory"}?profileId=${encodeURIComponent(
                              selectedProfileId,
                            )}&search=${encodeURIComponent(item.name)}`}
                            className="rounded border border-indigo-300 px-3 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                          >
                            Manage Stock
                          </Link>
                        ) : null}
                        {item.status !== "PUBLISHED" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleLifecycle(item.id, "publish")}
                            className="rounded border border-emerald-600 px-3 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                          >
                            Publish
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleLifecycle(item.id, "unpublish")
                            }
                            className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Unpublish
                          </button>
                        )}
                        {item.status !== "ARCHIVED" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleLifecycle(item.id, "archive")}
                            className="rounded border border-amber-600 px-3 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
                          >
                            Archive
                          </button>
                        ) : null}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </VendorPortalGuard>
  );
}
