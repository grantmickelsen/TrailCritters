// Secondary scene layers, hidden until the core species list is excellent.
//
// When false, the app does not request or show:
// - Open-Meteo live weather: the trail page forecast line, weather-driven wind,
//   rain, clouds and snow depth in the terrain model, weather adjustments to
//   badges and species-page trail rankings, and the species "Weather" rule;
// - NASA GIBS VIIRS eight-day greenness and daily snow index on the terrain;
// - LANDFIRE vegetation type, cover and height on the terrain, and the
//   basemap's wood, grass and scrub fill on the 2D map.
//
// The terrain then uses ESA WorldCover land cover and seasonal colors, the
// fallback it uses when those inputs are unavailable. Set to true to restore
// every layer. The code paths, data and tests for these layers stay in place.
export const secondaryLayers: boolean = false
