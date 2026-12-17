"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  CreditCard,
  Eye,
  EyeOff,
  FileCheck2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Store,
} from "lucide-react";
import { buildAuthHeaders, clearAuth, hasBrowserAuth } from "@/utils/auth";
import { getApiUrl, handleApiError } from "@/utils/api";
import type { DirectoryMode } from "./AdminDirectoryView";

const API_BASE = getApiUrl();

interface DirectoryDetails {
  id: string;
  name: string;
  type: string;
  businessCategory: string;
  abn: string | null;
  orgStatus: string;
  isPubliclyVisible: boolean;
  timezone: string | null;
  state: string | null;
  city: string | null;
  registrationDetails: {
    address: string | null;
    phone: string | null;
    createdAt: string;
    updatedAt: string;
  };
  profileCompletion: {
    overallStatus: string;
    isCompleted: boolean;
    completedAt: string | null;
    currentStep: number;
    missingRequirementIds: string[];
    abnExempt: boolean;
    abnExemptionStatus: string;
    abnExemptionReason: string | null;
    abnExemptionRequestedAt: string | null;
    abnExemptionReviewedAt: string | null;
    abnExemptionReviewNotes: string | null;
    updatedAt: string | null;
  };
  branches: Array<{
    id: string;
    name: string;
    address: string | null;
    phone: string | null;
    isActive: boolean;
    deliveryEnabled: boolean;
    takeawayEnabled: boolean;
    createdAt: string;
  }>;
  offices: Array<{
    id: string;
    name: string;
    region: string | null;
    createdAt: string;
  }>;
  verificationHistory: {
    credentials: Array<{
      id: string;
      status: string;
      state: string | null;
      issuingAuthority: string | null;
      submittedAt: string | null;
      verifiedAt: string | null;
      rejectionReason: string | null;
      reviewerNotes: string | null;
      createdAt: string;
      credentialType: {
        id: string;
        code: string;
        name: string;
        category: string;
      };
    }>;
    nameChangeRequests: Array<{
      id: string;
      currentName: string;
      proposedName: string;
      status: string;
      submittedAt: string;
      reviewedAt: string | null;
    }>;
  };
  counts: {
    staff: number;
    branches: number;
    offices: number;
  };
  subscriptionAuthorized: boolean;
  subscription: {
    id: string;
    profileType: string;
    status: string;
    billingInterval: string | null;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    plan: {
      id: string;
      code: string;
      name: string;
      tier: string;
      isFree: boolean;
      isEnterprise: boolean;
    };
  } | null;
  vendorAccount?: {
    id: string;
    status: string;
    allowFirstOrderWithoutRelationship: boolean;
    showExternalContactDetails: boolean;
    verifiedAt: string | null;
    rejectedAt: string | null;
    rejectedReason: string | null;
    suspendedAt: string | null;
    suspendedReason: string | null;
    deactivatedAt: string | null;
    deactivatedReason: string | null;
    createdAt: string;
    updatedAt: string;
    statusHistory?: Array<{
      id: string;
      previousStatus: string | null;
      newStatus: string;
      reason: string | null;
      createdAt: string;
    }>;
    _count?: {
      offerings: number;
      orders: number;
    };
  } | null;
  createdAt: string;
  updatedAt: string;
}

function formatLabel(value: string) {
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-AU", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function AdminDirectoryDetailView({
  mode,
}: {
  mode: DirectoryMode;
}) {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;

  const isVendors = mode === "vendors";
  const backHref = isVendors ? "/admin/vendors" : "/admin/businesses";
  const backLabel = isVendors ? "Back to Vendors" : "Back to Businesses";
  const endpointBase = isVendors
    ? "/api/v1/admin/vendors"
    : "/api/v1/admin/businesses";
  const singularTitle = isVendors ? "Vendor" : "Business";

  const [item, setItem] = useState<DirectoryDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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
      const res = await fetch(`${API_BASE}${endpointBase}/${id}`, {
        headers: buildAuthHeaders(),
      });
      const status = await handleApiError(res, () => {
        clearAuth();
        router.replace("/login");
      });

      if (status === "ok") {
        setItem(await res.json());
      } else if (status === "forbidden") {
        setError(
          `You do not have permission to view this ${singularTitle.toLowerCase()}.`,
        );
      } else if (res.status === 404) {
        setError(`${singularTitle} not found.`);
      } else {
        setError(`Failed to load ${singularTitle.toLowerCase()} details.`);
      }
    } catch {
      setError(
        `An unexpected error occurred while loading ${singularTitle.toLowerCase()} details.`,
      );
    } finally {
      setLoading(false);
    }
  }, [id, router, endpointBase, singularTitle]);

  useEffect(() => {
    fetchDetails();
  }, [fetchDetails]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6 animate-pulse">
        <div className="h-5 w-40 bg-surface-muted rounded" />
        <div className="h-24 bg-surface-card border border-border rounded-xl p-6" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="h-48 bg-surface-card border border-border rounded-xl p-6" />
          <div className="h-48 bg-surface-card border border-border rounded-xl p-6" />
        </div>
      </div>
    );
  }

  if (error || !item) {
    return (
      <div className="max-w-4xl mx-auto">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-secondary hover:text-primary mb-4"
        >
          <ArrowLeft size={16} /> {backLabel}
        </Link>
        <div className="bg-surface-card border border-rose-200 rounded-xl p-8 text-center">
          <p className="text-rose-700 font-semibold mb-4">
            {error || `${singularTitle} not found.`}
          </p>
          <button
            type="button"
            onClick={fetchDetails}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary-hover transition-colors"
          >
            <RefreshCw size={15} /> Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-secondary hover:text-primary mb-3 transition-colors"
        >
          <ArrowLeft size={16} /> {backLabel}
        </Link>

        <div className="bg-surface-card border border-border rounded-xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5 mb-1">
              <h1 className="text-2xl sm:text-3xl font-extrabold font-outfit text-primary tracking-tight">
                {item.name}
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-surface-lavender text-primary">
                {formatLabel(item.businessCategory)}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-surface-muted text-text-secondary border border-border">
                {formatLabel(item.type)}
              </span>
            </div>
            <p className="text-xs text-text-muted font-mono">ID: {item.id}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isVendors && item.vendorAccount && (
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-surface-lavender text-primary border border-primary/20">
                Vendor: {formatLabel(item.vendorAccount.status)}
              </span>
            )}
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-surface-muted text-text-primary border border-border">
              Org: {formatLabel(item.orgStatus)}
            </span>
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-surface-muted text-text-primary border border-border">
              Verification: {formatLabel(item.profileCompletion.overallStatus)}
            </span>
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-surface-muted text-text-primary border border-border">
              {item.isPubliclyVisible ? (
                <>
                  <Eye size={13} /> Public
                </>
              ) : (
                <>
                  <EyeOff size={13} /> Private
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Vendor Account Profile (Vendors mode only) */}
      {isVendors && item.vendorAccount && (
        <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
          <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
            <Store size={18} /> Vendor Account Profile
          </h2>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Vendor Account Status</dt>
              <dd className="font-semibold text-text-primary">
                {formatLabel(item.vendorAccount.status)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Vendor Verified At</dt>
              <dd className="text-text-primary">
                {formatDate(item.vendorAccount.verifiedAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Vendor Account Created</dt>
              <dd className="text-text-primary">
                {formatDate(item.vendorAccount.createdAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Catalog Offerings</dt>
              <dd className="text-text-primary">
                {item.vendorAccount._count?.offerings ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Procurement Orders</dt>
              <dd className="text-text-primary">
                {item.vendorAccount._count?.orders ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">
                First Order Without Relationship
              </dt>
              <dd className="text-text-primary">
                {item.vendorAccount.allowFirstOrderWithoutRelationship
                  ? "Allowed"
                  : "Restricted"}
              </dd>
            </div>
          </dl>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Organization & Registration Details */}
        <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
          <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
            <Building2 size={18} /> Organization &amp; Registration Details
          </h2>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Organization Status</dt>
              <dd className="font-semibold text-text-primary">
                {formatLabel(item.orgStatus)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Public Visibility</dt>
              <dd className="font-semibold text-text-primary">
                {item.isPubliclyVisible
                  ? "Publicly Visible"
                  : "Private (Hidden)"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">City / State</dt>
              <dd className="text-text-primary">
                {[item.city, item.state].filter(Boolean).join(", ") || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Timezone</dt>
              <dd className="text-text-primary">{item.timezone || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Phone</dt>
              <dd className="text-text-primary">
                {item.registrationDetails.phone || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Active Staff</dt>
              <dd className="text-text-primary">{item.counts.staff}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-text-muted">Address</dt>
              <dd className="text-text-primary">
                {item.registrationDetails.address || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Registered</dt>
              <dd className="text-text-primary">
                {formatDate(item.createdAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Last Updated</dt>
              <dd className="text-text-primary">
                {formatDate(item.updatedAt)}
              </dd>
            </div>
          </dl>
        </section>

        {/* ABN & Verification Profile */}
        <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
          <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
            <ShieldCheck size={18} /> ABN &amp; Verification Profile
          </h2>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-text-muted">ABN</dt>
              <dd className="font-mono font-semibold text-text-primary">
                {item.abn || "Not provided"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">ABN Exempt</dt>
              <dd className="text-text-primary">
                {item.profileCompletion.abnExempt ? "Yes" : "No"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">ABN Exemption Status</dt>
              <dd className="font-semibold text-text-primary">
                {formatLabel(item.profileCompletion.abnExemptionStatus)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Verification Status</dt>
              <dd className="font-semibold text-text-primary">
                {formatLabel(item.profileCompletion.overallStatus)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Profile Completed</dt>
              <dd className="text-text-primary">
                {item.profileCompletion.isCompleted
                  ? `Yes (${formatDate(item.profileCompletion.completedAt)})`
                  : "No"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Exemption Reviewed</dt>
              <dd className="text-text-primary">
                {formatDate(item.profileCompletion.abnExemptionReviewedAt)}
              </dd>
            </div>
            {item.profileCompletion.abnExemptionReason && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-text-muted">Exemption Reason</dt>
                <dd className="text-text-primary">
                  {item.profileCompletion.abnExemptionReason}
                </dd>
              </div>
            )}
            {item.profileCompletion.abnExemptionReviewNotes && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-text-muted">
                  Exemption Review Notes
                </dt>
                <dd className="text-text-primary">
                  {item.profileCompletion.abnExemptionReviewNotes}
                </dd>
              </div>
            )}
          </dl>
        </section>
      </div>

      {/* Branches & Offices */}
      <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
        <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
          <MapPin size={18} /> Branches &amp; Offices (
          {item.branches.length + item.offices.length})
        </h2>
        {item.branches.length === 0 && item.offices.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No branches or offices registered for this{" "}
            {singularTitle.toLowerCase()}.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {item.branches.map((branch) => (
              <div
                key={branch.id}
                className="border border-border rounded-lg p-3.5 bg-white"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-semibold text-sm text-text-primary">
                    {branch.name}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      branch.isActive
                        ? "bg-emerald-50 text-emerald-800"
                        : "bg-surface-muted text-text-secondary"
                    }`}
                  >
                    {branch.isActive ? "Active" : "Inactive"}
                  </span>
                </div>
                <p className="text-xs text-text-secondary">
                  {branch.address || "No address recorded"}
                </p>
                {branch.phone && (
                  <p className="text-xs text-text-muted mt-1">
                    Phone: {branch.phone}
                  </p>
                )}
              </div>
            ))}
            {item.offices.map((office) => (
              <div
                key={office.id}
                className="border border-border rounded-lg p-3.5 bg-white"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-semibold text-sm text-text-primary">
                    {office.name}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-surface-lavender text-primary">
                    Office
                  </span>
                </div>
                <p className="text-xs text-text-secondary">
                  Region: {office.region || "—"}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Verification History */}
      <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
        <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
          <FileCheck2 size={18} /> Verification &amp; Credential History
        </h2>
        {item.verificationHistory.credentials.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No credential submissions recorded.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-border text-sm">
              <thead className="bg-surface-muted">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-text-secondary uppercase">
                    Credential
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-text-secondary uppercase">
                    Status
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-text-secondary uppercase">
                    State
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-text-secondary uppercase">
                    Submitted
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-text-secondary uppercase">
                    Verified
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-white">
                {item.verificationHistory.credentials.map((cred) => (
                  <tr key={cred.id}>
                    <td className="px-3 py-2.5 font-medium text-text-primary">
                      {cred.credentialType.name}
                    </td>
                    <td className="px-3 py-2.5 text-text-secondary">
                      {formatLabel(cred.status)}
                    </td>
                    <td className="px-3 py-2.5 text-text-secondary">
                      {cred.state || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-text-secondary">
                      {formatDate(cred.submittedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-text-secondary">
                      {formatDate(cred.verifiedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Subscription Information (Only when authorized) */}
      {item.subscriptionAuthorized && (
        <section className="bg-surface-card border border-border rounded-xl p-5 shadow-sm">
          <h2 className="text-base font-bold text-primary flex items-center gap-2 mb-4">
            <CreditCard size={18} /> Subscription Information
          </h2>
          {!item.subscription ? (
            <p className="text-sm text-text-secondary">
              No subscription record found for this organization.
            </p>
          ) : (
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <dt className="text-xs text-text-muted">Plan</dt>
                <dd className="font-semibold text-text-primary">
                  {item.subscription.plan.name} ({item.subscription.plan.code})
                </dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Status</dt>
                <dd className="font-semibold text-text-primary">
                  {formatLabel(item.subscription.status)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Billing Interval</dt>
                <dd className="text-text-primary">
                  {item.subscription.billingInterval
                    ? formatLabel(item.subscription.billingInterval)
                    : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">
                  Current Period Start
                </dt>
                <dd className="text-text-primary">
                  {formatDate(item.subscription.currentPeriodStart)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Current Period End</dt>
                <dd className="text-text-primary">
                  {formatDate(item.subscription.currentPeriodEnd)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Tier</dt>
                <dd className="text-text-primary">
                  {formatLabel(item.subscription.plan.tier)}
                </dd>
              </div>
            </dl>
          )}
        </section>
      )}
    </div>
  );
}
