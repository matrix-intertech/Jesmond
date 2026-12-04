export type PropertyStatusFilter =
  | 'ALL'
  | 'PUBLISHED'
  | 'UNLISTED'
  | 'DRAFT'
  | 'PENDING_APPROVAL';

export interface PortalPropertySummary {
  id: string;
  name: string;
  address?: string | null;
  status: string;
  verificationStatus?: string | null;
  suburb?: {
    name?: string | null;
    city?: { name?: string | null } | null;
  } | null;
  media?: Array<{ url: string }> | null;
}

export interface PropertyStatusCounts {
  ALL: number;
  PUBLISHED: number;
  UNLISTED: number;
  DRAFT: number;
  PENDING_APPROVAL: number;
}

export function getPropertyStatusCounts(
  properties: PortalPropertySummary[],
): PropertyStatusCounts {
  const counts: PropertyStatusCounts = {
    ALL: properties.length,
    PUBLISHED: 0,
    UNLISTED: 0,
    DRAFT: 0,
    PENDING_APPROVAL: 0,
  };

  for (const property of properties) {
    if (property.status === 'PUBLISHED') counts.PUBLISHED += 1;
    else if (property.status === 'UNLISTED') counts.UNLISTED += 1;
    else if (property.status === 'DRAFT') counts.DRAFT += 1;
    else if (property.status === 'PENDING_APPROVAL') counts.PENDING_APPROVAL += 1;
  }

  return counts;
}

export function filterPortalProperties<T extends PortalPropertySummary>(
  properties: T[],
  statusFilter: PropertyStatusFilter,
  searchQuery: string,
): T[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return properties.filter((property) => {
    if (statusFilter !== 'ALL' && property.status !== statusFilter) {
      return false;
    }

    if (!normalizedQuery) return true;

    const haystack = [
      property.name,
      property.address || '',
      property.suburb?.name || '',
      property.suburb?.city?.name || '',
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

export function paginatePortalProperties<T>(
  items: T[],
  page: number,
  pageSize: number,
): {
  items: T[];
  currentPage: number;
  totalPages: number;
} {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    currentPage,
    totalPages,
  };
}
