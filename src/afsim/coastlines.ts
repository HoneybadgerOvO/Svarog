import type { GeoJSON } from "geojson";

/**
 * Compact offline coastline & landmass polygons for major tactical theaters
 * (East Asia / Taiwan Strait, Japan, Korea, SE Asia, Europe, Middle East, North America)
 * so MapLibre GL displays crisp geographical context completely offline.
 */
export const OFFLINE_COASTLINES_GEOJSON: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    // East Asia / China Mainland & Indochina simplified coast
    {
      type: "Feature",
      properties: { name: "East Asia Mainland" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [100.0, 20.5], [106.0, 21.2], [108.5, 21.5], [110.2, 20.3], [113.5, 22.1],
          [114.4, 22.4], [116.8, 23.3], [118.1, 24.4], [119.5, 25.4], [120.5, 27.1],
          [121.8, 29.8], [121.9, 31.4], [120.3, 34.4], [119.3, 35.1], [122.6, 37.4],
          [120.7, 37.9], [117.8, 39.0], [120.0, 40.2], [122.2, 40.7], [121.2, 38.8],
          [124.3, 40.0], [126.0, 41.8], [130.5, 42.5], [135.0, 44.5], [140.0, 52.0],
          [125.0, 55.0], [100.0, 55.0], [95.0, 35.0], [98.0, 22.0], [100.0, 20.5]
        ]],
      },
    },
    // Taiwan Island
    {
      type: "Feature",
      properties: { name: "Taiwan" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [120.12, 23.0], [120.15, 23.8], [120.72, 24.6], [121.45, 25.18],
          [121.98, 25.02], [121.82, 24.5], [121.55, 23.9], [121.15, 22.75],
          [120.85, 21.9], [120.65, 22.05], [120.28, 22.62], [120.12, 23.0]
        ]],
      },
    },
    // Hainan Island
    {
      type: "Feature",
      properties: { name: "Hainan" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [108.65, 18.5], [109.2, 19.6], [110.3, 20.05], [111.0, 19.8],
          [110.5, 18.7], [109.5, 18.2], [108.65, 18.5]
        ]],
      },
    },
    // Korean Peninsula
    {
      type: "Feature",
      properties: { name: "Korea" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [124.3, 40.0], [125.5, 38.6], [126.4, 37.4], [126.3, 35.3],
          [127.8, 34.8], [129.1, 35.1], [129.4, 36.2], [128.6, 38.5],
          [127.4, 39.3], [129.8, 41.8], [126.0, 41.8], [124.3, 40.0]
        ]],
      },
    },
    // Japan (Kyushu, Shikoku, Honshu, Hokkaido simplified)
    {
      type: "Feature",
      properties: { name: "Japan Main" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [130.1, 31.4], [129.7, 33.4], [131.0, 34.1], [133.5, 35.5],
          [136.5, 36.8], [139.8, 39.8], [141.3, 41.4], [140.5, 38.2],
          [140.9, 35.8], [139.5, 35.2], [136.8, 34.5], [134.5, 33.6],
          [132.0, 33.0], [131.5, 31.6], [130.1, 31.4]
        ]],
      },
    },
    {
      type: "Feature",
      properties: { name: "Hokkaido" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [140.0, 41.5], [140.3, 43.3], [141.7, 45.5], [145.5, 43.4],
          [143.3, 42.0], [141.3, 41.8], [140.0, 41.5]
        ]],
      },
    },
    // Okinawa / Ryukyu
    {
      type: "Feature",
      properties: { name: "Okinawa" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [127.65, 26.1], [127.85, 26.55], [128.25, 26.85], [128.32, 26.65],
          [127.95, 26.25], [127.65, 26.1]
        ]],
      },
    },
    // Luzon (Philippines)
    {
      type: "Feature",
      properties: { name: "Luzon" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [119.8, 16.0], [120.6, 18.5], [122.2, 18.3], [122.4, 15.8],
          [123.9, 13.5], [121.0, 13.7], [119.8, 16.0]
        ]],
      },
    },
    // Indochina Peninsula (Vietnam / Thailand)
    {
      type: "Feature",
      properties: { name: "Indochina" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [100.0, 20.5], [108.5, 21.5], [106.7, 19.2], [109.2, 13.0],
          [107.0, 10.3], [104.8, 8.7], [103.3, 10.5], [100.3, 13.4],
          [99.5, 9.0], [98.2, 13.5], [97.5, 17.0], [100.0, 20.5]
        ]],
      },
    },
    // Europe & Mediterranean simplified
    {
      type: "Feature",
      properties: { name: "Europe" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [-9.5, 37.0], [-9.2, 43.0], [-1.5, 43.5], [-4.8, 48.3],
          [2.0, 51.0], [8.5, 54.0], [10.5, 57.5], [14.0, 54.0],
          [21.0, 55.5], [28.0, 60.0], [35.0, 60.0], [38.0, 47.0],
          [29.0, 41.0], [23.5, 38.0], [16.0, 38.0], [12.5, 42.0],
          [7.5, 43.8], [3.0, 42.4], [-5.5, 36.0], [-9.5, 37.0]
        ]],
      },
    },
    // Arabian Peninsula / Middle East simplified
    {
      type: "Feature",
      properties: { name: "Middle East" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [34.5, 31.5], [36.0, 36.5], [48.0, 38.0], [56.5, 26.5],
          [59.8, 22.5], [53.0, 16.5], [43.5, 12.6], [39.0, 21.5],
          [34.5, 28.0], [34.5, 31.5]
        ]],
      },
    },
    // North America simplified
    {
      type: "Feature",
      properties: { name: "North America" },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [-125.0, 48.5], [-124.0, 40.0], [-117.1, 32.5], [-105.0, 20.0],
          [-97.0, 26.0], [-82.5, 28.0], [-80.2, 25.8], [-75.5, 35.5],
          [-70.0, 42.0], [-60.0, 46.5], [-65.0, 55.0], [-125.0, 55.0],
          [-125.0, 48.5]
        ]],
      },
    },
  ],
};
