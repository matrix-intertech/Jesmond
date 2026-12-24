import { GlobalNav } from "@/components/marketing/GlobalNav";
import { HeroSection } from "@/components/marketing/HeroSection";
import {
  DeferredPropertyDiscovery,
  DeferredStudyDestinations,
} from "@/components/marketing/DeferredBelowFold";
import { QuickDiscoveryStrip } from "@/components/marketing/QuickDiscoveryStrip";
import { EditorialFooter } from "@/components/marketing/EditorialFooter";
import { TrustExperience } from "@/components/marketing/TrustExperience";
import { FinalConversion } from "@/components/marketing/FinalConversion";
import { JsonLd, getOrganizationSchema, getWebSiteSchema } from "@/components/seo/JsonLd";
import { getSiteUrl } from "@/utils/site";
import { prisma } from "@jesmond/db";

export const metadata = {
  title: {
    absolute: "Jesmond | Find Your Perfect Place in Australia",
  },
  description:
    "Discover verified places, properties, local retail, and essential services across Australia with Jesmond.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Jesmond | Find Your Perfect Place in Australia",
    description:
      "Discover verified places, properties, local retail, and essential services across Australia with Jesmond.",
    url: "/",
    type: "website",
  },
};

export const dynamic = "force-dynamic";

export default async function Homepage() {
  let platformSettings = null;
  let verifiedPropertyCount = 0;
  let featuredData = null;
  let universitiesEnabled = false;

  try {
    const [platformSettingsResult, countResult, universitiesFlag] = await Promise.all([
      prisma.platformSettings.findUnique({
        where: { id: 'singleton' },
      }),
      prisma.property.count({
        where: { status: 'PUBLISHED', verificationStatus: 'VERIFIED' },
      }),
      prisma.featureFlag.findUnique({
        where: { key: 'UNIVERSITIES_ENABLED' },
      }),
    ]);
    platformSettings = platformSettingsResult;
    verifiedPropertyCount = countResult;
    universitiesEnabled = Boolean(universitiesFlag?.enabled);

    if (platformSettings?.featuredPropertyId) {
      const featuredProperty = await prisma.property.findUnique({
        where: { id: platformSettings.featuredPropertyId },
        include: {
          suburb: { include: { city: { include: { state: true } } } },
          media: true,
        },
      });

      if (
        featuredProperty &&
        featuredProperty.status === 'PUBLISHED' &&
        featuredProperty.verificationStatus === 'VERIFIED'
      ) {
        const mainImage =
          (featuredProperty.media as any[])?.find((m) => m.isMain)?.url ||
          (featuredProperty.media as any[])?.[0]?.url;
        featuredData = {
          id: featuredProperty.id,
          name: featuredProperty.name,
          location: `${featuredProperty.suburb.name}, ${featuredProperty.suburb.city?.state?.code || ''}`,
          imageUrl: mainImage || null,
        };
      }
    }
  } catch (error) {
    console.warn("Skipping Prisma queries during prerender due to database error", error);
  }

  const siteUrl = getSiteUrl();
  const orgSchema = getOrganizationSchema(siteUrl);
  const websiteSchema = getWebSiteSchema(siteUrl);

  return (
    <div className="min-h-screen bg-surface-muted selection:bg-brand-orange selection:text-white flex flex-col">
      <JsonLd data={[orgSchema, websiteSchema]} />
      <GlobalNav universitiesEnabled={universitiesEnabled} />

      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {/* 1. First Impression & Aspiration */}
        <HeroSection featuredProperty={featuredData} verifiedPropertyCount={verifiedPropertyCount} />

        {/* 2. Narrative Bridge (Quick Filter) */}
        <QuickDiscoveryStrip universitiesEnabled={universitiesEnabled} />

        {/* 3. Emotional Proof (Featured Properties) */}
        <DeferredPropertyDiscovery />

        {/* 4. Destination Deep Dive (Progressive Disclosure — gated by UNIVERSITIES_ENABLED) */}
        {universitiesEnabled && <DeferredStudyDestinations />}

        {/* 5. Security & Trust (Editorial Statistics) */}
        <TrustExperience universitiesEnabled={universitiesEnabled} />

        {/* 6. Conversion (Calm Action) */}
        <FinalConversion universitiesEnabled={universitiesEnabled} />
      </main>

      {/* 7. Conclusion (Editorial Sitemap) */}
      <EditorialFooter universitiesEnabled={universitiesEnabled} />
    </div>
  );
}
