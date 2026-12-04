export interface PropertyMediaItem {
  id?: string;
  propertyId?: string;
  url: string;
  type?: string;
  displayOrder?: number;
}

/**
 * Normalizes property media into an ordered, deduplicated list of image items.
 * Preserves backend displayOrder sorting and falls back safely when media is empty.
 */
export function normalizePropertyMedia(
  media: PropertyMediaItem[] | null | undefined,
): PropertyMediaItem[] {
  if (!Array.isArray(media) || media.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const filtered = media.filter((item) => {
    if (!item || typeof item.url !== 'string') return false;
    const trimmedUrl = item.url.trim();
    if (!trimmedUrl) return false;
    if (item.type && item.type !== 'IMAGE') return false;

    const dedupeKey = item.id ? `id:${item.id}` : `url:${trimmedUrl}`;
    if (seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);
    return true;
  });

  return [...filtered].sort((a, b) => {
    const orderA = typeof a.displayOrder === 'number' ? a.displayOrder : Number.MAX_SAFE_INTEGER;
    const orderB = typeof b.displayOrder === 'number' ? b.displayOrder : Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });
}
