import { getApiUrl } from '@/utils/api';
import { buildAuthHeaders, hasBrowserAuth, resolvePortalRouteForHost, User } from '@/utils/auth';
import { BusinessCapability, canUseBusinessCapability } from '@/utils/capabilities';

export type DashboardId =
  | 'STUDENT'
  | 'ADMIN'
  | 'SUPER_ADMIN'
  | 'ACCOMMODATION'
  | 'RETAIL'
  | 'FOOD'
  | 'MECHANICS'
  | 'SERVICES'
  | 'RENTALS'
  | 'VENDOR'
  | 'BUYER'
  | 'AGENCY'
  | 'SETTINGS';

export type OnboardingStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';

export interface DashboardOnboardingRecord {
  id: string | null;
  userId: string;
  dashboardId: string;
  tutorialVersion: number;
  status: OnboardingStatus;
  lastCompletedStep: number;
  completedAt: string | null;
  skippedAt: string | null;
}

export interface QuickstartGuideSection {
  id: string;
  title: string;
  summary: string;
  bullets: string[];
  requiredPermissions?: string[];
  requiredCapabilities?: BusinessCapability[];
}

export interface TutorialStepDef {
  id: string;
  title: string;
  description: string;
  targetSelector: string;
  fallbackSelector?: string;
  skipIfMissing?: boolean;
  route?: string;
  placement?: 'bottom' | 'top' | 'right' | 'left';
  requiredPermissions?: string[];
  requiredCapabilities?: BusinessCapability[];
}

export interface DashboardQuickstartConfig {
  dashboardId: DashboardId;
  title: string;
  subtitle: string;
  tutorialVersion: number;
  targetRoles: string[];
  sections: QuickstartGuideSection[];
  steps: TutorialStepDef[];
}

/**
 * Converts business-subdomain short URLs (e.g. `/vendor/invoices`, `/retail/pos`, `/food`)
 * into their canonical `/portal/...` App Router paths so tutorial and dashboard resolution
 * behave identically on both `business.jesmond.com.au` and `localhost:3000`.
 */
export function canonicalizePortalPathname(pathname: string): string {
  const withoutQuery = (pathname || '/').split('?')[0].split('#')[0];
  const trimmed =
    withoutQuery.length > 1 && withoutQuery.endsWith('/')
      ? withoutQuery.slice(0, -1)
      : withoutQuery || '/';

  if (trimmed === '/agency' || trimmed.startsWith('/agency/')) {
    return trimmed.replace(/^\/agency/, '/portal/agency');
  }
  return resolvePortalRouteForHost(trimmed, false);
}

export function resolveDashboardId(user: User | null, pathname: string): DashboardId | null {
  const canonical = canonicalizePortalPathname(pathname);
  if (canonical.startsWith('/settings') || canonical.startsWith('/portal/settings')) {
    return 'SETTINGS';
  }
  if (canonical.startsWith('/portal/vendor')) {
    return 'VENDOR';
  }
  if (canonical.startsWith('/portal/buyer')) {
    return 'BUYER';
  }
  if (canonical.startsWith('/portal/agency')) {
    return 'AGENCY';
  }
  if (user?.role === 'SUPER_ADMIN') {
    return 'SUPER_ADMIN';
  }
  if (user?.role === 'ADMIN' || canonical.startsWith('/admin')) {
    return 'ADMIN';
  }
  if (user?.role === 'STUDENT' || canonical.startsWith('/student')) {
    return 'STUDENT';
  }

  if (user?.role !== 'ORG_STAFF') {
    return null;
  }

  const cat = (user?.businessCategory || '').toUpperCase();
  const orgType = (user?.orgType || '').toUpperCase();

  if (
    cat === 'FOOD' ||
    canonical.startsWith('/portal/business/orders') ||
    canonical.startsWith('/portal/business/menu') ||
    canonical.startsWith('/portal/business/kitchen')
  ) {
    return 'FOOD';
  }
  if (cat === 'MECHANICS') {
    return 'MECHANICS';
  }
  if (cat === 'RENTALS') {
    return 'RENTALS';
  }
  if (
    cat === 'SERVICES' ||
    canonical.startsWith('/portal/business/appointments') ||
    canonical.startsWith('/portal/business/services') ||
    canonical.startsWith('/portal/business/staff') ||
    canonical.startsWith('/portal/business/availability')
  ) {
    return 'SERVICES';
  }
  if (cat === 'RETAIL' || orgType === 'RETAIL' || canonical.startsWith('/portal/retail')) {
    return 'RETAIL';
  }
  if (orgType === 'PROVIDER' || orgType === 'AGENCY' || canonical.startsWith('/portal')) {
    return 'ACCOMMODATION';
  }
  return null;
}

export function hasQuickstartAccess(
  user: User | null,
  requiredPermissions?: string[],
  requiredCapabilities?: BusinessCapability[],
): boolean {
  if (!user) return false;

  if (requiredCapabilities && requiredCapabilities.length > 0 && user.role === 'ORG_STAFF') {
    const allowed = requiredCapabilities.some((cap) =>
      canUseBusinessCapability(user.businessCategory as any, cap),
    );
    if (!allowed) return false;
  }

  if (requiredPermissions && requiredPermissions.length > 0) {
    if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN' || user.orgRole === 'ADMIN') {
      return true;
    }
    const perms = user.permissions || [];
    if (perms.includes('*')) return true;
    return requiredPermissions.some((p) => perms.includes(p));
  }

  return true;
}

export async function fetchDashboardOnboardingState(
  dashboardId: DashboardId | string,
): Promise<DashboardOnboardingRecord | null> {
  if (!hasBrowserAuth()) return null;
  try {
    const key = encodeURIComponent(dashboardId.toUpperCase());
    const res = await fetch(`${getApiUrl()}/api/v1/onboarding/dashboards/${key}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) return null;
    return (await res.json()) as DashboardOnboardingRecord;
  } catch {
    return null;
  }
}

export async function updateDashboardOnboardingState(
  dashboardId: DashboardId | string,
  payload: {
    status: OnboardingStatus;
    tutorialVersion?: number;
    lastCompletedStep?: number;
  },
): Promise<DashboardOnboardingRecord | null> {
  if (!hasBrowserAuth()) return null;
  try {
    const key = encodeURIComponent(dashboardId.toUpperCase());
    const res = await fetch(`${getApiUrl()}/api/v1/onboarding/dashboards/${key}`, {
      method: 'PUT',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as DashboardOnboardingRecord;
  } catch {
    return null;
  }
}

export async function resetDashboardOnboardingState(
  dashboardId: DashboardId | string,
  tutorialVersion = 1,
): Promise<DashboardOnboardingRecord | null> {
  if (!hasBrowserAuth()) return null;
  try {
    const key = encodeURIComponent(dashboardId.toUpperCase());
    const res = await fetch(
      `${getApiUrl()}/api/v1/onboarding/dashboards/${key}/reset`,
      {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ tutorialVersion }),
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as DashboardOnboardingRecord;
  } catch {
    return null;
  }
}
