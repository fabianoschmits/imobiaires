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

  function renderMarkers(properties, activeId, activeOfferId) {
    if (!map || drawing) return;
    group.clearLayers();
    const located = properties.filter(hasLocation);
    const layout = layoutOffers(located, map.getZoom(), p => map.latLngToContainerPoint([p.lat,p.lng]));
    for (const p of located) {
      if (p.origin !== 'imported' && p.points?.length >= 3 && map.getZoom() >= 16) {
        L.polygon(p.points,{color:'#63ebad',fillColor:'#36b98b',fillOpacity:.25,weight:2,dashArray:'5 4',bubblingMouseEvents:false}).addTo(group).on('click',()=>onSelect(p.id,false,p.offers[0]?.id));
      }
    }
    for (const item of layout) {
      const position = map.containerPointToLatLng(item.point);
      if(item.rows) {
        const first=item.rows[0].property;
        if(item.anchor&&(item.point.x!==item.anchor.x||item.point.y!==item.anchor.y))L.polyline([map.containerPointToLatLng(item.anchor),position],{color:'#526c93',weight:1,opacity:.6,dashArray:'3 4',interactive:false}).addTo(group);
        const label=item.regional ? (first.location_precision==='street' ? first.address || 'Rua aproximada' : first.district || 'Região') : 'Ofertas nesta área';
        const marker=L.marker(position,{bubblingMouseEvents:false,icon:L.divIcon({className:'t360-marker',html:'<span class="pin regional">'+esc(label)+' · '+item.rows.length+'</span>',iconSize:[180,38],iconAnchor:[90,19]}),title:label}).addTo(group);
        if(!item.regional&&item.rows.length<=8&&map.getZoom()<17){marker.on('click',()=>map.setView([first.lat,first.lng],17));continue;}
        const content=document.createElement('div'); content.className='regional-popup';
        const countProperties=new Set(item.rows.map(row=>row.property.id)).size;
        const title=document.createElement('strong');title.textContent=label+' — '+countProperties+' imóveis · '+item.rows.length+' ofertas'+(item.regional?' · Localização aproximada '+(first.location_precision==='street'?'da rua':'do bairro/localidade'):'');content.append(title);
        for(const row of item.rows) {const button=document.createElement('button');button.type='button';button.textContent=row.property.title+' · '+row.offer.agency+' · '+getCompactPrice({...row.property,deal:row.offer.deal_type||row.property.deal,offers:[row.offer]});button.style.cssText='display:block;margin-top:8px';button.onclick=e=>{e.stopPropagation();onSelect(row.property.id,false,row.offer.id);};content.append(button);}
        L.DomEvent.disableClickPropagation(content);
        marker.bindPopup(content,{maxHeight:260});
        continue;
      }
      const {property:p,offer}=item;
      if(item.point.x!==item.anchor.x || item.point.y!==item.anchor.y) L.polyline([[p.lat,p.lng],position],{color:'#244D85',weight:1.5,opacity:.7,interactive:false}).addTo(group);
      const selected=activeId===p.id && (!activeOfferId || activeOfferId===offer.id);
      const icon=L.divIcon({className:'t360-marker',html:'<span class="pin '+(selected?'active ':'')+(['interpolated'].includes(p.location_precision)?'approximate ':'')+'">'+getPinIcon({...p,deal:offer.deal_type||p.deal})+'<span class="pin-price">'+esc(getCompactPrice({...p,deal:offer.deal_type||p.deal,offers:[offer]}))+'<small class="pin-agency">'+esc(offer.agency.length>18?offer.agency.slice(0,17)+'…':offer.agency)+'</small>'+'</span></span>',iconSize:[110,38],iconAnchor:[55,19]});
      L.marker(position,{icon,title:p.title+' — '+offer.agency+' — '+locationLabel(p),keyboard:true,bubblingMouseEvents:false,zIndexOffset:selected?1000:0}).addTo(group).on('click',()=>onSelect(p.id,false,offer.id));
    }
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

