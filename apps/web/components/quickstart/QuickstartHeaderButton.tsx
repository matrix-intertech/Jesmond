'use client';

import React from 'react';
import { Sparkles } from 'lucide-react';
import { useQuickstart } from './QuickstartProvider';

export function QuickstartHeaderButton() {
  const ctx = useQuickstart();
  if (!ctx || (!ctx.pageTutorial && !ctx.config)) return null;

  const label = ctx.pageTutorial
    ? `Interactive Tutorial: ${ctx.pageTutorial.title}`
    : 'Interactive Tutorial';

  return (
    <div className="relative group">
      <button
        type="button"
        onClick={ctx.openGuide}
        data-testid="quickstart-header-btn"
        aria-label={label}
        title={label}
        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-indigo-200 bg-white px-2.5 sm:px-3.5 text-xs font-semibold text-indigo-700 shadow-xs hover:bg-indigo-50 hover:border-indigo-300 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
      >
        <Sparkles className="w-3.5 h-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
        <span className="hidden sm:inline whitespace-nowrap">Interactive Tutorial</span>
      </button>
    </div>
  );
}
