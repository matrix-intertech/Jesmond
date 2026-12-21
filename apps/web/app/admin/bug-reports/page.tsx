"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bug, RefreshCw, Search, X } from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import { buildAuthHeaders, clearAuth, hasBrowserAuth } from "@/utils/auth";
import { getApiUrl, handleApiError } from "@/utils/api";

const API_BASE = getApiUrl();

interface BugReportRow {
  id: string;
  title: string;
  category: string;
  status: string;
  priority: string | null;
  betaModeEnabled: boolean;
  reporterEmail: string | null;
  reporterName: string | null;
  reporterRole: string | null;
  pageRoute: string | null;
  createdAt: string;
}

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const CATEGORIES = [
  { value: "BUG_TECHNICAL", label: "Bug / Technical Issue" },
  { value: "UI_DESIGN", label: "UI / Design Issue" },
  { value: "PERFORMANCE", label: "Performance Issue" },
  { value: "LOGIN_AUTH", label: "Login / Authentication Issue" },
  { value: "PAYMENT_SUBSCRIPTION", label: "Payment / Subscription Issue" },
  { value: "FEATURE_REQUEST", label: "Feature Request" },
  { value: "OTHER", label: "Other" },
];

const STATUSES = ["NEW", "UNDER_REVIEW", "IN_PROGRESS", "RESOLVED", "CLOSED"];

const STATUS_TONES: Record<string, string> = {
  NEW: "bg-indigo-50 text-indigo-800 border-indigo-200",
  UNDER_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  IN_PROGRESS: "bg-blue-50 text-blue-800 border-blue-200",
  RESOLVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  CLOSED: "bg-surface-muted text-text-secondary border-border",
};

const PRIORITY_TONES: Record<string, string> = {
  CRITICAL: "bg-rose-50 text-rose-800 border-rose-200",
  HIGH: "bg-orange-50 text-orange-800 border-orange-200",
  MEDIUM: "bg-amber-50 text-amber-800 border-amber-200",
  LOW: "bg-slate-100 text-slate-700 border-slate-200",
};

function formatLabel(value: string) {
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function getCategoryLabel(value: string) {
  return CATEGORIES.find((c) => c.value === value)?.label ?? formatLabel(value);
}

export default function AdminBugReportsPage() {
  const router = useRouter();

  const [reports, setReports] = useState<BugReportRow[]>([]);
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
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const hasFilters = Boolean(
    search || statusFilter || categoryFilter || dateFrom || dateTo,
  );

  const fetchReports = useCallback(async () => {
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
      if (statusFilter) params.set("status", statusFilter);
      if (categoryFilter) params.set("category", categoryFilter);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);

      const res = await fetch(`${API_BASE}/api/v1/admin/bug-reports?${params}`, {
        headers: buildAuthHeaders(),
      });
      const status = await handleApiError(res, () => {
        clearAuth();
        router.replace("/login");
      });

      if (status === "ok") {
        const json = await res.json();
        setReports(json.data ?? []);
        setMeta(
          json.meta ?? {
            total: 0,
            page: 1,
            limit: 20,
            totalPages: 1,
          },
        );
      } else if (status === "forbidden") {
        setError("You do not have permission to view bug reports.");
      } else {
        setError("Failed to load bug reports.");
      }
    } catch {
      setError("An unexpected error occurred while loading bug reports.");
    } finally {
      setLoading(false);
    }
  }, [router, page, search, statusFilter, categoryFilter, dateFrom, dateTo]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const handleClearFilters = () => {
    setSearchInput("");
    setSearch("");
    setStatusFilter("");
    setCategoryFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const startIndex = meta.total === 0 ? 0 : (meta.page - 1) * meta.limit + 1;
  const endIndex = Math.min(meta.page * meta.limit, meta.total);

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Bug Reports & Feedback"
        description="Review, triage, and track bug reports submitted across public pages and portals."
      />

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
              placeholder="Search by report ID, title, description, or reporter..."
              aria-label="Search bug reports"
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-border rounded-lg text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover transition-colors"
          >
            <Search size={15} /> Search
          </button>
          {hasFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 border border-border text-text-secondary text-sm font-medium rounded-lg hover:bg-surface-muted transition-colors"
            >
              <X size={15} /> Clear filters
            </button>
          )}
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label
              htmlFor="bug-filter-status"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Status
            </label>
            <select
              id="bug-filter-status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
            >
              <option value="">All Statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {formatLabel(s)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="bug-filter-category"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              Category
            </label>
            <select
              id="bug-filter-category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="bug-filter-date-from"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              From Date
            </label>
            <input
              id="bug-filter-date-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
            />
          </div>

          <div>
            <label
              htmlFor="bug-filter-date-to"
              className="block text-xs font-semibold text-text-secondary mb-1"
            >
              To Date
            </label>
            <input
              id="bug-filter-date-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
            />
          </div>
        </div>
      </section>

      <div className="flex items-center justify-between mb-3 px-1">
        <p className="text-sm text-text-secondary">
          {loading ? (
            "Loading bug reports..."
          ) : (
            <>
              Showing <span className="font-semibold text-text-primary">{startIndex}</span>
              {" – "}
              <span className="font-semibold text-text-primary">{endIndex}</span> of{" "}
              <span className="font-semibold text-text-primary">{meta.total}</span>{" "}
              {meta.total === 1 ? "report" : "reports"}
            </>
          )}
        </p>
      </div>

      {error && !loading && (
        <div className="bg-surface-card border border-rose-200 rounded-xl p-8 text-center mb-6">
          <p className="text-rose-700 font-semibold mb-3">{error}</p>
          <button
            type="button"
            onClick={fetchReports}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover"
          >
            <RefreshCw size={15} /> Retry
          </button>
        </div>
      )}

      {loading && (
        <div className="bg-surface-card border border-border rounded-xl overflow-hidden shadow-sm">
          <div className="divide-y divide-border">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="p-4 sm:p-5 flex justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-surface-muted rounded w-1/3" />
                  <div className="h-3 bg-surface-muted rounded w-1/4" />
                </div>
                <div className="h-6 w-20 bg-surface-muted rounded-full" />
              </div>
            ))}
          </div>
        </div>
      )}

      {!loading && !error && reports.length === 0 && (
        <div className="bg-surface-card border border-border rounded-xl p-10 text-center shadow-sm">
          <div className="w-12 h-12 rounded-full bg-surface-lavender text-primary flex items-center justify-center mx-auto mb-3">
            <Bug size={24} />
          </div>
          <h3 className="text-base font-semibold text-text-primary mb-1">
            No bug reports found
          </h3>
          <p className="text-sm text-text-secondary mb-4">
            {hasFilters
              ? "No reports match your current search or filter criteria."
              : "No bug reports have been submitted yet."}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {!loading && !error && reports.length > 0 && (
        <>
          <div className="hidden lg:block bg-surface-card border border-border rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table data-tutorial="admin-page-content" className="min-w-full divide-y divide-border">
                <thead className="bg-surface-muted">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Report
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Category
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Reporter
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Beta Mode
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Priority
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Status
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-text-secondary uppercase tracking-wider">
                      Submitted
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-white">
                  {reports.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => router.push(`/admin/bug-reports/${r.id}`)}
                      className="hover:bg-surface-muted/60 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3.5">
                        <Link
                          href={`/admin/bug-reports/${r.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-semibold text-primary hover:underline block"
                        >
                          {r.title}
                        </Link>
                        <span className="text-xs font-mono text-text-muted">
                          {r.id.slice(0, 8)}… {r.pageRoute ? `• ${r.pageRoute}` : ""}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-sm text-text-primary">
                        {getCategoryLabel(r.category)}
                      </td>
                      <td className="px-4 py-3.5 text-sm">
                        <div className="text-text-primary">
                          {r.reporterName || r.reporterEmail || "Anonymous visitor"}
                        </div>
                        {r.reporterRole && (
                          <div className="text-xs text-text-muted">
                            {r.reporterRole}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-semibold">
                        {r.betaModeEnabled ? (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Enabled
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-surface-muted text-text-secondary border border-border">
                            Disabled
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        {r.priority ? (
                          <span
                            className={`px-2.5 py-0.5 rounded-full font-semibold border ${PRIORITY_TONES[r.priority] || ""}`}
                          >
                            {formatLabel(r.priority)}
                          </span>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-semibold border ${STATUS_TONES[r.status] || ""}`}
                        >
                          {formatLabel(r.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-text-secondary whitespace-nowrap">
                        {new Date(r.createdAt).toLocaleDateString("en-AU", {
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

          <div className="lg:hidden space-y-3">
            {reports.map((r) => (
              <Link
                key={r.id}
                href={`/admin/bug-reports/${r.id}`}
                className="block bg-surface-card border border-border rounded-xl p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div>
                    <h3 className="font-semibold text-primary text-base">
                      {r.title}
                    </h3>
                    <p className="text-xs text-text-secondary">
                      {getCategoryLabel(r.category)}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${STATUS_TONES[r.status] || ""}`}
                  >
                    {formatLabel(r.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle text-xs text-text-secondary">
                  <span>{r.reporterName || r.reporterEmail || "Anonymous"}</span>
                  <span>{r.betaModeEnabled ? "Beta: On" : "Beta: Off"}</span>
                  <span>{new Date(r.createdAt).toLocaleDateString("en-AU")}</span>
                </div>
              </Link>
            ))}
          </div>

          {meta.totalPages > 1 && (
            <div className="mt-6 flex items-center justify-between bg-surface-card border border-border rounded-xl px-4 py-3">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(p - 1, 1))}
                className="px-3.5 py-1.5 text-sm font-medium rounded-lg border border-border text-text-primary hover:bg-surface-muted disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-sm text-text-secondary">
                Page <span className="font-semibold text-text-primary">{meta.page}</span> of{" "}
                <span className="font-semibold text-text-primary">{meta.totalPages}</span>
              </span>
              <button
                type="button"
                disabled={meta.page >= meta.totalPages}
                onClick={() => setPage((p) => Math.min(p + 1, meta.totalPages))}
                className="px-3.5 py-1.5 text-sm font-medium rounded-lg border border-border text-text-primary hover:bg-surface-muted disabled:opacity-40"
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
