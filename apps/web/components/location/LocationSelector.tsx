"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  LocateFixed,
  Loader2,
  MapPin,
  Search,
  X,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import {
  SelectedLocation,
  useLocationContext,
} from "@/components/location/LocationContext";

interface LocationSelectorProps {
  onLocationChange?: (location: SelectedLocation | null) => void;
  className?: string;
}

export function LocationSelector({
  onLocationChange,
  className = "",
}: LocationSelectorProps) {
  const {
    enabled,
    selectedLocation,
    detectedLocation,
    source,
    permissionStatus,
    detecting,
    error,
    includeNearby,
    nearbyRadiusKm,
    nearbySuburbs,
    loadingNearby,
    setIncludeNearby,
    selectLocation,
    clearLocation,
    useDetectedLocation,
    detectCurrentLocation,
  } = useLocationContext();

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SelectedLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearchError(null);
      return;
    }

    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await fetch(
          `${getApiUrl()}/api/v1/locations/suburbs/search?q=${encodeURIComponent(q)}&limit=12`,
        );
        if (!res.ok) throw new Error("Unable to search suburbs.");
        const data = await res.json();
        setResults(Array.isArray(data?.items) ? data.items : []);
        setShowDropdown(true);
      } catch (err: any) {
        setSearchError(err?.message || "Failed to search suburbs.");
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [enabled, query]);

  if (!enabled) return null;

  const handleSelect = (loc: SelectedLocation) => {
    selectLocation(loc, "MANUAL");
    setQuery("");
    setResults([]);
    setShowDropdown(false);
    onLocationChange?.(loc);
  };

  const handleDetect = async () => {
    const loc = await detectCurrentLocation();
    if (loc) {
      onLocationChange?.(loc);
    }
  };

  const handleClear = () => {
    clearLocation();
    onLocationChange?.(null);
  };

  const handleSwitchToDetected = () => {
    if (!detectedLocation) return;
    useDetectedLocation();
    onLocationChange?.(detectedLocation);
  };

  return (
    <div
      data-testid="platform-location-selector"
      className={`rounded-2xl border border-border-strong/70 bg-surface p-4 shadow-sm ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
            <MapPin className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
              Discovery Location
            </p>
            {selectedLocation ? (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="selected-location-label"
                  className="truncate text-sm font-bold text-primary"
                >
                  {selectedLocation.label}
                </span>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-text-secondary">
                  {source === "BROWSER" ? "Detected" : "Selected"}
                </span>
                <button
                  type="button"
                  onClick={handleClear}
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-text-secondary hover:text-primary"
                >
                  <X className="h-3 w-3" /> Clear
                </button>
              </div>
            ) : (
              <p className="text-xs text-text-secondary">
                No suburb selected — search by suburb or postcode, or use current location.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detectedLocation && source === "MANUAL" && (
            <button
              type="button"
              onClick={handleSwitchToDetected}
              className="rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-primary hover:bg-surface-muted"
            >
              Use {detectedLocation.suburb}
            </button>
          )}
          <button
            type="button"
            onClick={handleDetect}
            disabled={detecting || permissionStatus === "denied"}
            data-testid="detect-location-btn"
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {detecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LocateFixed className="h-3.5 w-3.5" />
            )}
            <span>
              {detecting
                ? "Detecting..."
                : permissionStatus === "denied"
                  ? "Location Blocked"
                  : "Use Current Location"}
            </span>
          </button>
        </div>
      </div>

      {/* Suburb / Postcode search */}
      <div className="relative mt-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShowDropdown(true);
          }}
          onFocus={() => setShowDropdown(true)}
          placeholder="Search Australian suburb or postcode (e.g. Richmond or 3121)..."
          data-testid="suburb-search-input"
          className="w-full rounded-xl border border-border bg-white py-2.5 pl-9 pr-9 text-sm text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
        />
        {searching && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-text-muted" />
        )}

        {showDropdown && query.trim().length >= 2 && (
          <div className="absolute z-30 mt-1.5 max-h-64 w-full overflow-y-auto rounded-xl border border-border bg-white shadow-lg">
            {searchError ? (
              <div className="px-4 py-3 text-xs text-red-600">{searchError}</div>
            ) : searching && results.length === 0 ? (
              <div className="px-4 py-3 text-xs text-text-secondary">
                Searching suburbs...
              </div>
            ) : results.length === 0 ? (
              <div className="px-4 py-3 text-xs text-text-secondary">
                No matching Australian suburbs found for &ldquo;{query.trim()}&rdquo;.
              </div>
            ) : (
              <ul role="listbox" className="divide-y divide-border-subtle">
                {results.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(item)}
                      className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-surface-muted"
                    >
                      <span className="font-semibold text-primary">
                        {item.label}
                      </span>
                      {item.cityName && item.cityName !== item.suburb && (
                        <span className="text-xs text-text-muted">
                          {item.cityName}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {selectedLocation && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text-secondary">
            <input
              type="checkbox"
              checked={includeNearby}
              onChange={(e) => setIncludeNearby(e.target.checked)}
              data-testid="include-nearby-checkbox"
              className="h-3.5 w-3.5 rounded border-border text-accent"
            />
            <span>Include nearby suburbs (within {nearbyRadiusKm} km)</span>
          </label>
          {includeNearby && (
            <span className="text-[11px] text-text-muted">
              {loadingNearby
                ? "Finding nearby suburbs..."
                : nearbySuburbs.length > 0
                  ? `${nearbySuburbs.length} nearby: ${nearbySuburbs.slice(0, 3).map((s) => `${s.suburb} (${s.distanceKm} km)`).join(", ")}${nearbySuburbs.length > 3 ? "…" : ""}`
                  : "No nearby suburbs found within radius."}
            </span>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="location-error-banner"
          className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
