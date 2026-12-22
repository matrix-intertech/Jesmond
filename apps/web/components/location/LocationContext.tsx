"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, hasBrowserAuth } from "@/utils/auth";

export interface SelectedLocation {
  id: string;
  suburb: string;
  stateCode: string;
  stateName: string;
  cityName: string;
  postcode: string;
  country: string;
  label: string;
}

export interface NearbySuburb extends SelectedLocation {
  distanceKm: number;
}

export type LocationSource = "BROWSER" | "MANUAL" | null;
export type PermissionStatus =
  | "idle"
  | "prompt"
  | "granted"
  | "denied"
  | "unsupported";

interface LocationContextValue {
  enabled: boolean;
  loadingConfig: boolean;
  selectedLocation: SelectedLocation | null;
  detectedLocation: SelectedLocation | null;
  source: LocationSource;
  permissionStatus: PermissionStatus;
  detecting: boolean;
  error: string | null;
  unsupportedCountry: string | null;
  lastResolvedAt: string | null;
  includeNearby: boolean;
  nearbyRadiusKm: number;
  nearbySuburbs: NearbySuburb[];
  loadingNearby: boolean;
  setIncludeNearby: (enabled: boolean) => void;
  selectLocation: (loc: SelectedLocation, source?: LocationSource) => void;
  clearLocation: () => void;
  clearSessionLocation: () => void;
  useDetectedLocation: () => void;
  detectCurrentLocation: () => Promise<SelectedLocation | null>;
  refreshConfig: () => Promise<void>;
}

const STORAGE_KEY = "jesmond_selected_location_v1";

const LocationContext = createContext<LocationContextValue>({
  enabled: false,
  loadingConfig: true,
  selectedLocation: null,
  detectedLocation: null,
  source: null,
  permissionStatus: "idle",
  detecting: false,
  error: null,
  unsupportedCountry: null,
  lastResolvedAt: null,
  includeNearby: false,
  nearbyRadiusKm: 10,
  nearbySuburbs: [],
  loadingNearby: false,
  setIncludeNearby: () => {},
  selectLocation: () => {},
  clearLocation: () => {},
  clearSessionLocation: () => {},
  useDetectedLocation: () => {},
  detectCurrentLocation: async () => null,
  refreshConfig: async () => {},
});

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [enabled, setEnabled] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [selectedLocation, setSelectedLocation] =
    useState<SelectedLocation | null>(null);
  const [detectedLocation, setDetectedLocation] =
    useState<SelectedLocation | null>(null);
  const [source, setSource] = useState<LocationSource>(null);
  const [permissionStatus, setPermissionStatus] =
    useState<PermissionStatus>("idle");
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsupportedCountry, setUnsupportedCountry] = useState<string | null>(
    null,
  );
  const [lastResolvedAt, setLastResolvedAt] = useState<string | null>(null);
  const [includeNearby, setIncludeNearby] = useState(false);
  const [nearbyRadiusKm] = useState(10);
  const [nearbySuburbs, setNearbySuburbs] = useState<NearbySuburb[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);

  // Fetch nearby suburbs ONLY when user explicitly opts in and flag is ON
  useEffect(() => {
    if (!enabled || !includeNearby || !selectedLocation?.id) {
      setNearbySuburbs([]);
      setLoadingNearby(false);
      return;
    }
    let active = true;
    setLoadingNearby(true);
    fetch(
      `${getApiUrl()}/api/v1/locations/suburbs/${encodeURIComponent(selectedLocation.id)}/nearby?radiusKm=${nearbyRadiusKm}&limit=20`,
    )
      .then((res): Promise<{ nearby?: NearbySuburb[] }> => (res.ok ? res.json() : Promise.resolve({ nearby: [] })))
      .then((data) => {
        if (active) {
          setNearbySuburbs(Array.isArray(data?.nearby) ? data.nearby : []);
        }
      })
      .catch(() => {
        if (active) setNearbySuburbs([]);
      })
      .finally(() => {
        if (active) setLoadingNearby(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, includeNearby, selectedLocation?.id, nearbyRadiusKm]);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/locations/platform-config`, {
        cache: "no-store",
      });
      const data = res.ok ? await res.json() : { enabled: false };
      const isOn = Boolean(data?.enabled);
      setEnabled(isOn);
      if (isOn && typeof window !== "undefined") {
        if (hasBrowserAuth()) {
          fetch(`${getApiUrl()}/api/v1/locations/preference`, {
            headers: buildAuthHeaders(),
            credentials: "include",
            cache: "no-store",
          })
            .then((pr): Promise<{ location?: SelectedLocation | null; source?: LocationSource }> =>
              pr.ok ? pr.json() : Promise.resolve({ location: null }),
            )
            .then((pref) => {
              if (pref?.location?.id) {
                setSelectedLocation(pref.location);
                setSource(pref.source || "MANUAL");
                if (pref.source === "BROWSER") {
                  setDetectedLocation(pref.location);
                }
              }
            })
            .catch(() => {});
        } else {
          try {
            const raw = window.localStorage.getItem(STORAGE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed?.selectedLocation?.id) {
                setSelectedLocation(parsed.selectedLocation);
                setSource(parsed.source || "MANUAL");
                setLastResolvedAt(parsed.lastResolvedAt || null);
              }
              if (parsed?.detectedLocation?.id) {
                setDetectedLocation(parsed.detectedLocation);
              }
            }
          } catch {}
        }
      }
    } catch {
      setEnabled(false);
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  // Fetch master feature flag once on mount (never collects location automatically!)
  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const persist = useCallback(
    (
      nextSelected: SelectedLocation | null,
      nextDetected: SelectedLocation | null,
      nextSource: LocationSource,
      nextResolvedAt: string | null,
    ) => {
      if (typeof window === "undefined") return;
      try {
        // Store only the resolved geographical hierarchy (never raw precise coordinates)
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            selectedLocation: nextSelected,
            detectedLocation: nextDetected,
            source: nextSource,
            lastResolvedAt: nextResolvedAt,
          }),
        );
      } catch {}
    },
    [],
  );

  const selectLocation = useCallback(
    (loc: SelectedLocation, locSource: LocationSource = "MANUAL") => {
      const now = new Date().toISOString();
      setSelectedLocation(loc);
      setSource(locSource);
      setError(null);
      setUnsupportedCountry(null);
      setLastResolvedAt(now);
      persist(loc, detectedLocation, locSource, now);
      if (hasBrowserAuth()) {
        fetch(`${getApiUrl()}/api/v1/locations/preference`, {
          method: "PUT",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({
            suburbId: loc.id,
            source: locSource === "BROWSER" ? "BROWSER" : "MANUAL",
          }),
        }).catch(() => {});
      }
    },
    [detectedLocation, persist],
  );

  const clearLocation = useCallback(() => {
    setSelectedLocation(null);
    setSource(null);
    setError(null);
    setUnsupportedCountry(null);
    persist(null, detectedLocation, null, lastResolvedAt);
    if (hasBrowserAuth()) {
      fetch(`${getApiUrl()}/api/v1/locations/preference`, {
        method: "DELETE",
        headers: buildAuthHeaders(),
        credentials: "include",
      }).catch(() => {});
    }
  }, [detectedLocation, lastResolvedAt, persist]);

  const clearSessionLocation = useCallback(() => {
    setSelectedLocation(null);
    setDetectedLocation(null);
    setSource(null);
    setIncludeNearby(false);
    setNearbySuburbs([]);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {}
    }
  }, []);

  const useDetectedLocation = useCallback(() => {
    if (!detectedLocation) return;
    const now = new Date().toISOString();
    setSelectedLocation(detectedLocation);
    setSource("BROWSER");
    setError(null);
    setUnsupportedCountry(null);
    setLastResolvedAt(now);
    persist(detectedLocation, detectedLocation, "BROWSER", now);
  }, [detectedLocation, persist]);

  const detectCurrentLocation = useCallback(async (): Promise<SelectedLocation | null> => {
    if (!enabled) return null;
    if (permissionStatus === "denied") {
      setError(
        "Location permission was denied. Please search and select an Australian suburb manually.",
      );
      return null;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setPermissionStatus("unsupported");
      setError(
        "Geolocation is not supported by your browser. Please select a suburb manually.",
      );
      return null;
    }

    setDetecting(true);
    setError(null);
    setUnsupportedCountry(null);

    try {
      const position = await new Promise<GeolocationPosition>(
        (resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 300000,
          });
        },
      );

      setPermissionStatus("granted");
      const res = await fetch(
        `${getApiUrl()}/api/v1/locations/resolve-coordinates`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.message || "Unable to resolve your location right now.",
        );
      }

      if (!data?.supported) {
        setUnsupportedCountry(data?.country || "Unknown");
        setError(
          data?.message ||
            "Location-based discovery is currently available in Australia. Please select an Australian suburb manually.",
        );
        return null;
      }

      if (!data?.location) {
        setError(
          data?.message ||
            "Could not match your exact suburb. Please choose one manually.",
        );
        return null;
      }

      const loc: SelectedLocation = data.location;
      const now = new Date().toISOString();
      setDetectedLocation(loc);
      setSelectedLocation(loc);
      setSource("BROWSER");
      setLastResolvedAt(now);
      persist(loc, loc, "BROWSER", now);
      return loc;
    } catch (err: any) {
      if (err?.code === 1) {
        setPermissionStatus("denied");
        setError(
          "Location permission was denied. Please search and select an Australian suburb manually.",
        );
      } else {
        setError(
          err?.message ||
            "Unable to detect your location. Please select a suburb manually.",
        );
      }
      return null;
    } finally {
      setDetecting(false);
    }
  }, [enabled, permissionStatus, persist]);

  const value = useMemo<LocationContextValue>(
    () => ({
      enabled,
      loadingConfig,
      selectedLocation,
      detectedLocation,
      source,
      permissionStatus,
      detecting,
      error,
      unsupportedCountry,
      lastResolvedAt,
      includeNearby,
      nearbyRadiusKm,
      nearbySuburbs,
      loadingNearby,
      setIncludeNearby,
      selectLocation,
      clearLocation,
      clearSessionLocation,
      useDetectedLocation,
      detectCurrentLocation,
      refreshConfig: loadConfig,
    }),
    [
      enabled,
      loadingConfig,
      selectedLocation,
      detectedLocation,
      source,
      permissionStatus,
      detecting,
      error,
      unsupportedCountry,
      lastResolvedAt,
      includeNearby,
      nearbyRadiusKm,
      nearbySuburbs,
      loadingNearby,
      selectLocation,
      clearLocation,
      clearSessionLocation,
      useDetectedLocation,
      detectCurrentLocation,
      loadConfig,
    ],
  );

  return (
    <LocationContext.Provider value={value}>{children}</LocationContext.Provider>
  );
}

export function useLocationContext() {
  return useContext(LocationContext);
}
