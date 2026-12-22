import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminFeaturesController } from '../admin/admin-features.controller';
import { FeatureFlagService } from '../admin/feature-flag.service';
import {
  LOCATION_BASED_PLATFORM_FLAG,
  LocationService,
} from './location.service';
import { BranchesService } from '../retail/branches/branches.service';

describe('Platform-Wide Location Discovery & Master Feature Flag', () => {
  const makeRedis = () => ({
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
  });

  const makeProvider = (override?: Partial<{ reverseGeocode: jest.Mock }>) => ({
    search: jest.fn().mockResolvedValue([]),
    reverseGeocode: override?.reverseGeocode ?? jest.fn().mockResolvedValue(null),
  });

  const makePrisma = (suburbs: any[] = [], firstSuburb: any = null) => ({
    suburb: {
      findMany: jest.fn().mockResolvedValue(suburbs),
      findFirst: jest.fn().mockResolvedValue(firstSuburb),
    },
    featureFlag: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  });

  it('exposes LOCATION_BASED_PLATFORM_ENABLED with default false in FeatureFlagService', async () => {
    const prisma = makePrisma();
    const ff = new FeatureFlagService(prisma as any);
    const all = await ff.getAllFeatures();
    const flag = all.find((f) => f.key === LOCATION_BASED_PLATFORM_FLAG);
    expect(flag).toBeDefined();
    expect(flag?.enabled).toBe(false);
  });

  it('keeps platform behavior unchanged when flag is OFF', async () => {
    const prisma = makePrisma();
    const ff = { isEnabled: jest.fn().mockResolvedValue(false) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      ff,
    );

    const cfg = await svc.getPlatformConfig();
    expect(cfg).toEqual({
      key: LOCATION_BASED_PLATFORM_FLAG,
      enabled: false,
      defaultCountry: 'AU',
      supportedCountries: ['AU'],
    });

    const search = await svc.searchAustralianSuburbs('Richmond', 12);
    expect(search).toEqual({ enabled: false, items: [] });
    expect(prisma.suburb.findMany).not.toHaveBeenCalled();

    const resolved = await svc.resolveBrowserCoordinates(-37.823, 144.998);
    expect(resolved.enabled).toBe(false);
    expect(resolved.supported).toBe(false);
    expect(resolved.location).toBeNull();
  });

  it('returns duplicate suburb names across states with clear State and Postcode labels when ON', async () => {
    const prisma = makePrisma([
      {
        id: 's-vic',
        name: 'Richmond',
        postcode: '3121',
        state: { code: 'VIC', name: 'Victoria' },
        city: { name: 'Melbourne', state: { code: 'VIC', name: 'Victoria' } },
      },
      {
        id: 's-nsw',
        name: 'Richmond',
        postcode: '2753',
        state: { code: 'NSW', name: 'New South Wales' },
        city: { name: 'Richmond', state: { code: 'NSW', name: 'New South Wales' } },
      },
      {
        id: 's-sa',
        name: 'Richmond',
        postcode: '5033',
        state: { code: 'SA', name: 'South Australia' },
        city: { name: 'Adelaide', state: { code: 'SA', name: 'South Australia' } },
      },
    ]);
    const ff = { isEnabled: jest.fn().mockResolvedValue(true) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      ff,
    );

    const res = await svc.searchAustralianSuburbs('Richmond', 10);
    expect(res.enabled).toBe(true);
    expect(res.items.map((i) => i.label)).toEqual([
      'Richmond, VIC — 3121',
      'Richmond, NSW — 2753',
      'Richmond, SA — 5033',
    ]);
  });

  it('normalizes 3-digit NT postcodes (e.g. 872 -> 0872) and searches both variants', async () => {
    const prisma = makePrisma([
      {
        id: 's-nt',
        name: 'Finke',
        postcode: '872',
        state: { code: 'NT', name: 'Northern Territory' },
        city: { name: 'Apatula', state: { code: 'NT', name: 'Northern Territory' } },
      },
    ]);
    const ff = { isEnabled: jest.fn().mockResolvedValue(true) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      ff,
    );

    const res = await svc.searchAustralianSuburbs('0872', 10);
    expect(res.items[0].postcode).toBe('0872');
    expect(res.items[0].label).toBe('Finke, NT — 0872');
    expect(prisma.suburb.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ postcode: { startsWith: '0872' } }, { postcode: { startsWith: '872' } }],
        }),
      }),
    );
  });

  it('handles non-Australian dev location (India) gracefully without picking a wrong AU suburb', async () => {
    const provider = makeProvider({
      reverseGeocode: jest.fn().mockResolvedValue({
        country: 'India',
        state: 'Delhi',
        city: 'New Delhi',
        suburb: 'Connaught Place',
        postcode: '110001',
      }),
    });
    const ff = { isEnabled: jest.fn().mockResolvedValue(true) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      provider as any,
      provider as any,
      makePrisma() as any,
      ff,
    );

    const res = await svc.resolveBrowserCoordinates(28.6139, 77.209);
    expect(res.enabled).toBe(true);
    expect(res.supported).toBe(false);
    expect(res.country).toBe('India');
    expect(res.location).toBeNull();
    expect(res.message).toContain('India');
  });

  it('resolves Australian coordinates to matching PostgreSQL Suburb record', async () => {
    const provider = makeProvider({
      reverseGeocode: jest.fn().mockResolvedValue({
        country: 'Australia',
        state: 'Victoria',
        city: 'Melbourne',
        suburb: 'Richmond',
        postcode: '3121',
      }),
    });
    const prisma = makePrisma([], {
      id: 's-vic',
      name: 'Richmond',
      postcode: '3121',
      state: { code: 'VIC', name: 'Victoria' },
      city: { name: 'Melbourne', state: { code: 'VIC', name: 'Victoria' } },
    });
    const ff = { isEnabled: jest.fn().mockResolvedValue(true) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      provider as any,
      provider as any,
      prisma as any,
      ff,
    );

    const res = await svc.resolveBrowserCoordinates(-37.823, 144.998);
    expect(res.enabled).toBe(true);
    expect(res.supported).toBe(true);
    expect(res.location?.label).toBe('Richmond, VIC — 3121');
  });

  it('returns empty nearby suburbs when master flag is OFF', async () => {
    const prisma = makePrisma();
    const ff = { isEnabled: jest.fn().mockResolvedValue(false) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      ff,
    );

    const res = await svc.getNearbySuburbs('s-vic', 10, 20);
    expect(res).toEqual({ enabled: false, origin: null, radiusKm: 10, nearby: [] });
  });

  it('computes nearby suburbs using Haversine distance, excludes out-of-radius suburbs, and sorts nearest first', async () => {
    const prisma = {
      suburb: {
        findUnique: jest.fn().mockResolvedValue({
          id: 's-richmond',
          name: 'Richmond',
          postcode: '3121',
          lat: -37.823,
          lng: 144.998,
          state: { code: 'VIC', name: 'Victoria' },
          city: { name: 'Melbourne', state: { code: 'VIC', name: 'Victoria' } },
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 's-far',
            name: 'Geelong',
            postcode: '3220',
            lat: -38.1499,
            lng: 144.3617,
            state: { code: 'VIC', name: 'Victoria' },
            city: { name: 'Geelong', state: { code: 'VIC', name: 'Victoria' } },
          },
          {
            id: 's-south-yarra',
            name: 'South Yarra',
            postcode: '3141',
            lat: -37.838,
            lng: 144.991,
            state: { code: 'VIC', name: 'Victoria' },
            city: { name: 'Melbourne', state: { code: 'VIC', name: 'Victoria' } },
          },
          {
            id: 's-burnley',
            name: 'Burnley',
            postcode: '3121',
            lat: -37.827,
            lng: 145.008,
            state: { code: 'VIC', name: 'Victoria' },
            city: { name: 'Melbourne', state: { code: 'VIC', name: 'Victoria' } },
          },
        ]),
      },
    };
    const ff = { isEnabled: jest.fn().mockResolvedValue(true) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      ff,
    );

    const res = await svc.getNearbySuburbs('s-richmond', 10, 20);
    expect(res.enabled).toBe(true);
    expect(res.origin?.suburb).toBe('Richmond');
    expect(res.nearby.map((n) => n.suburb)).toEqual(['Burnley', 'South Yarra']);
    expect(res.nearby.every((n) => n.distanceKm <= 10)).toBe(true);
    expect(res.nearby[0].distanceKm).toBeLessThan(res.nearby[1].distanceKm);
  });

  it('persists, reads (inactive when flag OFF without deleting), and clears authenticated user location preference', async () => {
    const richmond = {
      id: 's-richmond',
      name: 'Richmond',
      postcode: '3121',
      state: { code: 'VIC', name: 'Victoria' },
      city: { name: 'Melbourne', state: { code: 'VIC', name: 'Victoria' } },
    };
    const prisma = {
      suburb: { findUnique: jest.fn().mockResolvedValue(richmond) },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          preferredSuburbId: 's-richmond',
          preferredLocationSource: 'MANUAL',
          preferredSuburb: richmond,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const ff = { isEnabled: jest.fn().mockResolvedValue(false) } as any;
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      ff,
    );

    const saved = await svc.updateUserLocationPreference('user-1', 's-richmond', 'MANUAL');
    expect(saved.location.label).toBe('Richmond, VIC — 3121');
    expect(saved.source).toBe('MANUAL');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { preferredSuburbId: 's-richmond', preferredLocationSource: 'MANUAL' },
    });

    const readOff = await svc.getUserLocationPreference('user-1');
    expect(readOff.enabled).toBe(false);
    expect(readOff.location?.id).toBe('s-richmond');

    await svc.clearUserLocationPreference('user-1');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { preferredSuburbId: null, preferredLocationSource: null },
    });
  });

  it('rejects unknown suburbId and invalid source when saving user location preference', async () => {
    const prisma = {
      suburb: { findUnique: jest.fn().mockResolvedValue(null) },
      user: { update: jest.fn() },
    };
    const svc = new LocationService(
      makeRedis() as any,
      makeProvider() as any,
      makeProvider() as any,
      prisma as any,
      { isEnabled: jest.fn().mockResolvedValue(true) } as any,
    );

    await expect(
      svc.updateUserLocationPreference('user-1', 's-1', 'GPS' as any),
    ).rejects.toThrow('source must be BROWSER or MANUAL.');
    await expect(
      svc.updateUserLocationPreference('user-1', 'missing-suburb', 'MANUAL'),
    ).rejects.toThrow('Selected suburb was not found.');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  describe('RetailBranch suburb assignment authorization & validation', () => {
    it('allows org admin to assign a valid suburbId and clears marketplace cache', async () => {
      const redis = { delByPattern: jest.fn().mockResolvedValue(undefined) };
      const prisma = {
        retailBranch: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'br-1',
            organizationId: 'org-1',
            isActive: true,
          }),
          update: jest.fn().mockResolvedValue({
            id: 'br-1',
            organizationId: 'org-1',
            suburbId: 's-vic',
          }),
        },
        suburb: {
          findUnique: jest.fn().mockResolvedValue({ id: 's-vic' }),
        },
      };
      const branchesSvc = new BranchesService(prisma as any, redis as any);
      const updated = await branchesSvc.updateBranch('org-1', 'br-1', {
        name: 'Main Store',
        suburbId: 's-vic',
      });
      expect(updated.suburbId).toBe('s-vic');
      expect(redis.delByPattern).toHaveBeenCalledWith('retail:marketplace:stores:*');
    });

    it('rejects assigning a suburb to a branch owned by another organization', async () => {
      const prisma = {
        retailBranch: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'br-1',
            organizationId: 'org-other',
            isActive: true,
          }),
          update: jest.fn(),
        },
        suburb: { findUnique: jest.fn() },
      };
      const branchesSvc = new BranchesService(prisma as any, { delByPattern: jest.fn() } as any);
      await expect(
        branchesSvc.updateBranch('org-1', 'br-1', { suburbId: 's-vic' }),
      ).rejects.toThrow('You do not have access to this branch');
      expect(prisma.retailBranch.update).not.toHaveBeenCalled();
    });

    it('rejects unknown suburbId without modifying the branch', async () => {
      const prisma = {
        retailBranch: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'br-1',
            organizationId: 'org-1',
            isActive: true,
          }),
          update: jest.fn(),
        },
        suburb: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const branchesSvc = new BranchesService(prisma as any, { delByPattern: jest.fn() } as any);
      await expect(
        branchesSvc.updateBranch('org-1', 'br-1', { suburbId: 'bad-id' }),
      ).rejects.toThrow('Selected suburb not found');
      expect(prisma.retailBranch.update).not.toHaveBeenCalled();
    });
  });

  describe('AdminFeaturesController RBAC & AuditLog for LOCATION_BASED_PLATFORM_ENABLED', () => {
    const guard = new RolesGuard(new Reflector());
    const makeCtx = (user: { role: UserRole; orgRole?: string }) =>
      ({
        getHandler: () => AdminFeaturesController.prototype.updateFeatureState,
        getClass: () => AdminFeaturesController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as any;

    it('allows SUPER_ADMIN and platform ADMIN to manage LOCATION_BASED_PLATFORM_ENABLED', () => {
      expect(guard.canActivate(makeCtx({ role: UserRole.SUPER_ADMIN }))).toBe(true);
      expect(guard.canActivate(makeCtx({ role: UserRole.ADMIN }))).toBe(true);
    });

    it('denies ORG_STAFF (even OrgStaff.role ADMIN) and STUDENT', () => {
      expect(
        guard.canActivate(makeCtx({ role: UserRole.ORG_STAFF, orgRole: 'ADMIN' })),
      ).toBe(false);
      expect(guard.canActivate(makeCtx({ role: UserRole.STUDENT }))).toBe(false);
    });

    it('persists toggle in FeatureFlag and records AuditLog with actor, previousValue, and newValue', async () => {
      const prisma = {
        featureFlag: {
          findUnique: jest.fn().mockResolvedValue({
            key: LOCATION_BASED_PLATFORM_FLAG,
            enabled: false,
          }),
          upsert: jest.fn().mockResolvedValue({
            key: LOCATION_BASED_PLATFORM_FLAG,
            enabled: true,
          }),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      const ff = new FeatureFlagService(prisma as any);
      const res = await ff.setFeatureState(
        LOCATION_BASED_PLATFORM_FLAG,
        true,
        'super-admin-1',
      );

      expect(res).toEqual({ key: LOCATION_BASED_PLATFORM_FLAG, enabled: true });
      expect(prisma.featureFlag.upsert).toHaveBeenCalledWith({
        where: { key: LOCATION_BASED_PLATFORM_FLAG },
        create: { key: LOCATION_BASED_PLATFORM_FLAG, enabled: true, updatedBy: 'super-admin-1' },
        update: { enabled: true, updatedBy: 'super-admin-1' },
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actorId: 'super-admin-1',
            action: 'feature.update',
            resourceType: 'FeatureFlag',
            resourceId: LOCATION_BASED_PLATFORM_FLAG,
            changes: expect.objectContaining({
              previousValue: false,
              newValue: true,
            }),
          }),
        }),
      );
    });
  });
});
