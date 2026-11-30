import type { ReactNode } from "react";

export function HeroAnimatedMetrics({ children }: { children: ReactNode }) {
  return (
    <div className="animate-hero-fade-in inline-flex max-w-full justify-start items-center mt-2 bg-primary/40 backdrop-blur-md rounded-2xl p-4 sm:px-8 sm:py-5 border border-white/10 shadow-xl">
      {children}
    </div>
  );
}

export function HeroAnimatedBadges({ children }: { children: ReactNode }) {
  return (
    <div className="animate-hero-slide-down flex flex-col gap-4 w-full sm:w-auto items-start lg:items-end">
      {children}
    </div>
  );
}
