"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Copy, Loader2, X } from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

const BUSINESS_CATEGORIES = [
  { value: "RETAIL", label: "Retail & Wholesale" },
  { value: "FOOD", label: "Food & Hospitality Supply" },
  { value: "SERVICES", label: "Services & Trades" },
  { value: "MECHANICS", label: "Mechanics & Automotive" },
  { value: "RENTALS", label: "Rentals & Equipment" },
];

const AU_STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];

interface AdminAddVendorModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export default function AdminAddVendorModal({
  open,
  onClose,
  onCreated,
}: AdminAddVendorModalProps) {
  const [form, setForm] = useState({
    legalName: "",
    tradingName: "",
    abn: "",
    businessCategory: "RETAIL",
    contactName: "",
    businessEmail: "",
    phone: "",
    country: "Australia",
    state: "NSW",
    city: "",
    address: "",
    postcode: "",
    description: "",
    website: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [createdResult, setCreatedResult] = useState<{
    name: string;
    email: string;
    inviteUrl: string;
    emailSent: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const resetAndClose = () => {
    setError("");
    setCreatedResult(null);
    setCopied(false);
    setForm({
      legalName: "",
      tradingName: "",
      abn: "",
      businessCategory: "RETAIL",
      contactName: "",
      businessEmail: "",
      phone: "",
      country: "Australia",
      state: "NSW",
      city: "",
      address: "",
      postcode: "",
      description: "",
      website: "",
    });
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/admin/vendors/create-with-invite`, {
        method: "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({
          legalName: form.legalName.trim(),
          tradingName: form.tradingName.trim() || undefined,
          abn: form.abn.trim() || undefined,
          businessCategory: form.businessCategory,
          contactName: form.contactName.trim(),
          businessEmail: form.businessEmail.trim().toLowerCase(),
          phone: form.phone.trim() || undefined,
          country: form.country.trim() || "Australia",
          state: form.state || undefined,
          city: form.city.trim() || undefined,
          address: form.address.trim() || undefined,
          postcode: form.postcode.trim() || undefined,
          description: form.description.trim() || undefined,
          website: form.website.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.message || "Failed to create vendor.");
      }
      setCreatedResult({
        name: data?.organization?.name || form.tradingName || form.legalName,
        email: data?.invitation?.email || form.businessEmail,
        inviteUrl: data?.inviteUrl || "",
        emailSent: Boolean(data?.invitation?.emailSent),
      });
      onCreated();
    } catch (err: any) {
      setError(err?.message || "Unable to create vendor.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!createdResult?.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(createdResult.inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      data-testid="admin-add-vendor-modal"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Add New Vendor</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Creates a pending vendor organization and sends a secure password-setup invitation link. No plaintext password is created.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {createdResult ? (
          <div className="py-6 space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Vendor created: {createdResult.name}</p>
                <p className="text-xs mt-1 text-emerald-800">
                  Status: <strong>Pending Onboarding</strong>.{" "}
                  {createdResult.emailSent
                    ? `Invitation email dispatched to ${createdResult.email}.`
                    : `Invitation created for ${createdResult.email}. Share the secure setup link below:`}
                </p>
              </div>
            </div>
            {createdResult.inviteUrl && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Secure Setup Link (expires in 7 days)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={createdResult.inviteUrl}
                    className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            )}
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={resetAndClose}
                className="rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-white hover:opacity-90"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Legal Business Name *
                </label>
                <input
                  type="text"
                  required
                  value={form.legalName}
                  onChange={(e) => setForm({ ...form, legalName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Trading Name
                </label>
                <input
                  type="text"
                  value={form.tradingName}
                  onChange={(e) => setForm({ ...form, tradingName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ABN / Registration ID
                </label>
                <input
                  type="text"
                  value={form.abn}
                  onChange={(e) => setForm({ ...form, abn: e.target.value })}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Business Category *
                </label>
                <select
                  value={form.businessCategory}
                  onChange={(e) => setForm({ ...form, businessCategory: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {BUSINESS_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Primary Contact Name *
                </label>
                <input
                  type="text"
                  required
                  value={form.contactName}
                  onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Business / Invitation Email *
                </label>
                <input
                  type="email"
                  required
                  value={form.businessEmail}
                  onChange={(e) => setForm({ ...form, businessEmail: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Country
                </label>
                <input
                  type="text"
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  State
                </label>
                <select
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {AU_STATES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  City
                </label>
                <input
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Postcode
                </label>
                <input
                  type="text"
                  value={form.postcode}
                  onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Business Address
                </label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor Description
                </label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={resetAndClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                data-testid="admin-submit-add-vendor-btn"
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {submitting ? "Creating..." : "Create Vendor & Send Invite"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
