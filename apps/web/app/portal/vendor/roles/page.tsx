"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorRolesPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [roles, setRoles] = useState<any[]>([]);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/roles`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load vendor roles");
      }
      const json = await res.json();
      setRoles(Array.isArray(json?.roles) ? json.roles : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load roles");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const handleDelete = async (role: any) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/roles/${role.id}`, {
        method: "DELETE",
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || "Failed to delete role");
      setMessage(`Custom role "${role.name}" deleted.`);
      await loadRoles();
    } catch (err: any) {
      setError(err?.message || "Unable to delete role");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VendorPortalGuard requiredPermission="vendor.roles.view">
      <div className="space-y-6" data-testid="vendor-roles-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Roles & Permissions"
            description="Configure system and custom roles with granular module-level permissions."
          />
          <Link
            href="/vendor/roles/create"
            data-tutorial="vendor-roles-create-btn"
            className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            + Create Custom Role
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
        ) : (
          <div
            data-tutorial="vendor-roles-list"
            className="grid grid-cols-1 gap-4 md:grid-cols-2"
          >
            {roles.map((role) => (
              <div
                key={role.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-slate-900">{role.name}</h3>
                    {role.isSystem ? (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                        System Role
                      </span>
                    ) : (
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
                        Custom Role
                      </span>
                    )}
                    {role.isProtected ? (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        Protected
                      </span>
                    ) : null}
                  </div>
                  {role.description ? (
                    <p className="mt-1.5 text-sm text-slate-600">
                      {role.description}
                    </p>
                  ) : null}
                  <p className="mt-2 text-xs text-slate-500">
                    {role.permissions?.includes("*")
                      ? "All permissions (*)"
                      : `${role.permissions?.length || 0} permissions`}{" "}
                    · {role._count?.employees || 0} employee(s)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Link
                    href={`/vendor/roles/${role.id}`}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {role.isProtected ? "View Matrix" : "Edit Permissions"}
                  </Link>
                  {!role.isSystem && !role.isProtected && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(role)}
                      className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </VendorPortalGuard>
  );
}
