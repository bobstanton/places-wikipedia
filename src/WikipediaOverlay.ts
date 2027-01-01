import type { Feature, Point } from 'geojson';
import type { ManagedOverlayPreset, OverlayOutput, OverlayParameterDefinition, OverlayUpdate } from 'places-shared/overlay';
import { DistanceCalculator } from 'places-shared/geo';
import { resolveMarkerIcon, WAYPOINT_ICON_PROPERTY } from 'places-shared/map';
import { GENERATED_OVERLAY_PROPERTY } from 'places-shared/services';
import { COORDINATE_MODES, SORT_MODES, parseSearchSettings } from './Definition';
import type { WikipediaSearch } from './Definition';
import { LANGUAGES, POPUP_RENDERER_ID, SEARCH_VALUE_DETAILS } from './CodeBlockDefinitions';
import { articleIdentity, type WikipediaArticle, type WikipediaClient } from './WikipediaClient';

export const OVERLAY_PRESET_ID = 'articles-wikipedia';

type Box = NonNullable<WikipediaSearch['bounds']>;

const MAX_BOX_KM2 = 360;
const MIN_BOX_KM2 = 0.0002;
const MAX_RADIUS_M = 10000;
const MIN_RADIUS_M = 10;
const SEARCH_ACTION = { id: 'search', label: 'Search Wikipedia in this area', icon: 'book-open' };

const PARAMETERS: readonly OverlayParameterDefinition[] = [
  { key: 'language', label: 'Article language', description: 'Language code for the article edition, including unlisted editions', type: 'choice', allowCustom: true, defaultValue: 'en', choices: Object.entries(LANGUAGES).map(([id, label]) => ({ id, label })) },
  { key: 'icon', label: 'Marker icon', description: 'Emoji drawn for each article', type: 'string', get defaultValue() { return resolveMarkerIcon(); } },
  { key: 'limit', label: 'Articles per search', description: 'Articles per search, from 1 to 500', type: 'number', min: 1, max: 500, defaultValue: 50 },
  { key: 'sort', label: 'Ranking applied before the limit', description: 'How to rank articles before applying the limit', type: 'choice', defaultValue: 'relevance', choices: SORT_MODES.map(id => ({ id, label: SEARCH_VALUE_DETAILS.sort[id] })) },
  { key: 'maxFeatureSize', label: 'Largest feature', description: 'Hide features above this size. Bare numbers use meters', examples: ['1.25mi'], type: 'distance' },
  { key: 'coordinateMode', label: 'Coordinates', description: 'Which article coordinates to include', type: 'choice', defaultValue: 'primary', choices: COORDINATE_MODES.map(id => ({ id, label: SEARCH_VALUE_DETAILS.coordinateMode[id] })) },
  { key: 'location', label: 'Fixed center', description: 'Latitude, longitude of the search center', examples: ['41.408, -75.662'], type: 'string' },
  { key: 'radius', label: 'Radius', description: '10m to 10km around location or nearPage. Defaults to 10km for a fixed circle', examples: ['2km', '10km'], type: 'distance' },
  { key: 'bounds', label: 'Fixed rectangle', description: '[west, south, east, north]', examples: ['[-75.70, 41.38, -75.62, 41.44]'], type: 'json' },
  { key: 'nearPage', label: 'Fixed center article', description: 'Title of a geotagged article in the selected edition', examples: ['Scranton, Pennsylvania'], type: 'string' },
];

function boxAreaKm2([west, south, east, north]: Box): number {
  const latitude = (south + north) / 2;
  const width = DistanceCalculator.calculateDistanceBetween({ latitude, longitude: west }, { latitude, longitude: east });
  const height = DistanceCalculator.calculateDistanceBetween({ latitude: south, longitude: west }, { latitude: north, longitude: west });

  return Number(width) * Number(height);
}

export function viewportSearchArea(view: Readonly<Box>): Pick<WikipediaSearch, 'bounds' | 'latitude' | 'longitude' | 'radius'> | undefined {
  const box: Box = [view[0], Math.max(-90, view[1]), view[2], Math.min(90, view[3])];

  if (!box.every(Number.isFinite) || box[0] >= box[2] || box[1] >= box[3]) return undefined;
  const large = box[2] - box[0] > 1 || box[3] - box[1] > 1 || boxAreaKm2(box) > MAX_BOX_KM2;

  if (!large && boxAreaKm2(box) >= MIN_BOX_KM2) return { bounds: box };

  return { latitude: (box[1] + box[3]) / 2, longitude: (box[0] + box[2]) / 2, radius: large ? MAX_RADIUS_M : MIN_RADIUS_M };
}

function articleKey(article: WikipediaArticle): string {
  return `${articleIdentity(article.wiki, article.page_id)}#${article.coordinate_id}`;
}

function articleFeature(article: WikipediaArticle, withDistance: boolean, icon: string): Feature<Point> {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [article.longitude, article.latitude] },
    properties: {
      name: article.title, title: article.title, url: article.url, wiki: article.wiki, page_id: article.page_id, article_title: article.article_title,
      coordinate_id: article.coordinate_id, coordinate_kind: article.coordinate_kind, latitude: article.latitude, longitude: article.longitude,
      ...(withDistance ? { distance_m: article.distance_m } : {}),
      [GENERATED_OVERLAY_PROPERTY]: true,
      [WAYPOINT_ICON_PROPERTY]: icon,
    },
  };
}

function articleOutput(features: Feature<Point>[]): OverlayOutput {
  return {
    id: 'articles', boundsPolicy: 'exclude',
    content: { type: 'geojson', source: OVERLAY_PRESET_ID, geojson: { type: 'FeatureCollection', features }, popup: { content: [{ type: 'renderer', rendererId: POPUP_RENDERER_ID }] } },
  };
}

export function createWikipediaOverlayPreset(client: WikipediaClient): ManagedOverlayPreset {
  return {
    kind: 'managed', provider: 'wikipedia', id: OVERLAY_PRESET_ID, description: 'Geotagged articles', parameters: PARAMETERS,
    create(selection) {
      const search: WikipediaSearch = { id: OVERLAY_PRESET_ID, ...parseSearchSettings({ ...selection.parameters }, selection.units, false), fetchImages: false, fetchSummary: false, cachePolicy: selection.cachePolicy };
      const icon = resolveMarkerIcon(typeof selection.parameters.icon === 'string' ? selection.parameters.icon.trim() : undefined);
      const metadata = { title: 'Wikipedia', attribution: 'Wikipedia', fields: [] };

      if (search.bounds || search.nearPage !== undefined || search.latitude !== undefined) {
        return { initial: [], async load({ signal, forceRefresh }): Promise<OverlayUpdate> {
          const { articles } = await client.search(search, signal, forceRefresh);

          return { outputs: [articleOutput(articles.map(article => articleFeature(article, !search.bounds, icon)))], metadata: { ...metadata, status: articles.length ? 'ready' : 'empty' } };
        } };
      }

      return { initial: [], actions: [SEARCH_ACTION], async load({ viewport, signal, forceRefresh, reason }): Promise<OverlayUpdate> {
        if (!viewport) return {};
        const found = new Map<string, Feature<Point>>();

        for (const view of viewport.bounds) {
          const area = viewportSearchArea(view);

          if (!area) continue;
          const { articles } = await client.search({ ...search, ...area }, signal, forceRefresh || reason === 'action');

          for (const article of articles) found.set(articleKey(article), articleFeature(article, false, icon));
        }

        return { outputs: [articleOutput([...found.values()])], metadata: { ...metadata, status: found.size ? 'ready' : 'empty' } };
      } };
    },
  };
}
