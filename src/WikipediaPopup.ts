import type { PopupDomRenderer } from 'places-shared/map';
import { Notice } from 'obsidian';
import { renderKnapTemplate } from 'places-shared/services';
import { getErrorMessage, isRecord } from 'places-shared/utils';
import { httpsUrl } from './WikipediaClient';
import type { WikipediaClient } from './WikipediaClient';
import { formatKmInSystem, formatMetersInSystem, feetToMiles, meters, metersToFeet, metersToKm, type Meters, type UnitsSystem } from 'places-shared/units';
import { POPUP_RENDERER_ID } from './CodeBlockDefinitions';
import { articleUrlKey, type WikipediaNoteArticle, type WikipediaNotes } from './WikipediaNotes';

export interface WikipediaPopupOptions {
  notes?: WikipediaNotes;
  client?: Pick<WikipediaClient, 'details'>;
  getUnits: () => UnitsSystem;
  readTemplate?: (reference: string, sourcePath?: string) => Promise<string>;
}

export function createWikipediaPopupRenderer({ notes, client, getUnits, readTemplate }: WikipediaPopupOptions): PopupDomRenderer {
  return {
    id: POPUP_RENDERER_ID,
    description: 'Article thumbnail, introduction, distance, link and place note action. Use options.templateFile for a custom layout',
    kind: 'dom',
    async render({ container, context, options, target, setNoteAction, markdownSourcePath, onDispose, renderMarkdown }) {
      let row = isRecord(context.row) ? { ...context, ...context.row } : context;

      if (client && target?.kind === 'feature' && row.description === undefined && row.thumbnail_url === undefined && typeof row.wiki === 'string' && typeof row.page_id === 'number') {
        const abort = new AbortController();

        onDispose?.(() => abort.abort());

        const details = await client.details(row.wiki, row.page_id, abort.signal).catch(() => undefined);

        if (details) row = { ...row, ...details };

        if (abort.signal.aborted) return;
      }

      const url = httpsUrl(row.url);

      if (!url) throw new Error('wikipedia.summary requires an HTTPS article URL.');
      const root = container.createDiv({ cls: 'places-wikipedia-popup' });
      const distanceText = typeof row.distance_m === 'number' && Number.isFinite(row.distance_m) && row.distance_m >= 0
        ? formatDistance(meters(row.distance_m), options?.units === 'imperial' || options?.units === 'metric' ? options.units : getUnits()) : undefined;

      if (typeof options?.templateFile === 'string' && options.templateFile.trim()) {
        if (!readTemplate) throw new Error('wikipedia.summary cannot read template files here.');
        const template = await readTemplate(options.templateFile, markdownSourcePath ?? target?.markdownSourcePath);

        await renderMarkdown(await renderKnapTemplate(template, { ...row, url, distance: distanceText }), root);
      } else renderSummaryLayout(root, row, url, distanceText);

      const place = target?.kind === 'place' ? target.place : undefined;
      const latitude = typeof row.latitude === 'number' ? row.latitude : place?.latitude;
      const longitude = typeof row.longitude === 'number' ? row.longitude : place?.longitude;
      const title = typeof row.title === 'string' ? row.title.trim() : place?.name.trim();

      if (notes?.available && title && articleUrlKey(url)
        && typeof latitude === 'number' && Number.isFinite(latitude) && Math.abs(latitude) <= 90
        && typeof longitude === 'number' && Number.isFinite(longitude) && Math.abs(longitude) <= 180) {
        const article: WikipediaNoteArticle = { title, latitude, longitude, url,
          description: typeof row.description === 'string' ? row.description : undefined,
          wiki: typeof row.wiki === 'string' ? row.wiki : undefined,
          coordinateId: row.coordinate_kind === 'secondary' && typeof row.coordinate_id === 'string' ? row.coordinate_id : undefined,
          pageId: typeof row.page_id === 'number' ? row.page_id : undefined };
        setNoteAction({
          hasNote: () => Boolean(notes.findExisting(article)),
          createOrOpen: async () => {
            try {
              await notes.createOrOpen(article, markdownSourcePath ?? target?.markdownSourcePath, options?.includeSummary !== false);
            } catch (error) {
              new Notice(`Could not create or open the place note: ${getErrorMessage(error)}`);
            }
          },
        });
      }
    },
  };
}

function renderSummaryLayout(root: HTMLElement, row: Record<string, unknown>, url: string, distanceText: string | undefined): void {
  const thumbnail = httpsUrl(row.thumbnail_url);

  if (thumbnail) {
    const frame = root.createEl('a');

    frame.href = httpsUrl(row.thumbnail_page_url) ?? url;
    frame.target = '_blank';
    frame.rel = 'noopener noreferrer';
    frame.title = 'View image and credits';
    const image = frame.createEl('img');

    image.src = thumbnail;
    image.alt = typeof row.title === 'string' ? row.title : 'Wikipedia image';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => frame.remove(), { once: true });
  }

  if (typeof row.description === 'string' && row.description.trim()) {
    const summary = root.createEl('p');

    summary.textContent = row.description;
  }

  if (distanceText) {
    const distance = root.createEl('p');

    distance.className = 'places-wikipedia-distance places-popup-meta';
    distance.textContent = `${distanceText} from search center`;
  }

  const link = root.createEl('a');

  link.href = url;
  link.textContent = row.coordinate_kind === 'secondary' && typeof row.article_title === 'string'
    ? `Read ${row.article_title} on Wikipedia` : 'Read on Wikipedia';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'external-link';
}

function formatDistance(distance: Meters, units: UnitsSystem): string {
  const far = units === 'imperial' ? feetToMiles(metersToFeet(distance)) >= 1 : distance >= 1000;

  return far ? formatKmInSystem(metersToKm(distance), units, 1) : formatMetersInSystem(distance, units);
}
