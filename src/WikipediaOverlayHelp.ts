import type { ManagedOverlayPreset } from 'places-shared/overlay';
import { createOverlayPresetHelp, renderPlacesExample, renderOverlayParameterTable } from 'places-shared/obsidian/ui';

export function createWikipediaOverlayHelp(preset: ManagedOverlayPreset) {
  return createOverlayPresetHelp('places-wikipedia-help', [preset], 'Wikipedia overlay preset', container => {
    renderPlacesExample(container, 'overlays:\n  - preset: articles-wikipedia\n    parameters:\n      nearPage: Scranton, Pennsylvania\n      radius: 2km');
    container.createEl('p', { text: 'Set one of location, bounds, or nearPage for a fixed search area. With no fixed area, the initial search uses the map view. After moving the map, select Search Wikipedia in this area.' });
    renderOverlayParameterTable(container, preset.parameters ?? []);
  });
}
