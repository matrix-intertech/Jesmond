import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { FeatureFlagService } from '../admin/feature-flag.service';
import {
  LocationProvider,
  LocationSearchOptions,
  LocationResult,
} from './providers/location-provider.interface';
import { PhotonProvider } from './providers/photon.provider';
import { NominatimProvider } from './providers/nominatim.provider';

import { PrismaService } from '../prisma/prisma.service';

export interface StructuredSuburbOption {
  id: string;
  suburb: string;
  stateCode: string;
  stateName: string;
  cityName: string;
  postcode: string;
  country: string;
  label: string;
}

export interface NearbySuburbOption extends StructuredSuburbOption {
  distanceKm: number;
}

export const LOCATION_BASED_PLATFORM_FLAG = 'LOCATION_BASED_PLATFORM_ENABLED';

@Injectable()
export class LocationService {
  private readonly logger = new Logger(LocationService.name);
  private provider: LocationProvider;

  constructor(
    private readonly redisService: RedisService,
    private readonly photonProvider: PhotonProvider,
    private readonly nominatimProvider: NominatimProvider,
    private readonly prisma: PrismaService,
    @Optional() private readonly featureFlagService?: FeatureFlagService,
  ) {
    const providerType = process.env.LOCATION_PROVIDER || 'nominatim';

    if (providerType === 'photon') {
      this.provider = this.photonProvider;
    } else {
      this.provider = this.nominatimProvider;
    }
  }

  async search(query: string, limit: number = 5): Promise<LocationResult[]> {
    if (!query || query.length < 3) {
      return [];
    }

    const q = query.trim();
    const cacheKey = `location:search:au:${q.toLowerCase()}:${limit}`;

    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached) {
        return JSON.parse(cached as string);
      }
    } catch (error) {
      this.logger.warn(
        `Redis cache error during location search: ${error.message}`,
      );
    }

    let localMatches: any[] = [];
    const isPostcode = /^\d+$/.test(q);

    try {
      if (isPostcode) {
        localMatches = await this.prisma.suburb.findMany({
          where: { postcode: { startsWith: q } },
          include: { city: { include: { state: true } } },
          take: limit,
        });
      } else {
        const suburbs = await this.prisma.suburb.findMany({
          where: {
            OR: [
              { name: { startsWith: q, mode: 'insensitive' } },
              { postcode: { startsWith: q } },
              { city: { name: { startsWith: q, mode: 'insensitive' } } },
            ],
          },
          include: { city: { include: { state: true } } },
          take: limit * 2, // Take extra for JS ranking
        });

        const lowerQ = q.toLowerCase();
        const exactMatch = [];
        const prefixMatch = [];
        const otherMatch = [];

        for (const s of suburbs) {
          const sName = s.name.toLowerCase();
          if (sName === lowerQ) exactMatch.push(s);
          else if (sName.startsWith(lowerQ)) prefixMatch.push(s);
          else otherMatch.push(s);
        }

        localMatches = [...exactMatch, ...prefixMatch, ...otherMatch].slice(
          0,
          limit,
        );
      }
    } catch (dbError) {
      this.logger.warn(
        `Database query failed during location search: ${dbError.message}`,
      );
    }

    const results: LocationResult[] = localMatches.map((s) => {
      const stateName = s.city?.state?.name || '';
      const stateCode = s.city?.state?.code || '';
      const cityName = s.city?.name || '';

      const labelParts = [];
      if (s.name && s.name !== cityName) labelParts.push(s.name);
      if (cityName) labelParts.push(cityName);
      if (stateCode) labelParts.push(stateCode);

      return {
        id: s.id,
        label: labelParts.join(', '),
        latitude: s.lat || 0,
        longitude: s.lng || 0,
        country: 'Australia',
        state: stateName,
        city: cityName,
        suburb: s.name,
        postcode: s.postcode,
        type: 'suburb',
        source: 'local-db',
      };
    });

    if (results.length < limit) {
      try {
        let externalResults = await this.provider.search({ query: q, limit });
        if (
          (!externalResults || externalResults.length === 0) &&
          this.provider !== this.photonProvider
        ) {
          externalResults = await this.photonProvider.search({ query: q, limit });
        }

        const existingIds = new Set(results.map((r) => r.id));
        const existingNames = new Set(
          results.map((r) => `${r.suburb?.toLowerCase()}-${r.postcode}`),
        );

        for (const p of externalResults || []) {
          const dupKey = `${p.suburb?.toLowerCase()}-${p.postcode}`;
          if (
            !existingIds.has(p.id) &&
            !existingNames.has(dupKey) &&
            results.length < limit
          ) {
            results.push(p);
            existingIds.add(p.id);
            existingNames.add(dupKey);
          }
        }
      } catch (externalError) {
        this.logger.warn(`External location provider error: ${externalError.message}`);
      }
    }

    try {
      if (results && results.length > 0) {
        // Cache for 24 hours since geocoding results rarely change rapidly
        await this.redisService.set(cacheKey, JSON.stringify(results), 86400);
      }
    } catch (error) {
      this.logger.warn(
        `Redis cache set error during location search: ${error.message}`,
      );
    }

    return results;
  }

  async reverseGeocode(
    lat: number,
    lng: number,
  ): Promise<LocationResult | null> {
    const cacheKey = `location:reverse:${lat.toFixed(4)}:${lng.toFixed(4)}`;

    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached) {
        return JSON.parse(cached as string);
      }
    } catch (error) {
      this.logger.warn(
        `Redis cache error during reverse geocoding: ${error.message}`,
      );
    }

    let result = await this.provider.reverseGeocode(lat, lng);
    if (!result && this.provider !== this.photonProvider) {
      result = await this.photonProvider.reverseGeocode(lat, lng);
    }

    try {
      if (result) {
        await this.redisService.set(cacheKey, JSON.stringify(result), 86400);
      }
    } catch (error) {
      this.logger.warn(
        `Redis cache set error during reverse geocoding: ${error.message}`,
      );
    }

    return result;
  }

  async matchLocation(suburbName: string, cityName?: string) {
    if (!suburbName) return null;

    let match = await this.prisma.suburb.findFirst({
      where: {
        name: { equals: suburbName, mode: 'insensitive' },
        ...(cityName
          ? { city: { name: { equals: cityName, mode: 'insensitive' } } }
          : {}),
      },
      include: {
        city: {
          include: {
            state: true,
          },
        },
      },
    });

    // Fallback if city doesn't match perfectly, but suburb does
    if (!match && cityName) {
      match = await this.prisma.suburb.findFirst({
        where: { name: { equals: suburbName, mode: 'insensitive' } },
        include: { city: { include: { state: true } } },
      });
    }

    if (match && match.city && match.city.state) {
      return {
        suburbId: match.id,
        cityId: match.city.id,
        stateId: match.city.state.id,
        suburb: match.name,
        city: match.city.name,
        state: match.city.state.name,
        postcode: match.postcode,
      };
    }
    return null;
  }

  private normalizeAuPostcode(postcode: string | null | undefined): string {
    if (!postcode) return '';
    const digits = postcode.trim();
    return /^\d{3}$/.test(digits) ? digits.padStart(4, '0') : digits;
  }

  private formatSuburbOption(s: any): StructuredSuburbOption {
    const stateCode = s.state?.code || s.city?.state?.code || '';
    const stateName = s.state?.name || s.city?.state?.name || '';
    const cityName = s.city?.name || '';
    const postcode = this.normalizeAuPostcode(s.postcode);
    const labelBase = stateCode ? `${s.name}, ${stateCode}` : s.name;
    return {
      id: s.id,
      suburb: s.name,
      stateCode,
      stateName,
      cityName,
      postcode,
      country: 'Australia',
      label: postcode ? `${labelBase} — ${postcode}` : labelBase,
    };
  }

  async isLocationPlatformEnabled(): Promise<boolean> {
    if (!this.featureFlagService) return false;
    return this.featureFlagService.isEnabled(LOCATION_BASED_PLATFORM_FLAG);
  }

  async getPlatformConfig() {
    const enabled = await this.isLocationPlatformEnabled();
    return {
      key: LOCATION_BASED_PLATFORM_FLAG,
      enabled,
      defaultCountry: 'AU',
      supportedCountries: ['AU'],
    };
  }

  async searchAustralianSuburbs(
    query: string,
    limit: number = 12,
  ): Promise<{ enabled: boolean; items: StructuredSuburbOption[] }> {
    const enabled = await this.isLocationPlatformEnabled();
    if (!enabled) {
      return { enabled: false, items: [] };
    }

    const q = (query || '').trim();
    if (q.length < 2) {
      return { enabled: true, items: [] };
    }

    const safeLimit = Math.min(Math.max(limit || 12, 1), 30);
    const cacheKey = `location:au-suburbs:${q.toLowerCase()}:${safeLimit}`;
    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) {
        return { enabled: true, items: JSON.parse(cached) };
      }
    } catch {}

    const isPostcode = /^\d+$/.test(q);
    const strippedZero = q.replace(/^0+/, '');
    const postcodeVariants =
      isPostcode && strippedZero && strippedZero !== q
        ? [q, strippedZero]
        : [q];

    const where: any = isPostcode
      ? {
          OR: postcodeVariants.map((v) => ({
            postcode: { startsWith: v },
          })),
        }
      : {
          OR: [
            { name: { startsWith: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
            { postcode: { startsWith: q } },
          ],
        };

    const rows = await this.prisma.suburb.findMany({
      where: {
        ...where,
        state: { country: { isoCode: 'AU' } },
      },
      include: {
        state: { select: { id: true, code: true, name: true } },
        city: {
          select: {
            id: true,
            name: true,
            state: { select: { id: true, code: true, name: true } },
          },
        },
      },
      take: safeLimit * 3,
      orderBy: [{ name: 'asc' }, { postcode: 'asc' }],
    });

    const lowerQ = q.toLowerCase();
    const ranked = rows.sort((a, b) => {
      const aExact = a.name.toLowerCase() === lowerQ ? 0 : 1;
      const bExact = b.name.toLowerCase() === lowerQ ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aStarts = a.name.toLowerCase().startsWith(lowerQ) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(lowerQ) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.name.localeCompare(b.name);
    });

    const items = ranked
      .slice(0, safeLimit)
      .map((row) => this.formatSuburbOption(row));

    try {
      if (items.length > 0) {
        await this.redisService.set(cacheKey, JSON.stringify(items), 86400);
      }
    } catch {}

    return { enabled: true, items };
  }

  async resolveBrowserCoordinates(lat: number, lng: number): Promise<{
    enabled: boolean;
    supported: boolean;
    country: string | null;
    location: StructuredSuburbOption | null;
    message?: string;
  }> {
    const enabled = await this.isLocationPlatformEnabled();
    if (!enabled) {
      return {
        enabled: false,
        supported: false,
        country: null,
        location: null,
        message: 'Location-based discovery is currently disabled.',
      };
    }

    const geocoded = await this.reverseGeocode(lat, lng);
    if (!geocoded) {
      return {
        enabled: true,
        supported: false,
        country: null,
        location: null,
        message:
          'Unable to resolve your location. Please search and select an Australian suburb manually.',
      };
    }

    const resolvedCountry = (geocoded.country || '').trim();
    const isAustralia =
      resolvedCountry.toLowerCase() === 'australia' ||
      resolvedCountry.toUpperCase() === 'AU';

    if (!isAustralia) {
      return {
        enabled: true,
        supported: false,
        country: resolvedCountry || null,
        location: null,
        message: `Location-based discovery is currently available in Australia (detected: ${resolvedCountry || 'unknown'}). Please select an Australian suburb manually.`,
      };
    }

    const targetSuburb = (geocoded.suburb || geocoded.city || '').trim();
    const targetPostcode = (geocoded.postcode || '').trim();
    const strippedPostcode = targetPostcode.replace(/^0+/, '');

    let dbMatch: any = null;
    if (targetSuburb) {
      dbMatch = await this.prisma.suburb.findFirst({
        where: {
          name: { equals: targetSuburb, mode: 'insensitive' },
          state: { country: { isoCode: 'AU' } },
          ...(targetPostcode
            ? {
                OR: [
                  { postcode: targetPostcode },
                  ...(strippedPostcode ? [{ postcode: strippedPostcode }] : []),
                ],
              }
            : {}),
        },
        include: {
          state: { select: { id: true, code: true, name: true } },
          city: {
            select: {
              id: true,
              name: true,
              state: { select: { id: true, code: true, name: true } },
            },
          },
        },
      });
    }

    if (!dbMatch && targetPostcode) {
      dbMatch = await this.prisma.suburb.findFirst({
        where: {
          state: { country: { isoCode: 'AU' } },
          OR: [
            { postcode: targetPostcode },
            ...(strippedPostcode ? [{ postcode: strippedPostcode }] : []),
          ],
        },
        include: {
          state: { select: { id: true, code: true, name: true } },
          city: {
            select: {
              id: true,
              name: true,
              state: { select: { id: true, code: true, name: true } },
            },
          },
        },
      });
    }

    if (!dbMatch) {
      return {
        enabled: true,
        supported: true,
        country: 'Australia',
        location: null,
        message:
          'We detected Australia, but could not match your exact suburb. Please choose your suburb manually.',
      };
    }

    return {
      enabled: true,
      supported: true,
      country: 'Australia',
      location: this.formatSuburbOption(dbMatch),
    };
  }

  private haversineKm(
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number,
  ): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 10) / 10;
  }

  /**
   * Returns nearby Australian suburbs within `radiusKm` (default 10 km, clamped 1..50 km)
   * using Haversine coordinate distance — never arbitrary shared postcodes.
   */
  async getNearbySuburbs(
    suburbId: string,
    radiusKm: number = 10,
    limit: number = 25,
  ): Promise<{
    enabled: boolean;
    origin: StructuredSuburbOption | null;
    radiusKm: number;
    nearby: NearbySuburbOption[];
  }> {
    const safeRadius = Math.min(Math.max(Number(radiusKm) || 10, 1), 50);
    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 50);
    const enabled = await this.isLocationPlatformEnabled();
    if (!enabled) {
      return { enabled: false, origin: null, radiusKm: safeRadius, nearby: [] };
    }

    const cacheKey = `location:au-nearby:${suburbId}:${safeRadius}:${safeLimit}`;
    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) {
        return { enabled: true, ...JSON.parse(cached) };
      }
    } catch {}

    const origin = await this.prisma.suburb.findUnique({
      where: { id: suburbId },
      include: {
        state: { select: { id: true, code: true, name: true } },
        city: {
          select: {
            id: true,
            name: true,
            state: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });

    if (!origin || origin.lat === null || origin.lng === null) {
      return {
        enabled: true,
        origin: origin ? this.formatSuburbOption(origin) : null,
        radiusKm: safeRadius,
        nearby: [],
      };
    }

    const latDelta = safeRadius / 111.0;
    const lngDelta =
      safeRadius / (111.0 * Math.max(Math.cos((origin.lat * Math.PI) / 180), 0.2));

    const candidates = await this.prisma.suburb.findMany({
      where: {
        id: { not: origin.id },
        state: { country: { isoCode: 'AU' } },
        lat: { gte: origin.lat - latDelta, lte: origin.lat + latDelta },
        lng: { gte: origin.lng - lngDelta, lte: origin.lng + lngDelta },
      },
      include: {
        state: { select: { id: true, code: true, name: true } },
        city: {
          select: {
            id: true,
            name: true,
            state: { select: { id: true, code: true, name: true } },
          },
        },
      },
      take: 250,
    });

    const nearby: NearbySuburbOption[] = candidates
      .filter((c) => c.lat !== null && c.lng !== null)
      .map((c) => ({
        ...this.formatSuburbOption(c),
        distanceKm: this.haversineKm(origin.lat!, origin.lng!, c.lat!, c.lng!),
      }))
      .filter((c) => c.distanceKm <= safeRadius)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, safeLimit);

    const payload = {
      origin: this.formatSuburbOption(origin),
      radiusKm: safeRadius,
      nearby,
    };

    try {
      await this.redisService.set(cacheKey, JSON.stringify(payload), 86400);
    } catch {}

    return { enabled: true, ...payload };
  }

  async getUserLocationPreference(userId: string): Promise<{
    enabled: boolean;
    location: StructuredSuburbOption | null;
    source: 'BROWSER' | 'MANUAL' | null;
  }> {
    const enabled = await this.isLocationPlatformEnabled();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        preferredSuburbId: true,
        preferredLocationSource: true,
        preferredSuburb: {
          include: {
            state: { select: { id: true, code: true, name: true } },
            city: {
              select: {
                id: true,
                name: true,
                state: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
    });
    if (!user || !user.preferredSuburb) {
      return { enabled, location: null, source: null };
    }
    const source =
      user.preferredLocationSource === 'BROWSER' ||
      user.preferredLocationSource === 'MANUAL'
        ? user.preferredLocationSource
        : 'MANUAL';
    return {
      enabled,
      location: this.formatSuburbOption(user.preferredSuburb),
      source,
    };
  }

  async updateUserLocationPreference(
    userId: string,
    suburbId: string,
    source: 'BROWSER' | 'MANUAL',
  ): Promise<{
    location: StructuredSuburbOption;
    source: 'BROWSER' | 'MANUAL';
  }> {
    if (source !== 'BROWSER' && source !== 'MANUAL') {
      throw new BadRequestException('source must be BROWSER or MANUAL.');
    }
    const suburb = await this.prisma.suburb.findUnique({
      where: { id: suburbId },
      include: {
        state: { select: { id: true, code: true, name: true } },
        city: {
          select: {
            id: true,
            name: true,
            state: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });
    if (!suburb) {
      throw new NotFoundException('Selected suburb was not found.');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        preferredSuburbId: suburb.id,
        preferredLocationSource: source,
      },
    });

    return {
      location: this.formatSuburbOption(suburb),
      source,
    };
  }

  async clearUserLocationPreference(userId: string): Promise<{ cleared: true }> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        preferredSuburbId: null,
        preferredLocationSource: null,
      },
    });
    return { cleared: true };
  }
}
