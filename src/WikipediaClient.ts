import { type RequestUrlResponse, isRecord } from 'places-shared/utils';
import { DEFAULT_CACHE_MAX_AGE_MS, LANGUAGE_CODE_PATTERN, type WikipediaSearch } from './Definition';
import { cachePolicyRetention, isCacheEntryStale, providerExpiresAt } from 'places-shared/settings';

export interface WikipediaArticle {
  wiki: string;
  page_id: number;
  article_title: string;
  coordinate_id: string;
  coordinate_kind: 'primary' | 'secondary';
  coordinate_name: string | null;
  dimension_m: number | null;
  search_rank: number;
  title: string;
  location: string;
  latitude: number;
  longitude: number;
  distance_m: number;
  type: string | null;
  country: string | null;
  region: string | null;
  url: string;
  description: string | null;
  thumbnail_url: string | null;
  thumbnail_page_url: string | null;
}

export interface WikipediaDetails {
  url?: string;
  description: string | null;
  thumbnail_url: string | null;
  thumbnail_page_url: string | null;
}

export interface WikipediaResult {
  articles: WikipediaArticle[];
  asOf: number;
  expiresAt?: number;
}

export type HttpResponse = Pick<RequestUrlResponse, 'status' | 'headers' | 'json'>;

export type WikipediaTransport = (url: string) => Promise<HttpResponse>;

interface PendingSearch {
  promise: Promise<WikipediaResult>;
  controller: AbortController;
  readers: number;
}

// The transport is supplied by the Obsidian host; this class also runs in tests.
const WIKI_ORIGIN = new RegExp(`^https://${LANGUAGE_CODE_PATTERN}\\.wikipedia\\.org$`);

export function articleIdentity(wiki: string, pageId: number): string {
  return `${wiki}/?curid=${pageId}`;
}

export class WikipediaClient {
  private readonly cached = new Map<string, { result: WikipediaResult; retention?: 'forever' }>();
  private readonly pending = new Map<string, PendingSearch>();
  private readonly blockedUntil = new Map<string, number>();
  private readonly cachedDetails = new Map<string, { details: WikipediaDetails; asOf: number }>();
  private readonly pendingDetails = new Map<string, Promise<WikipediaDetails>>();
  private readonly lifetime = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;

  constructor(private readonly transport: WikipediaTransport, private readonly now = Date.now) {}

  async search(search: WikipediaSearch, signal?: AbortSignal, forceRefresh = false): Promise<WikipediaResult> {
    signal?.throwIfAborted();
    this.checkActive();
    const { id: _id, ...parameters } = search;
    const key = JSON.stringify(parameters);
    const cached = this.cached.get(key);

    if (!forceRefresh && search.cachePolicy.enabled && cached && !isCacheEntryStale(search.cachePolicy, cached.result.asOf, DEFAULT_CACHE_MAX_AGE_MS, this.now())) return cached.result;
    let pending = this.pending.get(key);

    if (!pending) {
      // Serialize requests across searches, as recommended by Wikimedia.
      const controller = new AbortController();
      const promise = this.queue.then(() => this.loadArticles(search, controller.signal)).then(result => {
        controller.signal.throwIfAborted();

        if (search.cachePolicy.enabled) {
          this.cached.delete(key);
          this.cached.set(key, { result, retention: cachePolicyRetention(search.cachePolicy) });
          const ordinary = [...this.cached].filter(([, entry]) => entry.retention !== 'forever');

          for (const [oldest] of ordinary.slice(0, Math.max(0, ordinary.length - 50))) this.cached.delete(oldest);
        }

        return result;
      });

      pending = { promise, controller, readers: 0 };
      this.pending.set(key, pending);
      const operation = pending;

      this.queue = promise.catch(() => undefined).finally(() => {
        if (this.pending.get(key) === operation) this.pending.delete(key);
      });
    }

    pending.readers++;

    try {
      const result = await abortable(pending.promise, signal);

      signal?.throwIfAborted();
      this.checkActive();

      return result;
    } finally {
      if (--pending.readers === 0) {
        pending.controller.abort();
        if (this.pending.get(key) === pending) this.pending.delete(key);
      }
    }
  }

  async details(wiki: string, pageId: number, signal?: AbortSignal): Promise<WikipediaDetails> {
    signal?.throwIfAborted();
    this.checkActive();
    if (!WIKI_ORIGIN.test(wiki) || !Number.isSafeInteger(pageId) || pageId <= 0) throw new Error('A Wikipedia article is required.');
    const key = articleIdentity(wiki, pageId);
    const cached = this.cachedDetails.get(key);

    if (cached && this.now() - cached.asOf < DEFAULT_CACHE_MAX_AGE_MS) return cached.details;
    let pending = this.pendingDetails.get(key);

    if (!pending) {
      const load = this.queue.then(async () => {
        const details: WikipediaDetails = { description: null, thumbnail_url: null, thumbnail_page_url: null };
        const parameters = { pageids: String(pageId), prop: 'info|extracts|pageimages', inprop: 'url', exintro: '1', explaintext: '1', exsentences: '2', piprop: 'thumbnail|name', pilicense: 'free', pithumbsize: '400' };

        await this.pages(wiki, parameters, this.lifetime.signal, page => {
          if (page.pageid === pageId) enrichArticle(details, page, wiki);
        });
        this.cachedDetails.delete(key);
        this.cachedDetails.set(key, { details, asOf: this.now() });
        for (const oldest of [...this.cachedDetails.keys()].slice(0, Math.max(0, this.cachedDetails.size - 200))) this.cachedDetails.delete(oldest);

        return details;
      });

      pending = load;
      this.pendingDetails.set(key, load);
      this.queue = load.catch(() => undefined).finally(() => {
        if (this.pendingDetails.get(key) === load) this.pendingDetails.delete(key);
      });
    }

    return abortable(pending, signal);
  }

  dispose(): void {
    this.disposed = true;
    this.lifetime.abort();
    this.pendingDetails.clear();
    this.cachedDetails.clear();
    for (const pending of this.pending.values()) pending.controller.abort();
    this.pending.clear();
    this.cached.clear();
  }

  private checkActive(): void {
    if (this.disposed) throw new Error('Wikipedia provider has unloaded.');
  }

  private async loadArticles(search: WikipediaSearch, signal: AbortSignal): Promise<WikipediaResult> {
    const wiki = `https://${search.language}.wikipedia.org`;
    const area: Record<string, string> = {};

    if (search.bounds) {
      const [west, south, east, north] = search.bounds;

      area.gsbbox = [north, west, south, east].join('|');
    } else {
      if (search.nearPage) area.gspage = search.nearPage;
      else area.gscoord = `${search.latitude}|${search.longitude}`;
      area.gsradius = String(Math.round(search.radius ?? 10000));
    }

    const nearby = await this.query(wiki, {
      list: 'geosearch', ...area, gslimit: String(search.limit), gssort: search.sort ?? 'distance',
      gsprimary: search.coordinateMode ?? 'primary', gsnamespace: '0', gsglobe: 'earth',
      gsprop: 'type|country|region|name|dim',
      ...(search.maxFeatureSize === undefined ? {} : { gsmaxdim: String(search.maxFeatureSize) }),
    }, signal);
    const query = isRecord(nearby.query) ? nearby.query : {};

    if (!Array.isArray(query.geosearch)) throw new Error('Wikipedia returned no geosearch result array.');
    const articles: WikipediaArticle[] = [];
    const byPage = new Map<number, WikipediaArticle[]>();

    for (const [index, value] of query.geosearch.entries()) {
      const article = parseArticle(value, wiki, index + 1);
      const locations = byPage.get(article.page_id) ?? [];

      if (locations.some(row => row.coordinate_id === article.coordinate_id)) continue;
      locations.push(article);
      byPage.set(article.page_id, locations);
      articles.push(article);
    }

    const withSummary = search.fetchSummary !== false;
    const withImages = search.fetchImages !== false;
    const ids = withSummary || withImages ? [...byPage.keys()] : [];
    const batchSize = withSummary ? 20 : 50;

    for (let start = 0; start < ids.length; start += batchSize) {
      const parameters: Record<string, string> = {
        pageids: ids.slice(start, start + batchSize).join('|'),
        prop: ['info', ...(withSummary ? ['extracts'] : []), ...(withImages ? ['pageimages'] : [])].join('|'),
        inprop: 'url',
      };

      if (withSummary) {
        Object.assign(parameters, { exintro: '1', explaintext: '1', exlimit: 'max' });
        if (search.summaryChars === undefined) parameters.exsentences = '2';
        else parameters.exchars = String(search.summaryChars);
      }

      if (withImages) Object.assign(parameters, { piprop: 'thumbnail|name', pilicense: 'free', pithumbsize: String(search.thumbnailSize ?? 400) });

      await this.pages(wiki, parameters, signal, page => {
        if (typeof page.pageid === 'number') {
          for (const article of byPage.get(page.pageid) ?? []) enrichArticle(article, page, wiki);
        }
      });
    }

    this.checkActive();
    const asOf = this.now();

    return { articles, asOf, expiresAt: providerExpiresAt(search.cachePolicy, asOf, DEFAULT_CACHE_MAX_AGE_MS) };
  }

  private async pages(wiki: string, parameters: Record<string, string>, signal: AbortSignal, visit: (page: Record<string, unknown>) => void): Promise<void> {
    const seen = new Set<string>();
    let continuation: Record<string, string> = {};

    do {
      const result = await this.query(wiki, { ...parameters, ...continuation }, signal);
      const details = isRecord(result.query) ? result.query : {};

      if (!Array.isArray(details.pages)) throw new Error('Wikipedia returned no article details array.');

      for (const page of details.pages) {
        if (!isRecord(page)) throw new Error('Wikipedia returned invalid article details.');
        visit(page);
      }

      continuation = {};

      if (isRecord(result.continue)) {
        for (const [key, value] of Object.entries(result.continue)) {
          if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Invalid Wikipedia continuation.');
          continuation[key] = String(value);
        }

        const token = JSON.stringify(continuation);

        if (seen.has(token) || seen.size >= 100) throw new Error('Wikipedia repeated its continuation.');
        seen.add(token);
      }
    } while (Object.keys(continuation).length);
  }

  private async query(wiki: string, parameters: Record<string, string>, signal: AbortSignal): Promise<Record<string, unknown>> {
    this.checkActive();
    signal.throwIfAborted();
    const until = this.blockedUntil.get(wiki) ?? 0;

    if (until > this.now()) throw new Error(`Wikipedia requests paused until ${new Date(until).toISOString()}.`);
    const url = new URL('/w/api.php', wiki);

    url.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', maxlag: '5', ...parameters }).toString();
    const response = await this.transport(url.href);

    this.checkActive();
    signal.throwIfAborted();
    const data = response.json;
    const apiError = isRecord(data) && isRecord(data.error) ? data.error : undefined;

    if (response.status === 429 || response.status === 503 || apiError?.code === 'maxlag' || apiError?.code === 'ratelimited') {
      const header = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'retry-after')?.[1];
      const retryMs = header && /^\d+$/.test(header) ? Number(header) * 1000 : header ? Date.parse(header) - this.now() : 60_000;

      this.blockedUntil.set(wiki, this.now() + (Number.isFinite(retryMs) ? Math.max(1000, retryMs) : 60_000));
    }

    if (response.status < 200 || response.status >= 300) throw new Error(`Wikipedia request returned HTTP ${response.status}.`);
    if (!isRecord(data)) throw new Error('Wikipedia returned an invalid API response.');
    if (apiError) throw new Error(`Wikipedia: ${text(apiError.info) ?? text(apiError.code) ?? 'API request failed'}`);

    return data;
  }
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('Wikipedia search canceled.'));

    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function parseArticle(value: unknown, wiki: string, rank: number): WikipediaArticle {
  if (!isRecord(value) || typeof value.pageid !== 'number' || !Number.isInteger(value.pageid) || value.pageid <= 0
    || typeof value.title !== 'string' || !finite(value.lat) || Math.abs(value.lat) > 90
    || !finite(value.lon) || Math.abs(value.lon) > 180 || !finite(value.dist) || value.dist < 0) {
    throw new Error('Wikipedia returned an invalid geographic result.');
  }

  const secondary = value.primary === false || 'secondary' in value;
  const name = text(value.name);
  const coordinateId = secondary ? JSON.stringify([value.lat, value.lon, name]) : 'primary';

  return {
    wiki, page_id: value.pageid, article_title: value.title, search_rank: rank,
    title: secondary ? name ?? `${value.title} (${value.lat}, ${value.lon})` : value.title,
    coordinate_id: coordinateId, coordinate_kind: secondary ? 'secondary' : 'primary', coordinate_name: name,
    dimension_m: finite(value.dim) ? value.dim : null,
    latitude: value.lat, longitude: value.lon, location: `${value.lat}, ${value.lon}`, distance_m: value.dist,
    type: text(value.type), country: text(value.country), region: text(value.region),
    url: `${wiki}/wiki/${encodeURIComponent(value.title.replace(/ /g, '_'))}`, description: null, thumbnail_url: null, thumbnail_page_url: null,
  };
}

function enrichArticle(article: WikipediaDetails, page: Record<string, unknown>, wiki: string): void {
  if (typeof page.fullurl === 'string') article.url = httpsUrl(page.fullurl) ?? article.url;
  if (typeof page.extract === 'string') article.description = text(page.extract);
  if (isRecord(page.thumbnail)) article.thumbnail_url = httpsUrl(page.thumbnail.source);

  if (typeof page.pageimage === 'string' && page.pageimage) {
    article.thumbnail_page_url = `${wiki}/wiki/File:${encodeURIComponent(page.pageimage.replace(/ /g, '_'))}`;
  }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  try {
    const url = new URL(value);

    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
