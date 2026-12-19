"use client";

import React from "react";
import { Bug } from "lucide-react";
import { useBetaFeedback } from "./BetaFeedbackProvider";

interface ReportBugButtonProps {
  variant?: "navbar" | "header" | "mobile-menu" | "floating";
  onBeforeOpen?: () => void;
}

export function ReportBugButton({
  variant = "header",
  onBeforeOpen,
}: ReportBugButtonProps) {
  const { openReportBugModal } = useBetaFeedback();

  const handleClick = () => {
    onBeforeOpen?.();
    openReportBugModal();
  };

  if (variant === "floating") {
    return (
      <button
        type="button"
        onClick={handleClick}
        title="Report a Bug"
        aria-label="Report a Bug"
        data-testid="report-bug-button"
        className="group fixed bottom-4 right-4 z-50 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full border border-slate-200 bg-white/95 backdrop-blur-sm hover:bg-slate-50 text-slate-800 hover:text-indigo-700 text-xs sm:text-sm font-semibold shadow-md transition-colors focus:outline-none focus:ring-2 focus:ring-accent"
      >
        <Bug className="w-4 h-4 shrink-0 text-indigo-600" aria-hidden="true" />
        <span className="hidden sm:inline whitespace-nowrap text-red-600 group-hover:text-red-600 group-focus:text-red-600 group-active:text-red-600 group-disabled:text-red-600">Report a Bug</span>
      </button>
    );
  }

  if (variant === "mobile-menu") {
    return (
      <button
        type="button"
        onClick={handleClick}
        data-testid="report-bug-button-mobile"
        className="group w-full py-3 px-4 rounded-xl border border-border-strong text-base font-semibold text-primary hover:bg-surface-muted flex items-center gap-2.5 transition-colors text-left"
      >
        <Bug className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
        <span className="text-red-600 group-hover:text-red-600 group-focus:text-red-600 group-active:text-red-600 group-disabled:text-red-600">Report a Bug</span>
      </button>
    );
  }

  if (variant === "navbar") {
    return (
      <button
        type="button"
        onClick={handleClick}
        title="Report a Bug"
        aria-label="Report a Bug"
        data-testid="report-bug-button"
        className="group inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 lg:px-3 py-1.5 rounded-full border border-border-strong/80 bg-surface-muted/70 hover:bg-surface-muted text-primary hover:text-accent text-xs lg:text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-accent shrink-0"
      >
        <Bug className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="hidden lg:inline whitespace-nowrap text-red-600 group-hover:text-red-600 group-focus:text-red-600 group-active:text-red-600 group-disabled:text-red-600">Report a Bug</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title="Report a Bug"
      aria-label="Report a Bug"
      data-testid="report-bug-button"
      className="group inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 md:px-3 py-1.5 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-primary hover:text-accent text-xs md:text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-accent shrink-0"
    >
      <Bug className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="hidden md:inline whitespace-nowrap text-red-600 group-hover:text-red-600 group-focus:text-red-600 group-active:text-red-600 group-disabled:text-red-600">Report a Bug</span>
    </button>
  );
}
