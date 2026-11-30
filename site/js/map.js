import { layoutOffers } from './map-layout.mjs';
import { CENTER, MAP_PROVIDERS } from './config.js';
import { locationLabel } from './import-facts.mjs';
import { esc, getCompactPrice, hasLocation } from './catalog.js';

export function createMapController({ onRender, onSelect, onMapError, onMapClick }) {
  let map = null;
  let satLayer = null;
  let streetLayer = null;
  let group = null;
  let streetOn = false;
  let drawing = false;
  let points = [];
  let drawLayer = null;
  const markers = new Map(), polygons = new Map();
  let selectedProperty = null, selectedOffer = null;
  let viewportFrame = null;
  let compactRegions = null;

  function scheduleViewportUpdate() {
    if (drawing || viewportFrame !== null) return;
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = null;
      updatePolygons();
      const compact = map.getZoom() < 14;
      if (compact !== compactRegions) {
        compactRegions = compact;
        for (const marker of markers.values()) if (marker.mapItem.regional) marker.setIcon(markerIcon(marker.mapItem));
      }
      onRender();
    });
  }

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
      maxNativeZoom: 19,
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
    group = L.markerClusterGroup({
      animate: false, animateAddingMarkers: false,
      showCoverageOnHover: false, zoomToBoundsOnClick: false, spiderfyOnMaxZoom: false,
      maxClusterRadius: zoom => zoom < 17 ? 140 : 110,
      spiderfyDistanceMultiplier: 2.6,
      spiderLegPolylineOptions: {color:'#244D85', weight:1.2, opacity:0.55},
      iconCreateFunction: cluster => {
        const rows = cluster.getAllChildMarkers().flatMap(marker => markerRows(marker));
        const properties = new Set(rows.map(row => row.property.id)).size;
        const offers = new Set(rows.map(row => row.offer.id)).size;
        const title = properties+' imóveis · '+offers+' ofertas';
        return L.divIcon({className:'t360-marker offer-cluster',
          html:'<span class="pin cluster-count" aria-label="'+esc(title)+'" title="'+esc(title)+'">'+offers+'<small> ofertas</small></span>',
          iconSize:[96,38], iconAnchor:[48,38]});
      },
    }).addTo(map);
    group.on('clusterclick', openCluster);
    map.on('movestart zoomstart', () => group.unspiderfy());

    let errors = 0;
    satLayer.on('tileerror', () => {
      if (++errors > 5 && !streetOn) onMapError(true);
    });
    satLayer.on('tileload', () => {
      onMapError(false);
      errors = 0;
    });
    streetLayer.on('tileload', () => onMapError(false));
    map.on('moveend zoomend', scheduleViewportUpdate);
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

  function markerRows(marker) {
    const item = marker.mapItem;
    return item.regional ? item.rows : [{property:item.property, offer:item.offer}];
  }

  function makePopup(rows, label) {
    const content = document.createElement('div');
    content.className = 'regional-popup';
    const title = document.createElement('strong');
    title.textContent = label+' — '+new Set(rows.map(row=>row.property.id)).size+' imóveis · '+rows.length+' ofertas';
    content.append(title);
    let shown = 0;
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'secondary popup-more';
    more.textContent = 'Mostrar mais ofertas';
    function appendBatch() {
      const batch = document.createDocumentFragment();
      for (const row of rows.slice(shown, shown+30)) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'regional-offer';
        button.textContent = row.property.title+' · '+row.offer.agency+' · '+getCompactPrice({...row.property,deal:row.offer.deal_type||row.property.deal,offers:[row.offer]});
        button.onclick = e => { e.stopPropagation(); onSelect(row.property.id,false,row.offer.id); };
        batch.append(button);
      }
      shown += 30;
      more.remove(); content.append(batch);
      if (shown < rows.length) content.append(more);
    }
    more.onclick = e => { e.stopPropagation(); appendBatch(); };
    appendBatch();
    L.DomEvent.disableClickPropagation(content);
    L.DomEvent.disableScrollPropagation(content);
    return content;
  }

  function openCluster(event) {
    if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
    const cluster = event.layer, children = cluster.getAllChildMarkers();
    const rows = children.flatMap(markerRows);
    // Regional references never spiderfy: their point always represents the original region.
    if (map.getZoom() >= 17 && children.length <= 8 && children.every(marker=>!marker.mapItem.regional)) {
      cluster.spiderfy();
      return;
    }
    const bounds = cluster.getBounds();
    const targetZoom = Math.min(map.getMaxZoom(), map.getBoundsZoom(bounds, false, L.point(100,100)));
    if (map.getZoom() < 17 && targetZoom > map.getZoom()) {
      map.fitBounds(bounds, {padding:[50,50], maxZoom:Math.min(17,targetZoom)});
      return;
    }
    const label = children.every(marker=>marker.mapItem.regional) ? 'Regiões com localização aproximada' : 'Ofertas nesta área';
    L.popup({maxHeight:280, maxWidth:320}).setLatLng(cluster.getLatLng()).setContent(makePopup(rows,label)).openOn(map);
  }

  function markerIcon(item) {
    if (item.regional) {
      const count = new Set(item.rows.map(row=>row.property.id)).size;
      return L.divIcon({className:'t360-marker', html:'<span class="pin regional"><span aria-hidden="true">≈</span> '+(map.getZoom()<14 ? count+(count===1?' imóvel':' imóveis') : esc(item.label)+' · '+count)+'</span>',iconSize:[160,38],iconAnchor:[80,38]});
    }
    const {property:p,offer} = item;
    const selected = selectedProperty === p.id && (!selectedOffer || selectedOffer === offer.id);
    const agency = offer.agency || '';
    return L.divIcon({className:'t360-marker',
      html:'<span class="pin '+(selected?'active ':'')+'">'+getPinIcon({...p,deal:offer.deal_type||p.deal})+'<span class="pin-price">'+esc(getCompactPrice({...p,deal:offer.deal_type||p.deal,offers:[offer]}))+'<small class="pin-agency">'+esc(agency.length>18?agency.slice(0,17)+'…':agency)+'</small></span></span>',
      iconSize:[110,38], iconAnchor:[55,38]});
  }

  function setSelection(propertyId, offerId) {
    const oldProperty = selectedProperty, oldOffer = selectedOffer;
    selectedProperty = propertyId; selectedOffer = offerId;
    if (!propertyId) group?.unspiderfy();
    for (const marker of markers.values()) {
      const item = marker.mapItem;
      if (item.regional) continue;
      if ((item.property.id === oldProperty && (!oldOffer || oldOffer === item.offer.id)) ||
          (item.property.id === propertyId && (!offerId || offerId === item.offer.id))) {
        marker.setIcon(markerIcon(item));
        marker.setZIndexOffset(item.property.id===propertyId && (!offerId || offerId===item.offer.id) ? 1000 : 0);
      }
    }
  }

  function updatePolygons() {
    if (!map || drawing) return;
    for (const polygon of polygons.values()) {
      if (map.getZoom() >= 16) { if (!map.hasLayer(polygon)) polygon.addTo(map); }
      else if (map.hasLayer(polygon)) map.removeLayer(polygon);
    }
  }

  function renderMarkers(properties, activeId, activeOfferId) {
    if (!map || drawing) return;
    setSelection(activeId, activeOfferId);
    const located = properties.filter(hasLocation);
    const layout = layoutOffers(located), wanted = new Set(layout.map(item=>item.key));
    const removed = [], added = [];
    for (const [key,marker] of markers) {
      if (!wanted.has(key)) { removed.push(marker); markers.delete(key); }
    }
    if (removed.length) group.removeLayers(removed);
    for (const item of layout) {
      let marker = markers.get(item.key);
      if (marker) {
        const old = marker.mapItem;
        marker.mapItem = item;
        if (old.lat!==item.lat || old.lng!==item.lng) {
          group.removeLayer(marker); marker.setLatLng([item.lat,item.lng]); added.push(marker);
        }
        if (JSON.stringify(old)!==JSON.stringify(item)) marker.setIcon(markerIcon(item));
        continue;
      }
      marker = L.marker([item.lat,item.lng],{icon:markerIcon(item),bubblingMouseEvents:false,
        title:item.regional ? item.label+' — Localização aproximada '+(item.rows[0].property.location_precision==='street'?'da rua':'do bairro/localidade') : item.property.title+' — '+item.offer.agency+' — '+locationLabel(item.property),
        keyboard:true, autoPanOnFocus:false});
      marker.mapItem = item;
      if (item.regional) marker.bindPopup(()=>makePopup(marker.mapItem.rows, marker.options.title),{maxHeight:280,maxWidth:320});
      else marker.on('click',event=>{
        if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
        onSelect(marker.mapItem.property.id,false,marker.mapItem.offer.id);
      });
      markers.set(item.key,marker); added.push(marker);
    }
    if (added.length) group.addLayers(added);
    // Counts may change while a regional marker itself keeps the same reference.
    group.refreshClusters();
    const polygonIds = new Set();
    for (const p of located) {
      if (p.origin==='imported' || !(p.points?.length>=3)) continue;
      polygonIds.add(p.id);
      if (!polygons.has(p.id)) polygons.set(p.id,L.polygon(p.points,{color:'#63ebad',fillColor:'#36b98b',fillOpacity:.25,weight:2,dashArray:'5 4',bubblingMouseEvents:false}).on('click',()=>onSelect(p.id,false,p.offers[0]?.id)));
    }
    for (const [id,polygon] of polygons) if (!polygonIds.has(id)) {map.removeLayer(polygon);polygons.delete(id);}
    updatePolygons();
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
    map.removeLayer(group);
    for (const polygon of polygons.values()) map.removeLayer(polygon);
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
    group.addTo(map);
    updatePolygons();
    return result;
  }

  return {
    init,
    getMap: () => map,
    setLayer,
    renderMarkers,
    setSelection,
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

