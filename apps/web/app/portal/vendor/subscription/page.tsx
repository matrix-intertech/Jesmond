"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, hasBrowserAuth, isBusinessHost, restoreUserSession } from "@/utils/auth";

interface PlanPrice {
  id: string;
  interval: string;
  unitAmountMinor: number;
  currency: string;
  externalPriceId: string | null;
}

interface VendorPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  tier: string;
  isFree: boolean;
  prices: PlanPrice[];
}

interface OverviewResponse {
  subscriptionsEnabled: boolean;
  hasStripeCustomer?: boolean;
  canOpenBillingPortal?: boolean;
  subscription: {
    id: string;
    status: string;
    billingInterval: string;
    currentPeriodStart: string;
    currentPeriodEnd: string | null;
    plan: { id: string; code: string; name: string; tier: string };
  } | null;
  trialHistory: {
    id: string;
    startedAt: string;
    endsAt: string;
    convertedAt: string | null;
    expiredAt: string | null;
  } | null;
  availablePlans: VendorPlan[];
}

export default function VendorSubscriptionPage() {
  const router = useRouter();
  const apiBase = getApiUrl();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [subscriptionsAllowed, setSubscriptionsAllowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadOverview = useCallback(async () => {
    if (!hasBrowserAuth()) {
      router.push("/login");
      return;
    }
    try {
      const session = await restoreUserSession();
      const user = session.user;
      if (!user) {
        router.push("/login");
        return;
      }
      if (!user.vendorSubscriptionsEnabled) {
        router.replace(isBusinessHost() ? "/vendor" : "/portal/vendor");
        return;
      }

      const res = await fetch(`${apiBase}/api/v1/vendor/subscription`, {
        headers: buildAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Failed to load subscription overview");
      }
      const json: OverviewResponse = await res.json();
      if (!json.subscriptionsEnabled) {
        router.replace(isBusinessHost() ? "/vendor" : "/portal/vendor");
        return;
      }
      setSubscriptionsAllowed(true);
      setData(json);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load vendor subscription status");
    } finally {
      setLoading(false);
    }
  }, [apiBase, router]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleStartTrial = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`${apiBase}/api/v1/vendor/subscription/trial`, {
        method: "POST",
        headers: buildAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to start 7-day trial");
      }
      if (json.started) {
        setMessage("Your 7-day vendor trial is now active.");
      } else {
        setMessage(`Trial status: ${json.reason || "Not started"}`);
      }
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || "Unable to start trial");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async (planId: string, planPriceId: string) => {
    setBusy(true);
    setError("");
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const res = await fetch(
        `${apiBase}/api/v1/vendor/subscription/checkout`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            planId,
            planPriceId,
            successUrl: `${origin}/portal/vendor/subscription?checkout=success`,
            cancelUrl: `${origin}/portal/vendor/subscription?checkout=canceled`,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Failed to start checkout");
      }
      if (json.checkoutUrl) {
        window.location.href = json.checkoutUrl;
      }
    } catch (err: any) {
      setError(err?.message || "Checkout could not be started");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenBillingPortal = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/vendor/subscription/billing-portal`,
        {
          method: "POST",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || "Unable to open Stripe Billing Portal");
      }
      if (json.portalUrl) {
        window.location.href = json.portalUrl;
      }
    } catch (err: any) {
      setError(err?.message || "Unable to open Stripe Billing Portal");
    } finally {
      setBusy(false);
    }
  };

  const formatPrice = (minor: number, currency: string) =>
    `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;

  if (!subscriptionsAllowed) {
    return null;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <PageHeader
          title="Vendor Subscription & Trial"
          description="Manage your B2B vendor plan, 7-day trial, and Stripe billing."
        />

        {error ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </div>
        ) : null}

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading subscription details...
          </div>
        ) : data ? (
          <div className="space-y-6">
            {!data.subscriptionsEnabled ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                <p className="font-semibold">
                  Vendor subscriptions are currently disabled
                </p>
                <p className="mt-1">
                  Platform administration has not enabled paid vendor
                  subscription enforcement yet. You have full access without an
                  active plan.
                </p>
              </div>
            ) : null}

            <div
              data-tutorial="vendor-subscription-summary"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Current Vendor Subscription
              </h2>
              {data.subscription ? (
                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3 text-sm">
                  <div>
                    <span className="text-slate-500">Plan</span>
                    <p className="font-medium text-slate-900">
                      {data.subscription.plan.name} (
                      {data.subscription.plan.tier})
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Status</span>
                    <p className="font-medium text-indigo-700">
                      {data.subscription.status}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Current Period End</span>
                    <p className="font-medium text-slate-900">
                      {data.subscription.currentPeriodEnd
                        ? new Date(
                            data.subscription.currentPeriodEnd,
                          ).toLocaleDateString()
                        : "Ongoing"}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-sm text-slate-600">
                  No vendor subscription record yet.
                </p>
              )}

              {data.subscriptionsEnabled && !data.trialHistory ? (
                <div className="mt-4">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleStartTrial}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {busy ? "Starting..." : "Start 7-Day Free Trial"}
                  </button>
                </div>
              ) : null}

              {data.subscriptionsEnabled ? (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  {data.canOpenBillingPortal ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleOpenBillingPortal}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {busy ? "Opening Portal..." : "Manage Billing in Stripe"}
                    </button>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Stripe Billing Portal becomes available after you
                      subscribe to a paid plan via checkout below.
                    </p>
                  )}
                </div>
              ) : null}

              {data.trialHistory ? (
                <p className="mt-3 text-xs text-slate-500">
                  7-day trial window:{" "}
                  {new Date(data.trialHistory.startedAt).toLocaleDateString()} –{" "}
                  {new Date(data.trialHistory.endsAt).toLocaleDateString()}
                </p>
              ) : null}
            </div>

            <div
              data-tutorial="vendor-subscription-summary"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Available Vendor Plans
              </h2>
              {data.availablePlans.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">
                  No vendor subscription plans are currently configured.
                </p>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {data.availablePlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="rounded-lg border border-slate-200 p-4 space-y-3"
                    >
                      <div>
                        <h3 className="font-semibold text-slate-900">
                          {plan.name}
                        </h3>
                        {plan.description ? (
                          <p className="mt-1 text-xs text-slate-600">
                            {plan.description}
                          </p>
                        ) : null}
                      </div>
                      <div className="space-y-2">
                        {plan.prices.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            No active billing prices configured.
                          </p>
                        ) : (
                          plan.prices.map((price) => (
                            <div
                              key={price.id}
                              className="flex items-center justify-between rounded border border-slate-100 bg-slate-50 px-3 py-2 text-sm"
                            >
                              <span>
                                {formatPrice(
                                  price.unitAmountMinor,
                                  price.currency,
                                )}{" "}
                                / {price.interval}
                              </span>
                              <button
                                type="button"
                                disabled={busy || !data.subscriptionsEnabled}
                                onClick={() => handleCheckout(plan.id, price.id)}
                                className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                              >
                                Subscribe
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
