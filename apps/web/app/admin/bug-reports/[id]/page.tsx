"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bug,
  ExternalLink,
  History,
  Paperclip,
  RefreshCw,
  Save,
  User as UserIcon,
} from "lucide-react";
import { buildAuthHeaders, clearAuth, hasBrowserAuth } from "@/utils/auth";
import { getApiUrl, handleApiError } from "@/utils/api";

const API_BASE = getApiUrl();

const STATUSES = ["NEW", "UNDER_REVIEW", "IN_PROGRESS", "RESOLVED", "CLOSED"];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function formatLabel(value: string) {
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function AdminBugReportDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;

  const [report, setReport] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [status, setStatus] = useState("NEW");
  const [priority, setPriority] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");

  const fetchDetails = useCallback(async () => {
    if (!id) return;
    if (!hasBrowserAuth()) {
      clearAuth();
      router.replace("/login");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/v1/admin/bug-reports/${id}`, {
        headers: buildAuthHeaders(),
      });
      const resStatus = await handleApiError(res, () => {
        clearAuth();
        router.replace("/login");
      });

      if (resStatus === "ok") {
        const json = await res.json();
        setReport(json);
        setStatus(json.status || "NEW");
        setPriority(json.priority || "");
        setInternalNotes(json.internalNotes || "");
      } else if (resStatus === "forbidden") {
        setError("You do not have permission to view this bug report.");
      } else if (res.status === 404) {
        setError("Bug report not found.");
      } else {
        setError("Failed to load bug report details.");
      }
    } catch {
      setError("An unexpected error occurred while loading bug report.");
    } finally {
      setLoading(false);
    }
  }, [id, router]);

  useEffect(() => {
    fetchDetails();
  }, [fetchDetails]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || saving) return;

    setSaving(true);
    setSaveMessage("");
    setError("");

    try {
      const payload: Record<string, any> = {
        status,
        internalNotes,
      };
      if (priority) {
        payload.priority = priority;
      }

      const res = await fetch(`${API_BASE}/api/v1/admin/bug-reports/${id}`, {
        method: "PATCH",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });

      const resStatus = await handleApiError(res, () => {
        clearAuth();
        router.replace("/login");
      });

      if (resStatus === "ok") {
        setSaveMessage("Bug report updated successfully.");
        await fetchDetails();
      } else {
        setError("Failed to update bug report.");
      }
    } catch {
      setError("An unexpected error occurred while saving.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6 animate-pulse">
        <div className="h-5 w-40 bg-surface-muted rounded" />
        <div className="h-28 bg-surface-card border border-border rounded-xl" />
        <div className="h-56 bg-surface-card border border-border rounded-xl" />
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="max-w-4xl mx-auto">
        <Link
          href="/admin/bug-reports"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-secondary hover:text-primary mb-4"
        >
          <ArrowLeft size={16} /> Back to Bug Reports
        </Link>
        <div className="bg-surface-card border border-rose-200 rounded-xl p-8 text-center">
          <p className="text-rose-700 font-semibold mb-4">{error}</p>
          <button
            type="button"
            onClick={fetchDetails}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg"
          >
            <RefreshCw size={15} /> Retry
          </button>
        </div>
      </div>
    );
  }

  if (!report) return null;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Link
          href="/admin/bug-reports"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-secondary hover:text-primary mb-3"
        >
          <ArrowLeft size={16} /> Back to Bug Reports
        </Link>

        <div className="bg-surface-card border border-border rounded-xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <Bug className="w-5 h-5 text-primary" />
              <h1 className="text-xl sm:text-2xl font-extrabold font-outfit text-primary">
                {report.title}
              </h1>
            </div>
            <p className="text-xs font-mono text-text-muted">ID: {report.id}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-surface-lavender text-primary">
              {formatLabel(report.category)}
            </span>
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-surface-muted text-text-primary border border-border">
              {formatLabel(report.status)}
            </span>
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-surface-muted text-text-primary border border-border">
              Beta Mode: {report.betaModeEnabled ? "Enabled" : "Disabled"}
            </span>
          </div>
        </div>
      </div>

      {saveMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold">
          {saveMessage}
        </div>
      )}
      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold">
          {error}
        </div>
      )}

      {/* Description */}
      <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
        <h2 className="text-base font-bold text-primary mb-3">
          Issue Description
        </h2>
        <p className="text-sm text-text-primary whitespace-pre-wrap leading-relaxed">
          {report.description}
        </p>

        {report.attachmentKey && (
          <div className="mt-5 pt-4 border-t border-border-subtle">
            <h3 className="text-xs font-semibold text-text-secondary uppercase mb-2 flex items-center gap-1.5">
              <Paperclip size={14} /> Attachment
            </h3>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-text-primary font-medium">
                {report.attachmentFilename || "attachment"} (
                {report.attachmentMimeType || "file"})
              </span>
              {report.attachmentUrl && (
                <a
                  href={report.attachmentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold hover:bg-primary-hover"
                >
                  Open Attachment <ExternalLink size={13} />
                </a>
              )}
            </div>
            {report.attachmentUrl &&
              report.attachmentMimeType?.startsWith("image/") && (
                <div className="mt-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={report.attachmentUrl}
                    alt={report.attachmentFilename || "Bug report screenshot"}
                    className="max-h-72 rounded-xl border border-border object-contain bg-white"
                  />
                </div>
              )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Reporter & Environment */}
        <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
          <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
            <UserIcon size={18} /> Reporter &amp; Environment
          </h2>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Reporter Name</dt>
              <dd className="text-text-primary font-medium">
                {report.reporterName || "Anonymous visitor"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Reporter Email</dt>
              <dd className="text-text-primary">
                {report.reporterEmail || "Not provided"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Role / User ID</dt>
              <dd className="text-text-primary font-mono text-xs">
                {report.reporterRole || "UNAUTHENTICATED"}
                {report.reporterUserId ? ` (${report.reporterUserId})` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Organization ID</dt>
              <dd className="text-text-primary font-mono text-xs">
                {report.organizationId || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Page URL</dt>
              <dd className="text-text-primary break-all text-xs">
                {report.pageUrl || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Page Route</dt>
              <dd className="text-text-primary font-mono text-xs">
                {report.pageRoute || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Device Info</dt>
              <dd className="text-text-primary text-xs">
                {report.deviceInfo || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Browser Info</dt>
              <dd className="text-text-secondary text-xs break-all">
                {report.browserInfo || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Submitted At</dt>
              <dd className="text-text-primary">
                {new Date(report.createdAt).toLocaleString("en-AU")}
              </dd>
            </div>
          </dl>
        </section>

        {/* Triage & Management */}
        <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
          <h2 className="text-base font-bold text-primary mb-4">
            Admin Triage &amp; Notes
          </h2>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label
                htmlFor="triage-status"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Status
              </label>
              <select
                id="triage-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {formatLabel(s)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="triage-priority"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Priority
              </label>
              <select
                id="triage-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
              >
                <option value="">Unassigned</option>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {formatLabel(p)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="triage-notes"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Internal Administrative Notes (hidden from reporter)
              </label>
              <textarea
                id="triage-notes"
                rows={4}
                maxLength={4000}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                placeholder="Add triage notes, root cause, or deployment reference..."
                className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg text-text-primary"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover disabled:opacity-50"
            >
              <Save size={15} />
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </form>
        </section>
      </div>

      {/* Audit History */}
      <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
        <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-3">
          <History size={18} /> Status &amp; Audit History
        </h2>
        {!report.auditHistory || report.auditHistory.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No administrative updates recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {report.auditHistory.map((entry: any) => (
              <li key={entry.id} className="py-2.5 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-semibold text-text-primary">
                    {entry.changes?.previousStatus} → {entry.changes?.newStatus}
                  </span>
                  {entry.changes?.newPriority && (
                    <span className="ml-2 text-xs text-text-secondary">
                      (Priority: {entry.changes.newPriority})
                    </span>
                  )}
                </div>
                <span className="text-xs text-text-muted">
                  {new Date(entry.createdAt).toLocaleString("en-AU")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
