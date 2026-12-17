"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Hash,
  MessageSquareText,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

type Rfq = {
  id: string;
  title: string;
  rfqNumber: string;
  status: string;
  buyerBranch?: { name: string } | null;
  _count?: { quotations: number };
};

const STATUS_BADGE_CLASSES: Record<string, string> = {
  QUOTED: "border-purple-400/40 bg-purple-500/20 text-purple-200",
  OPEN: "border-amber-400/40 bg-amber-500/15 text-amber-300",
  AWARDED: "border-emerald-400/35 bg-emerald-500/15 text-emerald-300",
  ACCEPTED: "border-emerald-400/35 bg-emerald-500/15 text-emerald-300",
  CLOSED: "border-slate-600/50 bg-slate-800/80 text-slate-300",
  CANCELLED: "border-slate-600/50 bg-slate-800/80 text-slate-300",
  EXPIRED: "border-slate-600/50 bg-slate-800/80 text-slate-300",
  DRAFT: "border-slate-700/60 bg-slate-800/60 text-slate-400",
};

function getStatusBadgeClasses(status: string): string {
  const key = (status || "").toUpperCase();
  return (
    STATUS_BADGE_CLASSES[key] ||
    "border-slate-600/50 bg-slate-800/80 text-slate-200"
  );
}

export default function BuyerRfqsPage() {
  const [items, setItems] = useState<Rfq[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);

  useEffect(() => {
    setLoading(true);
    fetch(`${getApiUrl()}/api/v1/buyer/vendor/rfqs?page=${page}`, {
      headers: buildAuthHeaders(),
      credentials: "include",
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Unable to load RFQs.");
        setItems(data.items || []);
        setPages(data.pagination?.totalPages || 1);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [page]);

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-3">
        <Link
          href="/portal/buyer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-purple-300 transition-colors hover:text-amber-300"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Buyer Portal</span>
        </Link>

        <div className="flex flex-col gap-1 border-b border-purple-500/20 pb-4">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100 sm:text-3xl">
            RFQs &amp; Quotations
          </h1>
          <p className="text-sm text-slate-400">
            Review vendor quotation requests, track response counts, and inspect branch assignments.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-950/40 p-4 text-sm text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <p className="text-sm text-slate-400">Loading RFQs...</p>
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-24 animate-pulse rounded-xl border border-purple-500/20 bg-slate-900/70"
            />
          ))}
        </div>
      ) : items.length ? (
        <div className="space-y-3">
          {items.map((r) => {
            const quotationCount = r._count?.quotations ?? 0;
            return (
              <div
                key={r.id}
                className="group rounded-xl border border-purple-500/25 bg-gradient-to-br from-slate-900/95 via-[#171333] to-slate-950/95 p-4 shadow-sm transition-colors hover:border-purple-400/50 sm:p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-purple-400/25 bg-purple-500/15 text-purple-300">
                      <FileText className="h-5 w-5" />
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <Link
                          href={`/buyer/vendor/rfqs/${r.id}`}
                          className="break-words text-base font-semibold text-slate-100 transition-colors hover:text-amber-300 sm:text-lg"
                        >
                          {r.title}
                        </Link>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${getStatusBadgeClasses(
                            r.status,
                          )}`}
                        >
                          {r.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400 sm:text-sm">
                        <span className="inline-flex items-center gap-1.5 font-mono text-slate-300">
                          <Hash className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                          <span>{r.rfqNumber}</span>
                        </span>

                        <span className="inline-flex items-center gap-1.5">
                          <MessageSquareText className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>
                            {quotationCount}{" "}
                            {quotationCount === 1 ? "quotation" : "quotations"}
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                          <span>
                            Buyer branch:{" "}
                            <span className="text-slate-200">
                              {r.buyerBranch?.name || "Organization-wide (legacy)"}
                            </span>
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center sm:self-center">
                    <Link
                      href={`/buyer/vendor/rfqs/${r.id}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:border-amber-400/60 hover:bg-amber-500/20"
                    >
                      <span>View RFQ</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border border-purple-500/25 bg-gradient-to-br from-slate-900/95 via-[#171333] to-slate-950/95 p-6 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-purple-400/25 bg-purple-500/15 text-purple-300">
            <FileText className="h-5 w-5" />
          </div>
          <p className="text-base font-medium text-slate-200">No RFQs found.</p>
          <p className="mx-auto max-w-xl text-sm text-slate-400">
            Branch-scoped staff only see RFQs assigned to their authorized branches. Organization administrators can assign a branch to legacy RFQs.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-purple-500/20 pt-4">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => {
            setError("");
            setPage(page - 1);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/30 bg-slate-900/90 px-3.5 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-purple-400/60 hover:bg-purple-950/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>Previous</span>
        </button>

        <span className="text-sm font-medium text-slate-300">
          Page <span className="text-amber-300">{page}</span> of{" "}
          <span className="text-slate-100">{pages}</span>
        </span>

        <button
          type="button"
          disabled={page >= pages}
          onClick={() => {
            setError("");
            setPage(page + 1);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/30 bg-slate-900/90 px-3.5 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-purple-400/60 hover:bg-purple-950/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span>Next</span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </main>
  );
}
