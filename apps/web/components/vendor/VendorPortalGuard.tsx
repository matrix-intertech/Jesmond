"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getHostAwareDashboardRouteForUser,
  isBusinessHost,
  restoreUserSession,
} from "@/utils/auth";

function hasVendorPermissionClient(user: any, requiredPermission?: string): boolean {
  if (!requiredPermission) return true;
  if (user?.isVendorOwner) return true;
  if (Array.isArray(user?.vendorPermissions)) {
    return (
      user.vendorPermissions.includes('*') ||
      user.vendorPermissions.includes('vendor.*') ||
      user.vendorPermissions.includes(requiredPermission)
    );
  }
  if (user?.orgRole === 'ADMIN' || user?.permissions?.includes('*')) {
    return true;
  }
  return Array.isArray(user?.permissions) && user.permissions.includes(requiredPermission);
}

export default function VendorPortalGuard({
  children,
  requiredPermission,
}: {
  children: React.ReactNode;
  requiredPermission?: string;
}) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const verify = async () => {
      const res = await restoreUserSession();
      if (!active) return;

      if (res.status === "unauthorized") {
        router.replace(isBusinessHost() ? "/vendor/login" : "/login");
        return;
      }
      if (res.status === "forbidden") {
        setError(res.error || "Access to vendor portal is restricted.");
        return;
      }
      if (res.status === "ok" && res.user) {
        if (res.user.role !== "ORG_STAFF" || !res.user.hasVendorAccount) {
          router.replace(getHostAwareDashboardRouteForUser(res.user));
          return;
        }
        if (!hasVendorPermissionClient(res.user, requiredPermission)) {
          setError(`Access restricted: missing permission (${requiredPermission}).`);
          return;
        }
        setReady(true);
        return;
      }
      setError(res.error || "Unable to verify vendor session.");
    };
    void verify();
    return () => {
      active = false;
    };
  }, [requiredPermission, router]);

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="space-y-4 p-6">
        <div className="h-8 w-56 animate-pulse rounded bg-slate-200" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="h-24 animate-pulse rounded-xl bg-slate-200" />
          <div className="h-24 animate-pulse rounded-xl bg-slate-200" />
          <div className="h-24 animate-pulse rounded-xl bg-slate-200" />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
