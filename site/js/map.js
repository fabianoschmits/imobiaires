import { layoutOffers, markerZoomStyle } from './map-layout.mjs';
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
  const expanded = new Set();
  let expansionLines = null;

  function updateMarkerScale() {
    const {mode,size} = markerZoomStyle(map.getZoom());
    const container = map.getContainer();
    container.dataset.markerMode = mode;
    container.style.setProperty('--marker-size',size+'px');
  }

  function collapseOffers() {
    for (const marker of expanded) {
      const element=marker.getElement();
      element?.style.removeProperty('--offer-x');
      element?.style.removeProperty('--offer-y');
      marker.setZIndexOffset(marker.mapItem.offer.id===selectedOffer ? 1000 : 0);
    }
    expanded.clear();
    expansionLines?.clearLayers();
  }

  function scheduleViewportUpdate() {
    if (drawing || viewportFrame !== null) return;
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = null;
      updatePolygons();
      updateMarkerScale();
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
    group = L.layerGroup().addTo(map);
    expansionLines = L.layerGroup().addTo(map);
    updateMarkerScale();
    map.on('movestart zoomstart popupclose', collapseOffers);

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
      collapseOffers();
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

  function overlappingMarkers(marker, preciseOnly=false) {
    const rect=marker.getElement()?.querySelector('.marker-visual')?.getBoundingClientRect();
    if (!rect) return [marker];
    return [...markers.values()].filter(other=>{
      if (preciseOnly && other.mapItem.regional) return false;
      const r=other.getElement()?.querySelector('.marker-visual')?.getBoundingClientRect();
      return r && r.left<rect.right && r.right>rect.left && r.top<rect.bottom && r.bottom>rect.top;
    });
  }

  function openOffer(marker, event) {
    if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
    if (map.getZoom() >= 17 && !expanded.has(marker)) {
      const overlap=overlappingMarkers(marker,true);
      if (overlap.length > 1) {
        collapseOffers();
        if (overlap.length > 8) {
          L.popup({maxHeight:280,maxWidth:320}).setLatLng(marker.getLatLng())
            .setContent(makePopup(overlap.flatMap(markerRows),'Ofertas no mesmo local')).openOn(map);
        } else {
          overlap.sort((a,b)=>a.mapItem.key.localeCompare(b.mapItem.key));
          // A small temporary grid keeps overlapping offers reachable, including near screen edges.
          // The marker LatLng never changes; only its visual content receives a pixel translation.
          const columns=Math.min(overlap.length,innerWidth<=760?2:3);
          const rows=Math.ceil(overlap.length/columns), width=columns*124, height=rows*56;
          const anchorPoint=map.latLngToContainerPoint(marker.getLatLng()), size=map.getSize();
          const left=Math.max(8,Math.min(size.x-width-8,anchorPoint.x-width/2));
          const top=Math.max(8,Math.min(size.y-height-8,anchorPoint.y-height/2));
          overlap.forEach((other,index) => {
            const point=map.latLngToContainerPoint(other.getLatLng());
            const x=left+(index%columns+.5)*124-point.x;
            const y=top+(Math.floor(index/columns)+.5)*56-point.y;
            const element=other.getElement();
            element.style.setProperty('--offer-x',x+'px');
            element.style.setProperty('--offer-y',y+'px');
            other.setZIndexOffset(2000+index);
            expanded.add(other);
            const anchor=other.getLatLng();
            const end=map.layerPointToLatLng(map.latLngToLayerPoint(anchor).add([x,y]));
            L.polyline([anchor,end],{color:'#244D85',weight:1.2,opacity:.55,interactive:false}).addTo(expansionLines);
          });
        }
        return;
      }
    }
    onSelect(marker.mapItem.property.id,false,marker.mapItem.offer.id);
  }

  function markerIcon(item) {
    if (item.regional) {
      const count = new Set(item.rows.map(row=>row.property.id)).size;
      return L.divIcon({className:'t360-marker', html:'<span class="marker-visual"><span class="pin regional"><span class="region-label">≈ '+esc(item.label)+' · '+count+'</span></span></span>',iconSize:[24,24],iconAnchor:[12,12]});
    }
    const {property:p,offer} = item;
    const selected = selectedProperty === p.id && (!selectedOffer || selectedOffer === offer.id);
    const agency = offer.agency || '';
    return L.divIcon({className:'t360-marker',
      html:'<span class="marker-visual"><span class="pin '+(selected?'active ':'')+'">'+getPinIcon({...p,deal:offer.deal_type||p.deal})+'<span class="pin-price">'+esc(getCompactPrice({...p,deal:offer.deal_type||p.deal,offers:[offer]}))+'<small class="pin-agency">'+esc(agency.length>18?agency.slice(0,17)+'…':agency)+'</small></span></span></span>',
      iconSize:[24,24], iconAnchor:[12,12]});
  }

  function setSelection(propertyId, offerId) {
    const oldProperty = selectedProperty, oldOffer = selectedOffer;
    selectedProperty = propertyId; selectedOffer = offerId;
    if (!propertyId) collapseOffers();
    for (const marker of markers.values()) {
      const item = marker.mapItem;
      if (item.regional) continue;
      if ((item.property.id === oldProperty && (!oldOffer || oldOffer === item.offer.id)) ||
          (item.property.id === propertyId && (!offerId || offerId === item.offer.id))) {
        marker.getElement()?.querySelector('.pin')?.classList.toggle('active',item.property.id===propertyId && (!offerId || offerId===item.offer.id));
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
    if (removed.length) { collapseOffers(); for (const marker of removed) group.removeLayer(marker); }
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
      if (item.regional) marker.bindPopup(()=>{
        // A regional reference may cover another reference/offer. Keep every choice accessible
        // without clustering, moving regional anchors, or pretending the region is an address.
        const overlap=overlappingMarkers(marker);
        const label=overlap.length>1 ? 'Referências sobrepostas — confira a precisão em cada anúncio' : marker.options.title;
        return makePopup(overlap.flatMap(markerRows),label);
      },{maxHeight:280,maxWidth:320});
      else marker.on('click',event=>openOffer(marker,event));
      markers.set(item.key,marker); added.push(marker);
    }
    for (const marker of added) group.addLayer(marker);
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
    collapseOffers();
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

