import { CENTER, MAP_PROVIDERS } from './config.js';
import { locationLabel } from './import-facts.mjs';
import { esc, getShortLabel, hasLocation } from './catalog.js';

export function createMapController({ onRender, onSelect, onMapError, onMapClick }) {
  let map = null;
  let satLayer = null;
  let streetLayer = null;
  let group = null;
  let streetOn = false;
  let drawing = false;
  let points = [];
  let drawLayer = null;

  function init() {
    if (!window.L) {
      onMapError(true);
      return null;
    }
    // maxZoom 22 ≈ ~50 m de escala; maxNativeZoom mantém o tile real
    // O Leaflet faz overzoom (estica o tile existente) dos níveis 20–22
    map = L.map('map', { zoomControl: false, maxZoom: 22 }).setView(CENTER, 14);
    satLayer = L.tileLayer(MAP_PROVIDERS.satellite.url, {
      maxZoom: 22,
      maxNativeZoom: MAP_PROVIDERS.satellite.maxNativeZoom, // 19
      attribution: MAP_PROVIDERS.satellite.attribution,
    });
    streetLayer = L.tileLayer(MAP_PROVIDERS.street.url, {
      maxZoom: 22,
      maxNativeZoom: 19,
      attribution: MAP_PROVIDERS.street.attribution,
    });

    satLayer.addTo(map);
    map.attributionControl.addAttribution('Geocodificação: <a href="https://www.geoapify.com/" target="_blank" rel="noopener">Geoapify</a>, © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>');
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
    group = L.layerGroup().addTo(map);

    let errors = 0;
    satLayer.on('tileerror', () => {
      if (++errors > 5 && !streetOn) onMapError(true);
    });
    satLayer.on('tileload', () => {
      onMapError(false);
      errors = 0;
    });
    streetLayer.on('tileload', () => onMapError(false));
    map.on('moveend zoomend', () => {
      if (!drawing) onRender();
    });
    map.on('click', (e) => {
      if (drawing) {
        points.push([e.latlng.lat, e.latlng.lng]);
        renderDraw();
      } else if (onMapClick) {
        onMapClick();
      }
    });
    setTimeout(() => map.invalidateSize(), 100);
    return map;
  }

  function setLayer(street) {
    if (!map) return;
    streetOn = street;
    map.removeLayer(street ? satLayer : streetLayer);
    (street ? streetLayer : satLayer).addTo(map);
    onMapError(false);
  }

  function getPinIcon(p) {
    const attr = 'class="pin-ico" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    if (p.deal === 'Aluguel') {
      // Chave para aluguel
      return `<svg ${attr}><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`;
    }
    switch (p.type) {
      case 'Terreno':
        // Lote / terreno demarcado
        return `<svg ${attr}><path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3V7z"/><path d="M9 4v13"/><path d="M15 7v13"/></svg>`;
      case 'Apartamento':
        // Prédio
        return `<svg ${attr}><rect x="4" y="2" width="16" height="20" rx="1.5"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/></svg>`;
      case 'Comercial':
        // Loja / comercial
        return `<svg ${attr}><path d="M3 9l1-5h16l1 5"/><path d="M3 9a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0"/><path d="M5 11v10h14V11"/><path d="M10 21v-5h4v5"/></svg>`;
      default:
        // Casa
        return `<svg ${attr}><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9.5 21v-6h5v6"/></svg>`;
    }
  }

  function renderMarkers(properties, activeId) {
    if (!map || drawing) return;
    group.clearLayers();
    const regions=new Map();
    for(const p of properties){
      if(p.origin==='imported'&&p.location_precision==='district'&&hasLocation(p)){
        const key=(p.district||'Localidade')+'|'+p.lat.toFixed(4)+'|'+p.lng.toFixed(4);
        if(!regions.has(key))regions.set(key,[]);regions.get(key).push(p);
      }
    }
    for(const rows of regions.values()){
      const p=rows[0],label=(p.district||'Localidade')+' — '+rows.length+' imóveis com localização aproximada';
      const marker=L.marker([p.lat,p.lng],{icon:L.divIcon({className:'t360-marker',html:'<span class="pin regional">'+esc(p.district||'Região')+' · '+rows.length+'</span>',iconSize:[160,38],iconAnchor:[80,19]}),title:label}).addTo(group);
      const content=document.createElement('div'),title=document.createElement('strong');title.textContent=label;content.append(title);
      for(const row of rows){const button=document.createElement('button');button.type='button';button.textContent=row.title;button.style.cssText='display:block;margin-top:6px';button.onclick=()=>onSelect(row.id,false);content.append(button);}
      marker.bindPopup(content,{maxHeight:260});
    }
    properties.forEach((p) => {
      if (!hasLocation(p)||p.origin==='imported'&&p.location_precision==='district') return;
      if (p.origin !== 'imported' && p.points.length >= 3 && map.getZoom() >= 16) {
        L.polygon(p.points, {
          color: '#63ebad',
          fillColor: '#36b98b',
          fillOpacity: 0.25,
          weight: 2,
          dashArray: '5 4',
        })
          .addTo(group)
          .on('click', () => onSelect(p.id, false));
      }
      const icon = L.divIcon({
        className: 't360-marker',
        html:
          '<span class="pin ' +
          (activeId === p.id ? 'active ' : '') + (['street','district','interpolated'].includes(p.location_precision) ? 'approximate precision-'+p.location_precision : '') +
          '">' +
          getPinIcon(p) +
          '<span class="pin-price">' +
          esc(getShortLabel(p)) +
          (p.offers.length > 1 ? ' <small>·' + p.offers.length + '</small>' : '') +
          '</span></span>',
        iconSize: [110, 38],
        iconAnchor: [55, 38],
      });
      L.marker([p.lat, p.lng], {
        icon,
        title: p.title + ' — '+locationLabel(p),
        keyboard: true,
        zIndexOffset: activeId === p.id ? 1000 : 0,
      })
        .addTo(group)
        .on('click', () => onSelect(p.id, false));
    });
  }

  function flyTo(lat, lng, precision) {
    const zoom=precision==='district'?14:precision==='street'?16:18;
    if (map && hasLocation({lat,lng})) map.flyTo([lat, lng], zoom, { duration: 0.55 });
  }

  /** Fly to a geocoded address and place a temporary pulsing marker */
  let geoMarker = null;
  function flyToAddress(lat, lng) {
    if (!map) return;
    if (geoMarker) { map.removeLayer(geoMarker); geoMarker = null; }
    map.flyTo([lat, lng], 17, { duration: 0.75 });
    geoMarker = L.circleMarker([lat, lng], {
      radius: 9,
      color: '#244D85',
      fillColor: '#5B8FCC',
      fillOpacity: 0.55,
      weight: 2.5,
    }).addTo(map).bindTooltip('Localização pesquisada', { permanent: false, direction: 'top' });
  }

  function clearGeoMarker() {
    if (geoMarker && map) { map.removeLayer(geoMarker); geoMarker = null; }
  }

  function centerCity() {
    map?.setView(CENTER, 14);
  }

  function fitAll(properties) {
    if (!map) return;
    properties = properties.filter(hasLocation);
    if (properties.length) {
      map.fitBounds(
        properties.map((x) => [x.lat, x.lng]),
        { padding: [45, 60], maxZoom: 16 }
      );
    } else {
      map.setView(CENTER, 14);
    }
  }

  function startDraw() {
    if (!map) return false;
    drawing = true;
    points = [];
    group.clearLayers();
    drawLayer = L.layerGroup().addTo(map);
    map.getContainer().style.cursor = 'crosshair';
    return true;
  }

  function renderDraw() {
    drawLayer.clearLayers();
    points.forEach((p) =>
      L.circleMarker(p, {
        radius: 5,
        color: '#fff',
        fillColor: '#15966c',
        fillOpacity: 1,
      }).addTo(drawLayer)
    );
    if (points.length > 1) {
      L.polyline(points, { color: '#6ef1b4', weight: 3 }).addTo(drawLayer);
    }
    if (points.length >= 3) {
      L.polygon(points, { color: '#6ef1b4', fillOpacity: 0.15 }).addTo(drawLayer);
    }
    document.getElementById('finishDraw').disabled = !points.length;
  }

  function undoDrawPoint() {
    points.pop();
    renderDraw();
  }

  function endDraw(save) {
    let result = null;
    if (save && points.length) {
      const lat = points.reduce((s, p) => s + p[0], 0) / points.length;
      const lng = points.reduce((s, p) => s + p[1], 0) / points.length;
      result = { lat, lng, points: points.length >= 3 ? points : [] };
    }
    drawing = false;
    if (drawLayer) map.removeLayer(drawLayer);
    map.getContainer().style.cursor = '';
    return result;
  }

  return {
    init,
    getMap: () => map,
    setLayer,
    renderMarkers,
    flyTo,
    flyToAddress,
    clearGeoMarker,
    centerCity,
    fitAll,
    startDraw,
    undoDrawPoint,
    endDraw,
    invalidateSize: () => map?.invalidateSize(),
  };
}

