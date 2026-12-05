"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, hasBrowserAuth } from "@/utils/auth";

export default function AdminVendorSubscriptionsPage() {
  const router = useRouter();
  const apiBase = getApiUrl();

  const [enabled, setEnabled] = useState(false);
  const [plans, setPlans] = useState<any[]>([]);
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  const [trials, setTrials] = useState<any[]>([]);
  const [failedTransactions, setFailedTransactions] = useState<any[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [billingFailureOnly, setBillingFailureOnly] = useState<boolean>(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Plan form
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [tier, setTier] = useState("STANDARD");

  // Price form
  const [pricePlanId, setPricePlanId] = useState("");
  const [priceInterval, setPriceInterval] = useState("MONTHLY");
  const [priceAmountMinor, setPriceAmountMinor] = useState("");
  const [priceCurrency, setPriceCurrency] = useState("AUD");
  const [externalPriceId, setExternalPriceId] = useState("");

  // Override form
  const [overrideSubId, setOverrideSubId] = useState("");
  const [overrideFeatureKey, setOverrideFeatureKey] = useState("");
  const [overrideEnabled, setOverrideEnabled] = useState(true);
  const [overrideLimitValue, setOverrideLimitValue] = useState("");
  const [overrideReason, setOverrideReason] = useState("");

  const loadAll = useCallback(async () => {
    if (!hasBrowserAuth()) {
      router.push("/login");
      return;
    }
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (billingFailureOnly) params.set("billingFailureOnly", "true");
      const qs = params.toString();

      const [flagRes, plansRes, subsRes] = await Promise.all([
        fetch(`${apiBase}/api/v1/admin/vendors/subscriptions/feature-flag`, {
          headers: buildAuthHeaders(),
        }),
        fetch(`${apiBase}/api/v1/admin/vendors/subscriptions/plans`, {
          headers: buildAuthHeaders(),
        }),
        fetch(
          `${apiBase}/api/v1/admin/vendors/subscriptions${qs ? `?${qs}` : ""}`,
          { headers: buildAuthHeaders() },
        ),
      ]);

      if (!flagRes.ok || !plansRes.ok || !subsRes.ok) {
        throw new Error("Failed to load admin vendor subscription data");
      }

      const [flagJson, plansJson, subsJson] = await Promise.all([
        flagRes.json(),
        plansRes.json(),
        subsRes.json(),
      ]);

      const planList = Array.isArray(plansJson) ? plansJson : [];
      const subList = Array.isArray(subsJson.subscriptions)
        ? subsJson.subscriptions
        : [];
      setEnabled(Boolean(flagJson.enabled));
      setPlans(planList);
      setSubscriptions(subList);
      setTrials(Array.isArray(subsJson.trials) ? subsJson.trials : []);
      setFailedTransactions(
        Array.isArray(subsJson.failedTransactions)
          ? subsJson.failedTransactions
          : [],
      );
      if (!pricePlanId && planList.length > 0) setPricePlanId(planList[0].id);
      if (!overrideSubId && subList.length > 0) setOverrideSubId(subList[0].id);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load admin vendor subscriptions");
    } finally {
      setLoading(false);
    }
  }, [
    apiBase,
    billingFailureOnly,
    overrideSubId,
    pricePlanId,
    router,
    statusFilter,
  ]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const toggleFlag = async () => {
    const nextState = !enabled;
    const confirmMsg = nextState
      ? "Enable VENDOR_SUBSCRIPTIONS_ENABLED? Existing vendors will not be auto-charged, and new restricted opportunities will require a trial or subscription."
      : "Disable VENDOR_SUBSCRIPTIONS_ENABLED? Vendor subscription enforcement will be bypassed, and existing Stripe subscriptions will NOT be cancelled or modified.";

    if (typeof window !== "undefined" && !window.confirm(confirmMsg)) {
      return;
    }

    setBusy(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/admin/vendors/subscriptions/feature-flag`,
        {
          method: "PATCH",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ enabled: nextState }),
        },
      );
      if (!res.ok) throw new Error("Failed to toggle feature flag");
      setSuccessMsg(
        `VENDOR_SUBSCRIPTIONS_ENABLED is now ${nextState ? "ENABLED" : "DISABLED"}.`,
      );
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Toggle failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setBusy(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/admin/vendors/subscriptions/plans`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ code: code.trim(), name: name.trim(), tier }),
        },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Failed to create vendor plan");
      }
      setCode("");
      setName("");
      setSuccessMsg("Vendor plan created.");
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Create plan failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const minor = Number.parseInt(priceAmountMinor, 10);
    if (!pricePlanId || !Number.isFinite(minor) || minor < 0) {
      setError("Enter a valid non-negative minor-unit amount (e.g. 4900 for $49.00).");
      return;
    }
    setBusy(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/admin/vendors/subscriptions/plans/${pricePlanId}/prices`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            interval: priceInterval,
            unitAmountMinor: minor,
            currency: priceCurrency.trim().toUpperCase(),
            externalPriceId: externalPriceId.trim() || undefined,
          }),
        },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Failed to create plan price");
      }
      setPriceAmountMinor("");
      setExternalPriceId("");
      setSuccessMsg("Plan price added.");
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Create price failed");
    } finally {
      setBusy(false);
    }
  };

  const handleUpsertOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideSubId || !overrideFeatureKey.trim() || !overrideReason.trim()) {
      setError("Subscription, feature key, and reason are required for an override.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccessMsg("");
    try {
      const parsedLimit =
        overrideLimitValue.trim() !== ""
          ? Number.parseInt(overrideLimitValue, 10)
          : null;
      const res = await fetch(
        `${apiBase}/api/v1/admin/vendors/subscriptions/${overrideSubId}/overrides`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            featureKey: overrideFeatureKey.trim(),
            enabled: overrideEnabled,
            limitValue: Number.isFinite(parsedLimit as number)
              ? parsedLimit
              : null,
            reason: overrideReason.trim(),
          }),
        },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Failed to save entitlement override");
      }
      setOverrideFeatureKey("");
      setOverrideLimitValue("");
      setOverrideReason("");
      setSuccessMsg("Entitlement override saved.");
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Save override failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveOverride = async (
    subscriptionId: string,
    featureKey: string,
  ) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Remove override "${featureKey}"?`)
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/admin/vendors/subscriptions/${subscriptionId}/overrides/${encodeURIComponent(featureKey)}`,
        { method: "DELETE", headers: buildAuthHeaders() },
      );
      if (!res.ok) throw new Error("Failed to remove override");
      setSuccessMsg(`Override "${featureKey}" removed.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Remove override failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <PageHeader
          title="Admin: Vendor Subscriptions"
          description="Control VENDOR_SUBSCRIPTIONS_ENABLED, vendor plans & prices, entitlement exceptions, billing failures, and 7-day trials."
        />

        {error ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {successMsg ? (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {successMsg}
          </div>
        ) : null}

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading...
          </div>
        ) : (
          <div className="space-y-6">
            {/* Master Feature Switch */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="max-w-2xl">
                <h2 className="text-base font-semibold text-slate-900">
                  Vendor Subscription Master Switch
                </h2>
                <p className="text-sm text-slate-600">
                  Flag: <code>VENDOR_SUBSCRIPTIONS_ENABLED</code> — currently{" "}
                  <strong>{enabled ? "ENABLED" : "DISABLED"}</strong>.
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Disabling this switch restores free vendor access and blocks
                  new Stripe checkout/portal sessions without cancelling or
                  modifying existing Stripe subscriptions.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={toggleFlag}
                className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${
                  enabled
                    ? "bg-amber-600 hover:bg-amber-700"
                    : "bg-indigo-600 hover:bg-indigo-700"
                }`}
              >
                {enabled ? "Disable Vendor Billing" : "Enable Vendor Billing"}
              </button>
            </div>

            {/* Plans & Prices */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
              <h2 className="text-base font-semibold text-slate-900">
                Vendor Plans & Prices ({plans.length})
              </h2>

              <form
                onSubmit={handleCreatePlan}
                className="flex flex-wrap gap-3"
              >
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Plan code (e.g. VENDOR_PRO)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Plan name"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <select
                  value={tier}
                  onChange={(e) => setTier(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="FREE">FREE</option>
                  <option value="STANDARD">STANDARD</option>
                  <option value="PRO">PRO</option>
                  <option value="ENTERPRISE">ENTERPRISE</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  Create Plan
                </button>
              </form>

              {plans.length > 0 ? (
                <form
                  onSubmit={handleCreatePrice}
                  className="flex flex-wrap gap-3 border-t border-slate-100 pt-4"
                >
                  <select
                    value={pricePlanId}
                    onChange={(e) => setPricePlanId(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                  <select
                    value={priceInterval}
                    onChange={(e) => setPriceInterval(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="MONTHLY">MONTHLY</option>
                    <option value="QUARTERLY">QUARTERLY</option>
                    <option value="ANNUAL">ANNUAL</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    value={priceAmountMinor}
                    onChange={(e) => setPriceAmountMinor(e.target.value)}
                    placeholder="Amount (minor units, e.g. 4900)"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    maxLength={3}
                    value={priceCurrency}
                    onChange={(e) => setPriceCurrency(e.target.value)}
                    placeholder="Currency (AUD)"
                    className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
                  />
                  <input
                    type="text"
                    value={externalPriceId}
                    onChange={(e) => setExternalPriceId(e.target.value)}
                    placeholder="Stripe Price ID (optional)"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg border border-indigo-600 px-4 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                  >
                    Add Price
                  </button>
                </form>
              ) : null}

              <div className="divide-y divide-slate-100">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <div>
                      <span className="font-medium text-slate-900">
                        {p.name}
                      </span>{" "}
                      <span className="text-xs text-slate-500">
                        ({p.code} · {p.tier})
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                      {(p.prices ?? []).length === 0 ? (
                        <span>No prices configured</span>
                      ) : (
                        p.prices.map((pr: any) => (
                          <span
                            key={pr.id}
                            className="rounded bg-slate-100 px-2 py-0.5"
                          >
                            {pr.currency} {(pr.unitAmountMinor / 100).toFixed(2)}{" "}
                            / {pr.interval}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Subscriptions, Filters & Entitlement Overrides */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Vendor Subscriptions ({subscriptions.length})
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  >
                    {[
                      "ALL",
                      "TRIALING",
                      "ACTIVE",
                      "PAST_DUE",
                      "GRACE_PERIOD",
                      "CANCELED",
                      "EXPIRED",
                      "SUSPENDED",
                    ].map((st) => (
                      <option key={st} value={st}>
                        Status: {st}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={billingFailureOnly}
                      onChange={(e) => setBillingFailureOnly(e.target.checked)}
                    />
                    Billing failures only
                  </label>
                </div>
              </div>

              {subscriptions.length > 0 ? (
                <form
                  onSubmit={handleUpsertOverride}
                  className="flex flex-wrap gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3"
                >
                  <select
                    value={overrideSubId}
                    onChange={(e) => setOverrideSubId(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {subscriptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.organization?.name || s.organizationId} ({s.status})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={overrideFeatureKey}
                    onChange={(e) => setOverrideFeatureKey(e.target.value)}
                    placeholder="Feature key"
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={overrideEnabled ? "true" : "false"}
                    onChange={(e) =>
                      setOverrideEnabled(e.target.value === "true")
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="true">Enabled</option>
                    <option value="false">Disabled</option>
                  </select>
                  <input
                    type="number"
                    value={overrideLimitValue}
                    onChange={(e) => setOverrideLimitValue(e.target.value)}
                    placeholder="Limit (optional)"
                    className="w-28 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Override reason"
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Save Override
                  </button>
                </form>
              ) : null}

              <div className="space-y-2 text-sm">
                {subscriptions.length === 0 ? (
                  <p className="text-slate-500">
                    No vendor subscriptions match the selected filter.
                  </p>
                ) : (
                  subscriptions.map((s) => (
                    <div
                      key={s.id}
                      className="rounded border border-slate-100 px-3 py-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          {s.organization?.name || s.organizationId}
                        </span>
                        <span className="text-xs font-medium text-indigo-700">
                          {s.plan?.name} · {s.status}
                        </span>
                      </div>
                      {(s.overrides ?? []).length > 0 ? (
                        <div className="flex flex-wrap gap-2 text-xs">
                          {s.overrides.map((ov: any) => (
                            <span
                              key={ov.id}
                              className="inline-flex items-center gap-1.5 rounded bg-indigo-50 px-2 py-0.5 text-indigo-800"
                            >
                              {ov.feature?.key || ov.featureId}:{" "}
                              {ov.enabled ? "ON" : "OFF"}
                              {ov.limitValue !== null
                                ? ` (${ov.limitValue})`
                                : ""}
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveOverride(
                                    s.id,
                                    ov.feature?.key || ov.featureId,
                                  )
                                }
                                className="text-red-600 hover:underline"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Failed Billing & Trial History */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-base font-semibold text-slate-900">
                  Failed Vendor Billing Transactions ({failedTransactions.length})
                </h2>
                <div className="mt-3 space-y-2 text-sm">
                  {failedTransactions.length === 0 ? (
                    <p className="text-slate-500">No failed billing events.</p>
                  ) : (
                    failedTransactions.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between rounded border border-red-100 bg-red-50/40 px-3 py-2 text-xs"
                      >
                        <span>{tx.organization?.name || tx.organizationId}</span>
                        <span className="font-medium text-red-700">
                          {tx.currency} {(tx.amountMinor / 100).toFixed(2)} ·{" "}
                          {new Date(tx.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-base font-semibold text-slate-900">
                  7-Day Trial History ({trials.length})
                </h2>
                <div className="mt-3 space-y-2 text-sm">
                  {trials.length === 0 ? (
                    <p className="text-slate-500">No trials started yet.</p>
                  ) : (
                    trials.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between rounded border border-slate-100 px-3 py-2 text-xs"
                      >
                        <span>
                          {t.vendorAccount?.organization?.name ||
                            t.organizationId}
                        </span>
                        <span className="text-slate-600">
                          Ends {new Date(t.endsAt).toLocaleDateString()} ·{" "}
                          {t.convertedAt
                            ? "Converted"
                            : t.expiredAt
                              ? "Expired"
                              : "Active"}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
