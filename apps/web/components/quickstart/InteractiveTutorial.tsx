'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';
import { useQuickstart } from './QuickstartProvider';

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleElement(selectorList?: string): HTMLElement | null {
  if (!selectorList || typeof document === 'undefined') return null;

  const selectors = selectorList
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const selector of selectors) {
    try {
      const candidates = document.querySelectorAll<HTMLElement>(selector);
      for (const el of candidates) {
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          parseFloat(style.opacity || '1') === 0
        ) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (rect.right <= 4 || rect.left >= window.innerWidth - 4) continue;
        return el;
      }
    } catch {
      // Ignore malformed selector gracefully
    }
  }
  return null;
}

export function InteractiveTutorial() {
  const ctx = useQuickstart();
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [isTargetHiddenOffscreen, setIsTargetHiddenOffscreen] = useState(false);
  const [tooltipPos, setTooltipPos] = useState<{ top: number; left: number }>({
    top: 120,
    left: 24,
  });

  const currentStep =
    ctx && ctx.isTutorialActive ? ctx.activeSteps[ctx.currentStepIndex] : undefined;

  const setCenteredFallback = useCallback((offscreenNav: boolean) => {
    setTargetRect(null);
    setIsTargetHiddenOffscreen(offscreenNav);
    const cardW = Math.min(372, window.innerWidth - 24);
    const isMobile = window.innerWidth < 640;
    setTooltipPos({
      top: isMobile
        ? Math.max(24, window.innerHeight - 280)
        : Math.max(24, Math.round(window.innerHeight / 2 - 125)),
      left: Math.max(12, Math.round((window.innerWidth - cardW) / 2)),
    });
  }, []);

  const positionTooltip = useCallback((highlight: TargetRect, placement?: string) => {
    const isMobile = window.innerWidth < 640;
    const cardW = Math.min(372, window.innerWidth - 24);
    const cardH = 235;

    if (isMobile) {
      // Dock cleanly near bottom or top on mobile so it never clips or covers the spotlight completely
      const placeAtTop = highlight.top + highlight.height > window.innerHeight - cardH - 40;
      setTooltipPos({
        top: placeAtTop ? 16 : Math.max(16, window.innerHeight - cardH - 20),
        left: Math.max(12, Math.round((window.innerWidth - cardW) / 2)),
      });
      return;
    }

    let top = highlight.top + highlight.height + 14;
    let left = highlight.left;

    if (
      placement === 'right' &&
      highlight.left + highlight.width + cardW + 28 < window.innerWidth
    ) {
      left = highlight.left + highlight.width + 16;
      top = highlight.top;
    } else if (
      placement === 'left' &&
      highlight.left - cardW - 28 > 16
    ) {
      left = highlight.left - cardW - 16;
      top = highlight.top;
    } else if (
      placement === 'top' ||
      highlight.top + highlight.height + cardH + 28 > window.innerHeight
    ) {
      if (highlight.top - cardH - 16 > 16) {
        top = highlight.top - cardH - 16;
      }
    }

    left = Math.max(16, Math.min(left, window.innerWidth - cardW - 16));
    top = Math.max(16, Math.min(top, window.innerHeight - cardH - 16));
    setTooltipPos({ top, left });
  }, []);

  const measureAndPosition = useCallback(
    (scrollIfNeeded = false): boolean => {
      if (!currentStep || typeof window === 'undefined') {
        setTargetRect(null);
        setIsTargetHiddenOffscreen(false);
        return false;
      }

      const el =
        findVisibleElement(currentStep.targetSelector) ||
        findVisibleElement(currentStep.fallbackSelector);

      if (!el) {
        return false;
      }

      setIsTargetHiddenOffscreen(false);

      if (scrollIfNeeded) {
        const preRect = el.getBoundingClientRect();
        if (preRect.top < 24 || preRect.bottom > window.innerHeight - 24) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }

      const rect = el.getBoundingClientRect();
      const pad = 6;
      const highlight: TargetRect = {
        top: Math.max(4, rect.top - pad),
        left: Math.max(4, rect.left - pad),
        width: Math.min(rect.width + pad * 2, window.innerWidth - 8),
        height: Math.min(rect.height + pad * 2, window.innerHeight - 8),
      };
      setTargetRect(highlight);
      positionTooltip(highlight, currentStep.placement);
      return true;
    },
    [currentStep, positionTooltip],
  );

  useEffect(() => {
    if (!ctx?.isTutorialActive || !currentStep) return;

    let cancelled = false;
    let found = false;

    const tryMeasure = (scroll: boolean) => {
      if (cancelled) return;
      if (measureAndPosition(scroll)) {
        found = true;
      }
    };

    // Initial check + brief bounded wait for async rendered elements
    tryMeasure(true);
    const t1 = setTimeout(() => tryMeasure(true), 120);
    const t2 = setTimeout(() => tryMeasure(true), 350);
    const t3 = setTimeout(() => {
      if (cancelled) return;
      if (!measureAndPosition(false)) {
        if (process.env.NODE_ENV === 'development') {
          console.debug(
            `[InteractiveTutorial] Target not found for step "${currentStep.id}": ${currentStep.targetSelector}`,
          );
        }
        const isNavTarget = currentStep.targetSelector.includes('nav ');
        if (currentStep.skipIfMissing && ctx.currentStepIndex < ctx.activeSteps.length - 1) {
          ctx.skipMissingStep('next');
          return;
        }
        setCenteredFallback(isNavTarget);
      }
    }, 800);

    const observer =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            if (!found) tryMeasure(false);
          })
        : null;

    if (observer && document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    const handleViewportChange = () => {
      if (!measureAndPosition(false) && !found) {
        setCenteredFallback(currentStep.targetSelector.includes('nav '));
      }
    };

    // Capture phase scroll listener so nested scrollable containers update spotlight accurately
    window.addEventListener('resize', handleViewportChange, { passive: true });
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('transitionend', handleViewportChange, { passive: true });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void ctx.exitTutorial();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelled = true;
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      observer?.disconnect();
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('transitionend', handleViewportChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [ctx, currentStep, measureAndPosition, setCenteredFallback]);

  if (!ctx || !ctx.isTutorialActive || !currentStep || typeof document === 'undefined') {
    return null;
  }

  const totalSteps = ctx.activeSteps.length;
  const stepNum = ctx.currentStepIndex + 1;
  const isLast = stepNum >= totalSteps;
  const progressPct = Math.round((stepNum / totalSteps) * 100);

  return createPortal(
    <div
      className="fixed inset-0 z-[220] pointer-events-none"
      data-testid="interactive-tutorial-overlay"
      aria-live="polite"
    >
      {/* Subtle light scrim highlight ring around target element */}
      {targetRect && (
        <div
          aria-hidden="true"
          data-testid="tutorial-spotlight-ring"
          style={{
            position: 'fixed',
            top: `${targetRect.top}px`,
            left: `${targetRect.left}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
          }}
          className="rounded-xl ring-2 ring-indigo-600 shadow-[0_0_0_9999px_rgba(15,23,42,0.28)] transition-all duration-200"
        />
      )}

      {/* Light Jesmond-themed Tutorial Card */}
      <div
        role="dialog"
        aria-modal="false"
        aria-label={`Tutorial step ${stepNum} of ${totalSteps}: ${currentStep.title}`}
        data-testid="interactive-tutorial-card"
        style={{
          position: 'fixed',
          top: `${tooltipPos.top}px`,
          left: `${tooltipPos.left}px`,
          width: 'min(372px, calc(100vw - 24px))',
        }}
        className="pointer-events-auto rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-3.5 text-slate-900"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700">
            <Sparkles className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
            <span data-testid="tutorial-step-counter">
              Step {stepNum} of {totalSteps}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void ctx.exitTutorial()}
            aria-label="Exit Tutorial"
            data-testid="tutorial-exit-btn"
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-indigo-600 transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div>
          <h3 className="text-base font-bold font-outfit text-slate-900">
            {currentStep.title}
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
            {currentStep.description}
          </p>
          {isTargetHiddenOffscreen && (
            <p
              data-testid="tutorial-mobile-nav-hint"
              className="text-[11px] font-medium text-indigo-700 mt-2"
            >
              Open the navigation menu (top-left) to view this section.
            </p>
          )}
        </div>

        {ctx.saveError && (
          <div
            role="alert"
            data-testid="tutorial-save-error"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center justify-between gap-2"
          >
            <span>{ctx.saveError}</span>
            <button
              type="button"
              disabled={ctx.isSaving}
              onClick={() => void ctx.retrySave()}
              data-testid="tutorial-retry-btn"
              className="shrink-0 px-2.5 py-1 rounded-md bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              Retry
            </button>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={ctx.isSaving}
            onClick={() => void ctx.skipTutorial()}
            data-testid="tutorial-skip-btn"
            className="text-xs font-semibold text-slate-500 hover:text-slate-900 disabled:opacity-50 transition-colors"
          >
            Skip Tutorial
          </button>

          <div className="flex items-center gap-2">
            {ctx.currentStepIndex > 0 && (
              <button
                type="button"
                disabled={ctx.isSaving}
                onClick={ctx.prevStep}
                data-testid="tutorial-prev-btn"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Previous</span>
              </button>
            )}
            <button
              type="button"
              disabled={ctx.isSaving}
              onClick={() => void ctx.nextStep()}
              data-testid="tutorial-next-btn"
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors"
            >
              <span>{isLast ? 'Finish' : 'Next'}</span>
              {!isLast && <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
