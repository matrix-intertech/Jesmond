"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorReviewsPage() {
  const apiBase = getApiUrl();
  const [reviews, setReviews] = useState<any[]>([]);
  const [responseDrafts, setResponseDrafts] = useState<Record<string, string>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadReviews = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/reviews`, {
        headers: buildAuthHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load vendor reviews");
      const data = await res.json();
      setReviews(Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load reviews");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  const submitResponse = async (reviewId: string) => {
    const text = (responseDrafts[reviewId] || "").trim();
    if (!text) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/reviews/${reviewId}/response`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ responseText: text }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Failed to post response");
      setNotice("Vendor response submitted.");
      await loadReviews();
    } catch (err: any) {
      setError(err?.message || "Response failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Reviews"
          description="View approved buyer ratings and submit an official vendor response."
        />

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
        ) : reviews.length === 0 ? (
          <div
            data-tutorial="vendor-reviews-list"
            className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500"
          >
            No approved buyer reviews yet.
          </div>
        ) : (
          <div data-tutorial="vendor-reviews-list" className="space-y-4">
            {reviews.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 text-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    Overall {r.overallRating}/5 (Quality {r.qualityRating}/5 ·
                    Punctuality {r.punctualityRating}/5)
                  </span>
                  <span className="text-xs text-slate-500">
                    {new Date(r.createdAt).toLocaleDateString()}
                  </span>
                </div>
                {r.comment ? (
                  <p className="text-slate-700">{r.comment}</p>
                ) : null}
                {r.response ? (
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700">
                    <strong>Vendor Response:</strong> {r.response.responseText}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <input
                      type="text"
                      value={responseDrafts[r.id] || ""}
                      onChange={(e) =>
                        setResponseDrafts((prev) => ({
                          ...prev,
                          [r.id]: e.target.value,
                        }))
                      }
                      placeholder="Write one official vendor response..."
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !(responseDrafts[r.id] || "").trim()}
                      onClick={() => submitResponse(r.id)}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      Post Response
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </VendorPortalGuard>
  );
}
