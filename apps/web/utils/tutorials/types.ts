import type { BusinessCapability } from '@/utils/capabilities';
import type { DashboardId } from '@/utils/quickstart';

export type TutorialPlacement = 'bottom' | 'top' | 'right' | 'left';

export interface PageTutorialStep {
  id: string;
  title: string;
  description: string;
  /** CSS selector (prefer stable `[data-tutorial="..."]` attributes). Supports comma-separated fallbacks. */
  targetSelector: string;
  placement?: TutorialPlacement;
  /** When true, missing target will gracefully skip this step during walkthrough instead of showing a centered fallback. */
  skipIfMissing?: boolean;
  /** Optional fallback selector if primary element isn't present in the current state (e.g., empty vs populated table). */
  fallbackSelector?: string;
  requiredPermissions?: string[];
  requiredCapabilities?: BusinessCapability[];
  /** Optional route to navigate to (used only for cross-page dashboard overview tours). */
  route?: string;
}

export interface PageTutorialConfig {
  /** Unique uppercase key persisted in DashboardOnboarding (e.g. `VENDOR.ORDERS`). */
  tutorialId: string;
  /** Exact route or Next.js-style dynamic route pattern (e.g. `/portal/vendor/invoices/[id]`). */
  routePattern: string;
  /** Parent dashboard identifier. */
  dashboardId: DashboardId;
  /** Human-readable page name shown in the Interactive Tutorial launcher. */
  title: string;
  /** Short description explaining what this page is for. */
  summary: string;
  /** Key workflow highlights shown in the page guide dialog. */
  highlights: string[];
  tutorialVersion?: number;
  steps: PageTutorialStep[];
}
