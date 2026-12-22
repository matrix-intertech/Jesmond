"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Eye,
  EyeOff,
  Filter,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Store,
  X,
} from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import AdminAddVendorModal from "@/components/admin/AdminAddVendorModal";
import { buildAuthHeaders, clearAuth, hasBrowserAuth } from "@/utils/auth";
import { getApiUrl, handleApiError } from "@/utils/api";

const API_BASE = getApiUrl();

export type DirectoryMode = "businesses" | "vendors";

export interface DirectoryRow {
  id: string;
  name: string;
  businessCategory: string;
  type: string;
  abn: string | null;
  abnExempt: boolean;
  abnExemptionStatus: string;
  verificationStatus: string;
  isProfileCompleted: boolean;
  orgStatus: string;
  isPubliclyVisible: boolean;
  state: string | null;
  city: string | null;
  branchCount: number;
  officeCount: number;
  vendorAccountId?: string | null;
  vendorAccountStatus?: string | null;
  vendorVerifiedAt?: string | null;
  createdAt: string;
}

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const BUSINESS_CATEGORIES = [
  "RETAIL",
  "SERVICES",
  "FOOD",
  "MECHANICS",
  "RENTALS",
];

const VERIFICATION_STATUSES = [
  "NOT_SUBMITTED",
  "PENDING_REVIEW",
  "PARTIALLY_VERIFIED",
  "VERIFIED",
  "ACTION_REQUIRED",
  "REJECTED",
];

const ORG_STATUSES = ["PENDING", "VERIFIED", "REJECTED", "SUSPENDED"];

const ABN_EXEMPTION_STATUSES = [
  "NOT_REQUESTED",
  "PENDING_REVIEW",
  "MORE_INFO_REQUIRED",
  "APPROVED",
  "REJECTED",
];

const AU_STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];

function formatLabel(value: string) {
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function StatusPill({
  value,
  toneMap,
}: {
  value: string;
  toneMap: Record<string, string>;
}) {
  const cls =
    toneMap[value] ?? "bg-surface-muted text-text-secondary border-border";
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cls}`}
    >
      {formatLabel(value)}
    </span>
  );
}

const ORG_STATUS_TONES: Record<string, string> = {
  VERIFIED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  SUSPENDED: "bg-red-50 text-red-700 border-red-200",
};

const VERIFICATION_TONES: Record<string, string> = {
  VERIFIED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PENDING_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  PARTIALLY_VERIFIED: "bg-blue-50 text-blue-800 border-blue-200",
  ACTION_REQUIRED: "bg-orange-50 text-orange-800 border-orange-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  NOT_SUBMITTED: "bg-surface-muted text-text-secondary border-border",
};

const ABN_EXEMPTION_TONES: Record<string, string> = {
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PENDING_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  MORE_INFO_REQUIRED: "bg-orange-50 text-orange-800 border-orange-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  NOT_REQUESTED: "bg-surface-muted text-text-secondary border-border",
};

const VENDOR_STATUS_TONES: Record<string, string> = {
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PENDING_ONBOARDING: "bg-slate-100 text-slate-700 border-slate-200",
  PENDING_VERIFICATION: "bg-amber-50 text-amber-800 border-amber-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  SUSPENDED: "bg-red-50 text-red-700 border-red-200",
  DEACTIVATED: "bg-surface-muted text-text-secondary border-border",
};

export default function AdminDirectoryView({ mode }: { mode: DirectoryMode }) {
  const router = useRouter();
  const isVendors = mode === "vendors";
  const endpoint = isVendors ? "/api/v1/admin/vendors" : "/api/v1/admin/businesses";
  const baseHref = isVendors ? "/admin/vendors" : "/admin/businesses";
  const singularLabel = isVendors ? "vendor" : "business";
  const pluralLabel = isVendors ? "vendors" : "businesses";

  const [rows, setRows] = useState<DirectoryRow[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({
    total: 0,
    page: 1,
    limit: 20,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [businessCategory, setBusinessCategory] = useState("");
  const [verificationStatus, setVerificationStatus] = useState("");
  const [orgStatus, setOrgStatus] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [abnExemptionStatus, setAbnExemptionStatus] = useState("");
  const [page, setPage] = useState(1);
  const [showAddVendor, setShowAddVendor] = useState(false);

  const hasActiveFilters = Boolean(
    search ||
      businessCategory ||
      verificationStatus ||
      orgStatus ||
      stateFilter ||
      abnExemptionStatus,
  );

  const fetchRows = useCallback(async () => {
    if (!hasBrowserAuth()) {
      clearAuth();
      router.replace("/login");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: "20",
      });
      if (search) params.set("search", search);
      if (businessCategory) params.set("businessCategory", businessCategory);
      if (verificationStatus) {
        params.set("verificationStatus", verificationStatus);
      }
      if (orgStatus) params.set("orgStatus", orgStatus);
      if (stateFilter) params.set("state", stateFilter);
      if (abnExemptionStatus) {
        params.set("abnExemptionStatus", abnExemptionStatus);
      }

      const res = await fetch(`${API_BASE}${endpoint}?${params}`, {
        headers: buildAuthHeaders(),
      });
      const status = await handleApiError(res, () => {
        clearAuth();
        router.replace("/login");
      });

      if (status === "ok") {
        const json = await res.json();
        setRows(json.data ?? []);
        setMeta(
          json.meta ?? {
            total: 0,
            page: 1,
            limit: 20,
            totalPages: 1,
          },
        );
      } else if (status === "forbidden") {
        setError(
          `You do not have permission to view the ${pluralLabel} directory.`,
        );
      } else {
        setError(`Failed to load ${pluralLabel} directory.`);
      }
    } catch {
      setError(`An unexpected error occurred while loading ${pluralLabel}.`);
    } finally {
      setLoading(false);
    }
  }, [
    router,
    endpoint,
    pluralLabel,
    page,
    search,
    businessCategory,
    verificationStatus,
    orgStatus,
    stateFilter,
    abnExemptionStatus,
  ]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const handleClearFilters = () => {
    setSearchInput("");
    setSearch("");
    setBusinessCategory("");
    setVerificationStatus("");
    setOrgStatus("");
    setStateFilter("");
    setAbnExemptionStatus("");
    setPage(1);
  };

  const startIndex = meta.total === 0 ? 0 : (meta.page - 1) * meta.limit + 1;
  const endIndex = Math.min(meta.page * meta.limit, meta.total);

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader
          title={isVendors ? "Vendors Directory" : "Businesses Directory"}
          description={
            isVendors
              ? "Browse and search all registered vendor organizations, regardless of verification status or public visibility."
              : "Browse and search all registered businesses, including pending, unverified, and private organizations."
          }
        />
        {isVendors && (
          <button
            type="button"
            onClick={() => setShowAddVendor(true)}
            data-testid="admin-add-vendor-btn"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-90 sm:mt-1"
          >
            <Plus size={16} />
            Add Vendor
          </button>
        )}
      </div>

      {isVendors && (
        <AdminAddVendorModal
          open={showAddVendor}
          onClose={() => setShowAddVendor(false)}
          onCreated={() => {
            setPage(1);
            void fetchRows();
          }}
        />
      )}

      {/* Search & Filters Card */}
      <section className="bg-surface-card border border-border rounded-xl p-4 sm:p-5 mb-6 shadow-sm">
        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-col sm:flex-row gap-3 mb-4"
        >
          <div className="relative flex-1">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={
                isVendors
                  ? "Search by vendor name or ABN..."
                  : "Search by business name or ABN..."
              }
              aria-label={
                isVendors
                  ? "Search by vendor name or ABN"
                  : "Search by business name or ABN"
              }
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-border rounded-lg text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover transition-colors"
          >
            <Search size={15} />
            Search
          </button>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 border border-border text-text-secondary text-sm font-medium rounded-lg hover:bg-surface-muted transition-colors"
            >
              <X size={15} />
              Clear filters
            </button>
          )}
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label
              htmlFor="filter-category"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Category
            </label>
            <select
              id="filter-category"
              value={businessCategory}
              onChange={(e) => {
                setBusinessCategory(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            >
              <option value="">All Categories</option>
              {BUSINESS_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {formatLabel(cat)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-verification"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Verification Status
            </label>
            <select
              id="filter-verification"
              value={verificationStatus}
              onChange={(e) => {
                setVerificationStatus(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            >
              <option value="">All Verification</option>
              {VERIFICATION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {formatLabel(st)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-org-status"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Organization Status
            </label>
            <select
              id="filter-org-status"
              value={orgStatus}
              onChange={(e) => {
                setOrgStatus(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            >
              <option value="">All Org Statuses</option>
              {ORG_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {formatLabel(st)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-state"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              State
            </label>
            <select
              id="filter-state"
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            >
              <option value="">All States</option>
              {AU_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-abn-exemption"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              ABN Exemption
            </label>
            <select
              id="filter-abn-exemption"
              value={abnExemptionStatus}
              onChange={(e) => {
                setAbnExemptionStatus(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            >
              <option value="">All ABN Exemptions</option>
              {ABN_EXEMPTION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {formatLabel(st)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-1">
        <p className="text-sm text-text-secondary">
          {loading ? (
            `Loading ${pluralLabel}...`
          ) : (
            <>
              Showing{" "}
              <span className="font-semibold text-text-primary">
                {startIndex}
              </span>
              {" – "}
              <span className="font-semibold text-text-primary">{endIndex}</span>{" "}
              of{" "}
              <span className="font-semibold text-text-primary">
                {meta.total}
              </span>{" "}
              {meta.total === 1 ? singularLabel : pluralLabel}
            </>
          )}
        </p>
        <div className="inline-flex items-center gap-1.5 text-xs text-text-muted">
          <Filter size={13} />
          <span>
            {isVendors
              ? "Vendor organizations only (includes pending, unverified & private)"
              : "Normal businesses only (excludes vendor organizations)"}
          </span>
        </div>
      </div>

      {/* Error State */}
      {error && !loading && (
        <div className="bg-surface-card border border-rose-200 rounded-xl p-8 text-center mb-6">
          <p className="text-rose-700 font-semibold mb-3">{error}</p>
          <button
            type="button"
            onClick={fetchRows}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover transition-colors"
          >
            <RefreshCw size={15} />
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="bg-surface-card border border-border rounded-xl overflow-hidden shadow-sm">
          <div className="divide-y divide-border">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-pulse"
              >
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-surface-muted rounded w-1/3" />
                  <div className="h-3 bg-surface-muted rounded w-1/4" />
                </div>
                <div className="flex gap-2">
                  <div className="h-6 w-20 bg-surface-muted rounded-full" />
                  <div className="h-6 w-20 bg-surface-muted rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && rows.length === 0 && (
        <div className="bg-surface-card border border-border rounded-xl p-10 text-center shadow-sm">
          <div className="w-12 h-12 rounded-full bg-surface-lavender text-primary flex items-center justify-center mx-auto mb-3">
            {isVendors ? <Store size={24} /> : <Building2 size={24} />}
          </div>
          <h3 className="text-base font-semibold text-text-primary mb-1">
            No {pluralLabel} found
          </h3>
          <p className="text-sm text-text-secondary mb-4">
            {hasActiveFilters
              ? `No ${pluralLabel} match your current search or filter criteria.`
              : `There are no registered ${pluralLabel} yet.`}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover transition-colors"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* Data Table (Desktop) & Cards (Mobile) */}
      {!loading && !error && rows.length > 0 && (
        <>
          <div className="hidden lg:block bg-surface-card border border-border rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-surface-muted">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      {isVendors ? "Vendor" : "Business"}
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Category / Type
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      ABN &amp; Exemption
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Verification
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      {isVendors ? "Statuses" : "Org Status"}
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Visibility
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Location
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Created
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-white">
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => router.push(`${baseHref}/${row.id}`)}
                      className="hover:bg-surface-muted/60 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3.5">
                        <Link
                          href={`${baseHref}/${row.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-semibold text-primary hover:underline block"
                        >
                          {row.name}
                        </Link>
                        <span className="text-xs text-text-muted">
                          {row.branchCount}{" "}
                          {row.branchCount === 1 ? "branch" : "branches"}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-sm">
                        <div className="font-medium text-text-primary">
                          {formatLabel(row.businessCategory)}
                        </div>
                        <div className="text-xs text-text-secondary">
                          {formatLabel(row.type)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-sm">
                        <div className="font-mono text-xs text-text-primary mb-1">
                          {row.abn || (row.abnExempt ? "ABN Exempt" : "—")}
                        </div>
                        <StatusPill
                          value={row.abnExemptionStatus}
                          toneMap={ABN_EXEMPTION_TONES}
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusPill
                          value={row.verificationStatus}
                          toneMap={VERIFICATION_TONES}
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-col items-start gap-1">
                          <StatusPill
                            value={row.orgStatus}
                            toneMap={ORG_STATUS_TONES}
                          />
                          {isVendors && row.vendorAccountStatus && (
                            <StatusPill
                              value={row.vendorAccountStatus}
                              toneMap={VENDOR_STATUS_TONES}
                            />
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium">
                        {row.isPubliclyVisible ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <Eye size={14} /> Public
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-text-secondary">
                            <EyeOff size={14} /> Private
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-sm text-text-secondary">
                        {row.city || row.state ? (
                          <span>
                            {[row.city, row.state].filter(Boolean).join(", ")}
                          </span>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-text-secondary whitespace-nowrap">
                        {new Date(row.createdAt).toLocaleDateString("en-AU", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile / Tablet Cards */}
          <div className="lg:hidden space-y-3">
            {rows.map((row) => (
              <Link
                key={row.id}
                href={`${baseHref}/${row.id}`}
                className="block bg-surface-card border border-border rounded-xl p-4 shadow-sm hover:border-primary/40 transition-colors"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div>
                    <h3 className="font-semibold text-primary text-base">
                      {row.name}
                    </h3>
                    <p className="text-xs text-text-secondary">
                      {formatLabel(row.businessCategory)} •{" "}
                      {formatLabel(row.type)}
                    </p>
                  </div>
                  <StatusPill
                    value={row.orgStatus}
                    toneMap={ORG_STATUS_TONES}
                  />
                </div>

                <div className="flex flex-wrap gap-2 my-2.5">
                  {isVendors && row.vendorAccountStatus && (
                    <StatusPill
                      value={row.vendorAccountStatus}
                      toneMap={VENDOR_STATUS_TONES}
                    />
                  )}
                  <StatusPill
                    value={row.verificationStatus}
                    toneMap={VERIFICATION_TONES}
                  />
                  <StatusPill
                    value={row.abnExemptionStatus}
                    toneMap={ABN_EXEMPTION_TONES}
                  />
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-muted text-text-secondary border border-border">
                    {row.isPubliclyVisible ? (
                      <>
                        <Eye size={12} /> Public
                      </>
                    ) : (
                      <>
                        <EyeOff size={12} /> Private
                      </>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle text-xs text-text-secondary">
                  <span>
                    ABN: <span className="font-mono">{row.abn || "—"}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={12} />
                    {[row.city, row.state].filter(Boolean).join(", ") || "—"}
                  </span>
                  <span>
                    {new Date(row.createdAt).toLocaleDateString("en-AU")}
                  </span>
                </div>
              </Link>
            ))}
          </div>

          {/* Pagination */}
          {meta.totalPages > 1 && (
            <div className="mt-6 flex items-center justify-between bg-surface-card border border-border rounded-xl px-4 py-3">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(p - 1, 1))}
                className="px-3.5 py-1.5 text-sm font-medium rounded-lg border border-border text-text-primary hover:bg-surface-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Previous
              </button>
              <span className="text-sm text-text-secondary">
                Page{" "}
                <span className="font-semibold text-text-primary">
                  {meta.page}
                </span>{" "}
                of{" "}
                <span className="font-semibold text-text-primary">
                  {meta.totalPages}
                </span>
              </span>
              <button
                type="button"
                disabled={meta.page >= meta.totalPages}
                onClick={() => setPage((p) => Math.min(p + 1, meta.totalPages))}
                className="px-3.5 py-1.5 text-sm font-medium rounded-lg border border-border text-text-primary hover:bg-surface-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
