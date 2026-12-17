"use client";

import React, { useState } from "react";
import { usePathname } from "next/navigation";
import { Bug, CheckCircle2, Loader2, Paperclip, X } from "lucide-react";
import { buildAuthHeaders, isAuthenticated } from "@/utils/auth";
import { getApiUrl } from "@/utils/api";

const BUG_CATEGORIES = [
  { value: "BUG_TECHNICAL", label: "Bug / Technical Issue" },
  { value: "UI_DESIGN", label: "UI / Design Issue" },
  { value: "PERFORMANCE", label: "Performance Issue" },
  { value: "LOGIN_AUTH", label: "Login / Authentication Issue" },
  { value: "PAYMENT_SUBSCRIPTION", label: "Payment / Subscription Issue" },
  { value: "FEATURE_REQUEST", label: "Feature Request" },
  { value: "OTHER", label: "Other" },
] as const;

interface ReportBugModalProps {
  betaModeEnabled: boolean;
  onClose: () => void;
}

export function ReportBugModal({
  betaModeEnabled,
  onClose,
}: ReportBugModalProps) {
  const pathname = usePathname();
  const isLoggedIn = typeof window !== "undefined" && isAuthenticated();

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>("BUG_TECHNICAL");
  const [description, setDescription] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submittedReport, setSubmittedReport] = useState<{
    id: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    if (!trimmedTitle) {
      setError("Please enter an issue title.");
      return;
    }
    if (!trimmedDesc) {
      setError("Please describe the issue you encountered.");
      return;
    }
    if (attachment && attachment.size > 10 * 1024 * 1024) {
      setError("Attachment must be 10MB or smaller.");
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const formData = new FormData();
      formData.append("title", trimmedTitle);
      formData.append("description", trimmedDesc);
      formData.append("category", category);

      if (!isLoggedIn && reporterEmail.trim()) {
        formData.append("reporterEmail", reporterEmail.trim());
      }

      if (typeof window !== "undefined") {
        formData.append(
          "pageUrl",
          `${window.location.origin}${window.location.pathname}`,
        );
        formData.append("pageRoute", pathname || window.location.pathname);
        formData.append("browserInfo", navigator.userAgent.slice(0, 500));
        formData.append(
          "deviceInfo",
          `${window.innerWidth}x${window.innerHeight} (${navigator.platform || "unknown"})`,
        );
      }

      if (attachment) {
        formData.append("attachment", attachment);
      }

      const headers: Record<string, string> = isLoggedIn ? buildAuthHeaders() : {};
      const res = await fetch(`${getApiUrl()}/api/v1/bug-reports`, {
        method: "POST",
        headers,
        body: formData,
      });

      if (!res.ok) {
        let body: { message?: string | string[] } | null = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        const msg = Array.isArray(body?.message)
          ? body.message.join(", ")
          : body?.message || "Failed to submit bug report. Please try again.";
        setError(msg);
        return;
      }

      const created = await res.json();
      setSubmittedReport({ id: created.id });
    } catch {
      setError(
        "Unable to submit your report right now. Your details are preserved — please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-bug-modal-title"
      data-testid="report-bug-modal"
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 sm:p-6 text-slate-900 my-auto max-h-[92dvh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Report a Bug modal"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        {submittedReport ? (
          <div className="py-4 text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h2
              id="report-bug-modal-title"
              className="text-xl font-bold text-slate-900 font-outfit mb-2"
            >
              Thank you for your feedback!
            </h2>
            <p className="text-sm text-slate-600 mb-3">
              Your bug report has been recorded and sent to our engineering
              support team.
            </p>
            <p className="text-xs font-mono bg-slate-100 text-slate-700 rounded-lg px-3 py-2 inline-block mb-6">
              Reference ID: {submittedReport.id}
            </p>
            <div>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2.5 mb-1">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-primary flex items-center justify-center shrink-0">
                <Bug className="w-5 h-5" />
              </div>
              <div>
                <h2
                  id="report-bug-modal-title"
                  className="text-lg sm:text-xl font-bold text-slate-900 font-outfit"
                >
                  Report a Bug or Issue
                </h2>
                <p className="text-xs text-slate-500">
                  Help us improve Jesmond by sharing what went wrong.
                </p>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-medium"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="bug-report-title"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Issue Title <span className="text-rose-500">*</span>
                </label>
                <input
                  id="bug-report-title"
                  type="text"
                  required
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Short summary of the problem"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="bug-report-category"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Category <span className="text-rose-500">*</span>
                </label>
                <select
                  id="bug-report-category"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                >
                  {BUG_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="bug-report-description"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Description <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="bug-report-description"
                  required
                  rows={4}
                  maxLength={5000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What were you trying to do, and what happened instead?"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                />
              </div>

              {!isLoggedIn && (
                <div>
                  <label
                    htmlFor="bug-report-email"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Your Email (optional)
                  </label>
                  <input
                    id="bug-report-email"
                    type="email"
                    maxLength={254}
                    value={reporterEmail}
                    onChange={(e) => setReporterEmail(e.target.value)}
                    placeholder="you@example.com (if you'd like a follow-up)"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="bug-report-attachment"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Screenshot / Attachment (optional, max 10MB)
                </label>
                <label
                  htmlFor="bug-report-attachment"
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs sm:text-sm border border-dashed border-slate-300 rounded-xl cursor-pointer hover:bg-slate-50 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-slate-600 truncate">
                    <Paperclip className="w-4 h-4 shrink-0" />
                    {attachment ? attachment.name : "Choose PNG, JPEG, WEBP, or PDF"}
                  </span>
                  {attachment && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setAttachment(null);
                      }}
                      className="text-rose-600 font-semibold text-xs hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  )}
                </label>
                <input
                  id="bug-report-attachment"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={(e) => setAttachment(e.target.files?.[0] ?? null)}
                  className="sr-only"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <span className="text-[11px] text-slate-400">
                  Page &amp; browser metadata captured automatically
                  {betaModeEnabled ? " • Beta Mode" : ""}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={submitting}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 transition-colors"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    {submitting ? "Submitting..." : "Submit Report"}
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
