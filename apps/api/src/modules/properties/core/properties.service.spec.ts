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
      roomTypes: [],
      residents: [],
      houseRule: null,
    });

    const result = (await service.getPublicProperty(propId)) as {
      media: Array<{ id: string; propertyId: string; displayOrder: number }>;
    };

    const findCalls = prisma.property.findUnique.mock.calls as Array<
      [{ where: Record<string, unknown>; include: { media: unknown } }]
    >;
    expect(findCalls[0][0].where).toEqual({ id: propId, status: 'PUBLISHED' });
    expect(findCalls[0][0].include.media).toEqual({
      orderBy: { displayOrder: 'asc' },
    });
    expect(result.media).toHaveLength(5);
    expect(result.media.map((m) => m.displayOrder)).toEqual([1, 2, 3, 4, 5]);
    expect(result.media.every((m) => m.propertyId === propId)).toBe(true);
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
      roomTypes: [],
      residents: [],
      houseRule: null,
    });

    const result = (await service.getPublicProperty(propId)) as {
      media: unknown[];
    };
    expect(result.media).toEqual([]);
  });
});
