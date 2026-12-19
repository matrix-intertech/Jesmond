"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

export default function InviteVendorEmployeePage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [inviteResult, setInviteResult] = useState<{
    email: string;
    token: string;
  } | null>(null);

  const [roles, setRoles] = useState<any[]>([]);
  const [profiles, setProfiles] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);

  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [vendorRoleId, setVendorRoleId] = useState("");
  const [businessScope, setBusinessScope] = useState<
    "ALL_BUSINESSES" | "ASSIGNED_BUSINESSES"
  >("ASSIGNED_BUSINESSES");
  const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([]);
  const [branchScope, setBranchScope] = useState<"ALL_BRANCHES" | "ASSIGNED_BRANCHES">(
    "ALL_BRANCHES",
  );
  const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
  const [invitationMessage, setInvitationMessage] = useState("");

  const loadFormOptions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const headers = buildAuthHeaders();
      const [rolesRes, profilesRes] = await Promise.all([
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

      if (rolesRes.ok) {
        const rolesJson = await rolesRes.json();
        const availableRoles = (rolesJson?.roles || []).filter(
          (r: any) => r.slug !== "owner",
        );
        setRoles(availableRoles);
        if (availableRoles[0]?.id) setVendorRoleId(availableRoles[0].id);
      }

      if (profilesRes.ok) {
        const profJson = await profilesRes.json();
        const profList = Array.isArray(profJson) ? profJson : profJson?.items ?? [];
        setProfiles(profList);
        const allLocs = profList.flatMap((p: any) =>
          (p.locations || []).map((l: any) => ({
            ...l,
            profileId: p.id,
            profileName: p.name,
          })),
        );
        setLocations(allLocs);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load invitation form options");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadFormOptions();
  }, [loadFormOptions]);

  const toggleProfile = (id: string) => {
    setSelectedProfileIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleLocation = (id: string) => {
    setSelectedLocationIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setInviteResult(null);
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/employees/invite`, {
        method: "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({
          email: email.trim(),
          firstName: firstName.trim() || undefined,
          lastName: lastName.trim() || undefined,
          vendorRoleId,
          businessScope,
          profileIds:
            businessScope === "ASSIGNED_BUSINESSES" ? selectedProfileIds : [],
          branchScope,
          locationIds:
            branchScope === "ASSIGNED_BRANCHES" ? selectedLocationIds : [],
          invitationMessage: invitationMessage.trim() || undefined,
        }),
      });
      const json = await res.json().catch((): null => null);
      if (!res.ok) {
        throw new Error(json?.message || "Failed to send employee invitation");
      }
      setInviteResult({
        email: json.employee?.email || email.trim(),
        token: json.inviteToken,
      });
      setEmail("");
      setFirstName("");
      setLastName("");
      setInvitationMessage("");
    } catch (err: any) {
      setError(err?.message || "Unable to send invitation");
    } finally {
      setSaving(false);
    }
  };

  return (
    <VendorPortalGuard requiredPermission="vendor.employees.invite">
      <div className="space-y-6" data-testid="vendor-employee-invite-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PageHeader
            title="Invite Vendor Employee"
            description="Invite a team member by email and assign their role and branch access scope."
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

        {inviteResult ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900">
            <p className="font-semibold">
              Invitation created for {inviteResult.email}
            </p>
            <p className="mt-1 text-xs text-emerald-800">
              One-time invitation token (expires in 7 days):
            </p>
            <code className="mt-1 block break-all rounded bg-white px-3 py-2 text-xs text-slate-900 border border-emerald-200">
              {inviteResult.token}
            </code>
          </div>
        ) : null}

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl bg-slate-200" />
        ) : (
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="employee@company.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  First Name
                </label>
                <input
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Last Name
                </label>
                <input
                  type="text"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Assigned Role *
                </label>
                <select
                  required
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
                  Business Access Scope *
                </label>
                <select
                  value={businessScope}
                  onChange={(e) =>
                    setBusinessScope(
                      e.target.value as "ALL_BUSINESSES" | "ASSIGNED_BUSINESSES",
                    )
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="ALL_BUSINESSES">All Businesses</option>
                  <option value="ASSIGNED_BUSINESSES">Assigned Businesses Only</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Branch Access Scope *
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

            {businessScope === "ASSIGNED_BUSINESSES" && (
              <div>
                <p className="text-xs font-semibold uppercase text-slate-600">
                  Select Assigned Businesses
                </p>
                {profiles.length === 0 ? (
                  <p className="mt-1 text-xs text-amber-700">
                    No vendor businesses found. Create a business profile first.
                  </p>
                ) : (
                  <>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {profiles.map((prof) => (
                        <label
                          key={prof.id}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                        >
                          <input
                            type="checkbox"
                            checked={selectedProfileIds.includes(prof.id)}
                            onChange={() => toggleProfile(prof.id)}
                          />
                          {prof.name}
                        </label>
                      ))}
                    </div>
                    {selectedProfileIds.length === 0 ? (
                      <p className="mt-1.5 text-xs text-amber-700">
                        No businesses assigned — this employee will not see or access any business data until a business is assigned.
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            )}

            {branchScope === "ASSIGNED_BRANCHES" && (
              <div>
                <p className="text-xs font-semibold uppercase text-slate-600">
                  Select Branches
                </p>
                {locations.length === 0 ? (
                  <p className="mt-1 text-xs text-amber-700">
                    No vendor branches found. Create branches first in Business Branches.
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {locations.map((loc) => (
                      <label
                        key={loc.id}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={selectedLocationIds.includes(loc.id)}
                          onChange={() => toggleLocation(loc.id)}
                        />
                        {loc.name} ({loc.profileName})
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600">
                Optional Invitation Message
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={invitationMessage}
                onChange={(e) => setInvitationMessage(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="Welcome to our Jesmond Vendor Portal team..."
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? "Sending..." : "Send Invitation"}
              </button>
            </div>
          </form>
        )}
      </div>
    </VendorPortalGuard>
  );
}
