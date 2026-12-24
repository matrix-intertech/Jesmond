"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, ShieldAlert } from "lucide-react";
import { getApiUrl, parseApiResponse } from "@/utils/api";
import {
  buildAuthHeaders,
  getHostAwareDashboardRouteForUser,
  restoreUserSession,
} from "@/utils/auth";

export interface BuyerMeResponse {
  user: {
    id: string;
    email: string;
    orgRole: string;
    permissions: string[];
  };
  organization: {
    id: string;
    name: string;
    abn: string | null;
    orgType: string;
    businessCategory: string;
    status: string;
  };
  verification: {
    overallStatus: string;
    isVerified: boolean;
  };
  buyerEligibility: {
    isEligible: boolean;
    canBrowseVendors?: boolean;
    canPlaceVendorOrders?: boolean;
    canDiscoverSuppliers: boolean;
    canSubmitRfqAndProcure: boolean;
    ineligibleReason: string | null;
  };
  branchContext: {
    retailBranchId: string | null;
    branchIds: string[];
  };
}

interface BuyerPortalGuardProps {
  children: React.ReactNode;
}

export function BuyerPortalGuard({ children }: BuyerPortalGuardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [status, setStatus] = useState<
    "checking" | "authorized" | "ineligible" | "forbidden" | "unavailable"
  >("checking");
  const [buyerMe, setBuyerMe] = useState<BuyerMeResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function verify() {
      setStatus("checking");
      setErrorMessage(null);

      const session = await restoreUserSession();
      if (!active) return;

      if (session.status !== "ok" || !session.user) {
        router.replace("/business/login");
        return;
      }

      const usr = session.user;
      if (usr.role !== "ORG_STAFF" || !usr.organizationId) {
        router.replace(getHostAwareDashboardRouteForUser(usr));
        return;
      }

      try {
        const res = await fetch(`${getApiUrl()}/api/v1/buyer/me`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        });

        if (!active) return;

        if (res.status === 401) {
          router.replace("/business/login");
          return;
        }

        const parsed = await parseApiResponse<BuyerMeResponse>(
          res,
          "Unable to verify Buyer Workspace eligibility.",
        );

        if (!active) return;

        if (res.status === 403) {
          setErrorMessage(
            parsed.errorMessage ||
              "Your account does not have permission to access the Buyer Marketplace.",
          );
          setStatus("forbidden");
          return;
        }

        if (!res.ok) {
          setErrorMessage(
            parsed.errorMessage ||
              "Unable to verify Buyer Workspace eligibility right now. Please try again.",
          );
          setStatus("unavailable");
          return;
        }

        if (!parsed.data || !parsed.data.buyerEligibility) {
          setErrorMessage(
            "Unable to verify Buyer Workspace eligibility right now. Please try again.",
          );
          setStatus("unavailable");
          return;
        }

        const data = parsed.data;
        setBuyerMe(data);

        const isOverviewPage =
          pathname === "/buyer" || pathname === "/portal/buyer";
        if (!data.buyerEligibility.isEligible && !isOverviewPage) {
          setStatus("ineligible");
          return;
        }

        setStatus("authorized");
      } catch {
        if (active) {
          setErrorMessage(
            "Network error while verifying Buyer Workspace access. Please check your connection and try again.",
          );
          setStatus("unavailable");
        }
      }
    }

    verify();
    return () => {
      active = false;
    };
  }, [pathname, router, retryKey]);

  if (status === "checking") {
    return (
      <div className="flex min-h-[320px] items-center justify-center p-6">
        <div className="flex items-center gap-3 rounded-xl border border-border-subtle bg-white px-5 py-3 text-sm font-medium text-text-secondary shadow-sm">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          Verifying Buyer Workspace access...
        </div>
      </div>
    );
  }

  if (status === "unavailable") {
    return (
      <div
        className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 shadow-sm"
        data-testid="buyer-access-unavailable"
      >
        <div className="flex items-start gap-4">
          <div className="rounded-xl bg-amber-50 p-3 text-amber-600">
            <AlertCircle className="h-6 w-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-text-primary">
              Unable to Verify Buyer Workspace Right Now
            </h2>
            <p className="text-sm text-text-secondary">
              {errorMessage ||
                "The service is temporarily unavailable. Please try again in a moment."}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRetryKey((k) => k + 1)}
                className="inline-flex items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary/90"
              >
                Try Again
              </button>
              <Link
                href="/portal"
                className="inline-flex items-center rounded-lg border border-border-subtle bg-white px-4 py-2 text-sm font-semibold text-text-primary transition hover:bg-surface-muted"
              >
                Return to Business Portal
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (status === "forbidden") {
    return (
      <div
        className="mx-auto max-w-2xl rounded-2xl border border-red-200 bg-white p-8 shadow-sm"
        data-testid="buyer-access-denied"
      >
        <div className="flex items-start gap-4">
          <div className="rounded-xl bg-red-50 p-3 text-red-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-text-primary">
              Buyer Marketplace Access Restricted
            </h2>
            <p className="text-sm text-text-secondary">
              {errorMessage ||
                "Your current organization role does not permit Buyer Marketplace access."}
            </p>
            <div className="pt-2">
              <Link
                href="/portal"
                className="inline-flex items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary/90"
              >
                Return to Business Portal
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (status === "ineligible" && buyerMe) {
    return (
      <div
        className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 shadow-sm"
        data-testid="buyer-ineligible-onboarding"
      >
        <div className="flex items-start gap-4">
          <div className="rounded-xl bg-amber-50 p-3 text-amber-600">
            <AlertCircle className="h-6 w-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-text-primary">
              Business Approval Required for Supplier Discovery
            </h2>
            <p className="text-sm text-text-secondary">
              {buyerMe.buyerEligibility.ineligibleReason ||
                "Your business must complete basic organization approval before browsing B2B suppliers."}
            </p>
            <div className="flex flex-wrap gap-3 pt-3">
              <Link
                href="/buyer"
                className="inline-flex items-center rounded-lg border border-border-subtle bg-white px-4 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted"
              >
                Buyer Overview
              </Link>
              <Link
                href="/portal/business/verification"
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90"
              >
                <CheckCircle2 className="h-4 w-4" />
                Complete Business Verification
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
