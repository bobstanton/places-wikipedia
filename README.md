# Places - Wikipedia

Find nearby Wikipedia articles on a map or query article locations with [VaultQuery](https://community.obsidian.md/plugins/vaultquery).

This is not a stand-alone plugin, to use, install along side [Places](https://community.obsidian.md/plugins/places).

See the [sandbox](https://sandbox.places.md/) for interactive examples, configuration options, and usage details.


Query directly from a map:

```places
overlays:
  - preset: articles-wikipedia
    parameters:
      language: en
      limit: 100
      maxFeatureSize: 1.25mi
```

Or populate a table:

```places-wikipedia-vaultquery
id: scranton
location: 41.408, -75.662
```

Then display results on a map:

```places
query: |
  SELECT *
  FROM wiki_places
  WHERE search_id = 'scranton'
  ORDER BY search_rank
popup:
  content:
    - renderer: wikipedia.summary
```

## Search settings


| Setting          | Description                                                                                           | Examples                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `icon`           | Marker emoji. Overlay only.                                                                           | **📍**                                         |
| `location`       | Center of a fixed search circle, in latitude, longitude order.                                        | `41.408, -75.662`                              |
| `nearPage`       | Center a circle on an article in the selected edition.                                                | `Scranton, Pennsylvania`                       |
| `bounds`         | Local search rectangle in west, south, east, north order.                                             | `bounds: [-75.68, 41.39, -75.64, 41.42]`       |
| `radius`         | Accepts 10 m to 10 km with `location` or `nearPage`. Bare numbers use the Places distance preference. | **10km**                                       |
| `language`       | Wikipedia edition.                                                                                    | **en**, `de`                                   |
| `limit`          | Maximum results per search, from 1 to 500.                                                            | **50**, `100`                                  |
| `sort`           | Rank by article relevance or distance from the center before applying `limit`.                        | Overlay **relevance**, VaultQuery **distance** |
| `maxFeatureSize` | Exclude features above the specified size. Bare numbers use meters. Omit for all sizes.               | `1.25mi`                                       |
| `coordinateMode` | Include article subjects, locations mentioned in articles, or both.                                   | **primary**, `secondary`, `all`                |

### VaultQuery settings

Use note placeholders in the definition ID and search settings. For example, `id: "{this.title}"` sets the search ID from the filename and `limit: "{this.maxArticles}"` reads a note property.

| Setting         | Description                                                                          | Examples       |
| --------------- | ------------------------------------------------------------------------------------ | -------------- |
| `fetchImages`   | Include article thumbnails and image credit links.                                   | **true**       |
| `thumbnailSize` | Maximum thumbnail width in pixels.                                                   | **400**, `240` |
| `fetchSummary`  | Include the article introduction in `description`.                                   | **true**       |
| `summaryChars`  | Approximate introduction length, from 1 to 1,200 characters. Omit for two sentences. | `250`, `500`   |
| `cache`         | How long to reuse search results.                                                    | **24h**        |

### Table columns

| Columns                                             | Description                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `search_id`, `wiki`, `page_id`, `coordinate_id`     | Search ID, edition URL, article ID, and location ID within the article.                                         |
| `title`, `article_title`, `url`                     | Marker label, source article title, and article link. A named secondary location supplies its own marker label. |
| `coordinate_kind`, `coordinate_name`, `dimension_m` | Primary or secondary location, optional location name, and approximate feature size in meters.                  |
| `search_rank`                                       | Position in the search results, starting at 1.                                                                  |
| `location`, `latitude`, `longitude`, `distance_m`   | Places coordinates and distance from the search center in meters.                                               |
| `type`, `country`, `region`                         | Geographic metadata when available.                                                                             |
| `description`                                       | Article introduction when available.                                                                            |
| `thumbnail_url`, `thumbnail_page_url`               | Thumbnail and image credits page when available.                                                                |

## Network requests

Searches request Wikipedia articles. Popups and table searches can also request introductions, thumbnails, and image credits. [GeoSearch](https://en.wikipedia.org/wiki/Special:ApiHelp/query%2Bgeosearch), [TextExtracts](https://www.mediawiki.org/wiki/Extension:TextExtracts#API), [PageImages](https://www.mediawiki.org/wiki/Extension:PageImages#API)

## Background tasks

VaultQuery schedules refreshes for configured Wikipedia tables.

## Dependencies

| Library                                                      | Purpose                                           |
| ------------------------------------------------------------ | ------------------------------------------------- |
| [places-shared](https://github.com/bobstanton/places-shared) | Overlay presets, article popups and note creation |
| [VaultQuery](https://github.com/bobstanton/vaultquery)       | Optional article tables                           |
