'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, CheckCircle2, Play, RotateCcw, Sparkles, X } from 'lucide-react';
import { useQuickstart } from './QuickstartProvider';

export function QuickstartGuideDialog() {
  const ctx = useQuickstart();
  const [activeTab, setActiveTab] = useState<'page' | 'dashboard'>('page');
  const [selectedSectionId, setSelectedSectionId] = useState<string>('');

  useEffect(() => {
    if (!ctx?.isGuideOpen) return;
    setActiveTab(ctx.pageTutorial ? 'page' : 'dashboard');
    if (ctx.visibleSections.length > 0) {
      setSelectedSectionId(ctx.visibleSections[0].id);
    }

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        ctx.closeGuide();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [ctx?.isGuideOpen, ctx?.pageTutorial, ctx?.visibleSections]);

  if (!ctx || (!ctx.pageTutorial && !ctx.config) || !ctx.isGuideOpen || typeof document === 'undefined') {
    return null;
  }

  const {
    config,
    pageTutorial,
    visibleSections,
    onboardingState,
    closeGuide,
    startTutorial,
  } = ctx;

  const activeSection =
    visibleSections.find((s) => s.id === selectedSectionId) || visibleSections[0];

  const statusLabel =
    onboardingState?.status === 'COMPLETED'
      ? 'Completed'
      : onboardingState?.status === 'SKIPPED'
        ? 'Skipped'
        : onboardingState?.status === 'IN_PROGRESS'
          ? 'In Progress'
          : 'Not Started';

  const hasStartedBefore =
    onboardingState?.status === 'COMPLETED' || onboardingState?.status === 'SKIPPED';

  const showingPage = activeTab === 'page' && Boolean(pageTutorial);
  const dialogTitle = showingPage ? pageTutorial!.title : config?.title || 'Quickstart Guide';
  const dialogSubtitle = showingPage
    ? pageTutorial!.summary
    : config?.subtitle || 'Learn how to navigate and use this dashboard.';
  const stepCount = showingPage
    ? pageTutorial!.steps.length
    : (config?.steps.length ?? 0);

  return createPortal(
    <div
      className="fixed inset-0 z-[210] flex items-center justify-center p-4 bg-slate-900/25 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quickstart-guide-title"
      data-testid="quickstart-guide-dialog"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeGuide();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-900">
        {/* Header (Light Jesmond design system) */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200 bg-slate-50/80">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showingPage ? 'Page Tutorial' : 'Dashboard Guide'}</span>
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-white border border-slate-200 text-slate-600">
                {onboardingState?.status === 'COMPLETED' && (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                )}
                <span>Status: {statusLabel}</span>
              </span>
            </div>
            <h2
              id="quickstart-guide-title"
              className="text-lg sm:text-xl font-bold font-outfit text-slate-900 truncate"
            >
              {dialogTitle}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5 leading-relaxed">
              {dialogSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={closeGuide}
            aria-label="Close Interactive Tutorial dialog"
            data-testid="quickstart-guide-close"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Switcher when both page tutorial and dashboard guide exist */}
        {pageTutorial && config && (
          <div className="px-6 pt-4 flex items-center gap-2 border-b border-slate-100 pb-3 bg-white">
            <button
              type="button"
              onClick={() => setActiveTab('page')}
              data-testid="tutorial-tab-page"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'page'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>This Page</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              data-testid="tutorial-tab-dashboard"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'dashboard'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Dashboard Overview</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 bg-white">
          {showingPage ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                What you can do on this page
              </h3>
              <ul className="space-y-2.5">
                {pageTutorial!.highlights.map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm text-slate-700"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-2 w-1.5 h-1.5 rounded-full bg-indigo-600 shrink-0"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              {visibleSections.length > 1 && (
                <div
                  className="flex flex-wrap gap-2"
                  role="tablist"
                  aria-label="Guide sections"
                >
                  {visibleSections.map((section) => {
                    const isSelected = activeSection?.id === section.id;
                    return (
                      <button
                        key={section.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setSelectedSectionId(section.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {section.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {activeSection && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
                  <h3 className="text-base font-bold text-slate-900">
                    {activeSection.title}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {activeSection.summary}
                  </p>
                  <ul className="space-y-2 pt-1">
                    {activeSection.bullets.map((bullet, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-sm text-slate-700"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-2 w-1.5 h-1.5 rounded-full bg-indigo-600 shrink-0"
                        />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50/80">
          <p className="text-xs font-medium text-slate-600">
            Interactive walkthrough ({stepCount} {stepCount === 1 ? 'step' : 'steps'})
          </p>
          <div className="flex items-center gap-2.5 justify-end">
            <button
              type="button"
              onClick={closeGuide}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void startTutorial(showingPage ? 'page' : 'dashboard')}
              data-testid="quickstart-start-tutorial-btn"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors"
            >
              {hasStartedBefore && showingPage ? (
                <>
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Restart Tutorial</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>Start Interactive Tutorial</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
