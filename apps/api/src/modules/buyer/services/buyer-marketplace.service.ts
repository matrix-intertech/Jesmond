import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  Prisma,
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingStatus,
  VendorPricingModel,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DiscoverSuppliersQueryDto,
  ListSupplierCatalogueQueryDto,
  SaveSupplierDto,
} from '../dto/buyer-marketplace.dto';
import { BuyerAccessContext } from './buyer-access.service';

@Injectable()
export class BuyerMarketplaceService {
  constructor(private readonly prisma: PrismaService) {}

  private eligibleVendorOrgWhere(): Prisma.OrganizationWhereInput {
    // B2B supplier discovery relies on VendorAccount.status === APPROVED and
    // VendorBusinessProfile.isActive === true rather than Organization.isPubliclyVisible
    // (which controls consumer storefront visibility on /businesses).
    return {
      deletedAt: null,
      status: { notIn: [OrgStatus.SUSPENDED, OrgStatus.REJECTED] },
      businessCategory: { not: BusinessCategory.RENTALS },
    };
  }

  private buildOfferingFilterWhere(filters: {
    categoryId?: string;
    availability?: string;
    minPriceMinor?: number;
    maxPriceMinor?: number;
  }): Prisma.VendorOfferingWhereInput {
    const where: Prisma.VendorOfferingWhereInput = {
      status: VendorOfferingStatus.PUBLISHED,
      isActive: true,
      deletedAt: null,
    };

    if (filters.categoryId) {
      where.categoryId = filters.categoryId;
    }

    if (
      typeof filters.minPriceMinor === 'number' ||
      typeof filters.maxPriceMinor === 'number'
    ) {
      where.pricingModel = { not: VendorPricingModel.QUOTE_REQUIRED };
      where.basePriceMinor = {
        ...(typeof filters.minPriceMinor === 'number'
          ? { gte: filters.minPriceMinor }
          : {}),
        ...(typeof filters.maxPriceMinor === 'number'
          ? { lte: filters.maxPriceMinor }
          : {}),
      };
    }

    if (filters.availability === 'IN_STOCK' || filters.availability === 'AVAILABLE') {
      where.OR = [
        { inventoryMode: VendorInventoryMode.BASIC_AVAILABILITY },
        {
          inventoryMode: VendorInventoryMode.FULL_INVENTORY,
          inventories: {
            some: {
              onHandQty: { gt: 0 },
            },
          },
        },
      ];
    }

    return where;
  }

  private computeLocationAvailabilities(offering: {
    inventoryMode: VendorInventoryMode;
    inventories?: Array<{
      locationId?: string | null;
      location?: { id: string; name: string } | null;
      onHandQty?: number | null;
      reservedQty?: number | null;
    }>;
  }) {
    if (offering.inventoryMode !== VendorInventoryMode.FULL_INVENTORY) {
      return [];
    }
    return (offering.inventories ?? []).map((inv) => {
      const onHand =
        typeof inv?.onHandQty === 'number' && Number.isFinite(inv.onHandQty)
          ? inv.onHandQty
          : 0;
      const reserved =
        typeof inv?.reservedQty === 'number' && Number.isFinite(inv.reservedQty)
          ? inv.reservedQty
          : 0;
      const locAvail = Math.max(0, onHand - reserved);
      return {
        locationId: inv.location?.id ?? inv.locationId ?? null,
        locationName: inv.location?.name ?? null,
        availableQty: locAvail,
        status: locAvail > 0 ? ('IN_STOCK' as const) : ('OUT_OF_STOCK' as const),
      };
    });
  }

  private computeOfferingAvailability(offering: {
    inventoryMode: VendorInventoryMode;
    status: VendorOfferingStatus;
    isActive: boolean;
    inventories?: Array<{
      locationId?: string | null;
      location?: { id: string; name: string } | null;
      onHandQty?: number | null;
      reservedQty?: number | null;
    }>;
  }) {
    if (offering.inventoryMode === VendorInventoryMode.FULL_INVENTORY) {
      const invs = offering.inventories ?? [];
      if (invs.length === 0) {
        return { status: 'UNSPECIFIED' as const, availableQty: null };
      }
      const availableQty = invs.reduce((sum, inv) => {
        const onHand =
          typeof inv?.onHandQty === 'number' && Number.isFinite(inv.onHandQty)
            ? inv.onHandQty
            : 0;
        const reserved =
          typeof inv?.reservedQty === 'number' && Number.isFinite(inv.reservedQty)
            ? inv.reservedQty
            : 0;
        return sum + Math.max(0, onHand - reserved);
      }, 0);
      return {
        status: availableQty > 0 ? ('IN_STOCK' as const) : ('OUT_OF_STOCK' as const),
        availableQty,
      };
    }

    return {
      status:
        offering.isActive && offering.status === VendorOfferingStatus.PUBLISHED
          ? ('AVAILABLE' as const)
          : ('UNAVAILABLE' as const),
      availableQty: null,
    };
  }

  private isOfferingAvailable(offering: {
    inventoryMode: VendorInventoryMode;
    status: VendorOfferingStatus;
    isActive: boolean;
    inventories?: Array<{ onHandQty?: number | null; reservedQty?: number | null }>;
  }): boolean {
    const avail = this.computeOfferingAvailability(offering);
    return avail.status === 'AVAILABLE' || avail.status === 'IN_STOCK';
  }

  async getBuyerMe(context: BuyerAccessContext) {
    return {
      user: {
        id: context.userId,
        email: context.email,
        orgRole: context.orgRole,
        permissions: context.permissions,
      },
      organization: {
        id: context.organizationId,
        name: context.organizationName,
        abn: context.organizationAbn,
        orgType: context.orgType,
        businessCategory: context.businessCategory,
        status: context.eligibility.orgStatus,
      },
      verification: {
        overallStatus: context.eligibility.verificationStatus,
        isVerified:
          context.eligibility.verificationStatus ===
          BusinessVerificationStatus.VERIFIED,
      },
      buyerEligibility: {
        isEligible: context.eligibility.isEligible,
        canBrowseVendors: context.eligibility.canBrowseVendors,
        canPlaceVendorOrders: context.eligibility.canPlaceVendorOrders,
        canDiscoverSuppliers: context.eligibility.canDiscoverSuppliers,
        canSubmitRfqAndProcure: context.eligibility.canSubmitRfqAndProcure,
        ineligibleReason: context.eligibility.ineligibleReason,
      },
      branchContext: {
        retailBranchId: context.retailBranchId,
        branchIds: context.branchIds,
      },
    };
  }

  async getBuyerDashboard(context: BuyerAccessContext) {
    const baseMe = await this.getBuyerMe(context);

    if (!context.eligibility.isEligible) {
      return {
        ...baseMe,
        summary: {
          savedSuppliersCount: 0,
          publishedSuppliersCount: 0,
        },
        recentSavedSuppliers: [],
        featuredCategories: [],
      };
    }

    const [savedSuppliersCount, publishedSuppliersCount, recentSaved, categories] =
      await Promise.all([
        this.prisma.buyerSavedSupplier.count({
          where: { buyerOrganizationId: context.organizationId },
        }),
        this.prisma.vendorBusinessProfile.count({
          where: {
            isActive: true,
            deletedAt: null,
            vendorAccount: {
              status: VendorAccountStatus.APPROVED,
              organization: this.eligibleVendorOrgWhere(),
            },
            offerings: {
              some: {
                status: VendorOfferingStatus.PUBLISHED,
                isActive: true,
                deletedAt: null,
              },
            },
          },
        }),
        this.prisma.buyerSavedSupplier.findMany({
          where: { buyerOrganizationId: context.organizationId },
          orderBy: { createdAt: 'desc' },
          take: 4,
          select: {
            id: true,
            vendorAccountId: true,
            profileId: true,
            createdAt: true,
            vendorAccount: {
              select: {
                id: true,
                status: true,
                organization: {
                  select: {
                    name: true,
                    profileCompletion: { select: { overallStatus: true } },
                  },
                },
                profiles: {
                  where: { isActive: true, deletedAt: null },
                  take: 1,
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    logoUrl: true,
                    description: true,
                  },
                },
              },
            },
          },
        }),
        this.prisma.vendorCategory.findMany({
          where: {
            isActive: true,
            offerings: {
              some: {
                status: VendorOfferingStatus.PUBLISHED,
                isActive: true,
                deletedAt: null,
                vendorAccount: {
                  status: VendorAccountStatus.APPROVED,
                  organization: this.eligibleVendorOrgWhere(),
                },
              },
            },
          },
          take: 8,
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            slug: true,
          },
        }),
      ]);

    return {
      ...baseMe,
      summary: {
        savedSuppliersCount,
        publishedSuppliersCount,
      },
      recentSavedSuppliers: recentSaved.map((s) => {
        const prof = s.vendorAccount.profiles[0] ?? null;
        return {
          id: s.id,
          vendorAccountId: s.vendorAccountId,
          profileId: s.profileId ?? prof?.id ?? null,
          name: prof?.name ?? s.vendorAccount.organization.name,
          logoUrl: prof?.logoUrl ?? null,
          description: prof?.description ?? null,
          verificationStatus:
            s.vendorAccount.organization.profileCompletion?.overallStatus ??
            BusinessVerificationStatus.NOT_SUBMITTED,
          savedAt: s.createdAt,
        };
      }),
      featuredCategories: categories,
    };
  }

  async getDiscoveryFilters() {
    const publishedOfferingWhere: Prisma.VendorOfferingWhereInput = {
      status: VendorOfferingStatus.PUBLISHED,
      isActive: true,
      deletedAt: null,
      vendorAccount: {
        status: VendorAccountStatus.APPROVED,
        organization: this.eligibleVendorOrgWhere(),
      },
    };

    const [categories, locations] = await Promise.all([
      this.prisma.vendorCategory.findMany({
        where: {
          isActive: true,
          offerings: { some: publishedOfferingWhere },
        },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, slug: true },
      }),
      this.prisma.vendorLocation.findMany({
        where: {
          isActive: true,
          profile: {
            isActive: true,
            deletedAt: null,
            vendorAccount: {
              status: VendorAccountStatus.APPROVED,
              organization: this.eligibleVendorOrgWhere(),
            },
            offerings: {
              some: {
                status: VendorOfferingStatus.PUBLISHED,
                isActive: true,
                deletedAt: null,
              },
            },
          },
        },
        select: {
          state: {
            select: {
              id: true,
              code: true,
              name: true,
              country: { select: { id: true, isoCode: true, name: true } },
            },
          },
          city: { select: { id: true, name: true, stateId: true } },
          suburb: { select: { id: true, name: true, cityId: true, stateId: true } },
        },
      }),
    ]);

    const countriesMap = new Map<string, { id: string; isoCode: string; name: string }>();
    const statesMap = new Map<string, { id: string; code: string; name: string; countryId: string }>();
    const citiesMap = new Map<string, { id: string; name: string; stateId: string }>();
    const suburbsMap = new Map<string, { id: string; name: string; cityId: string | null; stateId: string }>();

    for (const loc of locations) {
      if (loc.state?.country) {
        countriesMap.set(loc.state.country.id, loc.state.country);
      }
      if (loc.state) {
        statesMap.set(loc.state.id, {
          id: loc.state.id,
          code: loc.state.code,
          name: loc.state.name,
          countryId: loc.state.country.id,
        });
      }
      if (loc.city) {
        citiesMap.set(loc.city.id, loc.city);
      }
      if (loc.suburb) {
        suburbsMap.set(loc.suburb.id, loc.suburb);
      }
    }

    return {
      categories,
      countries: Array.from(countriesMap.values()),
      states: Array.from(statesMap.values()),
      cities: Array.from(citiesMap.values()),
      suburbs: Array.from(suburbsMap.values()),
    };
  }

  async discoverSuppliers(
    context: BuyerAccessContext,
    query: DiscoverSuppliersQueryDto,
  ) {
    const page = query.page && query.page >= 1 ? query.page : 1;
    const limit = query.limit && query.limit >= 1 ? Math.min(50, query.limit) : 12;
    const skip = (page - 1) * limit;

    const offeringFilter = this.buildOfferingFilterWhere({
      categoryId: query.categoryId,
      availability: query.availability,
      minPriceMinor: query.minPriceMinor,
      maxPriceMinor: query.maxPriceMinor,
    });

    const orgWhere: Prisma.OrganizationWhereInput = {
      ...this.eligibleVendorOrgWhere(),
    };

    if (query.verificationStatus) {
      const validStatuses = Object.values(BusinessVerificationStatus) as string[];
      if (validStatuses.includes(query.verificationStatus)) {
        if (query.verificationStatus === BusinessVerificationStatus.NOT_SUBMITTED) {
          orgWhere.OR = [
            { profileCompletion: { is: null } },
            {
              profileCompletion: {
                overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
              },
            },
          ];
        } else {
          orgWhere.profileCompletion = {
            overallStatus: query.verificationStatus as BusinessVerificationStatus,
          };
        }
      }
    }

    const andConditions: Prisma.VendorBusinessProfileWhereInput[] = [
      {
        isActive: true,
        deletedAt: null,
        vendorAccount: {
          status: VendorAccountStatus.APPROVED,
          organization: orgWhere,
        },
        offerings: {
          some: offeringFilter,
        },
      },
    ];

    if (query.countryId || query.stateId || query.cityId || query.suburbId) {
      const locationWhere: Prisma.VendorLocationWhereInput = {
        isActive: true,
      };
      if (query.countryId) {
        locationWhere.state = { countryId: query.countryId };
      }
      if (query.stateId) {
        locationWhere.stateId = query.stateId;
      }
      if (query.cityId) {
        locationWhere.cityId = query.cityId;
      }
      if (query.suburbId) {
        locationWhere.suburbId = query.suburbId;
      }
      andConditions.push({
        locations: {
          some: locationWhere,
        },
      });
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      andConditions.push({
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          {
            vendorAccount: {
              organization: { name: { contains: q, mode: 'insensitive' } },
            },
          },
          {
            offerings: {
              some: {
                ...offeringFilter,
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { sku: { contains: q, mode: 'insensitive' } },
                  { description: { contains: q, mode: 'insensitive' } },
                  { category: { name: { contains: q, mode: 'insensitive' } } },
                ],
              },
            },
          },
        ],
      });
    }

    const where: Prisma.VendorBusinessProfileWhereInput = {
      AND: andConditions,
    };

    const [total, rawProfiles] = await Promise.all([
      this.prisma.vendorBusinessProfile.count({ where }),
      this.prisma.vendorBusinessProfile.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          vendorAccountId: true,
          name: true,
          slug: true,
          description: true,
          logoUrl: true,
          fulfilmentOptions: true,
          vendorAccount: {
            select: {
              id: true,
              status: true,
              organization: {
                select: {
                  id: true,
                  name: true,
                  abn: true,
                  profileCompletion: {
                    select: {
                      overallStatus: true,
                      isCompleted: true,
                    },
                  },
                },
              },
            },
          },
          locations: {
            where: { isActive: true },
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
            take: 3,
            select: {
              id: true,
              name: true,
              postcode: true,
              isPrimary: true,
              state: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  country: { select: { id: true, isoCode: true, name: true } },
                },
              },
              city: { select: { id: true, name: true } },
              suburb: { select: { id: true, name: true } },
            },
          },
          categories: {
            select: {
              category: { select: { id: true, name: true, slug: true } },
            },
          },
          _count: {
            select: {
              offerings: {
                where: {
                  status: VendorOfferingStatus.PUBLISHED,
                  isActive: true,
                  deletedAt: null,
                },
              },
            },
          },
          offerings: {
            where: query.availability
              ? offeringFilter
              : {
                  status: VendorOfferingStatus.PUBLISHED,
                  isActive: true,
                  deletedAt: null,
                },
            take: 12,
            select: {
              inventoryMode: true,
              status: true,
              isActive: true,
              inventories: {
                select: { onHandQty: true, reservedQty: true },
              },
              category: { select: { id: true, name: true, slug: true } },
            },
          },
        },
      }),
    ]);

    const profiles = query.availability
      ? rawProfiles.filter(
          (p) =>
            p.offerings.length === 0 ||
            p.offerings.some((o) => this.isOfferingAvailable(o)),
        )
      : rawProfiles;

    const pageVendorAccountIds = profiles.map((p) => p.vendorAccountId);
    const savedRows =
      pageVendorAccountIds.length > 0
        ? await this.prisma.buyerSavedSupplier.findMany({
            where: {
              buyerOrganizationId: context.organizationId,
              vendorAccountId: { in: pageVendorAccountIds },
            },
            select: { vendorAccountId: true },
          })
        : [];

    const savedSet = new Set(savedRows.map((s) => s.vendorAccountId));

    const items = profiles.map((profile) => {
      const catMap = new Map<string, { id: string; name: string; slug: string }>();
      for (const c of profile.categories) {
        catMap.set(c.category.id, c.category);
      }
      for (const o of profile.offerings) {
        if (o.category) {
          catMap.set(o.category.id, o.category);
        }
      }

      const primaryLocation = profile.locations[0] ?? null;
      return {
        profileId: profile.id,
        vendorAccountId: profile.vendorAccountId,
        name: profile.name,
        slug: profile.slug,
        description: profile.description,
        logoUrl: profile.logoUrl,
        fulfilmentOptions: profile.fulfilmentOptions,
        verificationStatus:
          profile.vendorAccount.organization.profileCompletion?.overallStatus ??
          BusinessVerificationStatus.NOT_SUBMITTED,
        isVerifiedBusiness:
          profile.vendorAccount.organization.profileCompletion?.overallStatus ===
          BusinessVerificationStatus.VERIFIED,
        publishedOfferingsCount: profile._count.offerings,
        categories: Array.from(catMap.values()).slice(0, 4),
        primaryLocation: primaryLocation
          ? {
              id: primaryLocation.id,
              name: primaryLocation.name,
              suburb: primaryLocation.suburb?.name ?? null,
              city: primaryLocation.city?.name ?? null,
              state: primaryLocation.state?.code ?? primaryLocation.state?.name ?? null,
              country: primaryLocation.state?.country?.name ?? null,
              postcode: primaryLocation.postcode,
            }
          : null,
        isSaved: savedSet.has(profile.vendorAccountId),
      };
    });

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  private async resolveEligibleSupplierProfile(supplierId: string) {
    const profile = await this.prisma.vendorBusinessProfile.findFirst({
      where: {
        OR: [{ id: supplierId }, { vendorAccountId: supplierId }],
        isActive: true,
        deletedAt: null,
        vendorAccount: {
          status: VendorAccountStatus.APPROVED,
          organization: this.eligibleVendorOrgWhere(),
        },
        offerings: {
          some: {
            status: VendorOfferingStatus.PUBLISHED,
            isActive: true,
            deletedAt: null,
          },
        },
      },
      select: {
        id: true,
        vendorAccountId: true,
        name: true,
        slug: true,
        description: true,
        logoUrl: true,
        fulfilmentOptions: true,
        vendorAccount: {
          select: {
            id: true,
            status: true,
            organization: {
              select: {
                id: true,
                name: true,
                abn: true,
                profileCompletion: {
                  select: {
                    overallStatus: true,
                    isCompleted: true,
                  },
                },
              },
            },
          },
        },
        locations: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            name: true,
            address: true,
            postcode: true,
            isPrimary: true,
            state: {
              select: {
                id: true,
                code: true,
                name: true,
                country: { select: { id: true, isoCode: true, name: true } },
              },
            },
            city: { select: { id: true, name: true } },
            suburb: { select: { id: true, name: true } },
          },
        },
        categories: {
          select: {
            category: { select: { id: true, name: true, slug: true } },
          },
        },
      },
    });

    if (!profile) {
      throw new NotFoundException('Supplier not found or not available for discovery.');
    }

    return profile;
  }

  async getSupplierProfile(context: BuyerAccessContext, supplierId: string) {
    const profile = await this.resolveEligibleSupplierProfile(supplierId);

    const [savedRecord, publishedOfferingsCount] = await Promise.all([
      this.prisma.buyerSavedSupplier.findUnique({
        where: {
          buyerOrganizationId_vendorAccountId: {
            buyerOrganizationId: context.organizationId,
            vendorAccountId: profile.vendorAccountId,
          },
        },
        select: { id: true, createdAt: true },
      }),
      this.prisma.vendorOffering.count({
        where: {
          profileId: profile.id,
          status: VendorOfferingStatus.PUBLISHED,
          isActive: true,
          deletedAt: null,
        },
      }),
    ]);

    return {
      profileId: profile.id,
      vendorAccountId: profile.vendorAccountId,
      name: profile.name,
      slug: profile.slug,
      description: profile.description,
      logoUrl: profile.logoUrl,
      fulfilmentOptions: profile.fulfilmentOptions,
      businessIdentity: {
        organizationName: profile.vendorAccount.organization.name,
        abn: profile.vendorAccount.organization.abn,
        verificationStatus:
          profile.vendorAccount.organization.profileCompletion?.overallStatus ??
          BusinessVerificationStatus.NOT_SUBMITTED,
        isVerifiedBusiness:
          profile.vendorAccount.organization.profileCompletion?.overallStatus ===
          BusinessVerificationStatus.VERIFIED,
      },
      catalogueStatus: 'PUBLISHED',
      publishedOfferingsCount,
      isSaved: Boolean(savedRecord),
      savedAt: savedRecord?.createdAt ?? null,
      locations: profile.locations.map((loc) => ({
        id: loc.id,
        name: loc.name,
        address: loc.address,
        postcode: loc.postcode,
        isPrimary: loc.isPrimary,
        suburb: loc.suburb?.name ?? null,
        city: loc.city?.name ?? null,
        state: loc.state?.code ?? loc.state?.name ?? null,
        country: loc.state?.country?.name ?? null,
      })),
      categories: profile.categories.map((c) => c.category),
    };
  }

  async getSupplierCatalogue(
    _context: BuyerAccessContext,
    supplierId: string,
    query: ListSupplierCatalogueQueryDto,
  ) {
    const profile = await this.resolveEligibleSupplierProfile(supplierId);

    const page = query.page && query.page >= 1 ? query.page : 1;
    const limit = query.limit && query.limit >= 1 ? Math.min(100, query.limit) : 20;
    const skip = (page - 1) * limit;

    const offeringWhere: Prisma.VendorOfferingWhereInput = {
      profileId: profile.id,
      ...this.buildOfferingFilterWhere({
        categoryId: query.categoryId,
        availability: query.availability,
        minPriceMinor: query.minPriceMinor,
        maxPriceMinor: query.maxPriceMinor,
      }),
    };

    if (query.search?.trim()) {
      const q = query.search.trim();
      offeringWhere.AND = [
        {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { sku: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
            { category: { name: { contains: q, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const [total, items] = await Promise.all([
      this.prisma.vendorOffering.count({ where: offeringWhere }),
      this.prisma.vendorOffering.findMany({
        where: offeringWhere,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          profileId: true,
          vendorAccountId: true,
          type: true,
          name: true,
          sku: true,
          description: true,
          unitOfMeasure: true,
          pricingModel: true,
          basePriceMinor: true,
          currency: true,
          minOrderQty: true,
          minOrderValueMinor: true,
          inventoryMode: true,
          status: true,
          isActive: true,
          category: { select: { id: true, name: true, slug: true } },
          media: {
            orderBy: { displayOrder: 'asc' },
            select: { id: true, url: true, mimeType: true, type: true, displayOrder: true },
          },
          priceTiers: {
            orderBy: { minQty: 'asc' },
            select: { id: true, minQty: true, maxQty: true, unitPriceMinor: true },
          },
          inventories: {
            select: {
              locationId: true,
              onHandQty: true,
              reservedQty: true,
              location: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ]);

    const visibleItems = query.availability
      ? items.filter((item) => this.isOfferingAvailable(item))
      : items;

    return {
      supplier: {
        profileId: profile.id,
        vendorAccountId: profile.vendorAccountId,
        name: profile.name,
      },
      items: visibleItems.map((item) => ({
        id: item.id,
        type: item.type,
        name: item.name,
        sku: item.sku,
        description: item.description,
        unitOfMeasure: item.unitOfMeasure,
        pricingModel: item.pricingModel,
        basePriceMinor: item.basePriceMinor,
        currency: item.currency,
        minOrderQty: item.minOrderQty,
        minOrderValueMinor: item.minOrderValueMinor,
        inventoryMode: item.inventoryMode,
        availability: this.computeOfferingAvailability(item),
        locationAvailabilities: this.computeLocationAvailabilities(item),
        category: item.category,
        media: item.media,
        priceTiers: item.priceTiers,
      })),
      pagination: {
        page,
        limit,
        total: query.availability ? visibleItems.length : total,
        totalPages: Math.max(
          1,
          Math.ceil((query.availability ? visibleItems.length : total) / limit),
        ),
      },
    };
  }

  async getSupplierOfferingDetail(
    _context: BuyerAccessContext,
    supplierId: string,
    offeringId: string,
  ) {
    const profile = await this.resolveEligibleSupplierProfile(supplierId);

    const offering = await this.prisma.vendorOffering.findFirst({
      where: {
        id: offeringId,
        profileId: profile.id,
        status: VendorOfferingStatus.PUBLISHED,
        isActive: true,
        deletedAt: null,
      },
      select: {
        id: true,
        profileId: true,
        vendorAccountId: true,
        type: true,
        name: true,
        sku: true,
        description: true,
        unitOfMeasure: true,
        pricingModel: true,
        basePriceMinor: true,
        currency: true,
        minOrderQty: true,
        minOrderValueMinor: true,
        inventoryMode: true,
        status: true,
        isActive: true,
        category: { select: { id: true, name: true, slug: true } },
        media: {
          orderBy: { displayOrder: 'asc' },
          select: { id: true, url: true, mimeType: true, type: true, displayOrder: true },
        },
        priceTiers: {
          orderBy: { minQty: 'asc' },
          select: { id: true, minQty: true, maxQty: true, unitPriceMinor: true },
        },
        inventories: {
          select: {
            onHandQty: true,
            reservedQty: true,
            location: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!offering) {
      throw new NotFoundException('Published offering not found for this supplier.');
    }

    return {
      supplier: {
        profileId: profile.id,
        vendorAccountId: profile.vendorAccountId,
        name: profile.name,
        logoUrl: profile.logoUrl,
      },
      offering: {
        id: offering.id,
        type: offering.type,
        name: offering.name,
        sku: offering.sku,
        description: offering.description,
        unitOfMeasure: offering.unitOfMeasure,
        pricingModel: offering.pricingModel,
        basePriceMinor: offering.basePriceMinor,
        currency: offering.currency,
        minOrderQty: offering.minOrderQty,
        minOrderValueMinor: offering.minOrderValueMinor,
        inventoryMode: offering.inventoryMode,
        availability: this.computeOfferingAvailability(offering),
        locationAvailabilities: this.computeLocationAvailabilities(offering),
        category: offering.category,
        media: offering.media,
        priceTiers: offering.priceTiers,
      },
    };
  }

  async listSavedSuppliers(context: BuyerAccessContext) {
    const saved = await this.prisma.buyerSavedSupplier.findMany({
      where: {
        buyerOrganizationId: context.organizationId,
        vendorAccount: {
          status: VendorAccountStatus.APPROVED,
          organization: this.eligibleVendorOrgWhere(),
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        vendorAccountId: true,
        profileId: true,
        notes: true,
        createdAt: true,
        vendorAccount: {
          select: {
            id: true,
            organization: {
              select: {
                id: true,
                name: true,
                abn: true,
                profileCompletion: {
                  select: { overallStatus: true },
                },
              },
            },
            profiles: {
              where: { isActive: true, deletedAt: null },
              take: 1,
              select: {
                id: true,
                name: true,
                slug: true,
                description: true,
                logoUrl: true,
                locations: {
                  where: { isActive: true },
                  orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
                  take: 1,
                  select: {
                    name: true,
                    postcode: true,
                    state: { select: { code: true, name: true } },
                    city: { select: { name: true } },
                    suburb: { select: { name: true } },
                  },
                },
                _count: {
                  select: {
                    offerings: {
                      where: {
                        status: VendorOfferingStatus.PUBLISHED,
                        isActive: true,
                        deletedAt: null,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    return {
      items: saved.map((row) => {
        const prof = row.vendorAccount.profiles[0] ?? null;
        const loc = prof?.locations?.[0] ?? null;
        return {
          id: row.id,
          vendorAccountId: row.vendorAccountId,
          profileId: row.profileId ?? prof?.id ?? null,
          name: prof?.name ?? row.vendorAccount.organization.name,
          logoUrl: prof?.logoUrl ?? null,
          description: prof?.description ?? null,
          abn: row.vendorAccount.organization.abn,
          verificationStatus:
            row.vendorAccount.organization.profileCompletion?.overallStatus ??
            BusinessVerificationStatus.NOT_SUBMITTED,
          publishedOfferingsCount: prof?._count.offerings ?? 0,
          primaryLocation: loc
            ? {
                name: loc.name,
                suburb: loc.suburb?.name ?? null,
                city: loc.city?.name ?? null,
                state: loc.state?.code ?? loc.state?.name ?? null,
                postcode: loc.postcode,
              }
            : null,
          notes: row.notes,
          savedAt: row.createdAt,
        };
      }),
      total: saved.length,
    };
  }

  async saveSupplier(context: BuyerAccessContext, dto: SaveSupplierDto) {
    if (!dto.vendorAccountId) {
      throw new BadRequestException('vendorAccountId is required.');
    }

    const profile = await this.prisma.vendorBusinessProfile.findFirst({
      where: {
        vendorAccountId: dto.vendorAccountId,
        ...(dto.profileId ? { id: dto.profileId } : {}),
        isActive: true,
        deletedAt: null,
        vendorAccount: {
          status: VendorAccountStatus.APPROVED,
          organization: this.eligibleVendorOrgWhere(),
        },
        offerings: {
          some: {
            status: VendorOfferingStatus.PUBLISHED,
            isActive: true,
            deletedAt: null,
          },
        },
      },
      select: { id: true, vendorAccountId: true, name: true },
    });

    if (!profile) {
      throw new NotFoundException(
        'Supplier is not eligible or has no published offerings.',
      );
    }

    const existing = await this.prisma.buyerSavedSupplier.findUnique({
      where: {
        buyerOrganizationId_vendorAccountId: {
          buyerOrganizationId: context.organizationId,
          vendorAccountId: dto.vendorAccountId,
        },
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('Supplier is already saved for this organization.');
    }

    try {
      return await this.prisma.buyerSavedSupplier.create({
        data: {
          buyerOrganizationId: context.organizationId,
          vendorAccountId: dto.vendorAccountId,
          profileId: profile.id,
          savedByUserId: context.userId,
          notes: dto.notes?.trim() || null,
        },
        select: {
          id: true,
          buyerOrganizationId: true,
          vendorAccountId: true,
          profileId: true,
          notes: true,
          createdAt: true,
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException('Supplier is already saved for this organization.');
      }
      throw err;
    }
  }

  async removeSavedSupplier(context: BuyerAccessContext, supplierId: string) {
    const existing = await this.prisma.buyerSavedSupplier.findFirst({
      where: {
        buyerOrganizationId: context.organizationId,
        OR: [{ vendorAccountId: supplierId }, { profileId: supplierId }, { id: supplierId }],
      },
      select: { id: true, vendorAccountId: true },
    });

    if (!existing) {
      throw new NotFoundException('Saved supplier not found for this organization.');
    }

    await this.prisma.buyerSavedSupplier.delete({
      where: { id: existing.id },
    });

    return { removed: true, id: existing.id, vendorAccountId: existing.vendorAccountId };
  }
}
