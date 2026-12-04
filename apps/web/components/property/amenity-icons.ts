export type AmenityIconKey =
  | 'wifi'
  | 'car'
  | 'waves'
  | 'snowflake'
  | 'utensils'
  | 'dumbbell'
  | 'trees'
  | 'washing-machine'
  | 'shield-check'
  | 'camera'
  | 'paw-print'
  | 'flame'
  | 'thermometer'
  | 'door-open'
  | 'arrow-up-down'
  | 'book-open'
  | 'chef-hat'
  | 'bike'
  | 'tv'
  | 'fallback';

export interface PropertyAmenityItem {
  id?: string;
  name: string;
  category?: string | null;
  icon?: string | null;
}

const AMENITY_KEYWORD_MAP: Array<{
  keywords: string[];
  icon: AmenityIconKey;
}> = [
  { keywords: ['wifi', 'wi-fi', 'internet', 'broadband'], icon: 'wifi' },
  { keywords: ['parking', 'car', 'garage'], icon: 'car' },
  { keywords: ['swimming pool', 'pool', 'spa'], icon: 'waves' },
  { keywords: ['air conditioning', 'air-conditioning', 'a/c', 'cooling'], icon: 'snowflake' },
  { keywords: ['restaurant', 'dining', 'cafe', 'cafeteria'], icon: 'utensils' },
  { keywords: ['gym', 'fitness', 'workout'], icon: 'dumbbell' },
  { keywords: ['garden', 'courtyard', 'outdoor'], icon: 'trees' },
  { keywords: ['laundry', 'washing', 'washer', 'dryer'], icon: 'washing-machine' },
  { keywords: ['cctv'], icon: 'camera' },
  { keywords: ['security', 'secure', 'intercom', 'keycard'], icon: 'shield-check' },
  { keywords: ['pet', 'pets'], icon: 'paw-print' },
  { keywords: ['bbq', 'barbecue', 'grill'], icon: 'flame' },
  { keywords: ['heating', 'heater'], icon: 'thermometer' },
  { keywords: ['balcony', 'terrace', 'patio'], icon: 'door-open' },
  { keywords: ['elevator', 'lift'], icon: 'arrow-up-down' },
  { keywords: ['study', 'desk', 'library', 'workspace', 'hub'], icon: 'book-open' },
  { keywords: ['kitchen', 'kitchenette'], icon: 'chef-hat' },
  { keywords: ['bike', 'bicycle', 'cycling'], icon: 'bike' },
  { keywords: ['tv', 'television', 'cinema', 'lounge'], icon: 'tv' },
];

const EXPLICIT_ICON_KEYS = new Set<AmenityIconKey>([
  'wifi',
  'car',
  'waves',
  'snowflake',
  'utensils',
  'dumbbell',
  'trees',
  'washing-machine',
  'shield-check',
  'camera',
  'paw-print',
  'flame',
  'thermometer',
  'door-open',
  'arrow-up-down',
  'book-open',
  'chef-hat',
  'bike',
  'tv',
]);

/**
 * Resolves a centralized Lucide icon key for an amenity using its explicit icon
 * (if valid) or normalized keyword matching, falling back to a generic icon.
 */
export function resolveAmenityIconKey(
  name: string,
  explicitIcon?: string | null,
): AmenityIconKey {
  if (explicitIcon) {
    const normalizedIcon = explicitIcon.trim().toLowerCase() as AmenityIconKey;
    if (EXPLICIT_ICON_KEYS.has(normalizedIcon)) {
      return normalizedIcon;
    }
  }

  const normalizedName = name.trim().toLowerCase();
  for (const entry of AMENITY_KEYWORD_MAP) {
    if (entry.keywords.some((kw) => normalizedName.includes(kw))) {
      return entry.icon;
    }
  }

  return 'fallback';
}

/**
 * Normalizes raw API amenity entries (objects or strings) into deduplicated
 * PropertyAmenityItem records without inventing sample amenities.
 */
export function normalizePropertyAmenities(
  amenities: Array<PropertyAmenityItem | string> | null | undefined,
): PropertyAmenityItem[] {
  if (!Array.isArray(amenities) || amenities.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const result: PropertyAmenityItem[] = [];

  for (const raw of amenities) {
    const item: PropertyAmenityItem | null =
      typeof raw === 'string'
        ? { name: raw }
        : raw && typeof raw.name === 'string'
          ? raw
          : null;

    if (!item) continue;
    const trimmedName = item.name.trim();
    if (!trimmedName) continue;

    const dedupeKey = item.id
      ? `id:${item.id}`
      : `name:${trimmedName.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    result.push({
      id: item.id,
      name: trimmedName,
      category: item.category ?? null,
      icon: item.icon ?? null,
    });
  }

  return result;
}
