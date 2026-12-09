"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Compass,
  Heart,
  MapPin,
  Package,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

interface SavedSupplierItem {
  id: string;
  vendorAccountId: string;
  profileId: string | null;
  name: string;
  logoUrl: string | null;
  description: string | null;
  abn: string | null;
  verificationStatus: string;
  publishedOfferingsCount: number;
  primaryLocation: {
    name: string;
    suburb: string | null;
    city: string | null;
    state: string | null;
    postcode: string | null;
  } | null;
  notes: string | null;
  savedAt: string;
}

export default function BuyerSavedSuppliersPage() {
  const [items, setItems] = useState<SavedSupplierItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadSaved = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/buyer/saved-suppliers`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || "Failed to load saved suppliers.");
      }
      const data = await res.json();
      setItems(data.items ?? []);
    } catch (err: any) {
      setError(err?.message || "Failed to load saved suppliers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSaved();
  }, [loadSaved]);

  const removeSupplier = async (vendorAccountId: string) => {
    if (removingId) return;
    setRemovingId(vendorAccountId);
    setActionError(null);
    try {
      const res = await fetch(
        `${getApiUrl()}/api/v1/buyer/saved-suppliers/${vendorAccountId}`,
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
        prev.filter((item) => item.vendorAccountId !== vendorAccountId),
      );
    } catch (err: any) {
      setActionError(err?.message || "Unable to remove saved supplier.");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="buyer-saved-suppliers-page">
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-text-primary">Saved Suppliers</h1>
            <p className="mt-1 text-sm text-text-secondary">
              Suppliers bookmarked by your organization for quick catalogue access.
            </p>
          </div>
          <Link
            href="/buyer/discover"
            className="inline-flex items-center gap-2 self-start rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90"
          >
            <Compass className="h-4 w-4" />
            Discover More Suppliers
          </Link>
        </div>
      </div>

      {actionError && (
        <div
          className="rounded-2xl border border-red-200 bg-white p-4 text-sm text-red-700"
          data-testid="saved-suppliers-action-error"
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
        <div className="grid gap-4 md:grid-cols-2">
          {[1, 2].map((n) => (
            <div key={n} className="h-40 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-subtle bg-white p-12 text-center">
          <Heart className="mx-auto h-10 w-10 text-rose-400" />
          <h2 className="mt-3 text-base font-bold text-text-primary">
            No saved suppliers yet
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Browse the Supplier Directory and save suppliers to access them quickly here.
          </p>
          <Link
            href="/buyer/discover"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white"
          >
            Explore Suppliers <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((item) => {
            const targetId = item.profileId || item.vendorAccountId;
            const locText = item.primaryLocation
              ? [
                  item.primaryLocation.suburb,
                  item.primaryLocation.city,
                  item.primaryLocation.state,
                ]
                  .filter(Boolean)
                  .join(", ") || item.primaryLocation.name
              : null;

            return (
              <div
                key={item.id}
                data-testid={`saved-supplier-${item.vendorAccountId}`}
                className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-white p-5 shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {item.logoUrl ? (
                        <img
                          src={item.logoUrl}
                          alt={item.name}
                          className="h-12 w-12 shrink-0 rounded-xl border border-border-subtle object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-secondary text-sm font-bold text-primary">
                          {item.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-bold text-text-primary">
                          {item.name}
                        </h2>
                        <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {item.verificationStatus.replace(/_/g, " ")}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={removingId === item.vendorAccountId}
                      onClick={() => removeSupplier(item.vendorAccountId)}
                      aria-label={`Remove ${item.name}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </div>

                  {item.description && (
                    <p className="mt-3 line-clamp-2 text-xs text-text-secondary">
                      {item.description}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-4 text-xs text-text-secondary">
                    {locText && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-primary" />
                        {locText}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Package className="h-3.5 w-3.5 text-primary" />
                      {item.publishedOfferingsCount} offerings
                    </span>
                  </div>
                </div>

                <div className="mt-4 border-t border-border-subtle pt-3">
                  <Link
                    href={`/buyer/suppliers/${targetId}`}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
                  >
                    View Supplier Profile & Catalogue
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
