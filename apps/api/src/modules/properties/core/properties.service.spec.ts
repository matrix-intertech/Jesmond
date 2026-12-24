import { Test, TestingModule } from '@nestjs/testing';
import {
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { PropertiesService } from './properties.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from './storage.service';
import { PropertyWhatsAppService } from './property-whatsapp.service';
import { PropertyEmailService } from './property-email.service';
import { UpdatePropertyDto } from '../dtos/property.dto';

interface MockPrisma {
  property: {
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  suburb: {
    findUnique: jest.Mock;
  };
  orgStaff: {
    findUnique: jest.Mock;
  };
  roomType: {
    findFirst: jest.Mock;
    update: jest.Mock;
  };
  pricingHistory: {
    findFirst: jest.Mock;
    create: jest.Mock;
  };
}

describe('PropertiesService.updateProperty', () => {
  let service: PropertiesService;
  let prisma: MockPrisma;

  const orgId = '11111111-1111-4111-8111-111111111111';
  const propId = '22222222-2222-4222-8222-222222222222';
  const existingSuburbId = '33333333-3333-4333-8333-333333333333';
  const newSuburbId = '44444444-4444-4444-8444-444444444444';
  const adminUser = {
    id: 'user-1',
    organizationId: orgId,
    orgRole: 'ADMIN',
  };

  const makeExistingProperty = (overrides: Record<string, unknown> = {}) => ({
    id: propId,
    organizationId: orgId,
    name: 'Jesmond House',
    address: '10 Main Rd',
    suburbId: existingSuburbId,
    postcode: '2299',
    lat: -32.9,
    lng: 151.69,
    description: 'Student accommodation',
    status: 'DRAFT',
    minimumStay: 4,
    maximumStay: 52,
    configuration: {
      bedrooms: 2,
      bathrooms: 1,
      parkingSpaces: 1,
      ensuite: true,
    },
    suburb: {
      id: existingSuburbId,
      name: 'Jesmond',
      cityId: 'city-1',
      postcode: '2299',
      city: { id: 'city-1', name: 'Newcastle', stateId: 'state-1' },
    },
    media: [],
    buildings: [],
    roomTypes: [],
    amenities: [],
    residents: [],
    houseRule: null,
    ...overrides,
  });

  beforeEach(async () => {
    prisma = {
      property: {
        findUnique: jest.fn(),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({
              ...makeExistingProperty(),
              ...data,
            }),
          ),
      },
      suburb: {
        findUnique: jest.fn(),
      },
      orgStaff: {
        findUnique: jest.fn(),
      },
      roomType: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      pricingHistory: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: {} },
        { provide: PropertyWhatsAppService, useValue: {} },
        { provide: PropertyEmailService, useValue: {} },
      ],
    }).compile();

    service = module.get<PropertiesService>(PropertiesService);
  });

  it('updates property with a valid new suburbId', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());
    prisma.suburb.findUnique.mockResolvedValue({
      id: newSuburbId,
      name: 'Callaghan',
    });

    const result = (await service.updateProperty(propId, adminUser, {
      name: 'Updated Name',
      suburbId: newSuburbId,
    })) as { suburbId?: string };

    expect(prisma.suburb.findUnique).toHaveBeenCalledWith({
      where: { id: newSuburbId },
    });
    const updateCalls = prisma.property.update.mock.calls as Array<
      [{ where: { id: string }; data: Record<string, unknown> }]
    >;
    expect(updateCalls[0][0].where).toEqual({ id: propId });
    expect(updateCalls[0][0].data).toMatchObject({
      name: 'Updated Name',
      suburbId: newSuburbId,
    });
    expect(result.suburbId).toBe(newSuburbId);
  });

  it('skips suburb query when suburbId matches the existing suburbId', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());

    await service.updateProperty(propId, adminUser, {
      suburbId: existingSuburbId,
    });

    expect(prisma.suburb.findUnique).not.toHaveBeenCalled();
    const updateCalls = prisma.property.update.mock.calls as Array<
      [{ where: { id: string }; data: Record<string, unknown> }]
    >;
    expect(updateCalls[0][0].where).toEqual({ id: propId });
    expect(updateCalls[0][0].data).toMatchObject({
      suburbId: existingSuburbId,
    });
  });

  it('throws NotFoundException when suburbId does not exist', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());
    prisma.suburb.findUnique.mockResolvedValue(null);

    await expect(
      service.updateProperty(propId, adminUser, {
        suburbId: newSuburbId,
      }),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.property.update).not.toHaveBeenCalled();
  });

  it('preserves existing suburb when suburbId is omitted', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());

    await service.updateProperty(propId, adminUser, {
      name: 'Renamed Property',
    });

    expect(prisma.suburb.findUnique).not.toHaveBeenCalled();
    const updateCalls = prisma.property.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls[0][0].data).not.toHaveProperty('suburbId');
  });

  it('updates configuration fields and preserves unrelated existing keys', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());

    await service.updateProperty(propId, adminUser, {
      configuration: {
        bedrooms: 4,
        bathrooms: 2,
        parkingSpaces: 2,
      },
    });

    const updateCalls = prisma.property.update.mock.calls as Array<
      [{ where: { id: string }; data: Record<string, unknown> }]
    >;
    expect(updateCalls[0][0].where).toEqual({ id: propId });
    expect(updateCalls[0][0].data).toMatchObject({
      configuration: {
        bedrooms: 4,
        bathrooms: 2,
        parkingSpaces: 2,
        ensuite: true,
      },
    });
  });

  it('preserves existing configuration when configuration is omitted', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());

    await service.updateProperty(propId, adminUser, {
      name: 'No Config Change',
    });

    const updateCalls = prisma.property.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls[0][0].data).not.toHaveProperty('configuration');
  });

  it('enforces organization ownership checks', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeExistingProperty({ organizationId: 'other-org-id' }),
    );

    await expect(
      service.updateProperty(propId, adminUser, { name: 'Hijack' }),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.property.update).not.toHaveBeenCalled();
  });

  it('updates roomType pricePerWeek and records pricingHistory when price changes', async () => {
    prisma.property.findUnique.mockResolvedValue(makeExistingProperty());
    prisma.roomType.findFirst.mockResolvedValue({
      id: 'room-1',
      pricePerWeek: 35000,
    });
    prisma.pricingHistory.findFirst.mockResolvedValue({
      id: 'hist-1',
      pricePerWeek: 35000,
    });

    await service.updateProperty(propId, adminUser, {
      pricePerWeek: 45000,
    });

    expect(prisma.roomType.update).toHaveBeenCalledWith({
      where: { id: 'room-1' },
      data: { pricePerWeek: 45000 },
    });
    expect(prisma.pricingHistory.create).toHaveBeenCalledWith({
      data: {
        roomTypeId: 'room-1',
        pricePerWeek: 45000,
        effectiveFrom: expect.any(Date) as unknown,
      },
    });
  });
});

describe('UpdatePropertyDto ValidationPipe', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  it('accepts valid suburbId and nested configuration', async () => {
    const payload = {
      name: 'Jesmond House',
      suburbId: '44444444-4444-4444-8444-444444444444',
      configuration: {
        bedrooms: 3,
        bathrooms: 2,
        parkingSpaces: 1,
      },
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: UpdatePropertyDto,
    })) as UpdatePropertyDto;

    expect(result.suburbId).toBe(payload.suburbId);
    expect(result.configuration).toEqual(payload.configuration);
  });

  it('rejects top-level bedrooms, bathrooms, and parkingSpaces', async () => {
    const payload = {
      name: 'Jesmond House',
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 1,
    };

    await expect(
      pipe.transform(payload, {
        type: 'body',
        metatype: UpdatePropertyDto,
      }),
    ).rejects.toThrow();
  });
});

describe('PropertiesService.getPublicProperty media', () => {
  let service: PropertiesService;
  let prisma: { property: { findUnique: jest.Mock } };

  beforeEach(async () => {
    prisma = {
      property: {
        findUnique: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: {} },
        { provide: PropertyWhatsAppService, useValue: {} },
        { provide: PropertyEmailService, useValue: {} },
      ],
    }).compile();

    service = module.get<PropertiesService>(PropertiesService);
  });

  it('returns all uploaded images ordered by displayOrder for the property', async () => {
    const propId = '1f7a28fd-3fc6-4fbc-a158-735b6c0f0674';
    const mediaList = [1, 2, 3, 4, 5].map((order) => ({
      id: `media-${order}`,
      propertyId: propId,
      url: `https://pub-test.r2.dev/properties/${propId}/${order}.png`,
      type: 'IMAGE',
      displayOrder: order,
    }));

    prisma.property.findUnique.mockResolvedValue({
      id: propId,
      name: 'Jesmond House',
      address: '10 Main Rd',
      status: 'PUBLISHED',
      showContactDetails: false,
      organization: {
        id: 'org-1',
        name: 'Jesmond Org',
        abn: '12345678901',
        settings: {},
        isPubliclyVisible: true,
        deletedAt: null,
      },
      suburb: {
        name: 'Jesmond',
        city: { name: 'Newcastle' },
        state: { name: 'NSW', code: 'NSW' },
      },
      media: mediaList,
      amenities: [
        {
          amenityId: 'a1',
          amenity: {
            id: 'a1',
            name: 'High-speed WiFi',
            category: 'General',
            icon: null,
          },
        },
        {
          amenityId: 'a2',
          amenity: {
            id: 'a2',
            name: 'Gym',
            category: 'Wellness',
            icon: null,
          },
        },
      ],
      roomTypes: [],
      residents: [],
      houseRule: null,
    });

    const result = (await service.getPublicProperty(propId)) as {
      media: Array<{ id: string; propertyId: string; displayOrder: number }>;
      amenities: Array<{ id: string; name: string; category: string }>;
    };

    const findCalls = prisma.property.findUnique.mock.calls as Array<
      [
        {
          where: Record<string, unknown>;
          include: { media: unknown; amenities: unknown };
        },
      ]
    >;
    expect(findCalls[0][0].where).toEqual({ id: propId, status: 'PUBLISHED' });
    expect(findCalls[0][0].include.media).toEqual({
      orderBy: { displayOrder: 'asc' },
    });
    expect(findCalls[0][0].include.amenities).toEqual({
      select: {
        amenityId: true,
        amenity: {
          select: { id: true, name: true, category: true, icon: true },
        },
      },
      orderBy: { amenity: { name: 'asc' } },
    });
    expect(result.media).toHaveLength(5);
    expect(result.media.map((m) => m.displayOrder)).toEqual([1, 2, 3, 4, 5]);
    expect(result.media.every((m) => m.propertyId === propId)).toBe(true);
    expect(result.amenities).toEqual([
      { id: 'a1', name: 'High-speed WiFi', category: 'General', icon: null },
      { id: 'a2', name: 'Gym', category: 'Wellness', icon: null },
    ]);
  });

  it('returns an empty media array when a property has no uploaded images', async () => {
    const propId = '22222222-2222-4222-8222-222222222222';
    prisma.property.findUnique.mockResolvedValue({
      id: propId,
      name: 'Empty Gallery House',
      address: '20 Main Rd',
      status: 'PUBLISHED',
      showContactDetails: false,
      organization: {
        id: 'org-1',
        name: 'Jesmond Org',
        abn: '12345678901',
        settings: {},
        isPubliclyVisible: true,
        deletedAt: null,
      },
      suburb: {
        name: 'Jesmond',
        city: { name: 'Newcastle' },
        state: { name: 'NSW', code: 'NSW' },
      },
      media: [],
      amenities: [],
      roomTypes: [],
      residents: [],
      houseRule: null,
    });

    const result = (await service.getPublicProperty(propId)) as {
      media: unknown[];
      amenities: unknown[];
    };
    expect(result.media).toEqual([]);
    expect(result.amenities).toEqual([]);
  });

  it('throws NotFoundException when public property is UNLISTED (status filter excludes it)', async () => {
    const propId = '33333333-3333-4333-8333-333333333333';
    prisma.property.findUnique.mockResolvedValue(null);

    await expect(service.getPublicProperty(propId)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('PropertiesService publish & unpublish lifecycle', () => {
  let service: PropertiesService;
  let prisma: {
    property: { findUnique: jest.Mock; findMany: jest.Mock; update: jest.Mock };
    roomType: { count: jest.Mock };
    propertyVersion: { count: jest.Mock; create: jest.Mock };
    platformSettings: { findUnique: jest.Mock };
    orgStaff: { findUnique: jest.Mock };
    propertyManager: { findFirst: jest.Mock };
  };

  const orgId = '11111111-1111-4111-8111-111111111111';
  const propId = '22222222-2222-4222-8222-222222222222';
  const adminUser = {
    id: 'user-1',
    organizationId: orgId,
    orgRole: 'ADMIN',
  };

  const makeProperty = (overrides: Record<string, unknown> = {}) => ({
    id: propId,
    organizationId: orgId,
    name: 'Jesmond House',
    address: '10 Main Rd',
    status: 'PUBLISHED',
    verificationStatus: 'VERIFIED',
    listingMode: 'INDIVIDUAL',
    listingType: 'NORMAL',
    propertyType: 'HOUSE',
    offeringType: 'ENTIRE_PLACE',
    furnishingType: 'FURNISHED',
    availableFrom: new Date('2026-12-01'),
    minimumStay: 4,
    media: [{ id: 'm1', url: 'https://pub-test.r2.dev/1.png' }],
    buildings: [],
    roomTypes: [],
    amenities: [],
    residents: [],
    houseRule: null,
    suburb: { id: 'sub-1', name: 'Jesmond', cityId: 'c1', postcode: '2299' },
    ...overrides,
  });

  beforeEach(async () => {
    prisma = {
      property: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({ ...makeProperty(), ...data }),
          ),
      },
      roomType: { count: jest.fn().mockResolvedValue(1) },
      propertyVersion: {
        count: jest.fn().mockResolvedValue(1),
        create: jest.fn().mockResolvedValue({}),
      },
      platformSettings: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ propertyAutoApproval: false }),
      },
      orgStaff: { findUnique: jest.fn() },
      propertyManager: { findFirst: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: {} },
        { provide: PropertyWhatsAppService, useValue: {} },
        { provide: PropertyEmailService, useValue: {} },
      ],
    }).compile();

    service = module.get<PropertiesService>(PropertiesService);
  });

  it('unpublishes a PUBLISHED property to UNLISTED and records version history', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ status: 'PUBLISHED' }),
    );

    const updated = (await service.unpublishProperty(
      propId,
      adminUser,
      adminUser.id,
    )) as { status: string };

    expect(updated.status).toBe('UNLISTED');
    expect(prisma.property.update).toHaveBeenCalledWith({
      where: { id: propId },
      data: { status: 'UNLISTED' },
    });
    expect(prisma.propertyVersion.create).toHaveBeenCalled();
  });

  it('republishes a verified UNLISTED property to PUBLISHED', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ status: 'UNLISTED', verificationStatus: 'VERIFIED' }),
    );

    const updated = (await service.publishProperty(
      propId,
      adminUser,
      adminUser.id,
    )) as { status: string };

    expect(updated.status).toBe('PUBLISHED');
    expect(prisma.property.update).toHaveBeenCalledWith({
      where: { id: propId },
      data: { status: 'PUBLISHED', verificationStatus: 'VERIFIED' },
    });
  });

  it('routes unverified UNLISTED property to PENDING_APPROVAL when autoApproval is false', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ status: 'UNLISTED', verificationStatus: 'PENDING' }),
    );

    const updated = (await service.publishProperty(
      propId,
      adminUser,
      adminUser.id,
    )) as { status: string };

    expect(updated.status).toBe('PENDING_APPROVAL');
  });

  it('rejects publishing a DRAFT property directly via publishProperty', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ status: 'DRAFT' }),
    );

    await expect(
      service.publishProperty(propId, adminUser, adminUser.id),
    ).rejects.toThrow('Only UNLISTED properties can be published directly.');
  });

  it('rejects publishing a REJECTED property', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ status: 'UNLISTED', verificationStatus: 'REJECTED' }),
    );

    await expect(
      service.publishProperty(propId, adminUser, adminUser.id),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects publishing an UNLISTED property with no images', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ status: 'UNLISTED', media: [] }),
    );

    await expect(
      service.publishProperty(propId, adminUser, adminUser.id),
    ).rejects.toThrow(
      'Property must have at least one image before submission.',
    );
  });

  it('blocks unauthorized organization from unpublishing another business property', async () => {
    prisma.property.findUnique.mockResolvedValue(
      makeProperty({ organizationId: 'other-org' }),
    );

    await expect(
      service.unpublishProperty(propId, adminUser, adminUser.id),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.property.update).not.toHaveBeenCalled();
  });

  it('includes media thumbnail in getMyProperties query', async () => {
    await service.getMyProperties(adminUser);

    const findManyCalls = prisma.property.findMany.mock.calls as Array<
      [{ where: Record<string, unknown>; include: { media: unknown } }]
    >;
    expect(findManyCalls[0][0].where).toEqual({ organizationId: orgId });
    expect(findManyCalls[0][0].include.media).toEqual({
      orderBy: { displayOrder: 'asc' },
      take: 1,
      select: { id: true, url: true, type: true, displayOrder: true },
    });
  });
});

describe('PropertiesService.getPublicProperty — contact visibility security', () => {
  let service: PropertiesService;
  let prisma: {
    property: { findUnique: jest.Mock };
    orgStaff: { findMany: jest.Mock };
  };

  const propId = '1f7a28fd-3fc6-4fbc-a158-735b6c0f0674';
  const makePublicProp = (showContactDetails: boolean) => ({
    id: propId,
    organizationId: 'org-prov-1',
    name: 'Jesmond Student Living',
    description: 'Clean rooms near campus',
    status: 'PUBLISHED',
    showContactDetails,
    organization: {
      id: 'org-prov-1',
      name: 'Jesmond Accommodation Pty Ltd',
      abn: '51824753556',
      settings: {
        enquiryPreferences: {
          contactEmail: 'leasing@example.com',
          contactPhone: '+61 400 111 222',
        },
      },
      isPubliclyVisible: true,
      deletedAt: null,
    },
    suburb: {
      name: 'Jesmond',
      city: { name: 'Newcastle' },
      state: { name: 'New South Wales', code: 'NSW' },
    },
    media: [{ id: 'm1', url: 'https://cdn.example.com/1.jpg', displayOrder: 0 }],
    amenities: [],
    roomTypes: [{ id: 'rt1', name: 'Single Room', pricePerWeek: 25000, inventory: 2 }],
    residents: [],
    houseRule: null,
  });

  beforeEach(async () => {
    prisma = {
      property: { findUnique: jest.fn() },
      orgStaff: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: {} },
        { provide: PropertyWhatsAppService, useValue: {} },
        { provide: PropertyEmailService, useValue: {} },
      ],
    }).compile();

    service = module.get<PropertiesService>(PropertiesService);
  });

  it('omits providerContact and does not query orgStaff for unauthenticated visitors', async () => {
    prisma.property.findUnique.mockResolvedValue(makePublicProp(true));

    const result = await service.getPublicProperty(propId, false);

    expect(result.showContactDetails).toBe(true);
    expect(result.providerContact).toBeNull();
    expect(prisma.orgStaff.findMany).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('leasing@example.com');
    expect(JSON.stringify(result)).not.toContain('+61 400 111 222');
    // Public browsing fields remain available
    expect(result.name).toBe('Jesmond Student Living');
    expect(result.roomTypes).toHaveLength(1);
    expect(result.media).toHaveLength(1);
  });

  it('returns providerContact for authenticated visitors when showContactDetails is true', async () => {
    prisma.property.findUnique.mockResolvedValue(makePublicProp(true));

    const result = await service.getPublicProperty(propId, true);

    expect(result.showContactDetails).toBe(true);
    expect(result.providerContact).toEqual({
      name: 'Jesmond Accommodation Pty Ltd',
      email: 'leasing@example.com',
      phone: '+61 400 111 222',
    });
    expect(prisma.orgStaff.findMany).toHaveBeenCalled();
  });

  it('returns providerContact null even for authenticated visitors when showContactDetails is false', async () => {
    prisma.property.findUnique.mockResolvedValue(makePublicProp(false));

    const result = await service.getPublicProperty(propId, true);

    expect(result.showContactDetails).toBe(false);
    expect(result.providerContact).toBeNull();
    expect(prisma.orgStaff.findMany).not.toHaveBeenCalled();
  });

  it('falls back to undefined email/phone cleanly when no contact details are configured', async () => {
    const prop = makePublicProp(true);
    prop.organization.settings = {} as any;
    prisma.property.findUnique.mockResolvedValue(prop);
    prisma.orgStaff.findMany.mockResolvedValue([]);

    const result = await service.getPublicProperty(propId, true);

    expect(result.providerContact).toEqual({
      name: 'Jesmond Accommodation Pty Ltd',
      email: undefined,
      phone: undefined,
    });
  });
});
