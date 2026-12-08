"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function VendorRoleDetailPage() {
  const params = useParams();
  const roleId = String(params?.id || "");
  const apiBase = getApiUrl();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [role, setRole] = useState<any>(null);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);

  const loadRole = useCallback(async () => {
    if (!roleId) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/roles/${roleId}`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load role");
      }
      const json = await res.json();
      setRole(json.role);
      setCatalog(Array.isArray(json.permissionCatalog) ? json.permissionCatalog : []);
      setName(json.role?.name || "");
      setDescription(json.role?.description || "");
      setSelectedPermissions(json.role?.permissions || []);
    } catch (err: any) {
      setError(err?.message || "Unable to load role");
    } finally {
      setLoading(false);
    }
  }, [apiBase, roleId]);

  useEffect(() => {
    void loadRole();
  }, [loadRole]);

  const groupedByModule = catalog.reduce<Record<string, any[]>>((acc, item) => {
    if (!acc[item.module]) acc[item.module] = [];
    acc[item.module].push(item);
    return acc;
  }, {});

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/roles/${roleId}`, {
        method: "PATCH",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          permissions: selectedPermissions,
        }),
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || "Failed to update role");
      setMessage("Role permissions updated successfully.");
      await loadRole();
    } catch (err: any) {
      setError(err?.message || "Unable to update role");
    } finally {
      setSaving(false);
    }
  };

  const isProtected = Boolean(role?.isProtected);
  const hasWildcard = selectedPermissions.includes("*");

  return (
    <VendorPortalGuard requiredPermission="vendor.roles.view">
      <div className="space-y-6" data-testid="vendor-role-detail-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title={role ? role.name : "Role Details"}
            description="Review or update module-wise permissions for this vendor role."
          />
          <Link
            href="/vendor/roles"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            ← Back to Roles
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
        ) : role ? (
          <form onSubmit={handleSave} className="space-y-6">
            {isProtected && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                This is a protected system role and cannot be modified or deleted.
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm md:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Role Name
                </label>
                <input
                  type="text"
                  disabled={isProtected}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Description
                </label>
                <input
                  type="text"
                  disabled={isProtected}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="space-y-4">
              {Object.entries(groupedByModule).map(([mod, perms]) => (
                <div
                  key={mod}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <h3 className="border-b border-slate-200 pb-2 text-sm font-semibold uppercase tracking-wide text-slate-800">
                    {mod.replace(/_/g, " ")}
                  </h3>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {perms.map((p) => {
                      const checked =
                        hasWildcard || selectedPermissions.includes(p.key);
                      return (
                        <label
                          key={p.key}
                          className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs"
                        >
                          <input
                            type="checkbox"
                            disabled={isProtected || Boolean(p.ownerOnly)}
                            checked={checked}
                            onChange={() =>
                              setSelectedPermissions((prev) =>
                                prev.includes(p.key)
                                  ? prev.filter((k) => k !== p.key)
                                  : [...prev, p.key],
                              )
                            }
                            className="mt-0.5"
                          />
                          <div>
                            <p className="font-semibold text-slate-800">
                              {p.label}
                            </p>
                            <p className="text-slate-500">{p.key}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {!isProtected && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Role Permissions"}
                </button>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </VendorPortalGuard>
  );
}
