"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Heart,
  MapPin,
  Package,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";
import ChatWithVendorButton from "@/components/buyer/ChatWithVendorButton";

interface SupplierProfileResponse {
  profileId: string;
  vendorAccountId: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  fulfilmentOptions: string[];
  businessIdentity: {
    organizationName: string;
    abn: string | null;
    verificationStatus: string;
    isVerifiedBusiness: boolean;
  };
  catalogueStatus: string;
  publishedOfferingsCount: number;
  isSaved: boolean;
  locations: Array<{
    id: string;
    name: string;
    address: string;
    postcode: string | null;
    isPrimary: boolean;
    suburb: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
  }>;
  categories: Array<{ id: string; name: string; slug: string }>;
}

interface CatalogueOffering {
  id: string;
  type: string;
  name: string;
  sku: string | null;
  description: string | null;
  unitOfMeasure: string;
  pricingModel: string;
  basePriceMinor: number | null;
  currency: string;
  minOrderQty: number;
  minOrderValueMinor: number | null;
  inventoryMode: string;
  availability: {
    status: string;
    availableQty: number | null;
  };
  locationAvailabilities?: Array<{
    locationId: string | null;
    locationName: string | null;
    availableQty: number;
    status: string;
  }>;
  category: { id: string; name: string; slug: string } | null;
  media: Array<{ id: string; url: string; mimeType: string; type: string }>;
  priceTiers: Array<{
    id: string;
    minQty: number;
    maxQty: number | null;
    unitPriceMinor: number;
  }>;
}

function formatPrice(minor: number | null, currency: string, pricingModel: string) {
  if (pricingModel === "QUOTE_REQUIRED" || minor === null) {
    return "Quote Required";
  }
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

export default function BuyerSupplierProfilePage() {
  const params = useParams<{ id: string }>();
  const supplierId = params?.id;

  const [profile, setProfile] = useState<SupplierProfileResponse | null>(null);
  const [catalogue, setCatalogue] = useState<CatalogueOffering[]>([]);
  const [catPage, setCatPage] = useState(1);
  const [catTotalPages, setCatTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [selectedOffering, setSelectedOffering] =
    useState<CatalogueOffering | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canPlaceVendorOrders, setCanPlaceVendorOrders] = useState<boolean>(false);
  const [isBuyerVerified, setIsBuyerVerified] = useState<boolean>(true);
  const [canManageSavedSuppliers, setCanManageSavedSuppliers] = useState<boolean>(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [buyerBranchIds, setBuyerBranchIds] = useState<string[]>([]);
  const [buyerBranchNames, setBuyerBranchNames] = useState<Record<string, string>>({});
  const [buyerOrgAdmin, setBuyerOrgAdmin] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [orderQty, setOrderQty] = useState<number>(1);
  const [selectedLocationId, setSelectedLocationId] = useState<string>("");
  const [buyerNotes, setBuyerNotes] = useState<string>("");
  const [confirmingOrder, setConfirmingOrder] = useState<boolean>(false);
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderSuccess, setOrderSuccess] = useState<{
    kind: "ORDER" | "RFQ";
    reference: string;
    totalMinor?: number;
    currency?: string;
  } | null>(null);

  const loadProfileAndCatalogue = useCallback(async () => {
    if (!supplierId) return;
    setLoading(true);
    setError(null);
    try {
      const catParams = new URLSearchParams({
        page: String(catPage),
        limit: "12",
      });
      if (search.trim()) catParams.set("search", search.trim());

      const [meRes, profRes, catRes] = await Promise.all([
        fetch(`${getApiUrl()}/api/v1/buyer/me`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        }),
        fetch(`${getApiUrl()}/api/v1/buyer/suppliers/${supplierId}`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        }),
        fetch(
          `${getApiUrl()}/api/v1/buyer/suppliers/${supplierId}/catalogue?${catParams.toString()}`,
          {
            headers: buildAuthHeaders(),
            credentials: "include",
          },
        ),
      ]);

      if (meRes.ok) {
        const meData: any = await meRes.json().catch((): null => null);
        if (meData?.buyerEligibility) {
          setCanPlaceVendorOrders(
            Boolean(
              meData.buyerEligibility.canPlaceVendorOrders ??
                meData.buyerEligibility.canSubmitRfqAndProcure,
            ),
          );
        }
        setIsBuyerVerified(
          meData?.organization?.status === "VERIFIED" &&
            Boolean(meData?.verification?.isVerified),
        );
        const perms: string[] = Array.isArray(meData?.user?.permissions)
          ? meData.user.permissions
          : [];
        setBuyerOrgAdmin(meData?.user?.orgRole === 'ADMIN' || perms.includes('*'));
        setCanManageSavedSuppliers(
          meData?.user?.orgRole === "ADMIN" ||
            perms.includes("*") ||
            perms.includes("buyer.*") ||
            perms.includes("buyer.saved_suppliers.manage"),
        );
        const bIds: string[] = Array.isArray(meData?.branchContext?.branchIds)
          ? meData.branchContext.branchIds
          : [];
        setBuyerBranchIds(bIds);
        const defaultBranch =
          meData?.branchContext?.retailBranchId || bIds[0] || "";
        if (defaultBranch) {
          setSelectedBranchId((prev) => prev || defaultBranch);
        }
        const branchesResponse = await fetch(`${getApiUrl()}/api/v1/buyer/vendor/rfqs/buyer-branches`, { headers: buildAuthHeaders(), credentials: 'include' });
        if (branchesResponse.ok) {
          const branches = await branchesResponse.json();
          if (Array.isArray(branches)) {
            setBuyerBranchIds(branches.map((b: { id: string }) => b.id));
            setBuyerBranchNames(Object.fromEntries(branches.map((b: { id: string; name: string }) => [b.id, b.name])));
          }
        }
      }

      if (!profRes.ok) {
        const errBody = await profRes.json().catch(() => ({}));
        throw new Error(errBody?.message || "Supplier not found.");
      }
      const profData = (await profRes.json()) as SupplierProfileResponse;
      setProfile(profData);

      if (catRes.ok) {
        const catData = await catRes.json();
        setCatalogue(catData.items ?? []);
        setCatTotalPages(catData.pagination?.totalPages ?? 1);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load supplier profile.");
    } finally {
      setLoading(false);
    }
  }, [supplierId, catPage, search]);

  useEffect(() => {
    loadProfileAndCatalogue();
  }, [loadProfileAndCatalogue]);

  const toggleSave = async () => {
    if (!profile) return;
    if (!canManageSavedSuppliers) {
      setSaveError(
        "Your account lacks buyer.saved_suppliers.manage permission to save suppliers.",
      );
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      if (profile.isSaved) {
        const res = await fetch(
          `${getApiUrl()}/api/v1/buyer/saved-suppliers/${profile.vendorAccountId}`,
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
        setProfile({ ...profile, isSaved: false });
      } else {
        const res = await fetch(`${getApiUrl()}/api/v1/buyer/saved-suppliers`, {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({
            vendorAccountId: profile.vendorAccountId,
            profileId: profile.profileId,
          }),
        });
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.message || "Failed to save supplier.");
        }
        setProfile({ ...profile, isSaved: true });
      }
    } catch (err: any) {
      setSaveError(err?.message || "Unable to update saved supplier.");
    } finally {
      setSaving(false);
    }
  };

  const openOfferingModal = (item: CatalogueOffering) => {
    setSelectedOffering(item);
    setOrderQty(Math.max(1, item.minOrderQty || 1));
    const primaryLoc =
      profile?.locations?.find((l) => l.isPrimary)?.id ||
      profile?.locations?.[0]?.id ||
      "";
    setSelectedLocationId(primaryLoc);
    setBuyerNotes("");
    setConfirmingOrder(false);
    setSubmittingOrder(false);
    setOrderError(null);
    setOrderSuccess(null);
  };

  const resolveLocationAvailability = (
    item: CatalogueOffering,
    locId: string,
  ): { status: string; availableQty: number | null } => {
    if (item.inventoryMode !== "FULL_INVENTORY") {
      return {
        status: item.availability.status,
        availableQty: item.availability.availableQty,
      };
    }
    const locList = item.locationAvailabilities ?? [];
    if (locList.length === 0) {
      return {
        status: item.availability.status,
        availableQty: item.availability.availableQty,
      };
    }
    if (locId) {
      const exact = locList.find((l) => l.locationId === locId);
      if (exact) return { status: exact.status, availableQty: exact.availableQty };
      const hasBranchSpecific = locList.some((l) => l.locationId !== null);
      if (!hasBranchSpecific) {
        const shared = locList.find((l) => l.locationId === null);
        if (shared) return { status: shared.status, availableQty: shared.availableQty };
      }
      return { status: "OUT_OF_STOCK", availableQty: 0 };
    }
    return {
      status: item.availability.status,
      availableQty: item.availability.availableQty,
    };
  };

  const resolveUnitPriceMinor = (item: CatalogueOffering, qty: number): number | null => {
    if (item.pricingModel === "QUOTE_REQUIRED") return null;
    if (item.priceTiers && item.priceTiers.length > 0) {
      const matched = item.priceTiers.find(
        (t) => qty >= t.minQty && (t.maxQty === null || qty <= t.maxQty),
      );
      if (matched) return matched.unitPriceMinor;
    }
    return item.basePriceMinor;
  };

  const handleSubmitOrderOrRfq = async () => {
    if (!profile || !selectedOffering || submittingOrder) return;
    setOrderError(null);

    const minQty = Math.max(1, selectedOffering.minOrderQty || 1);
    if (!Number.isInteger(orderQty) || orderQty < minQty) {
      setOrderError(
        `Quantity must be a whole number of at least ${minQty} ${selectedOffering.unitOfMeasure}.`,
      );
      return;
    }

    if (
      selectedOffering.pricingModel !== "QUOTE_REQUIRED" &&
      selectedOffering.inventoryMode === "FULL_INVENTORY"
    ) {
      const locAvail = resolveLocationAvailability(selectedOffering, selectedLocationId);
      const avail = locAvail.availableQty;
      if (locAvail.status === "OUT_OF_STOCK" || avail === 0) {
        setOrderError("This product is currently out of stock at the selected location.");
        return;
      }
      if (typeof avail === "number" && orderQty > avail) {
        setOrderError(
          `Requested quantity (${orderQty}) exceeds available vendor stock (${avail} ${selectedOffering.unitOfMeasure}).`,
        );
        return;
      }
    }

    const isQuoteOnly = selectedOffering.pricingModel === "QUOTE_REQUIRED";
    const unitMinor = resolveUnitPriceMinor(selectedOffering, orderQty);
    if (
      !isQuoteOnly &&
      selectedOffering.minOrderValueMinor &&
      unitMinor !== null &&
      unitMinor * orderQty < selectedOffering.minOrderValueMinor
    ) {
      setOrderError(
        `Minimum order value is ${formatPrice(selectedOffering.minOrderValueMinor, selectedOffering.currency, "FIXED")}.`,
      );
      return;
    }

    setSubmittingOrder(true);
    try {
      const headers = buildAuthHeaders({
        "Content-Type": "application/json",
        ...(selectedBranchId ? { "X-Branch-Id": selectedBranchId } : {}),
      });

      if (isQuoteOnly) {
        const res = await fetch(`${getApiUrl()}/api/v1/buyer/vendor/rfqs`, {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify({
            title: `Quote Request: ${selectedOffering.name}`,
            ...(selectedBranchId ? { buyerBranchId: selectedBranchId } : {}),
            deliveryNotes: buyerNotes.trim() || undefined,
            publishImmediately: true,
            items: [
              {
                title: selectedOffering.name,
                referenceOfferingId: selectedOffering.id,
                quantity: orderQty,
                unitOfMeasure: selectedOffering.unitOfMeasure,
              },
            ],
            recipients: [
              {
                vendorAccountId: profile.vendorAccountId,
                profileId: profile.profileId,
                ...(selectedLocationId ? { locationId: selectedLocationId } : {}),
              },
            ],
          }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload?.message || "Failed to submit quote request.");
        }
        setOrderSuccess({
          kind: "RFQ",
          reference: payload.rfqNumber || payload.id || "Submitted",
        });
      } else {
        const res = await fetch(`${getApiUrl()}/api/v1/buyer/vendor/orders`, {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify({
            vendorAccountId: profile.vendorAccountId,
            ...(selectedBranchId ? { buyerBranchId: selectedBranchId } : {}),
            profileId: profile.profileId,
            ...(selectedLocationId ? { locationId: selectedLocationId } : {}),
            ...(buyerNotes.trim() ? { buyerNotes: buyerNotes.trim() } : {}),
            items: [
              {
                offeringId: selectedOffering.id,
                quantity: orderQty,
              },
            ],
          }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload?.message || "Failed to place procurement order.");
        }
        setOrderSuccess({
          kind: "ORDER",
          reference: payload.orderNumber || payload.id || "Submitted",
          totalMinor: payload.totalMinor,
          currency: payload.currency || selectedOffering.currency,
        });
      }
      setConfirmingOrder(false);
    } catch (err: any) {
      setOrderError(err?.message || "Submission failed. Please try again.");
    } finally {
      setSubmittingOrder(false);
    }
  };

  if (loading && !profile) {
    return (
      <div className="space-y-4 p-6">
        <div className="h-36 animate-pulse rounded-2xl bg-slate-100" />
        <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="space-y-4">
        <Link
          href="/buyer/discover"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Discover Suppliers
        </Link>
        <div className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
          {error || "Supplier not found."}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="buyer-supplier-profile-page">
      <Link
        href="/buyer/discover"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Supplier Directory
      </Link>

      {/* Supplier Identity Header */}
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex items-start gap-4">
            {profile.logoUrl ? (
              <img
                src={profile.logoUrl}
                alt={profile.name}
                className="h-16 w-16 shrink-0 rounded-2xl border border-border-subtle object-cover"
              />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-border-subtle bg-secondary text-lg font-bold text-primary">
                {profile.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <h1 className="text-2xl font-bold text-text-primary">{profile.name}</h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Business Verification: {profile.businessIdentity.verificationStatus.replace(/_/g, " ")}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Catalogue: {profile.catalogueStatus}
                </span>
              </div>
              {profile.businessIdentity.abn && (
                <p className="mt-2 text-xs font-medium text-text-secondary">
                  ABN: {profile.businessIdentity.abn}
                </p>
              )}
              <p className="mt-2 max-w-2xl text-sm text-text-secondary">
                {profile.description || "Approved wholesale supplier on Jesmond Business."}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-stretch gap-2 self-start sm:items-end">
            <div className="flex flex-wrap items-center gap-2">
              <ChatWithVendorButton
                payload={{
                  contextType: "GENERAL",
                  vendorAccountId: profile.vendorAccountId,
                  profileId: profile.profileId,
                }}
                testId="chat-vendor-profile-btn"
              />
              <button
                type="button"
                disabled={!canManageSavedSuppliers || saving}
                onClick={toggleSave}
                title={
                  !canManageSavedSuppliers
                    ? "Requires buyer.saved_suppliers.manage permission"
                    : undefined
                }
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  profile.isSaved
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-border-subtle bg-white text-text-primary hover:bg-surface-muted"
                }`}
              >
                <Heart className={`h-4 w-4 ${profile.isSaved ? "fill-rose-500 text-rose-500" : ""}`} />
                {profile.isSaved ? "Saved Supplier" : "Save Supplier"}
              </button>
            </div>
            {saveError && (
              <p className="text-xs text-red-600" role="alert">
                {saveError}
              </p>
            )}
          </div>
        </div>

        {/* Branches & Locations */}
        {profile.locations.length > 0 && (
          <div className="mt-6 border-t border-border-subtle pt-5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-text-secondary">
              Branches & Locations
            </h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {profile.locations.map((loc) => (
                <div
                  key={loc.id}
                  className="rounded-xl border border-border-subtle bg-surface-muted p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between font-bold text-text-primary">
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-primary" />
                      {loc.name}
                    </span>
                    {loc.isPrimary && (
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold text-primary">
                        Primary
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-text-secondary">{loc.address}</p>
                  <p className="mt-0.5 text-text-secondary">
                    {[loc.suburb, loc.city, loc.state, loc.postcode]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Published Catalogue */}
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-text-primary">
              Published Product Catalogue ({profile.publishedOfferingsCount})
            </h2>
            <p className="text-xs text-text-secondary">
              Inspect published specifications, units, minimum order quantities, and wholesale pricing.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-text-secondary" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCatPage(1);
              }}
              placeholder="Search supplier catalogue..."
              className="w-full rounded-xl border border-border-subtle bg-white py-2 pl-9 pr-3 text-sm text-text-primary"
            />
          </div>
        </div>

        {catalogue.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-border-subtle p-10 text-center text-sm text-text-secondary">
            No matching published offerings found.
          </div>
        ) : (
          <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {catalogue.map((item) => {
              const primaryImage = item.media.find((m) => m.type === "IMAGE")?.url;
              return (
                <div
                  key={item.id}
                  data-testid={`catalogue-item-${item.id}`}
                  className="flex flex-col justify-between rounded-xl border border-border-subtle p-4 transition hover:border-primary/40"
                >
                  <div>
                    {primaryImage ? (
                      <img
                        src={primaryImage}
                        alt={item.name}
                        className="mb-3 h-36 w-full rounded-lg border border-border-subtle object-cover"
                      />
                    ) : (
                      <div className="mb-3 flex h-28 w-full items-center justify-center rounded-lg bg-surface-muted text-text-secondary">
                        <Package className="h-8 w-8 opacity-40" />
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-text-primary">{item.name}</h3>
                      {item.category && (
                        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-primary">
                          {item.category.name}
                        </span>
                      )}
                    </div>
                    {item.sku && (
                      <p className="mt-0.5 text-[11px] text-text-secondary">
                        SKU: {item.sku}
                      </p>
                    )}
                    <p className="mt-2 line-clamp-2 text-xs text-text-secondary">
                      {item.description || "Published wholesale offering."}
                    </p>
                  </div>

                  <div className="mt-4 space-y-2 border-t border-border-subtle pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-text-primary">
                        {formatPrice(item.basePriceMinor, item.currency, item.pricingModel)}
                      </span>
                      <span className="text-text-secondary">
                        per {item.unitOfMeasure} • MOQ {item.minOrderQty}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                        {item.availability.status.replace(/_/g, " ")}
                        {item.availability.availableQty !== null
                          ? ` (${item.availability.availableQty})`
                          : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => openOfferingModal(item)}
                        className="font-semibold text-primary hover:underline"
                      >
                        Inspect Details →
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {catTotalPages > 1 && (
          <div className="mt-5 flex items-center justify-between border-t border-border-subtle pt-4 text-xs">
            <span className="text-text-secondary">
              Page {catPage} of {catTotalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={catPage <= 1}
                onClick={() => setCatPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-border-subtle px-3 py-1 font-semibold disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={catPage >= catTotalPages}
                onClick={() => setCatPage((p) => p + 1)}
                className="rounded-lg border border-border-subtle px-3 py-1 font-semibold disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Product Detail Modal */}
      {selectedOffering && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          data-testid="offering-detail-modal"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-text-primary">
                  {selectedOffering.name}
                </h3>
                {selectedOffering.sku && (
                  <p className="text-xs text-text-secondary">
                    SKU: {selectedOffering.sku}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedOffering(null)}
                aria-label="Close product details"
                className="rounded-lg p-1 text-text-secondary hover:bg-surface-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {selectedOffering.media.length > 0 && (
              <div className="mt-4 grid grid-cols-2 gap-2">
                {selectedOffering.media
                  .filter((m) => m.type === "IMAGE")
                  .map((m) => (
                    <img
                      key={m.id}
                      src={m.url}
                      alt={selectedOffering.name}
                      className="h-36 w-full rounded-xl border border-border-subtle object-cover"
                    />
                  ))}
              </div>
            )}

            <p className="mt-4 text-sm text-text-secondary">
              {selectedOffering.description || "No additional description provided."}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-border-subtle bg-surface-muted p-4 text-xs">
              <div>
                <span className="text-text-secondary">Published Price</span>
                <p className="mt-0.5 font-bold text-text-primary">
                  {formatPrice(
                    selectedOffering.basePriceMinor,
                    selectedOffering.currency,
                    selectedOffering.pricingModel,
                  )}
                </p>
              </div>
              <div>
                <span className="text-text-secondary">Unit & MOQ</span>
                <p className="mt-0.5 font-bold text-text-primary">
                  {selectedOffering.unitOfMeasure} (Min {selectedOffering.minOrderQty})
                </p>
              </div>
              <div>
                <span className="text-text-secondary">Category</span>
                <p className="mt-0.5 font-semibold text-text-primary">
                  {selectedOffering.category?.name || "Uncategorized"}
                </p>
              </div>
              <div>
                <span className="text-text-secondary">Availability</span>
                {(() => {
                  const locAvail = resolveLocationAvailability(
                    selectedOffering,
                    selectedLocationId,
                  );
                  return (
                    <p className="mt-0.5 font-semibold text-text-primary">
                      {locAvail.status.replace(/_/g, " ")}
                      {locAvail.availableQty !== null
                        ? ` (${locAvail.availableQty} available)`
                        : ""}
                    </p>
                  );
                })()}
              </div>
            </div>

            {selectedOffering.priceTiers.length > 0 && (
              <div className="mt-4">
                <h4 className="text-xs font-bold uppercase tracking-wide text-text-secondary">
                  Volume Pricing Tiers
                </h4>
                <div className="mt-2 divide-y divide-border-subtle rounded-xl border border-border-subtle text-xs">
                  {selectedOffering.priceTiers.map((tier) => (
                    <div
                      key={tier.id}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <span>
                        {tier.minQty}
                        {tier.maxQty ? ` - ${tier.maxQty}` : "+"} {selectedOffering.unitOfMeasure}
                      </span>
                      <span className="font-bold text-text-primary">
                        {formatPrice(
                          tier.unitPriceMinor,
                          selectedOffering.currency,
                          "FIXED",
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!canPlaceVendorOrders ? (
              <div
                className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
                data-testid={
                  isBuyerVerified
                    ? "offering-permission-order-notice"
                    : "offering-verification-order-notice"
                }
              >
                {isBuyerVerified
                  ? "Your account does not have permission to place vendor orders. Contact an organization administrator."
                  : "Business verification is required before placing vendor orders for this offering."}
              </div>
            ) : orderSuccess ? (
              <div
                className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900"
                data-testid="procurement-submission-success"
              >
                <p className="font-bold text-sm">
                  {orderSuccess.kind === "ORDER"
                    ? "Procurement Order Placed"
                    : "Quote Request (RFQ) Submitted"}
                </p>
                <p className="mt-1">
                  Reference:{" "}
                  <span className="font-mono font-bold">{orderSuccess.reference}</span>
                </p>
                {orderSuccess.totalMinor !== undefined && orderSuccess.currency && (
                  <p className="mt-0.5">
                    Order Total:{" "}
                    <span className="font-semibold">
                      {formatPrice(orderSuccess.totalMinor, orderSuccess.currency, "FIXED")}
                    </span>
                  </p>
                )}
                {orderSuccess.kind === "ORDER" && (
                  <div className="mt-3">
                    <Link
                      href="/portal/buyer/orders"
                      className="inline-flex items-center rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
                    >
                      View Order History →
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-5 space-y-3 rounded-xl border border-border-subtle bg-surface-muted/60 p-4">
                <h4 className="text-xs font-bold uppercase tracking-wide text-text-primary">
                  {selectedOffering.pricingModel === "QUOTE_REQUIRED"
                    ? "Request Quote (RFQ)"
                    : "Place Procurement Order"}
                </h4>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="procurement-qty"
                      className="block text-xs font-semibold text-text-secondary"
                    >
                      Quantity ({selectedOffering.unitOfMeasure}) — MOQ {selectedOffering.minOrderQty}
                    </label>
                    <input
                      id="procurement-qty"
                      type="number"
                      min={Math.max(1, selectedOffering.minOrderQty || 1)}
                      step={1}
                      value={orderQty}
                      onChange={(e) => {
                        setOrderQty(Number(e.target.value));
                        setConfirmingOrder(false);
                      }}
                      className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    />
                  </div>

                  {profile.locations.length > 0 && (
                    <div>
                      <label
                        htmlFor="procurement-location"
                        className="block text-xs font-semibold text-text-secondary"
                      >
                        Supplier Location
                      </label>
                      <select
                        id="procurement-location"
                        value={selectedLocationId}
                        onChange={(e) => setSelectedLocationId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                      >
                        {profile.locations.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {buyerBranchIds.length > 0 && (
                    <div>
                      <label
                        htmlFor="procurement-buyer-branch"
                        className="block text-xs font-semibold text-text-secondary"
                      >
                        Buyer Branch
                      </label>
                      <select
                        id="procurement-buyer-branch"
                        value={selectedBranchId}
                        onChange={(e) => setSelectedBranchId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                      >
                        {buyerOrgAdmin && <option value="">Organization-wide</option>}
                        {buyerBranchIds.map((bId) => (
                          <option key={bId} value={bId}>
                            {buyerBranchNames[bId] || `Branch ${bId.slice(0, 8)}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="procurement-notes"
                    className="block text-xs font-semibold text-text-secondary"
                  >
                    Order / Delivery Notes (Optional)
                  </label>
                  <textarea
                    id="procurement-notes"
                    rows={2}
                    maxLength={2000}
                    value={buyerNotes}
                    onChange={(e) => setBuyerNotes(e.target.value)}
                    placeholder="Delivery instructions or reference notes..."
                    className="mt-1 w-full rounded-lg border border-border-subtle bg-white px-3 py-2 text-xs text-text-primary focus:border-primary focus:outline-none"
                  />
                </div>

                {selectedOffering.pricingModel !== "QUOTE_REQUIRED" && (() => {
                  const unitMinor = resolveUnitPriceMinor(selectedOffering, orderQty);
                  const estTotal =
                    unitMinor !== null && Number.isFinite(orderQty) && orderQty > 0
                      ? unitMinor * orderQty
                      : null;
                  return (
                    <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs border border-border-subtle">
                      <span className="text-text-secondary">Estimated Subtotal</span>
                      <span className="font-bold text-text-primary">
                        {estTotal !== null
                          ? formatPrice(estTotal, selectedOffering.currency, "FIXED")
                          : "—"}
                      </span>
                    </div>
                  );
                })()}

                {orderError && (
                  <div
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                    data-testid="procurement-submission-error"
                  >
                    {orderError}
                  </div>
                )}

                {selectedOffering.pricingModel === "QUOTE_REQUIRED" ? (
                  <button
                    type="button"
                    disabled={submittingOrder}
                    onClick={handleSubmitOrderOrRfq}
                    className="inline-flex w-full items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary/90 disabled:opacity-50"
                  >
                    {submittingOrder ? "Submitting Quote Request..." : "Request Quote (RFQ)"}
                  </button>
                ) : !confirmingOrder ? (
                  <button
                    type="button"
                    disabled={submittingOrder}
                    onClick={() => {
                      setOrderError(null);
                      const minQty = Math.max(1, selectedOffering.minOrderQty || 1);
                      if (!Number.isInteger(orderQty) || orderQty < minQty) {
                        setOrderError(
                          `Quantity must be a whole number of at least ${minQty} ${selectedOffering.unitOfMeasure}.`,
                        );
                        return;
                      }
                      if (selectedOffering.inventoryMode === "FULL_INVENTORY") {
                        const locAvail = resolveLocationAvailability(
                          selectedOffering,
                          selectedLocationId,
                        );
                        const avail = locAvail.availableQty;
                        if (locAvail.status === "OUT_OF_STOCK" || avail === 0) {
                          setOrderError("This product is currently out of stock at the selected location.");
                          return;
                        }
                        if (typeof avail === "number" && orderQty > avail) {
                          setOrderError(
                            `Requested quantity (${orderQty}) exceeds available vendor stock (${avail} ${selectedOffering.unitOfMeasure}).`,
                          );
                          return;
                        }
                      }
                      setConfirmingOrder(true);
                    }}
                    className="inline-flex w-full items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary/90 disabled:opacity-50"
                  >
                    Review & Place Procurement Order
                  </button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-primary/30 bg-white p-3 text-xs">
                    <p className="font-semibold text-text-primary">
                      Confirm order of {orderQty} {selectedOffering.unitOfMeasure} from{" "}
                      {profile.name}?
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={submittingOrder}
                        onClick={handleSubmitOrderOrRfq}
                        className="flex-1 rounded-lg bg-primary px-3 py-2 font-semibold text-white hover:bg-primary/90 disabled:opacity-50"
                      >
                        {submittingOrder ? "Placing Order..." : "Confirm & Place Order"}
                      </button>
                      <button
                        type="button"
                        disabled={submittingOrder}
                        onClick={() => setConfirmingOrder(false)}
                        className="rounded-lg border border-border-subtle px-3 py-2 font-semibold text-text-secondary hover:bg-surface-muted"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
