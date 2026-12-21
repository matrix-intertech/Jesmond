import type { User } from '@/utils/auth';
import type { PageTutorialConfig } from './types';
import { VENDOR_PAGE_TUTORIALS } from './vendor';
import { ADMIN_PAGE_TUTORIALS } from './admin';
import { RETAIL_PAGE_TUTORIALS } from './retail';
import { BUSINESS_PAGE_TUTORIALS } from './business';
import { PROVIDER_PAGE_TUTORIALS } from './provider';
import { BUYER_PAGE_TUTORIALS } from './buyer';
import { AGENCY_PAGE_TUTORIALS } from './agency';

export type { PageTutorialConfig, PageTutorialStep, TutorialPlacement } from './types';

export const ALL_PAGE_TUTORIALS: PageTutorialConfig[] = [
  ...VENDOR_PAGE_TUTORIALS,
  ...BUYER_PAGE_TUTORIALS,
  ...AGENCY_PAGE_TUTORIALS,
  ...RETAIL_PAGE_TUTORIALS,
  ...BUSINESS_PAGE_TUTORIALS,
  ...ADMIN_PAGE_TUTORIALS,
  ...PROVIDER_PAGE_TUTORIALS,
];

function normalizePath(pathname: string): string {
  const withoutQuery = (pathname || '/').split('?')[0].split('#')[0];
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery || '/';
}

function matchDynamicPattern(pattern: string, pathname: string): boolean {
  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');
  if (patternParts.length !== pathParts.length) return false;

  for (let i = 0; i < patternParts.length; i++) {
    const p = patternParts[i];
    const actual = pathParts[i];
    if (p.startsWith('[') && p.endsWith(']')) {
      if (!actual) return false;
      continue;
    }
    if (p !== actual) return false;
  }
  return true;
}

/**
 * Tailors shared appointment/verification/admin tutorials to the actual authenticated dashboard type
 * so Mechanics, Rentals, Services, Food, and Super Admin never see irrelevant copy from another business type.
 */
function tailorTutorialForUser(
  base: PageTutorialConfig,
  user?: User | null,
): PageTutorialConfig {
  if (!user) return base;

  // Super Admin vs Admin copy differentiation on /admin routes
  if (base.dashboardId === 'ADMIN' && user.role === 'SUPER_ADMIN') {
    const tailoredTitle = base.title.startsWith('Admin ')
      ? base.title.replace(/^Admin /, 'Super Admin ')
      : base.title;
    return {
      ...base,
      dashboardId: 'SUPER_ADMIN',
      tutorialId: base.tutorialId.replace(/^ADMIN\./, 'SUPER_ADMIN.'),
      title: tailoredTitle,
      steps: base.steps.map((s, idx) =>
        idx === 0 ? { ...s, title: tailoredTitle } : s,
      ),
    };
  }

  const cat = (user.businessCategory || '').toUpperCase();

  // Tailor shared /portal/business/* pages for Mechanics
  if (cat === 'MECHANICS' && base.tutorialId.startsWith('SERVICES.')) {
    const suffix = base.tutorialId.replace('SERVICES.', '');
    const map: Record<string, Partial<PageTutorialConfig>> = {
      APPOINTMENTS: {
        title: 'Workshop Bookings & Schedule',
        summary: 'Manage incoming vehicle servicing and repair bookings across list and calendar views.',
        highlights: [
          'Track pending workshop bookings and confirm bay times.',
          'Assign eligible mechanics to confirmed jobs.',
        ],
      },
      SERVICES: {
        title: 'Automotive Services & Pricing',
        summary: 'Create and manage vehicle servicing, inspection, and repair packages with durations and pricing.',
        highlights: [
          'Set accurate bay durations so mechanic schedules stay conflict-free.',
        ],
      },
      STAFF: {
        title: 'Mechanics & Technicians',
        summary: 'Add mechanics, assign service specialties, and manage workshop shifts.',
        highlights: [
          'Assign eligible mechanics to vehicle servicing bookings.',
        ],
      },
      VERIFICATION: {
        title: 'Workshop Verification & MVRL',
        summary: 'Upload your ABN and Motor Vehicle Repairer Licence (MVRL) documentation.',
        highlights: [
          'Complete compliance checks to earn the Verified Partner badge.',
        ],
      },
    };
    const overrides = map[suffix] ?? {};
    return {
      ...base,
      dashboardId: 'MECHANICS',
      tutorialId: `MECHANICS.${suffix}`,
      ...overrides,
      steps: base.steps.map((s, idx) =>
        idx === 0
          ? {
              ...s,
              title: overrides.title ?? s.title,
              description: overrides.summary ?? s.description,
            }
          : s,
      ),
    };
  }

  // Tailor shared /portal/business/* pages for Rentals
  // Note: CategoryCapabilities.RENTALS is currently [] (no dedicated booking/asset module exists).
  // Only existing shared business pages (e.g., Verification & Licences) are accessible to Rentals.
  if (cat === 'RENTALS' && base.tutorialId === 'SERVICES.VERIFICATION') {
    const title = 'Rental Business Verification & Licences';
    const summary = 'Upload your ABN and rental compliance documentation to complete verification.';
    return {
      ...base,
      dashboardId: 'RENTALS',
      tutorialId: 'RENTALS.VERIFICATION',
      title,
      summary,
      highlights: [
        'Track verification requirements and review status.',
        'Keep business profile and branch details up to date.',
      ],
      steps: base.steps.map((s, idx) =>
        idx === 0 ? { ...s, title, description: summary } : s,
      ),
    };
  }

  // Tailor shared verification page for Food businesses
  if (cat === 'FOOD' && base.tutorialId === 'SERVICES.VERIFICATION') {
    const title = 'Food Business Verification & Licences';
    const summary = 'Upload your ABN and food safety/registration certificates to verify your kitchen or restaurant.';
    return {
      ...base,
      dashboardId: 'FOOD',
      tutorialId: 'FOOD.VERIFICATION',
      title,
      summary,
      highlights: [
        'Track food registration and ABN verification status.',
        'Earn the Verified Partner badge for your food listing.',
      ],
      steps: base.steps.map((s, idx) =>
        idx === 0 ? { ...s, title, description: summary } : s,
      ),
    };
  }

  return base;
}

/**
 * Resolves the exact contextual page tutorial for a given route pathname.
 * Checks exact static matches first, then Next.js-style dynamic segment patterns.
 */
export function resolvePageTutorial(
  pathname: string,
  user?: User | null,
): PageTutorialConfig | null {
  const clean = normalizePath(pathname);

  // 1. Exact match (highest priority)
  const exact = ALL_PAGE_TUTORIALS.find((t) => t.routePattern === clean);
  if (exact) return tailorTutorialForUser(exact, user);

  // 2. Dynamic route match (prefer more specific static segments)
  const dynamicMatches = ALL_PAGE_TUTORIALS.filter(
    (t) => t.routePattern.includes('[') && matchDynamicPattern(t.routePattern, clean),
  ).sort((a, b) => {
    const aStatic = a.routePattern.split('/').filter((s) => !s.startsWith('[')).length;
    const bStatic = b.routePattern.split('/').filter((s) => !s.startsWith('[')).length;
    return bStatic - aStatic;
  });

  const matched = dynamicMatches[0] ?? null;
  return matched ? tailorTutorialForUser(matched, user) : null;
}
