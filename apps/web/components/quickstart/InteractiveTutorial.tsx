'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';
import { useQuickstart } from './QuickstartProvider';

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type ArrowSide = 'top' | 'bottom' | 'left' | 'right' | 'none';

interface TooltipLayout {
  top: number;
  left: number;
  arrowSide: ArrowSide;
  arrowOffset: number;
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

function computeTooltipLayout(
  highlight: TargetRect,
  preferred: string | undefined,
  cardW: number,
  cardH: number,
): TooltipLayout {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 12;
  const gap = 14;
  const isMobile = vw < 640;

  const clamp = (val: number, min: number, max: number) =>
    Math.max(min, Math.min(val, Math.max(min, max)));

  const targetCx = highlight.left + highlight.width / 2;
  const targetCy = highlight.top + highlight.height / 2;

  const spaceBottom = vh - (highlight.top + highlight.height) - margin;
  const spaceTop = highlight.top - margin;
  const spaceRight = vw - (highlight.left + highlight.width) - margin;
  const spaceLeft = highlight.left - margin;

  // On mobile, pick whichever vertical side has more clearance without covering the target
  if (isMobile) {
    const left = Math.round((vw - cardW) / 2);
    if (spaceBottom >= cardH + gap || spaceBottom >= spaceTop) {
      const top = clamp(highlight.top + highlight.height + gap, margin, vh - cardH - margin);
      return {
        top,
        left,
        arrowSide: 'top',
        arrowOffset: clamp(targetCx - left, 24, cardW - 24),
      };
    }
    const top = clamp(highlight.top - cardH - gap, margin, vh - cardH - margin);
    return {
      top,
      left,
      arrowSide: 'bottom',
      arrowOffset: clamp(targetCx - left, 24, cardW - 24),
    };
  }

  const fits: Record<'bottom' | 'top' | 'right' | 'left', boolean> = {
    bottom: spaceBottom >= cardH + gap,
    top: spaceTop >= cardH + gap,
    right: spaceRight >= cardW + gap,
    left: spaceLeft >= cardW + gap,
  };

  const ordered: Array<'bottom' | 'top' | 'right' | 'left'> = [];
  if (
    preferred === 'bottom' ||
    preferred === 'top' ||
    preferred === 'right' ||
    preferred === 'left'
  ) {
    ordered.push(preferred);
  }
  for (const side of ['bottom', 'top', 'right', 'left'] as const) {
    if (!ordered.includes(side)) ordered.push(side);
  }

  const chosen =
    ordered.find((s) => fits[s]) ??
    ordered.reduce((best, cur) => {
      const avail = (s: typeof best) =>
        s === 'bottom'
          ? spaceBottom
          : s === 'top'
            ? spaceTop
            : s === 'right'
              ? spaceRight
              : spaceLeft;
      return avail(cur) > avail(best) ? cur : best;
    }, ordered[0]);

  if (chosen === 'right') {
    const left = clamp(highlight.left + highlight.width + gap, margin, vw - cardW - margin);
    const top = clamp(targetCy - cardH / 2, margin, vh - cardH - margin);
    return {
      top,
      left,
      arrowSide: 'left',
      arrowOffset: clamp(targetCy - top, 24, cardH - 24),
    };
  }

  if (chosen === 'left') {
    const left = clamp(highlight.left - cardW - gap, margin, vw - cardW - margin);
    const top = clamp(targetCy - cardH / 2, margin, vh - cardH - margin);
    return {
      top,
      left,
      arrowSide: 'right',
      arrowOffset: clamp(targetCy - top, 24, cardH - 24),
    };
  }

  if (chosen === 'top') {
    const top = clamp(highlight.top - cardH - gap, margin, vh - cardH - margin);
    const left = clamp(targetCx - cardW / 2, margin, vw - cardW - margin);
    return {
      top,
      left,
      arrowSide: 'bottom',
      arrowOffset: clamp(targetCx - left, 24, cardW - 24),
    };
  }

  // Default: bottom
  const top = clamp(highlight.top + highlight.height + gap, margin, vh - cardH - margin);
  const left = clamp(targetCx - cardW / 2, margin, vw - cardW - margin);
  return {
    top,
    left,
    arrowSide: 'top',
    arrowOffset: clamp(targetCx - left, 24, cardW - 24),
  };
}

export function InteractiveTutorial() {
  const ctx = useQuickstart();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [isTargetHiddenOffscreen, setIsTargetHiddenOffscreen] = useState(false);
  const [layout, setLayout] = useState<TooltipLayout>({
    top: 120,
    left: 24,
    arrowSide: 'none',
    arrowOffset: 32,
  });

  const currentStep =
    ctx && ctx.isTutorialActive ? ctx.activeSteps[ctx.currentStepIndex] : undefined;

  const setCenteredFallback = useCallback((offscreenNav: boolean) => {
    setTargetRect(null);
    setIsTargetHiddenOffscreen(offscreenNav);
    const cardW = Math.min(368, window.innerWidth - 24);
    const isMobile = window.innerWidth < 640;
    setLayout({
      top: isMobile
        ? Math.max(24, window.innerHeight - 280)
        : Math.max(24, Math.round(window.innerHeight / 2 - 125)),
      left: Math.max(12, Math.round((window.innerWidth - cardW) / 2)),
      arrowSide: 'none',
      arrowOffset: 32,
    });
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

      const cardW = Math.min(368, window.innerWidth - 24);
      const cardH = cardRef.current?.offsetHeight || 220;
      setLayout(computeTooltipLayout(highlight, currentStep.placement, cardW, cardH));
      return true;
    },
    [currentStep],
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
    }, 850);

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

  const arrowStyle: React.CSSProperties | null =
    layout.arrowSide === 'top'
      ? {
          top: -7,
          left: layout.arrowOffset - 6,
          borderTop: '1px solid rgb(226 232 240)',
          borderLeft: '1px solid rgb(226 232 240)',
        }
      : layout.arrowSide === 'bottom'
        ? {
            bottom: -7,
            left: layout.arrowOffset - 6,
            borderBottom: '1px solid rgb(226 232 240)',
            borderRight: '1px solid rgb(226 232 240)',
          }
        : layout.arrowSide === 'left'
          ? {
              left: -7,
              top: layout.arrowOffset - 6,
              borderLeft: '1px solid rgb(226 232 240)',
              borderBottom: '1px solid rgb(226 232 240)',
            }
          : layout.arrowSide === 'right'
            ? {
                right: -7,
                top: layout.arrowOffset - 6,
                borderRight: '1px solid rgb(226 232 240)',
                borderTop: '1px solid rgb(226 232 240)',
              }
            : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[220] pointer-events-none"
      data-testid="interactive-tutorial-overlay"
      aria-live="polite"
    >
      {/* Subtle spotlight cutout around the actual target element */}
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
          className="rounded-xl ring-2 ring-indigo-600 shadow-[0_0_0_9999px_rgba(15,23,42,0.32)] transition-all duration-200"
        />
      )}

      {/* Element-Anchored Light Jesmond Tutorial Tooltip */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-label={`Tutorial step ${stepNum} of ${totalSteps}: ${currentStep.title}`}
        data-testid="interactive-tutorial-card"
        style={{
          position: 'fixed',
          top: `${layout.top}px`,
          left: `${layout.left}px`,
          width: 'min(368px, calc(100vw - 24px))',
        }}
        className="pointer-events-auto rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-3.5 text-slate-900 transition-[top,left] duration-200"
      >
        {arrowStyle && (
          <span
            aria-hidden="true"
            data-testid="tutorial-tooltip-arrow"
            style={arrowStyle}
            className="absolute w-3 h-3 bg-white rotate-45"
          />
        )}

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
