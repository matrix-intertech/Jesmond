"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorActivityLogsPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [logs, setLogs] = useState<any[]>([]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/activity-logs`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load activity logs");
      }
      const json = await res.json();
      setLogs(Array.isArray(json?.items) ? json.items : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load activity logs");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <VendorPortalGuard requiredPermission="vendor.activity_logs.view">
      <div className="space-y-6" data-testid="vendor-activity-logs-page">
        <PageHeader
          title="Employee Activity Logs"
          description="Audit history for vendor employee invitations, role changes, and sensitive actions."
        />

        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        <div
          data-tutorial="vendor-activity-table"
          className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm"
        >
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Loading activity logs...
            </div>
          ) : logs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No activity logs recorded yet.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Resource</th>
                  <th className="px-4 py-3">Actor Name</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-slate-600">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {log.resourceType} ({log.resourceId})
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700">
                      {log.actorName || "Unknown User"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </VendorPortalGuard>
  );
}
