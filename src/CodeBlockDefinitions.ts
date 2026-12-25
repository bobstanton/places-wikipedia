import type { CodeBlockDefinition, CodeBlockHighlightConfig } from "places-shared/obsidian/services";
import type { ProviderDefinitionCompletionConfig } from 'vaultquery/provider-types';
import { CACHE_PARAMETER_DESCRIPTION, CACHE_PARAMETER_VALUES, CACHE_VALUE_SUGGESTIONS } from 'places-shared/settings';
import { completionDetail, parameterDefaults, parameterValueOptions } from 'places-shared/services';
import { COORDINATE_MODES, DEFINITION_LANGUAGE, SORT_MODES } from './Definition';

export const POPUP_RENDERER_ID = 'wikipedia.summary';

export const LANGUAGES: Record<string, string> = {
  en: 'English', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', ja: 'Japanese', zh: 'Chinese',
};

export const SEARCH_VALUE_DETAILS: Record<string, Record<string, string>> = {
  language: LANGUAGES,
  sort: { distance: 'Nearest to the search center first', relevance: 'Most relevant articles first' },
  coordinateMode: {
    primary: 'Locations of article subjects',
    secondary: 'Other places mentioned in articles',
    all: 'Article subjects and other places mentioned',
  },
};

export const WIKIPEDIA_BLOCK: CodeBlockDefinition = {
  type: DEFINITION_LANGUAGE,
  description: 'Populate wiki_places with nearby articles',
  parameters: [
    { name: 'id', description: 'Required; unique across searches', values: { examples: ['scranton'] } },
    { name: 'location', description: 'Search center as latitude, longitude', values: { examples: ['41.408, -75.662'] } },
    { name: 'nearPage', description: 'Center the search on a geotagged article', values: { examples: ['Scranton, Pennsylvania'] } },
    { name: 'bounds', description: 'Search a rectangle [west, south, east, north]', blockExample: true, values: { examples: ['[-75.676, 41.398, -75.649, 41.419]'] } },
    { name: 'sort', description: 'How to rank articles before applying the limit', values: { choices: [...SORT_MODES], default: 'distance' } },
    { name: 'coordinateMode', description: 'Which article coordinates to include', values: { choices: [...COORDINATE_MODES], default: 'primary' } },
    { name: 'maxFeatureSize', description: 'Maximum reported size of a feature. Bare numbers use meters', values: { examples: ['500m', '1.25mi'] } },
    { name: 'fetchImages', description: 'Request article thumbnails and image credit links', values: { choices: ['true', 'false'], default: 'true' } },
    { name: 'thumbnailSize', description: 'Requested maximum thumbnail width in pixels', values: { examples: ['128', '240', '400'], default: '400' } },
    { name: 'fetchSummary', description: 'Request the article introduction', values: { choices: ['true', 'false'], default: 'true' } },
    { name: 'summaryChars', description: 'Approximate introduction length in characters (1–1200)', values: { examples: ['250', '500', '1200'] } },
    { name: 'radius', description: '10m to 10km. Bare numbers use Places units', values: { examples: ['500m', '5km', '3mi', '10km'], default: '10km' } },
    { name: 'limit', description: '1 to 500 geographic results', values: { examples: ['10', '50', '100', '500'], default: '50' } },
    { name: 'language', description: 'Language code for the article edition', values: { examples: Object.keys(LANGUAGES), default: 'en' } },
    { name: 'cache', description: CACHE_PARAMETER_DESCRIPTION, values: CACHE_PARAMETER_VALUES },
  ],
};

export const WIKIPEDIA_COMPLETIONS: ProviderDefinitionCompletionConfig = {
  keys: WIKIPEDIA_BLOCK.parameters.map(parameter => ({ label: parameter.name, detail: parameter.description })),
  values: {
    ...Object.fromEntries(WIKIPEDIA_BLOCK.parameters.map(parameter => {
      const values = parameter.values;
      const defaults = parameterDefaults(values);

      return [parameter.name.toLowerCase(), parameterValueOptions(values).map(label => ({
        label,
        detail: completionDetail(SEARCH_VALUE_DETAILS[parameter.name]?.[label], defaults.includes(label)),
      }))];
    })),
    cache: CACHE_VALUE_SUGGESTIONS.map(({ value, detail }) => ({ label: value, detail })),
  },
};

export const WIKIPEDIA_HIGHLIGHTS: CodeBlockHighlightConfig[] = [{
  blockType: DEFINITION_LANGUAGE,
  validKeys: WIKIPEDIA_BLOCK.parameters.map(parameter => parameter.name),
  valueDetails: SEARCH_VALUE_DETAILS,
}, {
  blockType: 'places',
  validKeys: [],
  nestedKeys: {
    [`content.options.${POPUP_RENDERER_ID}`]: [
      { name: 'units', description: 'Distance units. Inherits the Places setting' },
      { name: 'templateFile', description: 'Vault template that replaces the popup layout' },
      { name: 'includeSummary', description: 'Include the article introduction in new notes', defaultValue: 'true' },
    ],
  },
  knownValues: { [`content.options.${POPUP_RENDERER_ID}.units`]: ['metric', 'imperial'],
    [`content.options.${POPUP_RENDERER_ID}.includeSummary`]: ['true', 'false'] },
}];
