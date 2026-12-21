"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

interface VendorLocation {
  id: string;
  profileId: string;
  name: string;
  address: string;
  postcode?: string | null;
  serviceRadiusKm?: number | null;
  isPrimary: boolean;
  isActive: boolean;
}

interface VendorProfileSummary {
  id: string;
  name: string;
  isActive: boolean;
  locations?: VendorLocation[];
}

export default function VendorBranchesPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [profiles, setProfiles] = useState<VendorProfileSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [locations, setLocations] = useState<VendorLocation[]>([]);

  const [showForm, setShowForm] = useState(false);
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [postcode, setPostcode] = useState("");
  const [serviceRadiusKm, setServiceRadiusKm] = useState<string>("");
  const [isPrimary, setIsPrimary] = useState(false);

  const loadLocationsForProfile = useCallback(
    async (profileId: string) => {
      if (!profileId) {
        setLocations([]);
        return;
      }
      const res = await fetch(
        `${apiBase}/api/v1/vendor/profiles/${profileId}/locations`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
          cache: "no-store",
        },
      );
      if (!res.ok) {
        const err = await res.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load business branches");
      }
      const json = await res.json();
      setLocations(Array.isArray(json) ? json : json?.items ?? []);
    },
    [apiBase],
  );

  const loadProfilesAndBranches = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const profRes = await fetch(`${apiBase}/api/v1/vendor/profiles`, {
        headers: buildAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      if (!profRes.ok) {
        const err = await profRes.json().catch((): null => null);
        throw new Error(err?.message || "Failed to load vendor profiles");
      }
      const profJson = await profRes.json();
      const profList: VendorProfileSummary[] = Array.isArray(profJson)
        ? profJson
        : profJson?.items ?? [];
      setProfiles(profList);

      const activeId =
        selectedProfileId && profList.some((p) => p.id === selectedProfileId)
          ? selectedProfileId
          : profList[0]?.id || "";
      setSelectedProfileId(activeId);

      if (activeId) {
        await loadLocationsForProfile(activeId);
      } else {
        setLocations([]);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load business branches");
    } finally {
      setLoading(false);
    }
  }, [apiBase, loadLocationsForProfile, selectedProfileId]);

  useEffect(() => {
    void loadProfilesAndBranches();
  }, [loadProfilesAndBranches]);

  const handleProfileChange = async (nextId: string) => {
    setSelectedProfileId(nextId);
    setShowForm(false);
    setEditingLocationId(null);
    setError("");
    try {
      await loadLocationsForProfile(nextId);
    } catch (err: any) {
      setError(err?.message || "Unable to load branches for selected profile");
    }
  };

  const startCreate = () => {
    setEditingLocationId(null);
    setName("");
    setAddress("");
    setPostcode("");
    setServiceRadiusKm("");
    setIsPrimary(locations.length === 0);
    setShowForm(true);
    setError("");
    setMessage("");
  };

  const startEdit = (loc: VendorLocation) => {
    setEditingLocationId(loc.id);
    setName(loc.name || "");
    setAddress(loc.address || "");
    setPostcode(loc.postcode || "");
    setServiceRadiusKm(
      loc.serviceRadiusKm != null ? String(loc.serviceRadiusKm) : "",
    );
    setIsPrimary(Boolean(loc.isPrimary));
    setShowForm(true);
    setError("");
    setMessage("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfileId) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const payload: Record<string, any> = {
        name: name.trim(),
        address: address.trim(),
        postcode: postcode.trim() || undefined,
        isPrimary,
      };
      if (serviceRadiusKm.trim() !== "") {
        payload.serviceRadiusKm = Number(serviceRadiusKm);
      }

      const url = editingLocationId
        ? `${apiBase}/api/v1/vendor/profiles/${selectedProfileId}/locations/${editingLocationId}`
        : `${apiBase}/api/v1/vendor/profiles/${selectedProfileId}/locations`;

      const res = await fetch(url, {
        method: editingLocationId ? "PATCH" : "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) {
        throw new Error(json?.message || "Failed to save business branch");
      }

      setShowForm(false);
      setEditingLocationId(null);
      setMessage(
        editingLocationId
          ? "Business branch updated successfully."
          : "Business branch added successfully.",
      );
      await loadLocationsForProfile(selectedProfileId);
    } catch (err: any) {
      setError(err?.message || "Unable to save business branch");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (loc: VendorLocation) => {
    if (!selectedProfileId) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/profiles/${selectedProfileId}/locations/${loc.id}`,
        {
          method: "PATCH",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({ isActive: !loc.isActive }),
        },
      );
      const json = await res.json().catch((): null => null);
      if (!res.ok) {
        throw new Error(json?.message || "Failed to update branch status");
      }
      setMessage(
        `Branch "${loc.name}" marked ${!loc.isActive ? "Active" : "Inactive"}.`,
      );
      await loadLocationsForProfile(selectedProfileId);
    } catch (err: any) {
      setError(err?.message || "Unable to update branch status");
    } finally {
      setSaving(false);
    }
  };

  return (
    <VendorPortalGuard>
      <div className="space-y-6" data-testid="vendor-branches-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Vendor Business Branches"
            description="Manage your vendor operating locations, service areas, and primary dispatch branch."
          />
          {selectedProfileId ? (
            <button
              type="button"
              onClick={startCreate}
              data-tutorial="vendor-branches-add-btn"
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
            >
              + Add Branch
            </button>
          ) : null}
        </div>

        {error ? (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadProfilesAndBranches}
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
          <div className="h-48 animate-pulse rounded-xl bg-slate-200" />
        ) : profiles.length === 0 ? (
          <div
            data-tutorial="vendor-branches-empty"
            className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center"
          >
            <p className="text-sm text-slate-600">
              Create a vendor business profile before adding branches or service locations.
            </p>
            <Link
              href="/vendor/profile"
              className="mt-3 inline-flex rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Go to Business Profile →
            </Link>
          </div>
        ) : (
          <>
            {profiles.length > 1 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <label className="block text-xs font-semibold uppercase text-slate-500">
                  Business Profile
                </label>
                <select
                  value={selectedProfileId}
                  onChange={(e) => void handleProfileChange(e.target.value)}
                  className="mt-1.5 w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {showForm && (
              <form
                onSubmit={handleSubmit}
                className="space-y-4 rounded-xl border border-indigo-200 bg-white p-6 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-slate-900">
                    {editingLocationId ? "Edit Branch" : "Add Business Branch"}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setShowForm(false);
                      setEditingLocationId(null);
                    }}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Branch Name *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={150}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="e.g. Sydney Warehouse"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Street Address *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={250}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="e.g. 100 George St, Sydney NSW"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Postcode
                    </label>
                    <input
                      type="text"
                      maxLength={20}
                      value={postcode}
                      onChange={(e) => setPostcode(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="e.g. 2000"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Service Radius (km)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={serviceRadiusKm}
                      onChange={(e) => setServiceRadiusKm(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="e.g. 50"
                    />
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={isPrimary}
                    onChange={(e) => setIsPrimary(e.target.checked)}
                  />
                  Set as primary branch
                </label>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving
                      ? "Saving..."
                      : editingLocationId
                        ? "Save Branch"
                        : "Add Branch"}
                  </button>
                </div>
              </form>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-base font-semibold text-slate-900">
                Business Branches ({locations.length})
              </h3>
              {locations.length === 0 ? (
                <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                  No business branches configured yet. Click &ldquo;+ Add Branch&rdquo; to add a branch or dispatch location.
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {locations.map((loc) => (
                    <div
                      key={loc.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {loc.name}
                          </span>
                          {loc.isPrimary ? (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-800">
                              Primary
                            </span>
                          ) : null}
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              loc.isActive
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {loc.isActive ? "Active" : "Inactive"}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm text-slate-600">
                          {loc.address}
                          {loc.postcode ? ` (${loc.postcode})` : ""}
                        </p>
                        {loc.serviceRadiusKm != null ? (
                          <p className="mt-1 text-xs text-slate-500">
                            Service radius: {loc.serviceRadiusKm} km
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startEdit(loc)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleToggleActive(loc)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {loc.isActive ? "Deactivate" : "Activate"}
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
