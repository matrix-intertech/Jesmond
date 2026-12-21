"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, getCurrentUser, restoreUserSession } from "@/utils/auth";

type StatusTone = "green" | "amber" | "red";

interface StatusBadgeInfo {
  code: string;
  label: string;
  tone: StatusTone;
  message: string;
}

function getToneBadgeClasses(tone: StatusTone): string {
  switch (tone) {
    case "green":
      return "border-emerald-200 bg-emerald-100 text-emerald-800";
    case "red":
      return "border-red-200 bg-red-100 text-red-800";
    default:
      return "border-amber-200 bg-amber-100 text-amber-800";
  }
}

function resolveDashboardStatuses(accountData: any): {
  vendorAccount: StatusBadgeInfo;
  businessVerification: StatusBadgeInfo;
} {
  const apiVendor = accountData?.statusSummary?.vendorAccount;
  const apiVerification = accountData?.statusSummary?.businessVerification;

  let businessVerification: StatusBadgeInfo;
  if (apiVerification?.label) {
    businessVerification = {
      code: apiVerification.code || "UNAVAILABLE",
      label: apiVerification.label,
      tone: apiVerification.tone || "amber",
      message:
        apiVerification.guidance ||
        "Complete your business verification and ABN details on Verification & Licences.",
    };
  } else {
    const orgStatus = accountData?.organization?.status;
    if (orgStatus === "VERIFIED") {
      businessVerification = {
        code: "VERIFIED",
        label: "Verified",
        tone: "green",
        message: "Your business verification and credentials are complete.",
      };
    } else if (orgStatus === "REJECTED" || orgStatus === "SUSPENDED") {
      businessVerification = {
        code: "ACTION_REQUIRED",
        label: "Action Required",
        tone: "red",
        message:
          "Action is required on your business verification. Review details on Verification & Licences.",
      };
    } else if (orgStatus === "PENDING") {
      businessVerification = {
        code: "NOT_VERIFIED",
        label: "Not Verified",
        tone: "amber",
        message:
          "Complete your business verification and ABN details on Verification & Licences.",
      };
    } else {
      businessVerification = {
        code: "UNAVAILABLE",
        label: "Status unavailable",
        tone: "amber",
        message:
          "Unable to determine business verification status at this time.",
      };
    }
  }

  let vendorAccount: StatusBadgeInfo;
  if (apiVendor?.label) {
    const defaultMessage =
      apiVendor.code === "APPROVED" &&
      businessVerification.code !== "VERIFIED"
        ? "Your vendor account is approved, but your business verification is not yet complete."
        : apiVendor.code === "APPROVED"
          ? "Your vendor account is approved and active."
          : apiVendor.code === "PENDING_APPROVAL"
            ? "Your vendor account is pending administrator approval."
            : "Review your vendor account status details.";

    vendorAccount = {
      code: apiVendor.code || "UNAVAILABLE",
      label: apiVendor.label,
      tone: apiVendor.tone || "amber",
      message: apiVendor.reason || defaultMessage,
    };
  } else {
    const rawVendorStatus = accountData?.vendorAccount?.status;
    if (rawVendorStatus === "APPROVED") {
      vendorAccount = {
        code: "APPROVED",
        label: "Approved",
        tone: "green",
        message:
          businessVerification.code !== "VERIFIED"
            ? "Your vendor account is approved, but your business verification is not yet complete."
            : "Your vendor account is approved and active.",
      };
    } else if (
      rawVendorStatus === "PENDING_ONBOARDING" ||
      rawVendorStatus === "PENDING_VERIFICATION"
    ) {
      vendorAccount = {
        code: "PENDING_APPROVAL",
        label: "Pending Approval",
        tone: "amber",
        message: "Your vendor account is pending administrator approval.",
      };
    } else if (rawVendorStatus === "REJECTED") {
      vendorAccount = {
        code: "MORE_INFO_REQUIRED",
        label: "More Info Required",
        tone: "red",
        message: "Additional information is required for your vendor account.",
      };
    } else if (rawVendorStatus === "SUSPENDED") {
      vendorAccount = {
        code: "SUSPENDED",
        label: "Suspended",
        tone: "red",
        message: "Your vendor account is currently suspended.",
      };
    } else if (rawVendorStatus === "DEACTIVATED") {
      vendorAccount = {
        code: "DEACTIVATED",
        label: "Deactivated",
        tone: "red",
        message: "Your vendor account is currently deactivated.",
      };
    } else {
      vendorAccount = {
        code: "UNAVAILABLE",
        label: "Status unavailable",
        tone: "amber",
        message: "Unable to determine vendor account status at this time.",
      };
    }
  }

  return { vendorAccount, businessVerification };
}

export default function VendorDashboardPage() {
  const apiBase = getApiUrl();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [account, setAccount] = useState<any>(null);
  const [profiles, setProfiles] = useState<any[]>([]);
  const [ordersCount, setOrdersCount] = useState<number>(0);
  const [pendingOrdersCount, setPendingOrdersCount] = useState<number>(0);
  const [rfqsCount, setRfqsCount] = useState<number>(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState<number>(0);
  const [subscriptionOverview, setSubscriptionOverview] = useState<any>(null);
  const [subscriptionsEnabled, setSubscriptionsEnabled] = useState<boolean>(() =>
    Boolean(getCurrentUser()?.vendorSubscriptionsEnabled),
  );
  const [reviewsCount, setReviewsCount] = useState<number>(0);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const currentUser = getCurrentUser() ?? (await restoreUserSession()).user;
      const isSubEnabled = Boolean(currentUser?.vendorSubscriptionsEnabled);
      setSubscriptionsEnabled(isSubEnabled);

      const headers = buildAuthHeaders();
      const [accRes, profRes, ordRes, rfqRes, msgRes, subRes, revRes] =
        await Promise.all([
          fetch(`${apiBase}/api/v1/vendor/account`, { headers }),
          fetch(`${apiBase}/api/v1/vendor/profiles`, { headers }),
          fetch(`${apiBase}/api/v1/vendor/orders`, { headers }),
          fetch(`${apiBase}/api/v1/vendor/rfqs`, { headers }),
          fetch(`${apiBase}/api/v1/vendor/conversations`, { headers }),
          isSubEnabled
            ? fetch(`${apiBase}/api/v1/vendor/subscription`, { headers })
            : Promise.resolve(null),
          fetch(`${apiBase}/api/v1/vendor/reviews`, { headers }),
        ]);

      if (!accRes.ok) {
        const err = await accRes.json().catch(() => ({}));
        throw new Error(err.message || "Failed to load vendor account");
      }

      const accData = await accRes.json();
      setAccount(accData);

      if (profRes.ok) {
        const profData = await profRes.json();
        setProfiles(Array.isArray(profData) ? profData : profData.items ?? []);
      }
      if (ordRes.ok) {
        const ordData = await ordRes.json();
        const list = Array.isArray(ordData.items)
          ? ordData.items
          : Array.isArray(ordData)
            ? ordData
            : [];
        setOrdersCount(ordData.total ?? list.length);
        setPendingOrdersCount(
          list.filter((o: any) => o.status === "PENDING_ACCEPTANCE").length,
        );
      }
      if (rfqRes.ok) {
        const rfqData = await rfqRes.json();
        const list = Array.isArray(rfqData.items)
          ? rfqData.items
          : Array.isArray(rfqData)
            ? rfqData
            : [];
        setRfqsCount(rfqData.total ?? list.length);
      }
      if (msgRes.ok) {
        const msgData = await msgRes.json();
        const list = Array.isArray(msgData.items) ? msgData.items : [];
        const totalUnread = list.reduce(
          (sum: number, c: any) => sum + (c.unreadCount || 0),
          0,
        );
        setUnreadMessagesCount(totalUnread);
      }
      if (subRes && subRes.ok) {
        const subData = await subRes.json();
        setSubscriptionOverview(subData);
        if (typeof subData?.subscriptionsEnabled === "boolean") {
          setSubscriptionsEnabled(subData.subscriptionsEnabled);
        }
      }
      if (revRes.ok) {
        const revData = await revRes.json();
        setReviewsCount(
          revData.total ?? (Array.isArray(revData.items) ? revData.items.length : 0),
        );
      }
    } catch (err: any) {
      setError(err?.message || "Unable to load vendor dashboard");
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const quickLinks = [
    { href: "/vendor/catalogue", title: "Catalogue & Inventory", desc: "Manage offerings, pricing tiers, and stock levels." },
    { href: "/vendor/orders", title: "Procurement Orders", desc: "Accept, prepare, dispatch, and complete B2B orders." },
    { href: "/vendor/invoices", title: "Invoice History", desc: "Create, submit, and download B2B procurement invoices." },
    { href: "/vendor/credit-sales", title: "Credit Sales", desc: "Track outstanding buyer balances, partial payments, and overdue invoices." },
    { href: "/vendor/rfqs", title: "RFQs & Quotations", desc: "Respond to buyer RFQ invitations and submit quotes." },
    { href: "/vendor/payments", title: "Vendor Payments", desc: "Confirm or dispute offline payment and refund records." },
    { href: "/vendor/reviews", title: "Reviews", desc: "View approved buyer ratings and post vendor responses." },
    { href: "/vendor/messages", title: "B2B Messages", desc: "Communicate directly with buyers on orders and RFQs." },
    ...(subscriptionsEnabled
      ? [
          {
            href: "/vendor/subscription",
            title: "Vendor Subscription",
            desc: "View trial, plan status, and Stripe billing.",
          },
        ]
      : []),
  ];

  const {
    vendorAccount: vendorAccountStatus,
    businessVerification: businessVerificationStatus,
  } = resolveDashboardStatuses(account);

  return (
    <VendorPortalGuard>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Dashboard"
          description="Manage your B2B catalogue, procurement orders, RFQs, offline payments, reviews, and messaging."
        />

        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl bg-slate-200" />
            ))}
          </div>
        ) : (
          <>
            <div
              data-tutorial="vendor-status-summary"
              className="grid grid-cols-1 gap-4 md:grid-cols-2"
            >
              <div
                data-testid="vendor-account-status-card"
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Vendor Account Status
                  </p>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getToneBadgeClasses(vendorAccountStatus.tone)}`}
                  >
                    {vendorAccountStatus.label}
                  </span>
                </div>
                <p className="mt-2.5 text-sm text-slate-700">
                  {vendorAccountStatus.message}
                </p>
              </div>

              <div
                data-testid="business-verification-status-card"
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Business Verification Status
                  </p>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getToneBadgeClasses(businessVerificationStatus.tone)}`}
                  >
                    {businessVerificationStatus.label}
                  </span>
                </div>
                <p className="mt-2.5 text-sm text-slate-700">
                  {businessVerificationStatus.message}
                </p>
                <div className="mt-3">
                  <Link
                    href="/portal/business/verification"
                    className="inline-flex items-center text-xs font-semibold text-indigo-700 hover:text-indigo-900"
                  >
                    {businessVerificationStatus.code === "VERIFIED"
                      ? "View Verification & Licences →"
                      : "Complete Verification & Licences →"}
                  </Link>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-medium uppercase text-slate-500">
                  Business Profiles
                </p>
                <p className="mt-2 text-2xl font-semibold text-slate-900">
                  {profiles.length}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {profiles.filter((p) => p.isActive).length} active profile(s)
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-medium uppercase text-slate-500">
                  Procurement Orders
                </p>
                <p className="mt-2 text-2xl font-semibold text-slate-900">
                  {ordersCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {pendingOrdersCount} pending acceptance
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-medium uppercase text-slate-500">
                  RFQ Invitations
                </p>
                <p className="mt-2 text-2xl font-semibold text-slate-900">
                  {rfqsCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {reviewsCount} approved review(s)
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-medium uppercase text-slate-500">
                  {subscriptionsEnabled ? "Messages & Plan" : "B2B Messages"}
                </p>
                <p className="mt-2 text-2xl font-semibold text-slate-900">
                  {unreadMessagesCount} unread
                </p>
                {subscriptionsEnabled ? (
                  <p className="mt-1 text-xs text-slate-500">
                    {subscriptionOverview?.subscription?.status || "No active plan"}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">
                Vendor Business Profiles
              </h2>
              {profiles.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">
                  No vendor business profiles created yet.
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {profiles.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {p.name}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                          {p.isActive ? "Active" : "Inactive"}
                        </span>
                      </div>
                      {p.description ? (
                        <p className="mt-1.5 text-xs text-slate-600">
                          {p.description}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {quickLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow"
                >
                  <h3 className="font-semibold text-slate-900">{item.title}</h3>
                  <p className="mt-1 text-xs text-slate-600">{item.desc}</p>
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </VendorPortalGuard>
  );
}
