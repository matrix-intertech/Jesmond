"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { Bug, Sparkles, X } from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { ReportBugButton } from "./ReportBugButton";
import { ReportBugModal } from "./ReportBugModal";

const SESSION_DISMISS_KEY = "jesmond_beta_announcement_dismissed";

const STANDALONE_ROUTES = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/auth/callback",
];

function isStandaloneAuthRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  if (STANDALONE_ROUTES.includes(pathname)) return true;
  return pathname === "/business" || pathname.startsWith("/business/");
}

interface BetaFeedbackContextValue {
  betaModeEnabled: boolean;
  openReportBugModal: () => void;
  closeReportBugModal: () => void;
  refreshBetaMode: () => Promise<void>;
}

const BetaFeedbackContext = createContext<BetaFeedbackContextValue>({
  betaModeEnabled: false,
  openReportBugModal: () => {},
  closeReportBugModal: () => {},
  refreshBetaMode: async () => {},
});

export function useBetaFeedback() {
  return useContext(BetaFeedbackContext);
}

export function BetaFeedbackProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [betaModeEnabled, setBetaModeEnabled] = useState(false);
  const [showAnnouncement, setShowAnnouncement] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);

  const refreshBetaMode = useCallback(async () => {
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/features/beta-mode`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      const enabled = Boolean(data?.enabled);
      setBetaModeEnabled(enabled);

      if (typeof window !== "undefined") {
        if (!enabled) {
          sessionStorage.removeItem(SESSION_DISMISS_KEY);
          setShowAnnouncement(false);
        } else {
          const dismissed =
            sessionStorage.getItem(SESSION_DISMISS_KEY) === "1";
          if (!dismissed) {
            setShowAnnouncement(true);
          }
        }
      }
    } catch {
      // Non-blocking: never break navigation if feature check fails
    }
  }, []);

  useEffect(() => {
    void refreshBetaMode();
  }, [refreshBetaMode, pathname]);

  const dismissAnnouncement = useCallback(() => {
    setShowAnnouncement(false);
    if (typeof window !== "undefined") {
      sessionStorage.setItem(SESSION_DISMISS_KEY, "1");
    }
  }, []);

  const openReportBugModal = useCallback(() => {
    setIsReportModalOpen(true);
  }, []);

  const closeReportBugModal = useCallback(() => {
    setIsReportModalOpen(false);
  }, []);

  const handlePopupReportBug = useCallback(() => {
    dismissAnnouncement();
    setIsReportModalOpen(true);
  }, [dismissAnnouncement]);

  return (
    <BetaFeedbackContext.Provider
      value={{
        betaModeEnabled,
        openReportBugModal,
        closeReportBugModal,
        refreshBetaMode,
      }}
    >
      {children}

      {/* Persistent Report a Bug button on standalone auth/onboarding routes without GlobalNav or Header */}
      {isStandaloneAuthRoute(pathname) && <ReportBugButton variant="floating" />}

      {/* Beta Mode Announcement Popup */}
      {betaModeEnabled && showAnnouncement && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="beta-mode-announcement-title"
          data-testid="beta-mode-announcement-modal"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
        >
          <div className="relative w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 text-slate-900">
            <button
              type="button"
              onClick={dismissAnnouncement}
              aria-label="Close Beta Mode announcement"
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold border border-indigo-100 mb-3">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Beta Release</span>
            </div>

            <h2
              id="beta-mode-announcement-title"
              className="text-xl font-bold text-slate-900 font-outfit mb-2"
            >
              We&apos;re in Beta Mode!
            </h2>

            <p className="text-sm text-slate-600 leading-relaxed mb-3">
              Jesmond is currently in its beta phase, and we&apos;re continuously
              working to improve your experience.
            </p>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              If you encounter any problems, errors, or bugs while using the
              platform, please let us know. Your feedback helps us make Jesmond
              better.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={dismissAnnouncement}
                className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
              >
                Continue
              </button>
              <button
                type="button"
                onClick={handlePopupReportBug}
                className="group inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover transition-colors shadow-sm"
              >
                <Bug className="w-4 h-4" />
                <span className="text-red-400 group-hover:text-red-400 group-focus:text-red-400 group-active:text-red-400 group-disabled:text-red-400">Report a Bug</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Report a Bug Modal */}
      {isReportModalOpen && (
        <ReportBugModal
          betaModeEnabled={betaModeEnabled}
          onClose={closeReportBugModal}
        />
      )}
    </BetaFeedbackContext.Provider>
  );
}
