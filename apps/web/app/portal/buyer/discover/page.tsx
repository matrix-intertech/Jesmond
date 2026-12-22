"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Heart,
  MapPin,
  Package,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";
import ChatWithVendorButton from "@/components/buyer/ChatWithVendorButton";
import { useLocationContext, SelectedLocation } from "@/components/location/LocationContext";
import { LocationSelector } from "@/components/location/LocationSelector";

interface DiscoverySupplier {
  profileId: string;
  vendorAccountId: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  fulfilmentOptions: string[];
  verificationStatus: string;
  isVerifiedBusiness: boolean;
  publishedOfferingsCount: number;
  categories: Array<{ id: string; name: string; slug: string }>;
  primaryLocation: {
    id: string;
    name: string;
    suburb: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
    postcode: string | null;
  } | null;
  isSaved: boolean;
}

interface FilterFacets {
  categories: Array<{ id: string; name: string; slug: string }>;
  countries: Array<{ id: string; isoCode: string; name: string }>;
  states: Array<{ id: string; code: string; name: string; countryId: string }>;
  cities: Array<{ id: string; name: string; stateId: string }>;
  suburbs: Array<{ id: string; name: string; cityId: string | null; stateId: string }>;
}

const VERIFICATION_BADGE: Record<string, { label: string; cls: string }> = {
  VERIFIED: {
    label: "VERIFIED",
    cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  PARTIALLY_VERIFIED: {
    label: "PARTIALLY VERIFIED",
    cls: "bg-amber-50 text-amber-700 border-amber-200",
  },
  PENDING_REVIEW: {
    label: "PENDING REVIEW",
    cls: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  ACTION_REQUIRED: {
    label: "ACTION REQUIRED",
    cls: "bg-orange-100 text-orange-700 border-orange-200",
  },
  NOT_SUBMITTED: {
    label: "UNVERIFIED",
    cls: "bg-slate-100 text-slate-600 border-slate-200",
  },
};

function BuyerDiscoverContent() {
  const searchParams = useSearchParams();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [categoryId, setCategoryId] = useState(
    searchParams.get("categoryId") || "",
  );
  const [countryId, setCountryId] = useState("");
  const [stateId, setStateId] = useState("");
  const [cityId, setCityId] = useState("");
  const [suburbId, setSuburbId] = useState("");
  const [verificationStatus, setVerificationStatus] = useState("");
  const [availability, setAvailability] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [page, setPage] = useState(1);

  const [facets, setFacets] = useState<FilterFacets>({
    categories: [],
    countries: [],
    states: [],
    cities: [],
    suburbs: [],
  });
  const [items, setItems] = useState<DiscoverySupplier[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 12,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [canPlaceVendorOrders, setCanPlaceVendorOrders] = useState<boolean>(true);
  const [isBuyerVerified, setIsBuyerVerified] = useState<boolean>(true);
  const [canManageSavedSuppliers, setCanManageSavedSuppliers] = useState<boolean>(true);
  const { enabled: locationPlatformEnabled, selectedLocation } = useLocationContext();

  useEffect(() => {
    if (locationPlatformEnabled && selectedLocation?.id && !suburbId) {
      setSuburbId(selectedLocation.id);
      setPage(1);
    }
  }, [locationPlatformEnabled, selectedLocation?.id, suburbId]);

  const handleGlobalLocationChange = (loc: SelectedLocation | null) => {
    setSuburbId(loc?.id || "");
    setPage(1);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let active = true;
    fetch(`${getApiUrl()}/api/v1/buyer/me`, {
      headers: buildAuthHeaders(),
      credentials: "include",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((me) => {
        if (active && me?.buyerEligibility) {
          setCanPlaceVendorOrders(
            Boolean(
              me.buyerEligibility.canPlaceVendorOrders ??
                me.buyerEligibility.canSubmitRfqAndProcure,
            ),
          );
          setIsBuyerVerified(
            me?.organization?.status === "VERIFIED" &&
              Boolean(me?.verification?.isVerified),
          );
          const perms: string[] = Array.isArray(me?.user?.permissions)
            ? me.user.permissions
            : [];
          setCanManageSavedSuppliers(
            me?.user?.orgRole === "ADMIN" ||
              perms.includes("*") ||
              perms.includes("buyer.*") ||
              perms.includes("buyer.saved_suppliers.manage"),
          );
        }
      })
      .catch(() => {});
    fetch(`${getApiUrl()}/api/v1/buyer/suppliers/filters`, {
      headers: buildAuthHeaders(),
      credentials: "include",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setFacets(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fetchSuppliers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "12");
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (categoryId) params.set("categoryId", categoryId);
      if (countryId) params.set("countryId", countryId);
      if (stateId) params.set("stateId", stateId);
      if (cityId) params.set("cityId", cityId);
      if (suburbId) params.set("suburbId", suburbId);
      if (verificationStatus) params.set("verificationStatus", verificationStatus);
      if (availability) params.set("availability", availability);
      if (minPrice && Number.isFinite(Number(minPrice))) {
        params.set("minPriceMinor", String(Math.round(Number(minPrice) * 100)));
      }
      if (maxPrice && Number.isFinite(Number(maxPrice))) {
        params.set("maxPriceMinor", String(Math.round(Number(maxPrice) * 100)));
      }

      const res = await fetch(
        `${getApiUrl()}/api/v1/buyer/suppliers?${params.toString()}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || "Failed to load suppliers.");
      }
      const data = await res.json();
      setItems(data.items ?? []);
      setPagination(
        data.pagination ?? { page: 1, limit: 12, total: 0, totalPages: 1 },
      );
    } catch (err: any) {
      setError(err?.message || "Failed to load supplier directory.");
    } finally {
      setLoading(false);
    }
  }, [
    page,
    debouncedSearch,
    categoryId,
    countryId,
    stateId,
    cityId,
    suburbId,
    verificationStatus,
    availability,
    minPrice,
    maxPrice,
  ]);

  useEffect(() => {
    fetchSuppliers();
  }, [fetchSuppliers]);

  const toggleSave = async (supplier: DiscoverySupplier) => {
    if (savingId) return;
    setSavingId(supplier.vendorAccountId);
    setActionError(null);
    try {
      if (supplier.isSaved) {
        const res = await fetch(
          `${getApiUrl()}/api/v1/buyer/saved-suppliers/${supplier.vendorAccountId}`,
          {
            method: "DELETE",
            headers: buildAuthHeaders(),
            credentials: "include",
          },
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.message || "Failed to remove saved supplier.");
        }
        setItems((prev) =>
          prev.map((s) =>
            s.vendorAccountId === supplier.vendorAccountId
              ? { ...s, isSaved: false }
              : s,
          ),
        );
      } else {
        const res = await fetch(`${getApiUrl()}/api/v1/buyer/saved-suppliers`, {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({
            vendorAccountId: supplier.vendorAccountId,
            profileId: supplier.profileId,
          }),
        });
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.message || "Failed to save supplier.");
        }
        setItems((prev) =>
          prev.map((s) =>
            s.vendorAccountId === supplier.vendorAccountId
              ? { ...s, isSaved: true }
              : s,
          ),
        );
      }
    } catch (err: any) {
      setActionError(err?.message || "Unable to update saved supplier.");
    } finally {
      setSavingId(null);
    }
  };

  const resetFilters = () => {
    setSearch("");
    setDebouncedSearch("");
    setCategoryId("");
    setCountryId("");
    setStateId("");
    setCityId("");
    setSuburbId("");
    setVerificationStatus("");
    setAvailability("");
    setMinPrice("");
    setMaxPrice("");
    setPage(1);
  };

  const filteredStates = countryId
    ? facets.states.filter((s) => s.countryId === countryId)
    : facets.states;
  const filteredCities = stateId
    ? facets.cities.filter((c) => c.stateId === stateId)
    : facets.cities;
  const filteredSuburbs = cityId
    ? facets.suburbs.filter((s) => s.cityId === cityId)
    : stateId
      ? facets.suburbs.filter((s) => s.stateId === stateId)
      : facets.suburbs;

  return (
    <div className="space-y-6" data-testid="buyer-discover-page">
      {/* Header */}
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-text-primary">Discover B2B Suppliers</h1>
            <p className="mt-1 text-sm text-text-secondary">
              Search approved suppliers, compare published product catalogues, and filter by category or location.
            </p>
          </div>
          <Link
            href="/buyer/saved-suppliers"
            className="inline-flex items-center gap-2 self-start rounded-xl border border-border-subtle bg-white px-4 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted"
          >
            <Heart className="h-4 w-4 text-rose-500" />
            Saved Suppliers
          </Link>
        </div>

        {locationPlatformEnabled && (
          <div className="mt-4">
            <LocationSelector onLocationChange={handleGlobalLocationChange} />
          </div>
        )}

        {!canPlaceVendorOrders && (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
            data-testid={
              isBuyerVerified
                ? "buyer-permission-order-notice"
                : "buyer-verification-order-notice"
            }
          >
            {isBuyerVerified ? (
              <span>
                Browsing approved vendors and catalogues is enabled. Your account does not have permission to place vendor orders; contact an organization administrator.
              </span>
            ) : (
              <>
                <span>
                  Business verification is required before placing vendor orders or submitting procurement transactions. Browsing approved vendors and catalogues is enabled.
                </span>
                <Link
                  href="/portal/business/verification"
                  className="font-semibold text-amber-800 underline hover:text-amber-950"
                >
                  Complete Verification →
                </Link>
              </>
            )}
          </div>
        )}

        {/* Search & Filters */}
        <div className="mt-5 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-text-secondary" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by supplier name, product title, SKU, category, or keyword..."
              className="w-full rounded-xl border border-border-subtle bg-white py-2.5 pl-10 pr-4 text-sm text-text-primary placeholder:text-text-secondary focus:border-primary focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              aria-label="Category filter"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All Categories</option>
              {facets.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Country filter"
              value={countryId}
              onChange={(e) => {
                setCountryId(e.target.value);
                setStateId("");
                setCityId("");
                setSuburbId("");
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All Countries</option>
              {facets.countries.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="State filter"
              value={stateId}
              onChange={(e) => {
                setStateId(e.target.value);
                setCityId("");
                setSuburbId("");
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All States</option>
              {filteredStates.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>

            <select
              aria-label="City filter"
              value={cityId}
              onChange={(e) => {
                setCityId(e.target.value);
                setSuburbId("");
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All Cities</option>
              {filteredCities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Suburb filter"
              value={suburbId}
              onChange={(e) => {
                setSuburbId(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All Suburbs</option>
              {filteredSuburbs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Verification status filter"
              value={verificationStatus}
              onChange={(e) => {
                setVerificationStatus(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All Verification Statuses</option>
              <option value="VERIFIED">Verified</option>
              <option value="PARTIALLY_VERIFIED">Partially Verified</option>
              <option value="PENDING_REVIEW">Pending Review</option>
              <option value="NOT_SUBMITTED">Not Submitted</option>
            </select>

            <select
              aria-label="Availability filter"
              value={availability}
              onChange={(e) => {
                setAvailability(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
            >
              <option value="">Any Availability</option>
              <option value="AVAILABLE">Available / In Stock</option>
            </select>

            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                placeholder="Min $"
                value={minPrice}
                onChange={(e) => {
                  setMinPrice(e.target.value);
                  setPage(1);
                }}
                className="w-1/2 rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
              />
              <input
                type="number"
                min="0"
                placeholder="Max $"
                value={maxPrice}
                onChange={(e) => {
                  setMaxPrice(e.target.value);
                  setPage(1);
                }}
                className="w-1/2 rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1 text-xs text-text-secondary">
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Showing {items.length} of {pagination.total} eligible suppliers
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="font-semibold text-primary hover:underline"
            >
              Reset filters
            </button>
          </div>
        </div>
      </div>

      {/* Results */}
      {actionError && (
        <div
          className="rounded-2xl border border-red-200 bg-white p-4 text-sm text-red-700"
          data-testid="discover-action-error"
        >
          {actionError}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-60 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-subtle bg-white p-12 text-center">
          <Building2 className="mx-auto h-10 w-10 text-text-secondary/60" />
          <h2 className="mt-3 text-base font-bold text-text-primary">
            No matching suppliers found
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Try clearing your search or widening your category and location filters.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {items.map((supplier) => {
            const badge =
              VERIFICATION_BADGE[supplier.verificationStatus] ??
              VERIFICATION_BADGE.NOT_SUBMITTED;
            const locText = supplier.primaryLocation
              ? [
                  supplier.primaryLocation.suburb,
                  supplier.primaryLocation.city,
                  supplier.primaryLocation.state,
                ]
                  .filter(Boolean)
                  .join(", ") || supplier.primaryLocation.name
              : "Location not specified";

            return (
              <div
                key={supplier.profileId}
                data-testid={`supplier-card-${supplier.profileId}`}
                className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-white p-5 shadow-sm transition hover:border-primary/40 hover:shadow-md"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {supplier.logoUrl ? (
                        <img
                          src={supplier.logoUrl}
                          alt={supplier.name}
                          className="h-12 w-12 shrink-0 rounded-xl border border-border-subtle object-cover bg-white"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-secondary text-sm font-bold text-primary">
                          {supplier.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-bold text-text-primary">
                          {supplier.name}
                        </h3>
                        <span
                          className={`mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!canManageSavedSuppliers || savingId === supplier.vendorAccountId}
                      onClick={() => {
                        if (!canManageSavedSuppliers) {
                          setActionError(
                            "Your account lacks buyer.saved_suppliers.manage permission to save suppliers.",
                          );
                          return;
                        }
                        toggleSave(supplier);
                      }}
                      title={
                        !canManageSavedSuppliers
                          ? "Requires buyer.saved_suppliers.manage permission"
                          : supplier.isSaved
                            ? "Remove from saved suppliers"
                            : "Save supplier"
                      }
                      aria-label={
                        supplier.isSaved ? "Remove from saved suppliers" : "Save supplier"
                      }
                      className={`rounded-xl border p-2 transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        supplier.isSaved
                          ? "border-rose-200 bg-rose-50 text-rose-600"
                          : "border-border-subtle bg-white text-text-secondary hover:text-rose-600"
                      }`}
                    >
                      <Heart
                        className={`h-4 w-4 ${supplier.isSaved ? "fill-rose-500" : ""}`}
                      />
                    </button>
                  </div>

                  <p className="mt-3 line-clamp-2 text-sm text-text-secondary">
                    {supplier.description || "Approved Jesmond B2B wholesale supplier."}
                  </p>

                  <div className="mt-4 space-y-1.5 text-xs text-text-secondary">
                    <div className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-primary" />
                      <span className="truncate">{locText}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5 text-primary" />
                      <span>
                        {supplier.publishedOfferingsCount} published{" "}
                        {supplier.publishedOfferingsCount === 1 ? "offering" : "offerings"}
                      </span>
                    </div>
                  </div>

                  {supplier.categories.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {supplier.categories.map((cat) => (
                        <span
                          key={cat.id}
                          className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-primary"
                        >
                          {cat.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-5 flex flex-col gap-2 pt-3 border-t border-border-subtle">
                  <Link
                    href={`/buyer/suppliers/${supplier.profileId}`}
                    className="inline-flex w-full items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary/90"
                  >
                    View Supplier
                  </Link>
                  <ChatWithVendorButton
                    payload={{
                      contextType: "GENERAL",
                      vendorAccountId: supplier.vendorAccountId,
                      profileId: supplier.profileId,
                      ...(supplier.primaryLocation?.id
                        ? { locationId: supplier.primaryLocation.id }
                        : {}),
                    }}
                    className="w-full"
                    testId={`chat-vendor-card-${supplier.profileId}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between rounded-2xl border border-border-subtle bg-white px-5 py-3">
          <span className="text-xs text-text-secondary">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-semibold text-text-primary disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" /> Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-semibold text-text-primary disabled:opacity-40"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function BuyerDiscoverPage() {
  return (
    <Suspense
      fallback={
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-60 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      }
    >
      <BuyerDiscoverContent />
    </Suspense>
  );
}
