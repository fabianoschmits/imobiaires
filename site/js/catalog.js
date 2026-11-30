import { icon } from './icons.js';

export const money = (n) =>
  n == null || !Number.isFinite(Number(n)) || Number(n) <= 0 ? 'Consulte a imobiliária' : Number(n).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  });

export const fmt = (n) =>
  n == null ? 'Não informado' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export const hasLocation = p => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat)<=90 && Math.abs(p.lng)<=180 && !(p.lat===0&&p.lng===0);
export const publicUrl = v => { try { const u=new URL(v);return ['https:','http:'].includes(u.protocol)?u.href:''; } catch { return ''; } };

export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

/**
 * Convert a Supabase `properties` row (with nested offers + agencies) into the
 * local property shape expected by catalog/map/filter functions.
 */
export function fromSupabaseRow(row) {
  const offers = (row.offers || [])
    .filter(o=>!o.status || o.status==='published')
    .map((o) => ({
      id: o.id,
      agency: o.agencies?.name || 'Imobiliária',
      price: o.price == null ? null : Number(o.price),
      deal_type: o.deal_type || row.deal,
      source_url: publicUrl(o.source_url),
      source_reference: o.source_reference || '',
      whatsapp: o.agencies?.whatsapp || '',
      previous_price: o.previous_price == null ? null : Number(o.previous_price),
      last_seen_at: o.last_seen_at,
      phone: o.agencies?.phone || '',
      email: o.agencies?.email || '',
      website_url: publicUrl(o.agencies?.website_url),
      logo_url: o.agencies?.logo_url || '',
      creci: o.agencies?.creci || '',
      slug: o.agencies?.slug || '',
      agency_id: o.agency_id,
    }))
    .sort((a, b) => (a.price??Infinity) - (b.price??Infinity));
  const primaryDeal = offers.some(o=>o.deal_type===row.deal) ? row.deal : offers[0]?.deal_type || row.deal;

  return {
    id: row.id,
    title: row.title || '',
    type: row.type || 'Terreno',
    district: row.district || '',
    lat: row.lat == null ? null : Number(row.lat),
    lng: row.lng == null ? null : Number(row.lng),
    area: row.area == null ? null : Number(row.area),
    front: row.front ?? null,
    depth: row.depth ?? null,
    beds: row.beds ?? null,
    deal: primaryDeal || 'Venda',
    location_precision: row.location_precision || 'unknown',
    address: row.address || '',
    characteristics: row.characteristics || row.metadata?.characteristics || {},
    bathrooms: row.characteristics?.bathrooms ?? row.metadata?.characteristics?.bathrooms ?? row.metadata?.bathrooms ?? null,
    parkingSpaces: row.characteristics?.parkingSpaces ?? row.metadata?.characteristics?.parkingSpaces ?? row.metadata?.parkingSpaces ?? null,
    origin: row.origin || 'manual',
    allOffers: offers,
    description: row.description || '',
    points: row.origin==='imported' ? [] : Array.isArray(row.points)
      ? row.points
      : row.points
        ? JSON.parse(row.points)
        : [],
    photo: row.photo_url || (Array.isArray(row.photos) && row.photos[0]) || null,
    photo_url: row.photo_url || (Array.isArray(row.photos) && row.photos[0]) || null,
    photos: Array.isArray(row.photos) && row.photos.length
      ? row.photos
      : (row.photo_url ? [row.photo_url] : []),
    offers: offers.filter(o=>o.deal_type===primaryDeal),
    mine: false,
    is_demo: row.is_demo || false,
    created_by: row.created_by || null,
  };
}

export const getMinPrice = (p) => p.offers.filter(o=>!p.deal||o.deal_type===p.deal).find(o=>o.price>0)?.price ?? null;

export function formatRefCode(p) {
  if (!p) return '';
  if (p.ref_code) return p.ref_code;
  const id = String(p.id || '');
  const prefixMap = { Terreno: 'T', Casa: 'C', Apartamento: 'A', Comercial: 'M', 'Área': 'M', Rural: 'R' };
  const prefix = prefixMap[p.type] || 'I';
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  const num = String((hash % 900) + 100);
  return `${prefix}${num}`;
}

export const getCompactPrice = (p) =>
  getMinPrice(p)==null ? 'Consulte a imobiliária' : p.deal === 'Aluguel'
    ? money(getMinPrice(p)) + '/mês'
    : getMinPrice(p) >= 1000000
      ? 'R$ ' + fmt(getMinPrice(p) / 1000000) + ' mi'
      : 'R$ ' + fmt(getMinPrice(p) / 1000) + ' mil';

export function getShortLabel(p) {
  const deal = p.deal === 'Aluguel' ? 'Alug · ' : '';
  const typeMap = {
    Terreno: 'Terr',
    Casa: 'Casa',
    Apartamento: 'Apto',
    Comercial: 'Com',
  };
  const t = typeMap[p.type] || p.type;
  if(!p.area && !p.beds) return deal+t;
  const detail = (p.type === 'Casa' || p.type === 'Apartamento') && p.beds
    ? `${p.beds}q`
    : `${fmt(p.area)}m²`;
  return `${deal}${t} ${detail}`;
}

export function filterProperties(properties, { search, mode, fav, type, filters }) {
  const s = search
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  return properties.map(p=>{
    const offers=(p.allOffers||p.offers).filter(o=>(!filters.negocio||!o.deal_type||o.deal_type===filters.negocio)&&(!filters.agencyId||o.agency_id===filters.agencyId)&&(!filters.minPrice||o.price>0&&o.price>=filters.minPrice)&&(!filters.maxPrice||o.price>0&&o.price<=filters.maxPrice));
    const deal=filters.negocio||(offers.some(o=>o.deal_type===p.deal)?p.deal:offers[0]?.deal_type)||p.deal;
    return {...p,deal,offers};
  }).filter((p) => {
    const text = (
      p.title +
      ' ' +
      p.district +
      ' ' +
      p.id +
      ' ' +
      p.type +
      ' ' +
      p.offers.map((o) => o.agency).join(' ')
    )
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    return (
      p.offers.length > 0 &&
      (!s || text.includes(s)) &&
      (mode !== 'saved' || fav.has(p.id)) &&
      (type === 'Todos' || p.type === type) &&
      (!filters.minPrice || getMinPrice(p)!=null && getMinPrice(p) >= filters.minPrice) &&
      (!filters.maxPrice || getMinPrice(p)!=null && getMinPrice(p) <= filters.maxPrice) &&
      (!filters.minArea || p.area!=null && p.area >= filters.minArea) &&
      (!filters.maxArea || p.area!=null && p.area <= filters.maxArea) &&
      (!filters.bairro || p.district === filters.bairro) &&
      (!filters.negocio || p.deal === filters.negocio) &&
      (!filters.multiOffer || p.offers.length > 1) &&
      (!filters.minBeds || p.beds!=null && p.beds>=filters.minBeds) &&
      (!filters.minBathrooms || p.bathrooms!=null && p.bathrooms>=filters.minBathrooms) &&
      (!filters.minParking || p.parkingSpaces!=null && p.parkingSpaces>=filters.minParking) &&
      (!filters.feature || p.characteristics?.[filters.feature]===true)
    );
  });
}

export function sortAndBoundProperties(filtered, { map, withinBounds, sort }) {
  const bounded = filtered.filter(
    (p) => !hasLocation(p) || !map || !withinBounds || map.getBounds().contains([p.lat, p.lng])
  );
  return bounded.sort((x, y) =>
    sort === 'low'
      ? (getMinPrice(x)??Infinity) - (getMinPrice(y)??Infinity)
      : sort === 'high'
        ? (getMinPrice(y)??-Infinity) - (getMinPrice(x)??-Infinity)
        : sort === 'sqm'
          ? (getMinPrice(x)&&x.area?getMinPrice(x)/x.area:Infinity) - (getMinPrice(y)&&y.area?getMinPrice(y)/y.area:Infinity)
          : sort === 'area'
            ? y.area - x.area
            : 0
  );
}

export function renderIllustration(p) {
  const cover = p.photo_url || (Array.isArray(p.photos) && p.photos[0]) || '';
  if (cover) {
    return (
      '<img src="' +
      esc(cover) +
      '" alt="' +
      esc(p.title || 'Foto do imóvel') +
      '" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.hidden=false">' +
      '<div class="illustration" hidden>' +
      icon(p.type === 'Terreno' ? 'land' : p.type === 'Apartamento' ? 'apartment' : p.type === 'Comercial' ? 'commercial' : 'house') +
      '<span>Foto não cadastrada</span></div>'
    );
  }
  if (p.photo && /^data:image\/(jpeg|png|webp);base64,/.test(p.photo)) {
    return '<img src="' + esc(p.photo) + '" alt="Foto do imóvel" loading="lazy">';
  }
  const typeIcon =
    p.type === 'Terreno'
      ? 'land'
      : p.type === 'Apartamento'
        ? 'apartment'
        : p.type === 'Comercial'
          ? 'commercial'
          : 'house';
  return (
    '<div class="illustration">' +
    icon(typeIcon) +
    '<span>Foto não cadastrada</span></div>'
  );
}
