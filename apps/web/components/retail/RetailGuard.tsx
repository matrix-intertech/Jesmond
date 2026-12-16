"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getCurrentUser, isAuthenticated, getHostAwareDashboardRouteForUser, restoreUserSession } from "@/utils/auth";
import { Loader2 } from "lucide-react";

export type RetailPermission =
  | "RETAIL_DASHBOARD_VIEW"
  | "ORDERS_VIEW"
  | "ORDERS_MANAGE"
  | "CUSTOMERS_VIEW"
  | "CUSTOMERS_MANAGE"
  | "INVENTORY_VIEW"
  | "INVENTORY_ADJUST"
  | "CATALOG_VIEW"
  | "CATALOG_MANAGE"
  | "POS_VIEW"
  | "POS_USE"
  | "POS_MANAGE"
  | "TERMINALS_VIEW"
  | "TERMINALS_MANAGE"
  | "BRANCH_VIEW"
  | "BRANCH_MANAGE"
  | "EMPLOYEES_VIEW"
  | "EMPLOYEES_MANAGE"
  | "RETAIL_SETTINGS_VIEW"
  | "RETAIL_SETTINGS_MANAGE";

interface RetailGuardProps {
  children: React.ReactNode;
  requirePermissions?: RetailPermission[];
  requireAll?: boolean;
}

export function hasPermission(
  required: RetailPermission[],
  requireAll: boolean = false,
): boolean {
  const user = getCurrentUser();
  const userCat = (user?.businessCategory || "").toUpperCase();
  const isRetailOrg = user?.orgType === "RETAIL" || userCat === "RETAIL";
  if (!user || !isRetailOrg) return false;

  // Owner override
  if (user.orgRole === "ADMIN") return true;

  const userPerms = user.permissions || [];
  if (userPerms.includes("*")) return true;

  if (required.length === 0) return true;

  if (requireAll) {
    return required.every((p) => userPerms.includes(p));
  } else {
    return required.some((p) => userPerms.includes(p));
  }
}

export default function RetailGuard({
  children,
  requirePermissions = [],
  requireAll = false,
}: RetailGuardProps) {
  const router = useRouter();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [forbidden, setForbidden] = useState<boolean>(false);
  const [transientError, setTransientError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const validateAccess = async () => {
      if (!isAuthenticated()) {
        router.push(
          `/login?redirect=${encodeURIComponent(window.location.pathname)}`,
        );
        return;
      }

      // Server validation must determine whether access is granted
      const sessionRes = await restoreUserSession();
      if (!mounted) return;

      if (sessionRes.status === "unauthorized") {
        router.push(
          `/login?redirect=${encodeURIComponent(window.location.pathname)}`,
        );
        return;
      }

      if (sessionRes.status === "forbidden") {
        setForbidden(true);
        return;
      }

      if (sessionRes.status !== "ok" || !sessionRes.user) {
        setTransientError(
          sessionRes.error || "Unable to verify session right now. Please retry.",
        );
        return;
      }

      const user = sessionRes.user;
      const userCat = (user.businessCategory || "").toUpperCase();
      const isRetailOrg = user.orgType === "RETAIL" || userCat === "RETAIL";
      if (!isRetailOrg) {
        router.replace(getHostAwareDashboardRouteForUser(user));
        return;
      }

      const isNonRetailCommerceCategory =
        userCat === "SERVICES" ||
        userCat === "MECHANICS" ||
        userCat === "FOOD" ||
        (userCat === "RENTALS" &&
          user.orgType !== "PROVIDER" &&
          user.orgType !== "AGENCY");
      const currentPath =
        typeof window !== "undefined" ? window.location.pathname : "";
      const isCommerceOnlyRoute =
        currentPath === "/retail" ||
        currentPath.startsWith("/retail/") ||
        currentPath === "/portal/retail" ||
        currentPath.startsWith("/portal/retail/pos") ||
        currentPath.startsWith("/portal/retail/catalog") ||
        currentPath.startsWith("/portal/retail/inventory") ||
        currentPath.startsWith("/portal/retail/orders") ||
        currentPath.startsWith("/portal/retail/sales-history") ||
        currentPath.startsWith("/portal/retail/terminals") ||
        currentPath.startsWith("/portal/retail/employees");

      if (isNonRetailCommerceCategory && isCommerceOnlyRoute) {
        router.replace(getHostAwareDashboardRouteForUser(user));
        return;
      }

      if (requirePermissions.length > 0) {
        if (!hasPermission(requirePermissions, requireAll)) {
          setForbidden(true);
          return;
        }
      }

      setAuthorized(true);
    };

    validateAccess();
    return () => {
      mounted = false;
    };
  }, [router, requirePermissions, requireAll]);

  if (transientError) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh] p-6 text-center">
        <p className="text-sm text-text-secondary mb-4">{transientError}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  if (authorized === null && !forbidden) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-[50vh]">
        <Loader2 className="animate-spin text-accent" size={48} />
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh] p-8 text-center">
        <div className="w-16 h-16 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mb-4">
          <svg
            className="w-8 h-8"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>
        <h2 className="text-2xl font-bold text-text-primary">Access Denied</h2>
        <p className="text-text-secondary mt-2 max-w-md mx-auto">
          You do not have permission to access this module. Please contact your
          Retail Business Admin if you believe this is a mistake.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
