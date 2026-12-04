const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EditPropertyFormState {
  name: string;
  address: string;
  postcode: string;
  lat: string | number;
  lng: string | number;
  description: string;
  suburbId?: string;
  propertyType?: string;
  offeringType?: string;
  furnishingType?: string;
  availableFrom?: string;
  minimumStay?: string | number;
  maximumStay?: string | number;
  maximumOccupancy?: string | number;
  pricePerWeek?: string | number;
  bedrooms?: string | number;
  bathrooms?: string | number;
  parkingSpaces?: string | number;
  showContactDetails?: boolean;
  // Frontend-only fields that may exist in form state must never be sent top-level
  cityId?: string;
  stateId?: string;
}

export interface UpdatePropertyPayload {
  name: string;
  address: string;
  postcode: string;
  lat?: number;
  lng?: number;
  description: string;
  suburbId?: string;
  propertyType?: string;
  offeringType?: string;
  furnishingType?: string;
  availableFrom?: string;
  minimumStay?: number;
  maximumStay?: number;
  maximumOccupancy?: number;
  pricePerWeek?: number;
  showContactDetails: boolean;
  configuration?: {
    bedrooms?: number;
    bathrooms?: number;
    parkingSpaces?: number;
  };
}

function parseOptionalInt(value: string | number | undefined | null): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseOptionalFloat(value: string | number | undefined | null): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number.parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Builds an explicit PUT /api/v1/properties/my/:id payload without spreading
 * frontend-only form state (such as bedrooms, bathrooms, parkingSpaces, cityId, stateId).
 */
export function buildUpdatePropertyPayload(
  form: EditPropertyFormState,
): UpdatePropertyPayload {
  const configuration: {
    bedrooms?: number;
    bathrooms?: number;
    parkingSpaces?: number;
  } = {};

  const bedrooms = parseOptionalInt(form.bedrooms);
  if (bedrooms !== undefined) configuration.bedrooms = bedrooms;

  const bathrooms = parseOptionalInt(form.bathrooms);
  if (bathrooms !== undefined) configuration.bathrooms = bathrooms;

  const parkingSpaces = parseOptionalInt(form.parkingSpaces);
  if (parkingSpaces !== undefined) configuration.parkingSpaces = parkingSpaces;

  const trimmedSuburbId =
    typeof form.suburbId === 'string' ? form.suburbId.trim() : '';
  const validSuburbId = UUID_REGEX.test(trimmedSuburbId)
    ? trimmedSuburbId
    : undefined;

  const lat = parseOptionalFloat(form.lat);
  const lng = parseOptionalFloat(form.lng);
  const parsedPrice = parseOptionalFloat(form.pricePerWeek);
  const pricePerWeek =
    parsedPrice !== undefined ? Math.round(parsedPrice * 100) : undefined;

  const payload: UpdatePropertyPayload = {
    name: form.name,
    address: form.address,
    postcode: form.postcode,
    ...(lat !== undefined && { lat }),
    ...(lng !== undefined && { lng }),
    description: form.description,
    ...(validSuburbId !== undefined && { suburbId: validSuburbId }),
    ...(form.propertyType ? { propertyType: form.propertyType } : {}),
    ...(form.offeringType ? { offeringType: form.offeringType } : {}),
    ...(form.furnishingType ? { furnishingType: form.furnishingType } : {}),
    ...(form.availableFrom !== undefined
      ? { availableFrom: form.availableFrom }
      : {}),
    ...(parseOptionalInt(form.minimumStay) !== undefined && {
      minimumStay: parseOptionalInt(form.minimumStay),
    }),
    ...(parseOptionalInt(form.maximumStay) !== undefined && {
      maximumStay: parseOptionalInt(form.maximumStay),
    }),
    ...(parseOptionalInt(form.maximumOccupancy) !== undefined && {
      maximumOccupancy: parseOptionalInt(form.maximumOccupancy),
    }),
    ...(pricePerWeek !== undefined && { pricePerWeek }),
    showContactDetails: Boolean(form.showContactDetails),
    ...(Object.keys(configuration).length > 0 && { configuration }),
  };

  return payload;
}
