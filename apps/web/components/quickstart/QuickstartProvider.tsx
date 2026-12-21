'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { User } from '@/utils/auth';
import {
  canonicalizePortalPathname,
  DashboardId,
  DashboardOnboardingRecord,
  DashboardQuickstartConfig,
  hasQuickstartAccess,
  QuickstartGuideSection,
  resetDashboardOnboardingState,
  resolveDashboardId,
  TutorialStepDef,
  updateDashboardOnboardingState,
  fetchDashboardOnboardingState,
} from '@/utils/quickstart';
import { QUICKSTART_CONFIGS } from '@/utils/quickstart-content';
import {
  PageTutorialConfig,
  resolvePageTutorial,
} from '@/utils/tutorials';
import { QuickstartGuideDialog } from './QuickstartGuideDialog';
import { InteractiveTutorial } from './InteractiveTutorial';

const DASHBOARD_LANDING_ROUTES = new Set<string>([
  '/admin',
  '/portal',
  '/portal/vendor',
  '/portal/retail',
  '/portal/buyer',
  '/portal/agency',
  '/portal/business/orders',
  '/portal/business/kitchen',
  '/portal/business/appointments',
  '/student',
]);

interface QuickstartContextValue {
  dashboardId: DashboardId | null;
  config: DashboardQuickstartConfig | null;
  pageTutorial: PageTutorialConfig | null;
  tutorialKey: string | null;
  visibleSections: QuickstartGuideSection[];
  activeSteps: TutorialStepDef[];
  onboardingState: DashboardOnboardingRecord | null;
  isGuideOpen: boolean;
  isTutorialActive: boolean;
  currentStepIndex: number;
  isSaving: boolean;
  saveError: string | null;
  openGuide: () => void;
  closeGuide: () => void;
  startTutorial: (mode?: 'page' | 'dashboard') => Promise<void>;
  nextStep: () => Promise<void>;
  skipMissingStep: (direction?: 'next' | 'prev') => void;
  prevStep: () => void;
  skipTutorial: () => Promise<void>;
  exitTutorial: () => Promise<void>;
  completeTutorial: () => Promise<void>;
  retrySave: () => Promise<void>;
}

const QuickstartContext = createContext<QuickstartContextValue | null>(null);

export function useQuickstart(): QuickstartContextValue | null {
  return useContext(QuickstartContext);
}

function normalizeRoute(path: string): string {
  return canonicalizePortalPathname(path);
}

export function QuickstartProvider({
  user,
  children,
}: {
  user: User | null;
  children: React.ReactNode;
}) {
  const pathname = normalizeRoute(usePathname() || '/');
  const router = useRouter();

  const dashboardId = useMemo(() => resolveDashboardId(user, pathname), [user, pathname]);
  const config = dashboardId ? QUICKSTART_CONFIGS[dashboardId] || null : null;
  const pageTutorial = useMemo(() => resolvePageTutorial(pathname, user), [pathname, user]);

  const [tutorialMode, setTutorialMode] = useState<'page' | 'dashboard'>('page');

  // Persisted state key is page-scoped when a page tutorial exists (so completing one page never completes another).
  const activeKey =
    tutorialMode === 'page' && pageTutorial
      ? pageTutorial.tutorialId
      : dashboardId;

  const activeVersion =
    tutorialMode === 'page' && pageTutorial
      ? (pageTutorial.tutorialVersion ?? 1)
      : (config?.tutorialVersion ?? 1);

  const visibleSections = useMemo(
    () =>
      config
        ? config.sections.filter((s) =>
            hasQuickstartAccess(user, s.requiredPermissions, s.requiredCapabilities),
          )
        : [],
    [config, user],
  );

  const activeSteps = useMemo<TutorialStepDef[]>(() => {
    const sourceSteps: TutorialStepDef[] =
      tutorialMode === 'page' && pageTutorial
        ? pageTutorial.steps
        : config?.steps ?? [];

    return sourceSteps.filter((s) =>
      hasQuickstartAccess(user, s.requiredPermissions, s.requiredCapabilities),
    );
  }, [config, pageTutorial, tutorialMode, user]);

  const [onboardingState, setOnboardingState] =
    useState<DashboardOnboardingRecord | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isTutorialActive, setIsTutorialActive] = useState(false);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingSaveAction, setPendingSaveAction] = useState<'COMPLETED' | 'SKIPPED' | null>(null);

  const prevPathRef = useRef<string>(pathname);
  const autoNavigationRef = useRef<boolean>(false);

  // Close active tutorial automatically on user-initiated route changes so stale overlays never linger
  useEffect(() => {
    if (prevPathRef.current !== pathname) {
      prevPathRef.current = pathname;
      setIsGuideOpen(false);
      setSaveError(null);
      setPendingSaveAction(null);
      if (autoNavigationRef.current) {
        autoNavigationRef.current = false;
      } else {
        setIsTutorialActive(false);
        setCurrentStepIndex(0);
        setTutorialMode('page');
      }
    }
  }, [pathname]);

  // Load persisted onboarding state for the current page tutorial (or dashboard)
  useEffect(() => {
    const fetchKey = pageTutorial ? pageTutorial.tutorialId : dashboardId;
    if (!user?.id || !fetchKey) {
      setOnboardingState(null);
      return;
    }

    let active = true;

    void fetchDashboardOnboardingState(fetchKey).then((record) => {
      if (!active || !record) return;
      setOnboardingState(record);
    });

    return () => {
      active = false;
    };
  }, [user?.id, pageTutorial?.tutorialId, dashboardId]);

  // Preserve first-login onboarding auto-start ONLY on primary dashboard landing routes
  useEffect(() => {
    if (!user?.id || !dashboardId || !DASHBOARD_LANDING_ROUTES.has(pathname)) {
      return;
    }
    let active = true;

    void fetchDashboardOnboardingState(dashboardId).then((record) => {
      if (!active || !record) return;
      if (record.status === 'NOT_STARTED') {
        const stepsToRun = pageTutorial?.steps ?? config?.steps ?? [];
        if (stepsToRun.length > 0) {
          setTutorialMode(pageTutorial ? 'page' : 'dashboard');
          setCurrentStepIndex(0);
          setSaveError(null);
          setPendingSaveAction(null);
          setIsTutorialActive(true);
        }
      }
    });

    return () => {
      active = false;
    };
  }, [user?.id, dashboardId, pathname, pageTutorial, config?.steps]);

  const openGuide = useCallback(() => {
    setSaveError(null);
    setPendingSaveAction(null);
    if (pageTutorial) {
      // Launch the element-anchored page tutorial directly so users immediately see
      // the spotlight pointing at the current page's real UI controls.
      setIsGuideOpen(false);
      setTutorialMode('page');
      setCurrentStepIndex(0);
      setIsTutorialActive(true);
      void resetDashboardOnboardingState(
        pageTutorial.tutorialId,
        pageTutorial.tutorialVersion ?? 1,
      ).then((updated) => {
        if (updated) setOnboardingState(updated);
      });
      return;
    }
    // Never silently fall back to an unrelated generic dashboard tutorial on an unregistered page.
    setIsTutorialActive(false);
    setIsGuideOpen(true);
  }, [pageTutorial]);

  const closeGuide = useCallback(() => {
    setIsGuideOpen(false);
  }, []);

  const startTutorial = useCallback(
    async (mode: 'page' | 'dashboard' = pageTutorial ? 'page' : 'dashboard') => {
      const resolvedKey =
        mode === 'page' && pageTutorial ? pageTutorial.tutorialId : dashboardId;
      const stepsToRun =
        mode === 'page' && pageTutorial ? pageTutorial.steps : config?.steps ?? [];
      const version =
        mode === 'page' && pageTutorial
          ? (pageTutorial.tutorialVersion ?? 1)
          : (config?.tutorialVersion ?? 1);

      if (!resolvedKey || stepsToRun.length === 0 || isSaving) return;

      setTutorialMode(mode);
      setIsSaving(true);
      setSaveError(null);
      setPendingSaveAction(null);
      setIsGuideOpen(false);
      setCurrentStepIndex(0);
      setIsTutorialActive(true);

      const firstAccessible = stepsToRun.find((s) =>
        hasQuickstartAccess(user, s.requiredPermissions, s.requiredCapabilities),
      );
      if (firstAccessible?.route && firstAccessible.route !== pathname) {
        autoNavigationRef.current = true;
        router.push(firstAccessible.route);
      }

      try {
        const updated = await resetDashboardOnboardingState(resolvedKey, version);
        if (updated) {
          setOnboardingState(updated);
        }
      } finally {
        setIsSaving(false);
      }
    },
    [config, dashboardId, isSaving, pageTutorial, pathname, router, user],
  );

  const persistTerminalState = useCallback(
    async (action: 'COMPLETED' | 'SKIPPED') => {
      if (!activeKey || isSaving) return;
      setIsSaving(true);
      setSaveError(null);
      setPendingSaveAction(action);

      const stepToSave =
        action === 'COMPLETED' ? Math.max(0, activeSteps.length - 1) : currentStepIndex;

      try {
        const updated = await updateDashboardOnboardingState(activeKey, {
          status: action,
          tutorialVersion: activeVersion,
          lastCompletedStep: stepToSave,
        });

        if (!updated) {
          // Always allow dismissing the overlay even if API save fails transiently on exit/skip
          setSaveError(
            'Unable to save your tutorial progress. Please check your connection and retry.',
          );
          return;
        }

        setOnboardingState(updated);
        setPendingSaveAction(null);
        setSaveError(null);
        setIsTutorialActive(false);

        // If the user finished/skipped a landing-page tutorial during first login,
        // also record base dashboardId so first-login auto-start doesn't repeat endlessly.
        if (
          dashboardId &&
          activeKey !== dashboardId &&
          DASHBOARD_LANDING_ROUTES.has(pathname)
        ) {
          void updateDashboardOnboardingState(dashboardId, {
            status: action,
            tutorialVersion: config?.tutorialVersion ?? 1,
            lastCompletedStep: stepToSave,
          });
        }
      } finally {
        setIsSaving(false);
      }
    },
    [
      activeKey,
      activeSteps.length,
      activeVersion,
      config?.tutorialVersion,
      currentStepIndex,
      dashboardId,
      isSaving,
      pathname,
    ],
  );

  const completeTutorial = useCallback(async () => {
    await persistTerminalState('COMPLETED');
  }, [persistTerminalState]);

  const skipTutorial = useCallback(async () => {
    await persistTerminalState('SKIPPED');
  }, [persistTerminalState]);

  const exitTutorial = useCallback(async () => {
    setIsTutorialActive(false);
    setSaveError(null);
    setPendingSaveAction(null);
    if (activeKey) {
      void updateDashboardOnboardingState(activeKey, {
        status: 'SKIPPED',
        tutorialVersion: activeVersion,
        lastCompletedStep: currentStepIndex,
      });
    }
  }, [activeKey, activeVersion, currentStepIndex]);

  const retrySave = useCallback(async () => {
    if (!pendingSaveAction) return;
    await persistTerminalState(pendingSaveAction);
  }, [pendingSaveAction, persistTerminalState]);

  const skipMissingStep = useCallback(
    (direction: 'next' | 'prev' = 'next') => {
      setCurrentStepIndex((prev) => {
        if (direction === 'prev') {
          return prev > 0 ? prev - 1 : 0;
        }
        const nextIdx = prev + 1;
        if (nextIdx >= activeSteps.length) {
          return prev;
        }
        return nextIdx;
      });
    },
    [activeSteps.length],
  );

  const nextStep = useCallback(async () => {
    if (isSaving || !activeKey) return;
    const nextIdx = currentStepIndex + 1;
    if (nextIdx >= activeSteps.length) {
      await completeTutorial();
      return;
    }
    const nextDef = activeSteps[nextIdx];
    if (nextDef?.route && nextDef.route !== pathname) {
      autoNavigationRef.current = true;
      router.push(nextDef.route);
    }
    setSaveError(null);
    setCurrentStepIndex(nextIdx);
    void updateDashboardOnboardingState(activeKey, {
      status: 'IN_PROGRESS',
      tutorialVersion: activeVersion,
      lastCompletedStep: nextIdx,
    });
  }, [
    activeKey,
    activeSteps,
    activeVersion,
    completeTutorial,
    currentStepIndex,
    isSaving,
    pathname,
    router,
  ]);

  const prevStep = useCallback(() => {
    if (currentStepIndex <= 0 || isSaving) return;
    const prevIdx = currentStepIndex - 1;
    const prevDef = activeSteps[prevIdx];
    if (prevDef?.route && prevDef.route !== pathname) {
      autoNavigationRef.current = true;
      router.push(prevDef.route);
    }
    setSaveError(null);
    setCurrentStepIndex(prevIdx);
  }, [activeSteps, currentStepIndex, isSaving, pathname, router]);

  const value = useMemo<QuickstartContextValue>(
    () => ({
      dashboardId,
      config,
      pageTutorial,
      tutorialKey: activeKey,
      visibleSections,
      activeSteps,
      onboardingState,
      isGuideOpen,
      isTutorialActive,
      currentStepIndex,
      isSaving,
      saveError,
      openGuide,
      closeGuide,
      startTutorial,
      nextStep,
      skipMissingStep,
      prevStep,
      skipTutorial,
      exitTutorial,
      completeTutorial,
      retrySave,
    }),
    [
      activeKey,
      activeSteps,
      closeGuide,
      completeTutorial,
      config,
      currentStepIndex,
      dashboardId,
      exitTutorial,
      isGuideOpen,
      isSaving,
      isTutorialActive,
      nextStep,
      onboardingState,
      openGuide,
      pageTutorial,
      prevStep,
      retrySave,
      saveError,
      skipMissingStep,
      skipTutorial,
      startTutorial,
      visibleSections,
    ],
  );

  return (
    <QuickstartContext.Provider value={value}>
      {children}
      <QuickstartGuideDialog />
      <InteractiveTutorial />
    </QuickstartContext.Provider>
  );
}
