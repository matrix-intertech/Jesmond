"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorEmployeeDetailPage() {
  const params = useParams();
  const employeeId = String(params?.id || "");
  const apiBase = getApiUrl();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [employee, setEmployee] = useState<any>(null);
  const [roles, setRoles] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [vendorRoleId, setVendorRoleId] = useState("");
  const [branchScope, setBranchScope] = useState<"ALL_BRANCHES" | "ASSIGNED_BRANCHES">(
    "ALL_BRANCHES",
  );
  const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    if (!employeeId) return;
    setLoading(true);
    setError("");
    try {
      const headers = buildAuthHeaders();
      const [empRes, rolesRes, profRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/vendor/employees/${employeeId}`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
        fetch(`${apiBase}/api/v1/vendor/roles`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
        fetch(`${apiBase}/api/v1/vendor/profiles`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
      ]);

      if (!empRes.ok) {
        const err = await empRes.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load employee details");
      }
      const emp = await empRes.json();
      setEmployee(emp);
      setFirstName(emp.firstName || "");
      setLastName(emp.lastName || "");
      setVendorRoleId(emp.vendorRoleId || "");
      setBranchScope(emp.branchScope || "ALL_BRANCHES");
      setSelectedLocationIds(
        (emp.branches || []).map((b: any) => b.locationId),
      );

      if (rolesRes.ok) {
        const rJson = await rolesRes.json();
        setRoles((rJson?.roles || []).filter((r: any) => r.slug !== "owner"));
      }
      if (profRes.ok) {
        const pJson = await profRes.json();
        const profiles = Array.isArray(pJson) ? pJson : pJson?.items ?? [];
        setLocations(profiles.flatMap((p: any) => p.locations || []));
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load employee");
    } finally {
      setLoading(false);
    }
  }, [apiBase, employeeId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/employees/${employeeId}`,
        {
          method: "PATCH",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({
            firstName,
            lastName,
            vendorRoleId,
            branchScope,
            locationIds:
              branchScope === "ASSIGNED_BRANCHES" ? selectedLocationIds : [],
          }),
        },
      );
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || "Failed to update employee");
      setMessage("Employee details updated successfully.");
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Unable to save employee");
    } finally {
      setSaving(false);
    }
  };

  return (
    <VendorPortalGuard requiredPermission="vendor.employees.view">
      <div className="space-y-6" data-testid="vendor-employee-detail-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title={employee ? employee.email : "Employee Details"}
            description="View or edit vendor employee role assignment and branch scope."
          />
          <Link
            href="/vendor/employees"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            ← Back to Employees
          </Link>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </div>
        ) : null}

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl bg-slate-200" />
        ) : employee ? (
          <form
            onSubmit={handleSave}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            {employee.isOwner ? (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-800">
                This user is the protected Vendor Owner and always holds unrestricted access across all branches.
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  First Name
                </label>
                <input
                  type="text"
                  disabled={employee.isOwner}
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Last Name
                </label>
                <input
                  type="text"
                  disabled={employee.isOwner}
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
            </div>

            {!employee.isOwner && (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Role
                    </label>
                    <select
                      value={vendorRoleId}
                      onChange={(e) => setVendorRoleId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Branch Scope
                    </label>
                    <select
                      value={branchScope}
                      onChange={(e) =>
                        setBranchScope(
                          e.target.value as "ALL_BRANCHES" | "ASSIGNED_BRANCHES",
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="ALL_BRANCHES">All Vendor Branches</option>
                      <option value="ASSIGNED_BRANCHES">Assigned Branches Only</option>
                    </select>
                  </div>
                </div>

                {branchScope === "ASSIGNED_BRANCHES" && (
                  <div className="flex flex-wrap gap-2">
                    {locations.map((loc) => (
                      <label
                        key={loc.id}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={selectedLocationIds.includes(loc.id)}
                          onChange={() =>
                            setSelectedLocationIds((prev) =>
                              prev.includes(loc.id)
                                ? prev.filter((id) => id !== loc.id)
                                : [...prev, loc.id],
                            )
                          }
                        />
                        {loc.name}
                      </label>
                    ))}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </>
            )}
          </form>
        ) : null}
      </div>
    </VendorPortalGuard>
  );
}
