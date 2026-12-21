"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

interface EmployeeRow {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  status: "INVITED" | "ACTIVE" | "DEACTIVATED";
  isOwner: boolean;
  branchScope: "ALL_BRANCHES" | "ASSIGNED_BRANCHES";
  businessScope?: "ALL_BUSINESSES" | "ASSIGNED_BUSINESSES";
  lastActiveAt?: string | null;
  lastLoginAt?: string | null;
  vendorRole?: { id: string; name: string; slug: string };
  user?: {
    firstName?: string | null;
    lastName?: string | null;
    lastLoginAt?: string | null;
  } | null;
  branches?: Array<{ locationId: string; location?: { id: string; name: string } }>;
  businesses?: Array<{ profileId: string; profile?: { id: string; name: string } }>;
}

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800 border-emerald-200",
  INVITED: "bg-amber-100 text-amber-800 border-amber-200",
  DEACTIVATED: "bg-rose-100 text-rose-700 border-rose-200",
};

export default function VendorEmployeesPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/employees`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load employees");
      }
      const json = await res.json();
      setEmployees(Array.isArray(json?.items) ? json.items : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load employees");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  const handleAction = async (
    id: string,
    action: "resend" | "revoke" | "deactivate" | "activate",
  ) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/employees/${id}/${action}`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body:
            action === "deactivate"
              ? JSON.stringify({ reason: "Deactivated by vendor administrator" })
              : undefined,
        },
      );
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || `Action ${action} failed`);
      setMessage(
        action === "resend" && json?.inviteToken
          ? `Invitation resent. Token: ${json.inviteToken}`
          : `Employee ${action} completed.`,
      );
      await loadEmployees();
    } catch (err: any) {
      setError(err?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard requiredPermission="vendor.employees.view">
      <div className="space-y-6" data-testid="vendor-employees-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Vendor Employees"
            description="Invite team members, assign roles, and manage branch-level access."
          />
          <div
            data-tutorial="vendor-employees-actions"
            className="flex flex-wrap items-center gap-2"
          >
            <Link
              href="/vendor/roles"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Roles &amp; Permissions
            </Link>
            <Link
              href="/vendor/employees/invite"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              + Invite Employee
            </Link>
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 break-all">
            {message}
          </div>
        ) : null}

        <div
          data-tutorial="vendor-employees-list"
          className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm"
        >
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Loading employees...
            </div>
          ) : employees.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No employees found yet.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Assigned Businesses</th>
                  <th className="px-4 py-3">Branch Access</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Active</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {employees.map((emp) => {
                  const fullName =
                    [
                      emp.firstName || emp.user?.firstName,
                      emp.lastName || emp.user?.lastName,
                    ]
                      .filter(Boolean)
                      .join(" ") || "—";
                  const lastActive =
                    emp.lastActiveAt || emp.lastLoginAt || emp.user?.lastLoginAt;
                  const assignedBusinesses = emp.businesses || [];
                  const hasNoBusinessAssigned =
                    !emp.isOwner &&
                    emp.businessScope === "ASSIGNED_BUSINESSES" &&
                    assignedBusinesses.length === 0;
                  const branchSummary =
                    emp.isOwner || emp.branchScope === "ALL_BRANCHES"
                      ? "All branches"
                      : (emp.branches || [])
                          .map((b) => b.location?.name || b.locationId)
                          .join(", ") || "Assigned branches (0)";

                  return (
                    <tr key={emp.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {fullName}
                        {emp.isOwner ? (
                          <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                            Owner
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{emp.email}</td>
                      <td className="px-4 py-3 text-slate-700">
                        {emp.vendorRole?.name || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {emp.isOwner || emp.businessScope !== "ASSIGNED_BUSINESSES" ? (
                          <span className="text-slate-600">All businesses</span>
                        ) : hasNoBusinessAssigned ? (
                          <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                            No business assigned
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {assignedBusinesses.map((b) => (
                              <span
                                key={b.profileId}
                                className="inline-flex rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800"
                              >
                                {b.profile?.name || b.profileId}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{branchSummary}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            STATUS_BADGE[emp.status] || STATUS_BADGE.INVITED
                          }`}
                        >
                          {emp.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {lastActive
                          ? new Date(lastActive).toLocaleDateString()
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/vendor/employees/${emp.id}`}
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            View / Edit
                          </Link>
                          {!emp.isOwner && emp.status === "INVITED" && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleAction(emp.id, "resend")}
                                className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                Resend
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleAction(emp.id, "revoke")}
                                className="rounded border border-red-300 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                              >
                                Revoke
                              </button>
                            </>
                          )}
                          {!emp.isOwner && emp.status === "ACTIVE" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAction(emp.id, "deactivate")}
                              className="rounded border border-red-300 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                            >
                              Deactivate
                            </button>
                          )}
                          {!emp.isOwner && emp.status === "DEACTIVATED" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAction(emp.id, "activate")}
                              className="rounded border border-emerald-300 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                            >
                              Activate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </VendorPortalGuard>
  );
}
