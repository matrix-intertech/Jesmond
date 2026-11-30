"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";

function MapPreviewPlaceholder() {
  return (
    <section className="w-full max-w-[1440px] mx-auto px-6 sm:px-12 lg:px-16 py-24 relative z-10 bg-surface-muted">
      <SectionPlaceholder
        className="min-h-[760px] w-full"
        label="Loading destination hubs"
      />
    </section>
  );
}

function PropertyDiscoveryPlaceholder() {
  return (
    <section className="w-full h-[calc(100vh-80px)] mt-20 flex flex-col bg-surface-muted relative px-6 sm:px-12 py-8">
      <SectionPlaceholder
        className="h-full w-full"
        label="Loading curated spaces & map"
      />
    </section>
  );
}

function StudyDestinationsPlaceholder() {
  return (
    <section className="w-full max-w-[1440px] mx-auto px-6 sm:px-12 lg:px-16 py-32 bg-surface">
      <SectionPlaceholder
        className="min-h-[1565px] lg:min-h-[988px] w-full"
        label="Loading study destinations"
      />
    </section>
  );
}

const DynamicMapPreviewSection = dynamic(
  () => import("./MapPreviewSection").then((m) => m.MapPreviewSection),
  { ssr: false, loading: () => <MapPreviewPlaceholder /> }
);

const DynamicPropertyDiscovery = dynamic(
  () => import("./PropertyDiscovery").then((m) => m.PropertyDiscovery),
  { ssr: false, loading: () => <PropertyDiscoveryPlaceholder /> }
);

const DynamicStudyDestinations = dynamic(
  () => import("./StudyDestinations").then((m) => m.StudyDestinations),
  { ssr: false, loading: () => <StudyDestinationsPlaceholder /> }
);

function SectionPlaceholder({
  className,
  label,
}: {
  className: string;
  label: string;
}) {
  return (
    <div
      aria-label={label}
      className={`${className} flex items-center justify-center rounded-2xl border border-border-subtle bg-surface-muted/60`}
    >
      <div className="flex flex-col items-center gap-3 px-6 text-center">
        <div className="h-8 w-8 rounded-full border-2 border-border-strong border-t-accent animate-spin" />
        <span className="text-xs font-medium tracking-wider uppercase text-text-muted">
          {label}
        </span>
      </div>
    </div>
  );
}

function DeferredViewportGate({
  children,
  fallback,
  rootMargin = "100px 0px",
  threshold = 0.05,
}: {
  children: ReactNode;
  fallback: ReactNode;
  rootMargin?: string;
  threshold?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [shouldRender, setShouldRender] = useState(false);

  useEffect(() => {
    if (shouldRender) return;
    if (typeof IntersectionObserver === "undefined") {
      setShouldRender(true);
      return;
    }

    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldRender(true);
          observer.disconnect();
        }
      },
      { rootMargin, threshold }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldRender, rootMargin, threshold]);

  return <div ref={containerRef}>{shouldRender ? children : fallback}</div>;
}

export function DeferredMapPreviewSection() {
  return (
    <DeferredViewportGate
      rootMargin="0px 0px"
      threshold={0.15}
      fallback={<MapPreviewPlaceholder />}
    >
      <DynamicMapPreviewSection />
    </DeferredViewportGate>
  );
}

export function DeferredPropertyDiscovery() {
  return (
    <DeferredViewportGate fallback={<PropertyDiscoveryPlaceholder />}>
      <DynamicPropertyDiscovery />
    </DeferredViewportGate>
  );
}

export function DeferredStudyDestinations() {
  return (
    <DeferredViewportGate fallback={<StudyDestinationsPlaceholder />}>
      <DynamicStudyDestinations />
    </DeferredViewportGate>
  );
}
