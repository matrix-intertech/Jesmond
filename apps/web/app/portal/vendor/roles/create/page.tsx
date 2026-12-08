"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function CreateVendorRolePage() {
  const router = useRouter();
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<any[]>([]);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/roles`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load permission catalog");
      const json = await res.json();
      setCatalog(Array.isArray(json?.permissionCatalog) ? json.permissionCatalog : []);
    } catch (err: any) {
      setError(err?.message || "Unable to load permission catalog");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const groupedByModule = catalog.reduce<Record<string, any[]>>((acc, item) => {
    if (!acc[item.module]) acc[item.module] = [];
    acc[item.module].push(item);
    return acc;
  }, {});

  const togglePerm = (key: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const toggleModuleAll = (perms: any[], selectAll: boolean) => {
    const assignableKeys = perms.filter((p) => !p.ownerOnly).map((p) => p.key);
    setSelectedPermissions((prev) => {
      if (selectAll) {
        return Array.from(new Set([...prev, ...assignableKeys]));
      }
      return prev.filter((k) => !assignableKeys.includes(k));
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/roles`, {
        method: "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          permissions: selectedPermissions,
        }),
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) throw new Error(json?.message || "Failed to create role");
      router.push("/vendor/roles");
    } catch (err: any) {
      setError(err?.message || "Unable to create role");
    } finally {
      setSaving(false);
    }
  };

  return (
    <VendorPortalGuard requiredPermission="vendor.roles.create">
      <div className="space-y-6" data-testid="vendor-role-create-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Create Custom Role"
            description="Define a role name and select granular permissions per Vendor Dashboard module."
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

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl bg-slate-200" />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm md:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Role Name *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="e.g. Dispatch Coordinator"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Description
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="Optional summary of responsibilities..."
                />
              </div>
            </div>

            <div className="space-y-4">
              {Object.entries(groupedByModule).map(([mod, perms]) => (
                <div
                  key={mod}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-800">
                      {mod.replace(/_/g, " ")}
                    </h3>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => toggleModuleAll(perms, true)}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleModuleAll(perms, false)}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Deselect all
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {perms.map((p) => (
                      <label
                        key={p.key}
                        className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                          p.ownerOnly
                            ? "border-amber-200 bg-amber-50/60 opacity-75"
                            : "border-slate-200 bg-slate-50 cursor-pointer"
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={Boolean(p.ownerOnly)}
                          checked={selectedPermissions.includes(p.key)}
                          onChange={() => togglePerm(p.key)}
                          className="mt-0.5"
                        />
                        <div>
                          <p className="font-semibold text-slate-800">
                            {p.label}
                          </p>
                          <p className="text-slate-500">{p.key}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? "Creating..." : "Create Custom Role"}
              </button>
            </div>
          </form>
        )}
      </div>
    </VendorPortalGuard>
  );
}
