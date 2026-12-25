import { parseCodeBlockYaml, parseLongDistanceAsKilometers, parseShortDistanceAsMeters, parseCacheSetting, type CachePolicy } from 'places-shared/settings';
import { kmToMeters, type UnitsSystem } from 'places-shared/units';
import { isOneOf, resolveNoteTextValues, type NoteTextResolver } from 'places-shared/utils';

export const DEFINITION_LANGUAGE = 'places-wikipedia-vaultquery';
export const DEFAULT_CACHE_MAX_AGE_MS = 24 * 3_600_000;
export const LANGUAGE_CODE_PATTERN = '[a-z][a-z0-9-]{0,30}';
export const SORT_MODES = ['distance', 'relevance'] as const;
export const COORDINATE_MODES = ['primary', 'secondary', 'all'] as const;

function oneOf<T extends string>(value: unknown, choices: readonly T[], key: string): T {
  if (!isOneOf(choices, value)) throw new Error(`${key} must be ${choices.slice(0, -1).join(', ')}${choices.length > 2 ? ',' : ''} or ${choices[choices.length - 1]}.`);

  return value;
}

export type WikipediaSearch = {
  id: string;
  latitude?: number;
  longitude?: number;
  nearPage?: string;
  bounds?: [west: number, south: number, east: number, north: number];
  radius?: number;
  sort?: typeof SORT_MODES[number];
  coordinateMode?: typeof COORDINATE_MODES[number];
  maxFeatureSize?: number;
  fetchImages?: boolean;
  thumbnailSize?: number;
  fetchSummary?: boolean;
  summaryChars?: number;
  limit: number;
  language: string;
  cachePolicy: CachePolicy;
};

const allowed = new Set(['id', 'location', 'nearPage', 'bounds', 'radius', 'sort', 'coordinateMode',
  'maxFeatureSize', 'fetchImages', 'thumbnailSize', 'fetchSummary', 'summaryChars', 'limit', 'language', 'cache']);

function coordinateNumbers(value: unknown, limits: number[], label: string): number[] {
  const parts: unknown[] = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];

  if (parts.length !== limits.length || parts.some((part, i) =>
    (typeof part !== 'number' && (typeof part !== 'string' || !part.trim())) ||
    !Number.isFinite(Number(part)) || Math.abs(Number(part)) > limits[i])) throw new Error(label);

  return parts.map(Number);
}

function searchArea(parsed: Record<string, unknown>, units: UnitsSystem, required: boolean): Partial<WikipediaSearch> {
  const areas = ['location', 'nearPage', 'bounds'].filter(key => key in parsed).length;

  if (areas === 0 && !required) {
    if ('radius' in parsed) throw new Error('Radius applies to location and nearPage searches.');

    return {};
  }

  if (areas !== 1) throw new Error(required ? 'Specify exactly one of location, nearPage, or bounds.' : 'Specify at most one of location, nearPage, or bounds.');

  if ('bounds' in parsed) {
    if ('radius' in parsed) throw new Error('Radius applies to location and nearPage searches.');
    const [west, south, east, north] = coordinateNumbers(parsed.bounds, [180, 90, 180, 90], 'Expected bounds as [west, south, east, north].');

    if (south >= north || west === east || Math.abs(east - west) === 360) throw new Error('Bounds must enclose an area with south below north.');

    return { bounds: [west, south, east, north] };
  }

  const distance = parseLongDistanceAsKilometers(parsed.radius ?? '10km', units);
  const radius = distance === undefined ? NaN : Number(kmToMeters(distance));

  if (!Number.isFinite(radius) || radius < 10 || radius > 10000) throw new Error('Radius must be from 10m to 10km.');

  if ('nearPage' in parsed) {
    if (typeof parsed.nearPage !== 'string' || !parsed.nearPage.trim()) throw new Error('nearPage requires a Wikipedia article title.');

    return { nearPage: parsed.nearPage.trim(), radius };
  }

  const [latitude, longitude] = coordinateNumbers(parsed.location, [90, 180], 'Location must contain valid latitude, longitude.');

  return { latitude, longitude, radius };
}

function integer(value: unknown, key: string, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${key} must be a positive integer${maximum < Number.MAX_SAFE_INTEGER ? ' up to ' + maximum : ''}.`);
  }

  return value;
}

export type WikipediaSearchSettings = Omit<WikipediaSearch, 'id' | 'cachePolicy'>;

export function parseSearchSettings(parsed: Record<string, unknown>, units: UnitsSystem, areaRequired = true): WikipediaSearchSettings {
  const language = typeof parsed.language === 'string' ? parsed.language.trim().toLowerCase() : 'en';

  if (parsed.language !== undefined && typeof parsed.language !== 'string' || !new RegExp(`^${LANGUAGE_CODE_PATTERN}$`).test(language)) {
    throw new Error('Language must be a Wikipedia language code');
  }

  const result: WikipediaSearchSettings = { ...searchArea(parsed, units, areaRequired), language, limit: integer(parsed.limit ?? 50, 'limit', 500) };

  if ('sort' in parsed) result.sort = oneOf(parsed.sort, SORT_MODES, 'sort');
  if ('coordinateMode' in parsed) result.coordinateMode = oneOf(parsed.coordinateMode, COORDINATE_MODES, 'coordinateMode');

  for (const key of ['fetchImages', 'fetchSummary'] as const) {
    if (!(key in parsed)) continue;
    if (typeof parsed[key] !== 'boolean') throw new Error(`${key} must be true or false.`);
    result[key] = parsed[key];
  }

  if ('thumbnailSize' in parsed) result.thumbnailSize = integer(parsed.thumbnailSize, 'thumbnailSize');
  if ('summaryChars' in parsed) result.summaryChars = integer(parsed.summaryChars, 'summaryChars', 1200);

  if ('maxFeatureSize' in parsed) {
    const raw = parsed.maxFeatureSize;
    const meters = typeof raw === 'number' || typeof raw === 'string' && /^\d*\.?\d+\s*[a-z]*$/i.test(raw.trim())
      ? parseShortDistanceAsMeters(raw, 'metric') : undefined;

    result.maxFeatureSize = integer(meters === undefined ? undefined : Math.round(Number(meters)), 'maxFeatureSize in meters');
  }

  return result;
}

function readDefinition(source: string): Record<string, unknown> {
  const parsed = parseCodeBlockYaml(source);

  for (const key of Object.keys(parsed)) {
    if (!allowed.has(key)) throw new Error(`Unknown Wikipedia search setting: ${key}.`);
  }

  return parsed;
}

function buildDefinition(parsed: Record<string, unknown>, units: UnitsSystem): WikipediaSearch {
  const id = typeof parsed.id === 'string' ? parsed.id.trim() : '';

  if (!id) throw new Error('An id is required. Example: id: scranton');

  return { id, ...parseSearchSettings(parsed, units), cachePolicy: parseCacheSetting(parsed.cache) };
}

export function parseDefinition(source: string, units: UnitsSystem): WikipediaSearch;
export function parseDefinition(source: string, units: UnitsSystem, resolve: NoteTextResolver | undefined): WikipediaSearch | Promise<WikipediaSearch>;

export function parseDefinition(source: string, units: UnitsSystem, resolve?: NoteTextResolver): WikipediaSearch | Promise<WikipediaSearch> {
  const parsed = readDefinition(source);

  if (!resolve) return buildDefinition(parsed, units);

  const original = { ...parsed };

  return resolveNoteTextValues(parsed, [...allowed].filter(key => key !== 'id'), resolve).then(() => {
    for (const key of ['limit', 'thumbnailSize', 'summaryChars', 'fetchImages', 'fetchSummary']) {
      const value = parsed[key];

      if (value === original[key] || typeof value !== 'string') continue;
      if (/^\d+$/.test(value)) parsed[key] = Number(value);
      else if (/^(true|false)$/i.test(value)) parsed[key] = value.toLowerCase() === 'true';
    }

    return buildDefinition(parsed, units);
  });
}
