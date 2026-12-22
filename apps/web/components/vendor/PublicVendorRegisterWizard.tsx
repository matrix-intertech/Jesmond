'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  FileCheck2,
  Loader2,
  Lock,
  MapPin,
  Store,
  User,
} from 'lucide-react';
import { getApiUrl } from '@/utils/api';
import { isBusinessHost } from '@/utils/auth';
import Turnstile from '@/components/ui/Turnstile';

interface VendorCategoryOption {
  id: string;
  name: string;
  slug: string;
}

const STEPS = [
  { id: 1, title: 'Business Info', icon: Building2 },
  { id: 2, title: 'Primary Contact', icon: User },
  { id: 3, title: 'Location', icon: MapPin },
  { id: 4, title: 'Vendor Profile', icon: Store },
  { id: 5, title: 'Verification', icon: FileCheck2 },
  { id: 6, title: 'Credentials', icon: Lock },
];

const BUSINESS_CATEGORIES = [
  { value: 'RETAIL', label: 'Retail & Wholesale' },
  { value: 'FOOD', label: 'Food & Hospitality Supply' },
  { value: 'SERVICES', label: 'Services & Trades' },
  { value: 'MECHANICS', label: 'Mechanics & Automotive' },
  { value: 'RENTALS', label: 'Rentals & Equipment' },
];

const AU_STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];

const FULFILMENT_OPTIONS = [
  { value: 'VENDOR_DELIVERY', label: 'Delivery' },
  { value: 'BUYER_PICKUP', label: 'Pickup' },
  { value: 'ON_SITE_SERVICE', label: 'On-Site Service' },
];

export default function PublicVendorRegisterWizard() {
  const [step, setStep] = useState(1);
  const [categories, setCategories] = useState<VendorCategoryOption[]>([]);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successData, setSuccessData] = useState<{
    organizationName: string;
    email: string;
    vendorStatus: string;
  } | null>(null);

  const [form, setForm] = useState({
    // Step 1
    legalName: '',
    tradingName: '',
    abn: '',
    businessCategory: 'RETAIL',
    businessEmail: '',
    businessPhone: '',
    website: '',
    // Step 2
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    contactRole: 'Owner / Director',
    // Step 3
    country: 'Australia',
    state: 'NSW',
    city: '',
    suburb: '',
    address: '',
    postcode: '',
    // Step 4
    description: '',
    fulfilmentOptions: ['VENDOR_DELIVERY'] as string[],
    categoryIds: [] as string[],
    // Step 6
    email: '',
    password: '',
    confirmPassword: '',
    acceptedTerms: false,
  });

  useEffect(() => {
    fetch(`${getApiUrl()}/api/v1/vendor/public/categories`)
      .then((r): Promise<VendorCategoryOption[]> => (r.ok ? r.json() : Promise.resolve([])))
      .then((data) => {
        if (Array.isArray(data)) setCategories(data);
      })
      .catch(() => {});
  }, []);

  const handleTurnstileVerify = useCallback((t: string) => setTurnstileToken(t), []);
  const handleTurnstileExpire = useCallback(() => setTurnstileToken(''), []);

  const loginHref = isBusinessHost() ? '/login' : '/business/login';
  const verifyHref = (email: string) =>
    `${isBusinessHost() ? '/verify' : '/business/verify'}?email=${encodeURIComponent(email)}`;

  const toggleFulfilment = (value: string) => {
    setForm((prev) => {
      const exists = prev.fulfilmentOptions.includes(value);
      const next = exists
        ? prev.fulfilmentOptions.filter((v) => v !== value)
        : [...prev.fulfilmentOptions, value];
      return { ...prev, fulfilmentOptions: next.length > 0 ? next : [value] };
    });
  };

  const toggleCategory = (id: string) => {
    setForm((prev) => ({
      ...prev,
      categoryIds: prev.categoryIds.includes(id)
        ? prev.categoryIds.filter((c) => c !== id)
        : [...prev.categoryIds, id],
    }));
  };

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (form.legalName.trim().length < 2) return 'Legal business name is required.';
      if (!form.businessEmail.trim() || !form.businessEmail.includes('@')) {
        return 'A valid business email address is required.';
      }
      if (form.businessPhone.trim().length < 6) return 'Business phone number is required.';
    }
    if (s === 2) {
      if (form.contactName.trim().length < 2) return 'Primary contact full name is required.';
    }
    if (s === 3) {
      if (form.address.trim().length < 3) return 'Street address is required.';
    }
    if (s === 6) {
      if (!form.email.trim() || !form.email.includes('@')) {
        return 'A valid login email address is required.';
      }
      if (form.password.length < 8) {
        return 'Password must be at least 8 characters long.';
      }
      if (form.password !== form.confirmPassword) {
        return 'Passwords do not match.';
      }
      if (!form.acceptedTerms) {
        return 'You must accept the Terms of Service and Privacy Policy.';
      }
    }
    return null;
  };

  const nextStep = () => {
    const err = validateStep(step);
    if (err) {
      setError(err);
      return;
    }
    setError('');
    if (step === 1 && !form.email) {
      setForm((prev) => ({
        ...prev,
        email: prev.email || prev.businessEmail,
        contactEmail: prev.contactEmail || prev.businessEmail,
        contactPhone: prev.contactPhone || prev.businessPhone,
      }));
    }
    setStep((prev) => Math.min(6, prev + 1));
  };

  const prevStep = () => {
    setError('');
    setStep((prev) => Math.max(1, prev - 1));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateStep(6);
    if (err) {
      setError(err);
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/vendor/public/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          legalName: form.legalName.trim(),
          tradingName: form.tradingName.trim() || undefined,
          abn: form.abn.trim() || undefined,
          businessCategory: form.businessCategory,
          businessEmail: form.businessEmail.trim().toLowerCase(),
          businessPhone: form.businessPhone.trim(),
          website: form.website.trim() || undefined,
          contactName: form.contactName.trim(),
          contactEmail: (form.contactEmail || form.email).trim().toLowerCase(),
          contactPhone: (form.contactPhone || form.businessPhone).trim(),
          contactRole: form.contactRole.trim() || undefined,
          country: form.country.trim() || 'Australia',
          state: form.state || undefined,
          city: form.city.trim() || undefined,
          suburb: form.suburb.trim() || undefined,
          address: form.address.trim(),
          postcode: form.postcode.trim() || undefined,
          description: form.description.trim() || undefined,
          fulfilmentOptions: form.fulfilmentOptions,
          categoryIds: form.categoryIds.length > 0 ? form.categoryIds : undefined,
          email: form.email.trim().toLowerCase(),
          password: form.password,
          acceptedTerms: form.acceptedTerms,
          turnstileToken: turnstileToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.message || 'Registration failed. Please review your details.');
      }
      setSuccessData({
        organizationName: data?.organization?.name || form.tradingName || form.legalName,
        email: data?.user?.email || form.email.trim().toLowerCase(),
        vendorStatus: data?.vendorAccount?.status || 'PENDING_ONBOARDING',
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to complete registration. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (successData) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-12">
        <div className="mx-auto max-w-xl rounded-2xl border border-emerald-200 bg-white p-8 shadow-sm text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="mt-4 text-2xl font-bold text-slate-900">
            Vendor Registration Submitted
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            <strong>{successData.organizationName}</strong> has been registered with status{' '}
            <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
              {successData.vendorStatus.replace(/_/g, ' ')}
            </span>
            . Your account is not yet verified.
          </p>
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-xs text-slate-700 space-y-2">
            <p className="font-semibold text-slate-900">Next steps:</p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>Enter the 6-digit verification code sent to <strong>{successData.email}</strong>.</li>
              <li>Sign in to the Jesmond Business Portal.</li>
              <li>Upload required verification documents in <strong>Verification &amp; Licences</strong>.</li>
              <li>Submit your profile for administrator approval.</li>
            </ol>
          </div>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <Link
              href={verifyHref(successData.email)}
              className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Verify Email Address
            </Link>
            <Link
              href={loginHref}
              className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Go to Business Sign In
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between">
          <Link
            href={loginHref}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Business Sign In
          </Link>
          <span className="text-xs font-semibold text-slate-500">
            Step {step} of {STEPS.length}
          </span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
          <div className="mb-6">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 border border-indigo-200">
              <Store className="h-3.5 w-3.5" /> Vendor Onboarding
            </div>
            <h1 className="mt-3 text-2xl font-bold text-slate-900">
              Register Your Business as a Vendor
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Create your Jesmond vendor account to receive RFQs, manage wholesale catalogues, and supply verified businesses.
            </p>
          </div>

          {/* Step Indicator */}
          <div className="mb-6 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {STEPS.map((s) => {
              const Icon = s.icon;
              const active = step === s.id;
              const done = step > s.id;
              return (
                <div
                  key={s.id}
                  className={`flex flex-col items-center rounded-xl border px-2 py-2 text-center text-[11px] font-semibold transition ${
                    active
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : done
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 !bg-slate-100 !text-slate-600'
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5 mb-1" /> : <Icon className="h-3.5 w-3.5 mb-1" />}
                  <span className="truncate w-full">{s.title}</span>
                </div>
              );
            })}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {step === 1 && (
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
                    placeholder="e.g. Acme Wholesale Pty Ltd"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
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
                    placeholder="Optional display name"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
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
                    placeholder="e.g. 51 824 753 556"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business Category *
                  </label>
                  <select
                    value={form.businessCategory}
                    onChange={(e) => setForm({ ...form, businessCategory: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {BUSINESS_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={form.businessEmail}
                    onChange={(e) => setForm({ ...form, businessEmail: e.target.value })}
                    placeholder="sales@company.com.au"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business Phone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={form.businessPhone}
                    onChange={(e) => setForm({ ...form, businessPhone: e.target.value })}
                    placeholder="+61 400 000 000"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Website (optional)
                  </label>
                  <input
                    type="url"
                    value={form.website}
                    onChange={(e) => setForm({ ...form, website: e.target.value })}
                    placeholder="https://company.com.au"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Primary Contact Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.contactName}
                    onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                    placeholder="Jane Doe"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contact Email
                  </label>
                  <input
                    type="email"
                    value={form.contactEmail}
                    onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                    placeholder={form.businessEmail || 'jane@company.com.au'}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contact Phone
                  </label>
                  <input
                    type="tel"
                    value={form.contactPhone}
                    onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                    placeholder={form.businessPhone || '+61 400 000 000'}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Designation / Role
                  </label>
                  <input
                    type="text"
                    value={form.contactRole}
                    onChange={(e) => setForm({ ...form, contactRole: e.target.value })}
                    placeholder="Owner / Account Manager / Director"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Country</label>
                  <input
                    type="text"
                    value={form.country}
                    onChange={(e) => setForm({ ...form, country: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">State / Territory</label>
                  <select
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {AU_STATES.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="Sydney"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Suburb</label>
                  <input
                    type="text"
                    value={form.suburb}
                    onChange={(e) => setForm({ ...form, suburb: e.target.value })}
                    placeholder="Surry Hills"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Street Address *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="100 George Street"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Postcode</label>
                  <input
                    type="text"
                    value={form.postcode}
                    onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                    placeholder="2000"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business Description &amp; Products / Services Supplied
                  </label>
                  <textarea
                    rows={4}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="Describe the wholesale products, materials, or B2B services your business supplies..."
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    Fulfilment Options
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {FULFILMENT_OPTIONS.map((opt) => {
                      const checked = form.fulfilmentOptions.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => toggleFulfilment(opt.value)}
                          className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                            checked
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {categories.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-2">
                      Supplier Categories (optional)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {categories.map((cat) => {
                        const checked = form.categoryIds.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => toggleCategory(cat.id)}
                            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                              checked
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {cat.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === 5 && (
              <div className="space-y-4">
                <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900">
                  <p className="font-semibold">Category &amp; Jurisdiction-Driven Verification</p>
                  <p className="mt-1 text-xs text-indigo-800 leading-relaxed">
                    Jesmond determines required verification documents dynamically based on your business category (<strong>{form.businessCategory}</strong>) and operating state (<strong>{form.state || 'Australia'}</strong>). No universal licence is assumed for all vendors.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 space-y-2">
                  <p className="font-semibold text-slate-900">How document upload works:</p>
                  <ul className="list-disc pl-5 space-y-1">
                    <li>After creating your account and verifying your email, sign in to the Vendor Dashboard.</li>
                    <li>Open <strong>Verification &amp; Licences</strong> to view the exact required documents for your business.</li>
                    <li>Upload documents securely to private, permission-protected storage (PDF, JPEG, PNG, WEBP).</li>
                    <li>Your account remains <strong>Pending Onboarding / Verification</strong> until an authorized administrator approves it.</li>
                  </ul>
                </div>
              </div>
            )}

            {step === 6 && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Login Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="owner@company.com.au"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Password * (min 8 chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Confirm Password *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={form.confirmPassword}
                      onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
                <label className="flex items-start gap-2.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.acceptedTerms}
                    onChange={(e) => setForm({ ...form, acceptedTerms: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                  />
                  <span>
                    I confirm I am authorized to register this business and agree to the{' '}
                    <Link href="/terms" className="text-indigo-700 underline">Terms of Service</Link> and{' '}
                    <Link href="/privacy" className="text-indigo-700 underline">Privacy Policy</Link>.
                  </span>
                </label>
                <div className="pt-1">
                  <Turnstile
                    onVerify={handleTurnstileVerify}
                    onExpire={handleTurnstileExpire}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-200 pt-5">
              <button
                type="button"
                onClick={prevStep}
                disabled={step === 1 || submitting}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" /> Previous
              </button>

              {step < 6 ? (
                <button
                  type="button"
                  onClick={nextStep}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  Continue <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  <span>{submitting ? 'Creating Vendor Account...' : 'Complete Vendor Registration'}</span>
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
