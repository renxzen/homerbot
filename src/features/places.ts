export interface PlaceSearchResult {
  name: string;
  address: string;
  distanceMeters?: number;
  openNow?: boolean;
  rating?: number;
  ratingCount?: number;
  priceLevel?: string;
  phone?: string;
  googleMapsUrl?: string;
}

export interface PlacesSearchParams {
  query: string;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  openNow?: boolean;
  maxResults?: number;
  timeoutMs?: number;
}

export interface PlacesService {
  isConfigured(): boolean;
  searchText(params: PlacesSearchParams): Promise<PlaceSearchResult[]>;
}

const DEFAULT_PLACES_TIMEOUT_MS = 10_000;
const PLACES_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const FIELD_MASK = [
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.currentOpeningHours.openNow',
  'places.priceLevel',
  'places.nationalPhoneNumber',
  'places.googleMapsUri',
].join(',');

const PRICE_LEVEL_LABELS: Record<string, string> = {
  PRICE_LEVEL_FREE: 'Free',
  PRICE_LEVEL_INEXPENSIVE: '$',
  PRICE_LEVEL_MODERATE: '$$',
  PRICE_LEVEL_EXPENSIVE: '$$$',
  PRICE_LEVEL_VERY_EXPENSIVE: '$$$$',
};

interface GooglePlaceItem {
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean };
  priceLevel?: string;
  nationalPhoneNumber?: string;
  googleMapsUri?: string;
}

interface GooglePlacesResponse {
  places?: GooglePlaceItem[];
  error?: { message?: string };
}

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export async function searchGooglePlaces(
  apiKey: string,
  params: PlacesSearchParams,
): Promise<PlaceSearchResult[]> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('GOOGLE_MAPS_API_KEY is not configured in .env');
  }
  const textQuery = params.query.trim();
  if (!textQuery) {
    throw new Error('Place search query is required');
  }

  const maxResultCount = Math.max(1, Math.min(10, Math.round(params.maxResults ?? 5)));
  const body: Record<string, unknown> = {
    textQuery,
    maxResultCount,
  };

  if (typeof params.openNow === 'boolean') {
    body.openNow = params.openNow;
  }

  const hasCoords =
    typeof params.latitude === 'number' &&
    Number.isFinite(params.latitude) &&
    typeof params.longitude === 'number' &&
    Number.isFinite(params.longitude);

  if (hasCoords) {
    const radius = Math.max(100, Math.min(50_000, params.radiusMeters ?? 3_000));
    body.locationBias = {
      circle: {
        center: { latitude: params.latitude, longitude: params.longitude },
        radius,
      },
    };
  }

  const response = await fetch(PLACES_SEARCH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': FIELD_MASK,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_PLACES_TIMEOUT_MS),
  });

  const rawText = await response.text();
  if (!response.ok) {
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`Google Places HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`);
  }

  let data: GooglePlacesResponse;
  try {
    data = JSON.parse(rawText) as GooglePlacesResponse;
  } catch {
    throw new Error('Google Places returned invalid JSON');
  }

  if (data.error?.message) {
    throw new Error(`Google Places error: ${data.error.message}`);
  }

  return (data.places ?? [])
    .map((p): PlaceSearchResult => {
      const distanceMeters =
        hasCoords &&
        typeof p.location?.latitude === 'number' &&
        typeof p.location?.longitude === 'number'
          ? haversineMeters(
              params.latitude!,
              params.longitude!,
              p.location.latitude,
              p.location.longitude,
            )
          : undefined;

      return {
        name: p.displayName?.text || 'Unnamed place',
        address: p.formattedAddress || '',
        ...(distanceMeters !== undefined ? { distanceMeters } : {}),
        ...(typeof p.currentOpeningHours?.openNow === 'boolean'
          ? { openNow: p.currentOpeningHours.openNow }
          : {}),
        ...(typeof p.rating === 'number' ? { rating: p.rating } : {}),
        ...(typeof p.userRatingCount === 'number' ? { ratingCount: p.userRatingCount } : {}),
        ...(p.priceLevel && PRICE_LEVEL_LABELS[p.priceLevel]
          ? { priceLevel: PRICE_LEVEL_LABELS[p.priceLevel] }
          : {}),
        ...(p.nationalPhoneNumber ? { phone: p.nationalPhoneNumber } : {}),
        ...(p.googleMapsUri ? { googleMapsUrl: p.googleMapsUri } : {}),
      };
    })
    .slice(0, maxResultCount);
}

export function createPlacesService(options: { apiKey: string }): PlacesService {
  const apiKey = options.apiKey.trim();
  return {
    isConfigured: () => apiKey.length > 0,
    searchText: (params) => searchGooglePlaces(apiKey, params),
  };
}
