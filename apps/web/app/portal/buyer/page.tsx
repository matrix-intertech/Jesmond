"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Compass,
  Heart,
  ShieldCheck,
  Tag,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

interface BuyerDashboardData {
  user: {
    id: string;
    email: string;
    orgRole: string;
  };
  organization: {
    id: string;
    name: string;
    abn: string | null;
    orgType: string;
    businessCategory: string;
    status: string;
  };
  verification: {
    overallStatus: string;
    isVerified: boolean;
  };
  buyerEligibility: {
    isEligible: boolean;
    canBrowseVendors?: boolean;
    canPlaceVendorOrders?: boolean;
    canDiscoverSuppliers: boolean;
    canSubmitRfqAndProcure: boolean;
    ineligibleReason: string | null;
  };
  branchContext: {
    retailBranchId: string | null;
    branchIds: string[];
  };
  summary: {
    savedSuppliersCount: number;
    publishedSuppliersCount: number;
  };
  recentSavedSuppliers: Array<{
    id: string;
    vendorAccountId: string;
    profileId: string | null;
    name: string;
    logoUrl: string | null;
    description: string | null;
    verificationStatus: string;
    savedAt: string;
  }>;
  featuredCategories: Array<{
    id: string;
    name: string;
    slug: string;
  }>;
}

const VERIFICATION_LABELS: Record<string, { label: string; className: string }> = {
  VERIFIED: {
    label: "Verified Business",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  PARTIALLY_VERIFIED: {
    label: "Partially Verified",
    className: "bg-amber-50 text-amber-700 border-amber-200",
  },
  PENDING_REVIEW: {
    label: "Verification Pending Review",
    className: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  ACTION_REQUIRED: {
    label: "Action Required",
    className: "bg-orange-100 text-orange-700 border-orange-200",
  },
  REJECTED: {
    label: "Verification Rejected",
    className: "bg-red-50 text-red-700 border-red-200",
  },
  NOT_SUBMITTED: {
    label: "Verification Not Submitted",
    className: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

export default function BuyerDashboardPage() {
  const [data, setData] = useState<BuyerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch(`${getApiUrl()}/api/v1/buyer/dashboard`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        });
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.message || "Failed to load Buyer Workspace.");
        }
        const json = (await res.json()) as BuyerDashboardData;
        if (active) setData(json);
      } catch (err: any) {
        if (active) setError(err?.message || "Failed to load Buyer Workspace.");
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-4 p-6">
        <div className="h-28 animate-pulse rounded-2xl bg-slate-100" />
        <div className="grid gap-4 md:grid-cols-3">
          <div className="h-28 animate-pulse rounded-2xl bg-slate-100" />
          <div className="h-28 animate-pulse rounded-2xl bg-slate-100" />
          <div className="h-28 animate-pulse rounded-2xl bg-slate-100" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
        {error || "Unable to load Buyer Dashboard."}
      </div>
    );
  }

  const verStyle =
    VERIFICATION_LABELS[data.verification.overallStatus] ??
    VERIFICATION_LABELS.NOT_SUBMITTED;

  return (
    <div className="space-y-6" data-testid="buyer-dashboard-page">
      {/* Welcome Banner */}
      <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-primary">
              Jesmond B2B Buyer Marketplace
            </p>
            <h1 className="mt-1 text-2xl font-bold text-text-primary">
              Welcome, {data.organization.name}
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Discover verified Australian wholesale suppliers, inspect published catalogues, and bookmark trusted partners.
            </p>
          </div>
          {data.buyerEligibility.canDiscoverSuppliers && (
            <div className="flex flex-wrap gap-3">
              <Link
                href="/buyer/discover"
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90"
              >
                <Compass className="h-4 w-4" />
                Discover Suppliers
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/buyer/saved-suppliers"
                className="inline-flex items-center gap-2 rounded-xl border border-border-subtle bg-white px-4 py-2.5 text-sm font-semibold text-text-primary transition hover:bg-surface-muted"
              >
                <Heart className="h-4 w-4 text-rose-500" />
                Saved Suppliers ({data.summary.savedSuppliersCount})
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Onboarding / Ineligible State */}
      {!data.buyerEligibility.isEligible && (
        <div
          className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6"
          data-testid="buyer-onboarding-banner"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="space-y-2">
              <h2 className="text-base font-bold text-amber-900">
                Complete Business Approval to Unlock Supplier Discovery
              </h2>
              <p className="text-sm text-amber-800">
                {data.buyerEligibility.ineligibleReason ||
                  "Basic business approval is required before browsing the B2B supplier directory."}
              </p>
              <Link
                href="/portal/business/verification"
                className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
              >
                <ShieldCheck className="h-4 w-4" />
                Review Verification & Onboarding
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Organization & Verification Status Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-border-subtle bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-secondary">
            <Building2 className="h-4 w-4 text-primary" />
            Organization Context
          </div>
          <p className="mt-2 text-base font-bold text-text-primary">{data.organization.name}</p>
          <p className="mt-1 text-xs text-text-secondary">
            Category: {data.organization.businessCategory} • Status: {data.organization.status}
          </p>
          {data.organization.abn && (
            <p className="mt-1 text-xs text-text-secondary">ABN: {data.organization.abn}</p>
          )}
        </div>

        <div className="rounded-2xl border border-border-subtle bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-secondary">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Verification Status
          </div>
          <div className="mt-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${verStyle.className}`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {verStyle.label}
            </span>
          </div>
          {!(data.buyerEligibility.canPlaceVendorOrders ?? data.buyerEligibility.canSubmitRfqAndProcure) && (() => {
            const isBuyerVerified =
              data.organization.status === "VERIFIED" &&
              Boolean(data.verification.isVerified);
            return (
              <div
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
                data-testid={
                  isBuyerVerified
                    ? "buyer-permission-order-notice"
                    : "buyer-verification-order-notice"
                }
              >
                {isBuyerVerified ? (
                  <span>
                    Your business is verified, but your account does not have permission to place vendor orders. Contact an organization administrator.
                  </span>
                ) : (
                  <>
                    <span>
                      Your business can browse approved vendors and catalogues. Complete business verification before placing vendor orders.
                    </span>
                    <Link
                      href="/portal/business/verification"
                      className="font-semibold text-amber-800 underline hover:text-amber-950"
                    >
                      Verify Business →
                    </Link>
                  </>
                )}
              </div>
            );
          })()}
          <p className="mt-2 text-xs text-text-secondary">
            {(data.buyerEligibility.canPlaceVendorOrders ?? data.buyerEligibility.canSubmitRfqAndProcure)
              ? "Verified for vendor ordering and full procurement workflows."
              : data.organization.status === "VERIFIED" && Boolean(data.verification.isVerified)
                ? "Read-only vendor discovery active; contact an organization administrator for vendor ordering permission."
                : "Read-only vendor discovery active; business verification is required before placing vendor orders."}
          </p>
        </div>

        <div className="rounded-2xl border border-border-subtle bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-secondary">
            <Compass className="h-4 w-4 text-primary" />
            Marketplace Snapshot
          </div>
          <div className="mt-2 flex items-baseline gap-6">
            <div>
              <p className="text-2xl font-bold text-text-primary">
                {data.summary.publishedSuppliersCount}
              </p>
              <p className="text-xs text-text-secondary">Published Suppliers</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-primary">
                {data.summary.savedSuppliersCount}
              </p>
              <p className="text-xs text-text-secondary">Saved Partners</p>
            </div>
          </div>
        </div>
      </div>

      {/* Featured Categories */}
      {data.buyerEligibility.isEligible && data.featuredCategories.length > 0 && (
        <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-text-primary">Browse by Category</h2>
            <Link
              href="/buyer/discover"
              className="text-xs font-semibold text-primary hover:underline"
            >
              View all suppliers →
            </Link>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {data.featuredCategories.map((cat) => (
              <Link
                key={cat.id}
                href={`/buyer/discover?categoryId=${cat.id}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-muted px-3.5 py-1.5 text-xs font-semibold text-text-primary transition hover:border-primary/40 hover:bg-secondary"
              >
                <Tag className="h-3.5 w-3.5 text-primary" />
                {cat.name}
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Recent Saved Suppliers */}
      {data.buyerEligibility.isEligible && (
        <div className="rounded-2xl border border-border-subtle bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-text-primary">Saved Suppliers</h2>
            <Link
              href="/buyer/saved-suppliers"
              className="text-xs font-semibold text-primary hover:underline"
            >
              Manage saved suppliers →
            </Link>
          </div>

          {data.recentSavedSuppliers.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-border-subtle p-6 text-center">
              <p className="text-sm text-text-secondary">
                No suppliers saved yet. Explore the directory to bookmark suppliers for your organization.
              </p>
              <Link
                href="/buyer/discover"
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
              >
                Explore Supplier Directory
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {data.recentSavedSuppliers.map((supplier) => (
                <Link
                  key={supplier.id}
                  href={`/buyer/suppliers/${supplier.profileId || supplier.vendorAccountId}`}
                  className="flex items-center justify-between rounded-xl border border-border-subtle p-4 transition hover:border-primary/40 hover:bg-surface-muted"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-text-primary">{supplier.name}</p>
                    <p className="mt-0.5 truncate text-xs text-text-secondary">
                      {supplier.description || "Verified B2B supplier"}
                    </p>
                  </div>
                  <ArrowRight className="ml-3 h-4 w-4 shrink-0 text-primary" />
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
