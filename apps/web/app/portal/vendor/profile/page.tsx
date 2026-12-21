"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

const FULFILMENT_OPTIONS = [
  { value: "VENDOR_DELIVERY", label: "Vendor Delivery" },
  { value: "BUYER_PICKUP", label: "Buyer Pickup" },
  { value: "ON_SITE_SERVICE", label: "On-Site Service" },
] as const;

interface VendorCategory {
  id: string;
  name: string;
  slug: string;
}

interface VendorProfile {
  id: string;
  name: string;
  slug?: string;
  description?: string | null;
  logoUrl?: string | null;
  fulfilmentOptions?: string[];
  isActive: boolean;
  categories?: Array<{ categoryId: string; category?: VendorCategory }>;
}

export default function VendorBusinessProfilePage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [accountData, setAccountData] = useState<any>(null);
  const [profiles, setProfiles] = useState<VendorProfile[]>([]);
  const [categories, setCategories] = useState<VendorCategory[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [fulfilmentOptions, setFulfilmentOptions] = useState<string[]>([
    "VENDOR_DELIVERY",
  ]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const headers = buildAuthHeaders();
      const [accRes, profRes, catRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/vendor/account`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
        fetch(`${apiBase}/api/v1/vendor/profiles`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
        fetch(`${apiBase}/api/v1/vendor/categories`, {
          headers,
          credentials: "include",
          cache: "no-store",
        }),
      ]);

      if (!accRes.ok) {
        const err = await accRes.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load vendor account");
      }
      setAccountData(await accRes.json());

      if (!profRes.ok) {
        const err = await profRes.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load vendor profiles");
      }
      const profJson = await profRes.json();
      setProfiles(
        Array.isArray(profJson) ? profJson : profJson?.items ?? [],
      );

      if (catRes.ok) {
        const catJson = await catRes.json();
        setCategories(Array.isArray(catJson) ? catJson : catJson?.items ?? []);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load business profile");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const startCreate = () => {
    setEditingId(null);
    setName(accountData?.organization?.name || "");
    setDescription("");
    setLogoUrl("");
    setFulfilmentOptions(["VENDOR_DELIVERY"]);
    setSelectedCategoryIds([]);
    setShowCreate(true);
    setMessage("");
    setError("");
  };

  const startEdit = (profile: VendorProfile) => {
    setShowCreate(false);
    setEditingId(profile.id);
    setName(profile.name || "");
    setDescription(profile.description || "");
    setLogoUrl(profile.logoUrl || "");
    setFulfilmentOptions(
      Array.isArray(profile.fulfilmentOptions) && profile.fulfilmentOptions.length > 0
        ? profile.fulfilmentOptions
        : ["VENDOR_DELIVERY"],
    );
    setSelectedCategoryIds(
      (profile.categories || []).map((c) => c.categoryId),
    );
    setMessage("");
    setError("");
  };

  const toggleFulfilment = (option: string) => {
    setFulfilmentOptions((prev) =>
      prev.includes(option)
        ? prev.filter((item) => item !== option)
        : [...prev, option],
    );
  };

  const toggleCategory = (categoryId: string) => {
    setSelectedCategoryIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId],
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const headers = buildAuthHeaders({ "Content-Type": "application/json" });
      if (editingId) {
        const res = await fetch(`${apiBase}/api/v1/vendor/profiles/${editingId}`, {
          method: "PATCH",
          headers,
          credentials: "include",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() || undefined,
            logoUrl: logoUrl.trim() || undefined,
            fulfilmentOptions,
            categoryIds: selectedCategoryIds,
          }),
        });
        const json = await res.json().catch((): null => null);
        if (!res.ok) {
          throw new Error(json?.message || "Failed to update business profile");
        }
        setMessage("Business profile updated successfully.");
        setEditingId(null);
      } else {
        const res = await fetch(`${apiBase}/api/v1/vendor/profiles`, {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() || undefined,
            logoUrl: logoUrl.trim() || undefined,
            fulfilmentOptions,
            categoryIds: selectedCategoryIds,
          }),
        });
        const json = await res.json().catch((): null => null);
        if (!res.ok) {
          throw new Error(json?.message || "Failed to create business profile");
        }
        setMessage("Business profile created successfully.");
        setShowCreate(false);
      }
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Unable to save business profile");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (profile: VendorProfile) => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/profiles/${profile.id}/status`,
        {
          method: "PATCH",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({ isActive: !profile.isActive }),
        },
      );
      const json = await res.json().catch((): null => null);
      if (!res.ok) {
        throw new Error(json?.message || "Failed to update profile status");
      }
      setMessage(
        `Profile "${profile.name}" marked ${!profile.isActive ? "Active" : "Inactive"}.`,
      );
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Unable to update profile status");
    } finally {
      setSaving(false);
    }
  };

  const org = accountData?.organization;
  const vendorSummary = accountData?.statusSummary?.vendorAccount;
  const verificationSummary = accountData?.statusSummary?.businessVerification;

  return (
    <VendorPortalGuard>
      <div className="space-y-6" data-testid="vendor-profile-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Vendor Business Profile"
            description="Manage your organization details, B2B storefront profiles, fulfilment options, and vendor categories."
          />
          <button
            type="button"
            onClick={startCreate}
            data-tutorial="vendor-profile-create-btn"
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            + New Business Profile
          </button>
        </div>

        {error ? (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadData}
              className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : null}

        {message ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-4">
            <div className="h-32 animate-pulse rounded-xl bg-slate-200" />
            <div className="h-48 animate-pulse rounded-xl bg-slate-200" />
          </div>
        ) : (
          <>
            <div
              data-tutorial="vendor-profile-org-summary"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Registered Organization
                  </p>
                  <h2 className="mt-1 text-lg font-semibold text-slate-900">
                    {org?.name || "Organization"}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    ABN: {org?.abn || "Not submitted"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                    Vendor Account: {vendorSummary?.label || accountData?.vendorAccount?.status || "Status unavailable"}
                  </span>
                  <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                    Business Verification: {verificationSummary?.label || "Status unavailable"}
                  </span>
                  <Link
                    href="/portal/business/verification"
                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Verification &amp; Licences →
                  </Link>
                </div>
              </div>
            </div>

            {(showCreate || editingId) && (
              <form
                onSubmit={handleSave}
                className="space-y-4 rounded-xl border border-indigo-200 bg-white p-6 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-slate-900">
                    {editingId ? "Edit Business Profile" : "Create Business Profile"}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreate(false);
                      setEditingId(null);
                    }}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Profile Name *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={150}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="e.g. Jesmond Commercial Supplies"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Logo URL
                    </label>
                    <input
                      type="url"
                      maxLength={500}
                      value={logoUrl}
                      onChange={(e) => setLogoUrl(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="https://..."
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    placeholder="Describe your B2B products, services, and capabilities..."
                  />
                </div>

                <div>
                  <p className="text-xs font-semibold uppercase text-slate-600">
                    Fulfilment Options
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {FULFILMENT_OPTIONS.map((opt) => (
                      <label
                        key={opt.value}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={fulfilmentOptions.includes(opt.value)}
                          onChange={() => toggleFulfilment(opt.value)}
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </div>

                {categories.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-600">
                      Categories
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {categories.map((cat) => (
                        <label
                          key={cat.id}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                        >
                          <input
                            type="checkbox"
                            checked={selectedCategoryIds.includes(cat.id)}
                            onChange={() => toggleCategory(cat.id)}
                          />
                          {cat.name}
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : editingId ? "Save Changes" : "Create Profile"}
                  </button>
                </div>
              </form>
            )}

            <div
              data-tutorial="vendor-profile-org-summary"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Vendor Business Profiles ({profiles.length})
              </h3>
              {profiles.length === 0 ? (
                <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                  No vendor business profiles created yet. Click &ldquo;+ New Business Profile&rdquo; to create your first profile.
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  {profiles.map((profile) => (
                    <div
                      key={profile.id}
                      className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {profile.name}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              profile.isActive
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {profile.isActive ? "Active" : "Inactive"}
                          </span>
                        </div>
                        {profile.description ? (
                          <p className="mt-1 text-sm text-slate-600">
                            {profile.description}
                          </p>
                        ) : null}
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {(profile.fulfilmentOptions || []).map((opt) => (
                            <span
                              key={opt}
                              className="rounded bg-white px-2 py-0.5 text-xs text-slate-600 border border-slate-200"
                            >
                              {opt.replace(/_/g, " ")}
                            </span>
                          ))}
                          {(profile.categories || []).map((c) =>
                            c.category ? (
                              <span
                                key={c.categoryId}
                                className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
                              >
                                {c.category.name}
                              </span>
                            ) : null,
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startEdit(profile)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleToggleActive(profile)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {profile.isActive ? "Deactivate" : "Activate"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </VendorPortalGuard>
  );
}
