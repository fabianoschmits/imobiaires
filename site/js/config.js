export const CENTER = [-29.606, -52.192];

export const MAP_PROVIDERS = {
  satellite: {
    url:
      window.__IMOBIAIRES_CONFIG__?.satelliteTileUrl ||
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution:
      window.__IMOBIAIRES_CONFIG__?.satelliteAttribution ||
      'Tiles © Esri — Esri, Maxar, Earthstar Geographics, GIS User Community',
    maxZoom: 22,        // overzoom permitido
    maxNativeZoom: 18,  // tiles reais existem até zoom 18 na região; 19-22 faz zoom digital
  },
  street: {
    url:
      window.__IMOBIAIRES_CONFIG__?.streetTileUrl ||
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      window.__IMOBIAIRES_CONFIG__?.streetAttribution ||
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 22,        // overzoom permitido
    maxNativeZoom: 19,  // OSM tiles nativos até zoom 19
  },
};

