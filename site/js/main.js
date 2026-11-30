import { buildContactMessage, whatsappUrl } from './contact-message.mjs';
import { locationLabel, missingInformation, factsSections } from './import-facts.mjs';
import { readStorage, writeStorage, readFavorites, writeFavorites } from './storage.js';
import {
  money,
  fmt,
  esc,
  getMinPrice,
  filterProperties,
  sortAndBoundProperties,
  renderIllustration,
  fromSupabaseRow,
  formatRefCode,
  hasLocation,
  publicUrl,
} from './catalog.js';
import { createMapController } from './map.js';
import { fetchProperties, fetchPublicPriceHistory, recordBusinessEvent } from './supabase.js';
import { icon } from './icons.js';

const $ = (s) => document.getElementById(s);
const q = (s, p = document) => p.querySelector(s);
const qa = (s, p = document) => [...p.querySelectorAll(s)];

let fav = new Set(readFavorites()); // persisted in localStorage with no expiry
const comp = new Set();

/** Properties loaded from Supabase (public catalog) */
let supabaseProps = null;

let type = 'Todos';
let mode = 'all';
let active = null;
let activeOfferId = null;
let contactOffer = null;
let filters = {};
let draftLocation = null;
let photoData = '';
let contactMessage = '';
let toastTimer;
/** Proximity filter: { lat, lng, label } when user picks an address result */
let nearbyCenter = null;

/**
 * Returns all properties: Supabase rows when loaded (no localStorage merge),
 * or empty array before Supabase responds so we don't show stale seed data.
 */
const all = () => {
  if (supabaseProps) {
    return supabaseProps.filter((p) => p.offers.length > 0);
  }
  // Before Supabase resolves, return empty to avoid showing stale/fake data
  return [];
};

function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.style.display = 'block';
  // If a dialog is open, move toast inside it so it appears in the top layer above the dialog
  const openDialog = document.querySelector('dialog[open]');
  if (openDialog && !openDialog.contains(el)) openDialog.appendChild(el);
  else if (!openDialog && el.parentElement !== document.body) document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.display = 'none'), 3000);
}

function openDialog(id) {
  const d = $(id);
  if (!d.open) d.showModal();
}

function closeDialog(id) {
  $(id).close();
}

$('contactDialog')?.addEventListener('click', (e) => {
  if (e.target === $('contactDialog')) closeDialog('contactDialog');
});

function isMobile() {
  return innerWidth <= 760;
}

function setPanel(v) {
  $('panel').classList.toggle('open', v);
  if (v && !$('cards').hidden) renderList();
  $('mobileToggle').innerHTML = v
    ? icon('map') + ' Mapa'
    : icon('list') + ' Lista';
}

function showDetailPanel() {
  $('panel').classList.add('detailopen');
  setPanel(true);
}

function hideDetail() {
  active = null;
  activeOfferId = null;
  $('detail').hidden = true;
  $('cards').hidden = false;
  q('.panelhead').hidden = false;
  $('panel').classList.remove('detailopen', 'expanded');
  const pc = $('panelClose');
  if (pc) pc.hidden = true;
  render();
}

/** Haversine distance in metres between two lat/lng points */
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const NEARBY_RADIUS_M = 700;

const mapCtrl = createMapController({
  onRender: () => scheduleViewportUpdate(),
  onSelect: (id, fly, offerId) => select(id, fly, offerId),
  onMapError: (show) => {
    $('mapError').hidden = !show;
  },
  onMapClick: () => {
    if (active) {
      hideDetail();
      if (isMobile()) setPanel(false);
    }
  },
});

function getFiltered() {
  const base = filterProperties(all(), {
    search: nearbyCenter ? '' : $('search').value,
    mode,
    fav,
    type,
    filters,
  });
  if (!nearbyCenter) return base;
  return base.filter(
    (p) => haversine(nearbyCenter.lat, nearbyCenter.lng, p.lat, p.lng) <= NEARBY_RADIUS_M
  );
}

const LIST_BATCH_SIZE = 40;
let filteredProperties = [];
let visibleProperties = [];
let listLimit = LIST_BATCH_SIZE;
let listDirty = true;
let viewportFrame = null;

function renderCard(p) {
  return '<article data-open="'+esc(p.id)+'" class="card ' +
            (active === p.id ? 'selected' : '') +
            '"><div class="cardphoto" data-open="' +
            p.id +
            '" role="button" tabindex="0" aria-label="Ver ' +
            esc(p.title) +
            '">' +
            renderIllustration(p) +
            '<button type="button" class="heart ' +
            (fav.has(p.id) ? 'on' : '') +
            '" data-fav="' +
            p.id +
            '" aria-label="Salvar imóvel">' +
            icon(fav.has(p.id) ? 'heartFilled' : 'heart') +
            '</button></div><div class="cardbody"><div class="price">' +
            money(getMinPrice(p)) +
            (p.deal === 'Aluguel' ? '<small>/mês</small>' : '') +
            '</div><h3 data-open="' +
            p.id +
            '" tabindex="0" role="button">' +
            esc(p.title) +
            '</h3><div class="loc">' +
            icon('pin') +
            '<span>' +
            esc(p.district) +
            ' · Venâncio Aires</span></div><div class="facts"><span>' +
            (p.area==null?'Metragem não informada':fmt(p.area)+' m²') +
            '</span>' +
            (p.front!=null&&p.depth!=null ? '<span>' + fmt(p.front) + ' × ' + fmt(p.depth) + ' m</span>' : '') +
            (p.beds ? '<span>' + p.beds + ' quartos</span>' : '') +
            '<span>' +
            (p.area && getMinPrice(p) ? money(getMinPrice(p) / p.area)+'/m²' : '') +
            '</span></div><div class="cardbottom"><span class="offers">' +
            p.offers.length +
            ' ' +
            (p.offers.length === 1 ? 'oferta' : 'ofertas') +

            '</span><button type="button" class="comparebtn ' +
            (comp.has(p.id) ? 'on' : '') +
            '" data-comp="' +
            p.id +
            '">' +
            (comp.has(p.id) ? icon('check') + ' Comparando' : icon('plus') + ' Comparar') +
            '</button></div></div></article>';
}

function renderCounters() {
  const list = visibleProperties;
  $('count').textContent = list.length + ' ' + (list.length === 1 ? 'imóvel' : 'imóveis');
  $('savedCount').textContent = fav.size ? '(' + fav.size + ')' : '';
  $('compareCount').textContent = comp.size ? '(' + comp.size + ')' : '';
  $('dockText').textContent = comp.size + ' de 3 selecionados';
  $('compareDock').hidden = !comp.size;
  $('openCompare').disabled = comp.size < 2;
}

function renderList() {
  if ($('cards').hidden || (isMobile() && !$('panel').classList.contains('open'))) return;
  if (!listDirty) return;
  listDirty = false;
  const list = visibleProperties;
  $('cards').innerHTML = list.length
    ? list.slice(0,listLimit).map(renderCard).join('')
    : '<div class="empty"><strong>Nenhum imóvel encontrado</strong><p>Experimente limpar os filtros ou ampliar a área do mapa.</p><button type="button" class="secondary" id="emptyReset">Limpar busca</button></div>';
  appendMoreButton();
}

function appendMoreButton() {
  if (listLimit >= visibleProperties.length) return;
  const button = document.createElement('button');
  button.type='button'; button.className='secondary list-more';
  button.textContent='Mostrar mais imóveis ('+Math.min(listLimit,visibleProperties.length)+' de '+visibleProperties.length+')';
  button.onclick = e => {
    e.stopPropagation(); button.remove();
    const next = visibleProperties.slice(listLimit,listLimit+LIST_BATCH_SIZE);
    listLimit += LIST_BATCH_SIZE;
    $('cards').insertAdjacentHTML('beforeend',next.map(renderCard).join(''));
    appendMoreButton();
  };
  $('cards').append(button);
}

function updateVisibleProperties() {
  const next = sortAndBoundProperties(filteredProperties, {
    map:mapCtrl.getMap(), withinBounds:$('within').checked, sort:$('sort').value,
  });
  if (next.length!==visibleProperties.length || next.some((p,i)=>p.id!==visibleProperties[i]?.id)) {
    listDirty = true; listLimit = LIST_BATCH_SIZE;
  }
  visibleProperties = next;
}

function scheduleViewportUpdate() {
  if (viewportFrame!==null) return;
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = null;
    if ($('within').checked) updateVisibleProperties();
    renderCounters();
    renderList();
  });
}

function renderMap() {
  mapCtrl.renderMarkers(filteredProperties,active,activeOfferId);
}

// Full updates are reserved for data or filter changes, never pan, zoom or selection.
function render() {
  filteredProperties = getFiltered();
  listDirty = true; listLimit = LIST_BATCH_SIZE;
  updateVisibleProperties();
  renderCounters();
  renderMap();
  renderList();
}

function select(id, fly = true, offerId = activeOfferId) {
  const base = getFiltered().find((x) => x.id === id) || all().find((x) => x.id === id);
  if (!base) return;
  const explicitOffer=(base.allOffers||base.offers).find(o=>String(o.id)===String(offerId));
  const selectedDeal=explicitOffer?.deal_type || filters.negocio || base.deal;
  const p={...base,deal:selectedDeal,offers:(base.allOffers||base.offers).filter(o=>!o.deal_type||o.deal_type===selectedDeal)};
  active = id;
  activeOfferId = p.offers.some(o=>o.id===offerId) ? offerId : p.offers[0]?.id;
  const selectedOffer=p.offers.find(o=>o.id===activeOfferId);
  recordBusinessEvent('property_view',null,null,p.id);
  if(explicitOffer&&selectedOffer) recordBusinessEvent('offer_view', selectedOffer.agency_id, selectedOffer.id, p.id);
  if (fly) mapCtrl.flyTo(p.lat, p.lng, p.location_precision);
  q('.panelhead').hidden = true;
  $('cards').hidden = true;
  $('detail').hidden = false;

  const myOfferIdx = -1;

  const offersHtml = p.offers
    .map((o, i) => {
      const isMine = i === myOfferIdx;
      const logoImg = o.logo_url
        ? '<img class="offer-logo" src="' + esc(o.logo_url) + '" alt="' + esc(o.agency) + '">'
        : '';
      const agencyTitle = o.slug
        ? '<a href="/' + esc(o.slug) + '" style="text-decoration:underline;text-underline-offset:2px">' + esc(o.agency) + '</a>'
        : esc(o.agency);
      const creciTag = o.creci ? '<small style="margin-left:6px">(' + esc(o.creci) + ')</small>' : '';
      return (
        '<div class="offerrow '+(o.id===activeOfferId?'selected-offer':'')+'" data-offer-id="'+esc(o.id)+'">' +
        '<div>' +
        (i === 0 ? '<span class="offer-badge">Menor oferta</span>' : '<small>Oferta ' + (i + 1) + '</small>') +
        '<strong>' + logoImg + agencyTitle + creciTag + (isMine ? ' · <em style="color:var(--blue);font-style:normal">sua oferta</em>' : '') + '</strong>' +
        (isMine
          ? '<button type="button" class="offer-edit-btn" data-edit-offer="' + p.id + '" data-offer-idx="' + i + '" title="Clique para editar seu preço">' + money(o.price) + ' ' + icon('edit') + '</button>'
          : '<span class="offer-price">' + money(o.price) + ' · ' + esc(o.deal_type||p.deal) + '</span>') +
        (o.previous_price>o.price && o.price>0 ? '<small class="price-reduction">Antes '+money(o.previous_price)+' · redução de '+Math.round((1-o.price/o.previous_price)*100)+'%</small>' : '') +
        (o.last_seen_at ? '<small>Atualizado em '+esc(new Date(o.last_seen_at).toLocaleDateString('pt-BR'))+'</small>' : '') +
        (publicUrl(o.source_url) ? '<a class="secondary" target="_blank" rel="noopener noreferrer" data-source-offer="'+esc(o.id)+'" href="'+esc(publicUrl(o.source_url))+'">Ver anúncio na imobiliária</a>' : '') +
        '</div>' +
        (isMine
          ? '<span class="muted">Clique no valor para editar</span>'
          : '<button type="button" class="primary" data-contact="' + esc(o.id) + '">Contato ' + icon('arrowUpRight') + '</button>') +
        '</div>'
      );
    })
    .join('');

  const hasMyOffer = myOfferIdx !== -1;

  const photos = Array.isArray(p.photos) && p.photos.length
    ? p.photos
    : (p.photo_url ? [p.photo_url] : []);
  let photoIdx = 0;

  const heroMediaHtml = photos.length > 0
    ? '<img id="heroSlideImg" src="' + esc(photos[0]) + '" alt="' + esc(p.title) + '">'
    : renderIllustration(p);

  const carouselControls = photos.length > 1
    ? '<button type="button" class="hero-nav hero-prev" id="heroPrev" aria-label="Foto anterior">' + icon('chevronLeft') + '</button>' +
      '<button type="button" class="hero-nav hero-next" id="heroNext" aria-label="Próxima foto">' + icon('chevronRight') + '</button>' +
      '<span class="hero-count" id="heroCount">1 / ' + photos.length + '</span>'
    : '';

  $('detail').innerHTML =
    '<div class="detailbody"><button type="button" class="back" id="backList">' + icon('back') + ' Voltar aos resultados</button><div class="heroimg">' +
    heroMediaHtml +
    carouselControls +
    '<span class="tag">' + esc(p.type) + ' · ' + esc(p.deal) + '</span>' +
    '</div><div class="eyebrow" style="margin-top:14px">Ref. ' +
    esc(selectedOffer?.source_reference || 'Referência não divulgada') + '</div><h2 class="detailtitle">' + esc(p.title) + '</h2><div class="loc">' + icon('pin') + '<span>' +
    esc(p.district) + ' · Venâncio Aires, RS</span></div><div style="margin-top:12px" class="muted">' +
    ('Oferta de '+esc(selectedOffer?.agency||'imobiliária')) +
    '</div><div class="price detailprice">' + money(selectedOffer?.price) + (p.deal === 'Aluguel' ? '<small>/mês</small>' : '') +
    '</div><div class="statstrip"><div><small>Área</small><strong>' + (p.area==null?'Não informado':fmt(p.area)+' m²') + '</strong></div><div><small>Valor por m²</small><strong>' +
    (selectedOffer?.price>0&&p.area>0?money(selectedOffer.price / p.area):'Não informado') + '</strong></div><div><small>' +
    (p.front ? 'Dimensões' : 'Ofertas') + '</small><strong>' +
    (p.front ? fmt(p.front) + ' × ' + fmt(p.depth) + ' m' : p.offers.length) +
    '</strong></div></div><div class="detailactions"><button type="button" class="secondary" data-fav="' + p.id + '">' +
    icon(fav.has(p.id) ? 'heartFilled' : 'heart') + (fav.has(p.id) ? ' Salvo' : ' Salvar') + '</button><button type="button" class="secondary" data-comp="' + p.id + '">' +
    icon('compare') + (comp.has(p.id) ? ' Comparando' : ' Comparar') + '</button><button type="button" class="secondary" id="shareProp">' + icon('share') + ' Compartilhar</button></div>' +
    (p.origin==='imported' ? '<p class="muted">'+esc(locationLabel(p))+'</p>' : '') +
    (p.address ? '<p>'+esc(p.address)+'</p>' : '') +
        factsSections(p).map(([heading,rows])=>'<h3>'+esc(heading)+'</h3><dl class="property-facts">'+rows.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value===true?'Sim':value===false?'Não':value)+'</dd></div>').join('')+'</dl>').join('') +
    (p.description ? '<h3>Sobre o imóvel</h3><p>'+esc(p.description)+'</p>' : '') +
    (missingInformation(p).length ? '<section class="property-missing"><h3>Informações a confirmar</h3><ul>'+missingInformation(p).map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul><p>Confirme essas informações diretamente com a imobiliária responsável antes de negociar.</p></section>' : '') +
    '<h3>Compare as ' + p.offers.length + ' ofertas</h3>' +
    offersHtml +
    '<div id="publicPriceHistory"></div>' +
    (p.offers.length > 1 && p.offers.every(o=>o.price>0)
      ? '<p class="muted">Diferença entre ofertas: <strong>' + money(p.offers.at(-1).price - getMinPrice(p)) + '</strong></p>'
      : '') +
    '</div>';

  if(p.origin==='imported')fetchPublicPriceHistory(p.id).then(history=>{
    if(active!==p.id)return;
    const offers=new Map(p.offers.map(o=>[String(o.id),o]));
    const rows=(history||[]).filter(h=>offers.has(String(h.offer_id))&&h.old_price>0&&h.new_price>0&&h.old_price!==h.new_price&&h.deal_type===(offers.get(String(h.offer_id)).deal_type||p.deal));
    const el=$('publicPriceHistory');if(!el||!rows.length)return;
    el.innerHTML='<h3>Histórico de preços</h3>'+rows.map(h=>'<p>'+esc(offers.get(String(h.offer_id)).agency)+' · '+esc(h.deal_type)+' · '+esc(new Date(h.recorded_at).toLocaleDateString('pt-BR'))+'<br>De '+money(h.old_price)+' por '+money(h.new_price)+(h.new_price<h.old_price?' · redução de '+Math.round((1-h.new_price/h.old_price)*100)+'%':'')+'</p>').join('');
  }).catch(()=>{});
  if (photos.length > 1) {
    const updateSlide = () => {
      const img = $('heroSlideImg');
      const cnt = $('heroCount');
      if (img) img.src = photos[photoIdx];
      if (cnt) cnt.textContent = (photoIdx + 1) + ' / ' + photos.length;
    };
    $('heroPrev')?.addEventListener('click', (e) => {
      e.stopPropagation();
      photoIdx = (photoIdx - 1 + photos.length) % photos.length;
      updateSlide();
    });
    $('heroNext')?.addEventListener('click', (e) => {
      e.stopPropagation();
      photoIdx = (photoIdx + 1) % photos.length;
      updateSlide();
    });
  }
  showDetailPanel();
  $('panel').scrollTop = 0;
  const pc = $('panelClose');
  if (pc) pc.hidden = false;
  mapCtrl.setSelection(active,activeOfferId);
  renderCounters();
  listDirty = true;
}

function refreshDetail() {
  if (active) select(active, false);
  else render();
}

function toggleFav(id) {
  const next = new Set(fav);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  if (writeFavorites([...next], toast)) {
    fav = next;
    toast(fav.has(id) ? '❤ Imóvel salvo' : 'Removido dos salvos');
    refreshDetail();
  }
}

function toggleComp(id) {
  if (comp.has(id)) comp.delete(id);
  else if (comp.size >= 3) {
    toast('Selecione até 3 imóveis');
    return;
  } else comp.add(id);
  refreshDetail();
}

function resetAll() {
  filters = {};
  nearbyCenter = null;
  mapCtrl.clearGeoMarker();
  $('filterForm').reset();
  $('filterCount').textContent = '';
  $('search').value = '';
  type = 'Todos';
  qa('[data-type]').forEach((b) => b.classList.toggle('active', b.dataset.type === type));
  hideDetail();
}

function switchMode(v) {
  mode = v;
  $('explore').classList.toggle('active', v === 'all');
  $('saved').classList.toggle('active', v === 'saved');
  $('heading').textContent =
    v === 'saved' ? 'Seus imóveis salvos.' : 'Encontre seu próximo endereço.';
  $('subheading').textContent =
    v === 'saved'
      ? 'Volte às suas oportunidades favoritas.'
      : 'Explore o mapa e compare as melhores oportunidades.';
  if (v === 'saved') $('within').checked = false;
  hideDetail();
  setPanel(true);
}

function compare() {
  const a = all().filter((p) => comp.has(p.id));
  if (a.length < 2) {
    toast('Selecione pelo menos 2 imóveis para comparar');
    return;
  }
  const rows = [
    ['Preço', (p) => money(getMinPrice(p)) + (p.deal === 'Aluguel' ? '/mês' : '')],
    ['Tipo', (p) => p.type],
    ['Negociação', (p) => p.deal],
    ['Bairro', (p) => p.district],
    ['Área', (p) => p.area==null?'Não informado':fmt(p.area)+' m²'],
    ['Preço por m²', (p) => money(getMinPrice(p) / p.area)],
    ['Dimensões', (p) => (p.front ? fmt(p.front) + ' × ' + fmt(p.depth) + ' m' : 'Não informado')],
    ['Quartos', (p) => p.beds ?? 'Não informado'],
    ['Ofertas', (p) => p.offers.length],
    ['Menor oferta', (p) => p.offers[0].agency],
  ];
  $('compareTable').innerHTML =
    '<div class="tablewrap"><table><thead><tr><th>Característica</th>' +
    a.map((p) => '<th>' + esc(p.title) + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        ([n, fn]) =>
          '<tr><th>' +
          n +
          '</th>' +
          a.map((p) => '<td>' + esc(fn(p)) + '</td>').join('') +
          '</tr>'
      )
      .join('') +
    '</tbody></table></div><p class="muted">Venda e aluguel devem ser avaliados separadamente com avaliação profissional.</p>';
  const links=document.createElement('div');links.className='detailactions';links.innerHTML=a.flatMap(p=>(p.allOffers||p.offers).filter(o=>publicUrl(o.source_url)).map(o=>'<a class="secondary" data-source-offer="'+esc(o.id)+'" href="'+esc(publicUrl(o.source_url))+'" target="_blank" rel="noopener noreferrer">'+esc(p.title)+' · '+esc(o.agency)+' · '+esc(o.deal_type)+'</a>')).join('');$('compareTable').append(links);
  openDialog('compareDialog');
}

function populateDistrict() {
  const v = $('bairro').value;
  $('bairro').innerHTML =
    '<option value="">Todos</option>' +
    [...new Set(all().map((p) => p.district))]
      .sort()
      .map((x) => '<option>' + esc(x) + '</option>')
      .join('');
  $('bairro').value = v;
}

function openAgency() {
  window.location.href = '/painel.html';
}

function openOffer() { window.location.href='/painel.html'; }

function newProp() { window.location.href='/painel.html'; }

async function copyText(t) {
  try {
    await navigator.clipboard.writeText(t);
    toast('Copiado!');
  } catch {
    toast('Não foi possível copiar neste navegador.');
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button,[data-open]');
  if (!b) return;
  if (b.dataset.close) {
    closeDialog(b.dataset.close);
    return;
  }
  if (b.dataset.fav) {
    e.stopPropagation();
    toggleFav(b.dataset.fav);
    return;
  }
  if (b.dataset.comp) {
    toggleComp(b.dataset.comp);
    return;
  }
  if (b.dataset.open) {
    select(b.dataset.open);
    return;
  }
  if (b.dataset.type) {
    type = b.dataset.type;
    qa('[data-type]').forEach((x) => x.classList.toggle('active', x === b));
    hideDetail();
    return;
  }
  if (b.dataset.deal) {
    const isSame = filters.negocio === b.dataset.deal;
    filters.negocio = isSame ? '' : b.dataset.deal;
    if ($('negocio')) $('negocio').value = filters.negocio;
    qa('[data-deal]').forEach((x) => x.classList.toggle('active', !isSame && x === b));
    $('filterCount').textContent = Object.values(filters).filter(Boolean).length || '';
    hideDetail();
    return;
  }
  if (b.dataset.contact !== undefined && active) {
    const p = all().find(x=>x.id===active);
    const o = (p?.allOffers||p?.offers||[]).find(o=>String(o.id)===b.dataset.contact);
    if(!o) return;
    activeOfferId=o.id;
    contactOffer={property:p,offer:o};
    contactMessage=buildContactMessage(p,o);
    $('contactText').textContent=contactMessage;
    const url=whatsappUrl(o.whatsapp,contactMessage);
    const waBtn=$('sendWhatsApp');
    waBtn.hidden=!url;
    if(url) waBtn.href=url; else waBtn.removeAttribute('href');
    $('contactNote').textContent=url?'WhatsApp informado pela imobiliária.':'WhatsApp não cadastrado. Copie a mensagem ou use os contatos oficiais abaixo.';
    const fallback=$('contactFallback');
    fallback.replaceChildren();
    if(!url) {
      const links=[];
      const digits=String(o.phone||'').replace(/\D/g,'');
      if(digits.length>=8) links.push(['Telefone: '+o.phone,'tel:+'+digits]);
      if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email||'')) links.push([o.email,'mailto:'+o.email]);
      if(publicUrl(o.website_url)) links.push(['Site oficial',publicUrl(o.website_url)]);
      if(publicUrl(o.source_url)) links.push(['Anúncio original',publicUrl(o.source_url)]);
      for(const [label,href] of links) {const a=document.createElement('a');a.textContent=label;a.href=href;a.className='secondary';if(href.startsWith('http')){a.target='_blank';a.rel='noopener noreferrer';}fallback.append(a);}
    }
    if(url&&publicUrl(o.source_url)){const a=document.createElement('a');a.href=publicUrl(o.source_url);a.textContent='Ver anúncio original';a.target='_blank';a.rel='noopener noreferrer';a.className='secondary';a.dataset.sourceOffer=o.id;fallback.append(a);}
    recordBusinessEvent('contact_open',o.agency_id,o.id,p.id);
    openDialog('contactDialog');
    return;
  }
  if (b.id === 'copyContact') { copyText(contactMessage); if(contactOffer) recordBusinessEvent('message_copy',contactOffer.offer.agency_id,contactOffer.offer.id,contactOffer.property.id); return; }
  if (b.dataset.delete) {
    // Legacy demo-property delete — no-op since all data lives in Supabase now
    return;
  }
  if (b.id === 'backList') hideDetail();
  if (b.id === 'emptyReset') {
    resetAll();
    $('within').checked = false;
    render();
  }
  if (b.id === 'offerHere') openOffer(active);
  if (b.dataset.editOffer !== undefined) {
    openOffer(b.dataset.editOffer);
    return;
  }
  if (b.id === 'shareProp') {
    const url = new URL(location.href);
    url.searchParams.set('imovel', active);
    if(activeOfferId) url.searchParams.set('oferta',activeOfferId);
    copyText(url.href);
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-open]')) {
    e.preventDefault();
    select(e.target.dataset.open);
  }
});

$('explore').onclick = () => switchMode('all');
$('saved').onclick = () => switchMode(mode === 'saved' ? 'all' : 'saved');
// X button to close the mobile detail sheet
const panelCloseBtn = $('panelClose');
if (panelCloseBtn) {
  panelCloseBtn.onclick = () => {
    hideDetail();
    if (isMobile()) setPanel(false);
  };
}
$('compareTop').onclick = compare;
$('openCompare').onclick = compare;
$('clearCompare').onclick = () => {
  comp.clear();
  refreshDetail();
};
$('search').oninput = () => {
  nearbyCenter = null;
  mapCtrl.clearGeoMarker();
  hideDetail();
  renderSuggestions();
};
$('clearSearch').onclick = () => {
  $('search').value = '';
  $('searchSuggest').hidden = true;
  nearbyCenter = null;
  mapCtrl.clearGeoMarker();
  hideDetail();
};
$('sort').onchange = render;
$('within').onchange = render;
$('mobileToggle').onclick = () => {
  if ($('panel').classList.contains('open')) {
    $('panel').classList.remove('detailopen');
    setPanel(false);
  } else setPanel(true);
};
$('center').onclick = (e) => {
  e.stopPropagation();
  mapCtrl.centerCity();
  q('.location')?.classList.remove('expanded');
};
q('.location')?.addEventListener('click', (e) => {
  if (e.target.closest('#center')) return;
  q('.location').classList.toggle('expanded');
});
$('showAll').onclick = () => mapCtrl.fitAll(getFiltered());
$('sat').onclick = () => {
  mapCtrl.setLayer(false);
  $('sat').classList.add('selected');
  $('street').classList.remove('selected');
};
$('street').onclick = () => {
  mapCtrl.setLayer(true);
  $('sat').classList.remove('selected');
  $('street').classList.add('selected');
};
$('filters').onclick = () => {
  populateDistrict();
  openDialog('filterDialog');
};
$('resetFilter').onclick = () => {
  $('filterForm').reset();
  filters = {};
  $('filterCount').textContent = '';
  render();
};
function formatPriceComma(val) {
  const digits = String(val || '').replace(/\D/g, '').slice(0, 12);
  return digits ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '';
}
['minPrice', 'maxPrice'].forEach((id) => {
  $(id)?.addEventListener('input', () => {
    $(id).value = formatPriceComma($(id).value);
  });
});

$('filterForm').onsubmit = (e) => {
  e.preventDefault();
  const f = {};
  ['minPrice', 'maxPrice', 'minArea', 'maxArea', 'minBeds', 'minBathrooms', 'minParking'].forEach(
    (k) => (f[k] = Number(String($(k).value || '').replace(/\D/g, '')) || 0)
  );
  f.bairro = $('bairro').value;
  f.agencyId=$('filterAgency').value;
  f.negocio = $('negocio').value;
  f.multiOffer = $('multiOffer').checked;
  f.feature = $('feature').value;
  if ((f.maxPrice && f.minPrice > f.maxPrice) || (f.maxArea && f.minArea > f.maxArea)) {
    toast('O valor mínimo não pode superar o máximo');
    return;
  }
  filters = f;
  $('filterCount').textContent = Object.values(f).filter(Boolean).length || '';
  closeDialog('filterDialog');
  hideDetail();
};
$('agency').onclick = openAgency;
$('filterDialog').addEventListener('click', (e) => {
  if (e.target === $('filterDialog')) closeDialog('filterDialog');
});
$('undoPoint').onclick = () => mapCtrl.undoDrawPoint();
$('finishDraw').onclick = () => {
  const res = mapCtrl.endDraw(true);
  if (res) {
    draftLocation = res;
  }
  $('drawBar').hidden = true;
  render();
};
$('cancelDraw').onclick = () => {
  mapCtrl.endDraw(false);
  $('drawBar').hidden = true;
  render();
};

$('sendWhatsApp').addEventListener('click',()=>{if(contactOffer) recordBusinessEvent('whatsapp_click',contactOffer.offer.agency_id,contactOffer.offer.id,contactOffer.property.id);});
mapCtrl.init();
render();
const initialId = (new URLSearchParams(location.search).get('imovel') || new URLSearchParams(location.search).get('property'));
const initialOfferId = (new URLSearchParams(location.search).get('oferta') || new URLSearchParams(location.search).get('offer'));
if (initialId && all().some((p) => p.id === initialId)) select(initialId,true,initialOfferId);
if (!initialId && isMobile()) setPanel(false);
window.addEventListener('resize', () => { mapCtrl.invalidateSize(); renderList(); });

/* â”€â”€â”€ Load from Supabase (non-blocking) â”€â”€â”€ */
(async () => {
  try {
    const rows = await fetchProperties();
    if (rows && rows.length > 0) {
      supabaseProps = rows.map(fromSupabaseRow);
      const agencies=new Map(supabaseProps.flatMap(p=>p.allOffers).map(o=>[o.agency_id,o.agency]));$('filterAgency').innerHTML='<option value="">Todas</option>'+[...agencies].sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=>'<option value="'+esc(id)+'">'+esc(name)+'</option>').join('');
      render(); // re-renders list + map markers with real data
      if (initialId && all().some((p) => p.id === initialId)) select(initialId,true,initialOfferId);
    }
  } catch (err) {
    console.error('ImobiAires: falha ao carregar imóveis do Supabase:', err.message);
    toast('Não foi possível conectar ao servidor de imóveis. Tente recarregar a página.');
  }
})();

let geoTimer = null;
let geoAbort = null;

function renderSuggestBox(suggestions) {
  const box = $('searchSuggest');
  if (!suggestions.length) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.innerHTML = suggestions
    .map(
      (s) =>
        '<button type="button" data-suggest-kind="' +
        s.kind +
        '" data-suggest-val="' +
        esc(s.value) +
        '"' +
        (s.lat !== undefined ? ' data-lat="' + s.lat + '" data-lng="' + s.lng + '"' : '') +
        '><span>' +
        (s.kind === 'address' ? icon('pin') + ' ' : '') +
        esc(s.label) +
        '</span><small>' +
        esc(s.meta) +
        '</small></button>'
    )
    .join('');
  box.hidden = false;
}

function renderSuggestions() {
  const box = $('searchSuggest');
  const raw = $('search').value.trim();
  clearTimeout(geoTimer);
  if (geoAbort) { geoAbort.abort(); geoAbort = null; }

  if (!raw) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const norm = (v) =>
    String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const qNorm = norm(raw);
  const items = all();
  const suggestions = [];

  [...new Set(items.map((p) => p.district))]
    .filter((d) => norm(d).includes(qNorm))
    .slice(0, 3)
    .forEach((d) =>
      suggestions.push({ kind: 'district', value: d, label: d, meta: 'Bairro' })
    );

  ['Terreno', 'Casa', 'Apartamento', 'Comercial']
    .filter((t) => norm(t).includes(qNorm))
    .slice(0, 2)
    .forEach((t) =>
      suggestions.push({ kind: 'type', value: t, label: t, meta: 'Tipo' })
    );

  items
    .filter((p) => norm(p.title + ' ' + p.district + ' ' + p.id).includes(qNorm))
    .slice(0, 4)
    .forEach((p) =>
      suggestions.push({
        kind: 'property',
        value: p.id,
        label: p.title,
        meta: p.district + ' · ' + p.id,
      })
    );

  renderSuggestBox(suggestions);

  if (raw.length >= 3) {
    geoTimer = setTimeout(async () => {
      try {
        geoAbort = new AbortController();
        const url =
          'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=br' +
          '&viewbox=-52.28,-29.52,-52.08,-29.69&bounded=1&limit=4&q=' +
          encodeURIComponent(raw + ', Venâncio Aires, RS');
        const res = await fetch(url, {
          signal: geoAbort.signal,
          headers: {
            'Accept-Language': 'pt-BR',
            'User-Agent': 'ImobiAires/1.0 (https://imobiaires.vercel.app)',
          },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!Array.isArray(data) || !data.length) return;
        const addrSuggestions = data.map((item) => {
          const a = item.address || {};
          const road = a.road || a.pedestrian || a.residential || item.display_name.split(',')[0];
          const num = a.house_number ? ', ' + a.house_number : '';
          const suburb = a.suburb || a.neighbourhood || '';
          const label = road + num + (suburb ? ' — ' + suburb : '');
          return {
            kind: 'address',
            value: road + num,
            label,
            meta: 'Venâncio Aires · Endereço',
            lat: Number(item.lat),
            lng: Number(item.lon),
          };
        });
        // Merge without duplicating if user hasn't cleared input
        if ($('search').value.trim() === raw) {
          renderSuggestBox([...suggestions, ...addrSuggestions]);
        }
      } catch {
        // Ignore abort / network errors
      }
    }, 1200);
  }
}

$('searchSuggest').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-suggest-kind]');
  if (!btn) return;
  const { suggestKind, suggestVal, lat, lng } = btn.dataset;
  $('searchSuggest').hidden = true;
  if (suggestKind === 'property') {
    select(suggestVal);
  } else if (suggestKind === 'type') {
    type = suggestVal;
    qa('[data-type]').forEach((x) => x.classList.toggle('active', x.dataset.type === type));
    $('search').value = '';
    nearbyCenter = null;
    hideDetail();
    // Fly to center of matching properties
    const matched = getFiltered().filter(hasLocation);
    if (matched.length) {
      const avgLat = matched.reduce((s, p) => s + p.lat, 0) / matched.length;
      const avgLng = matched.reduce((s, p) => s + p.lng, 0) / matched.length;
      mapCtrl.flyToAddress(avgLat, avgLng);
    }
    render();
  } else if (suggestKind === 'district') {
    // Filter to district, fly map to center of matching properties
    $('search').value = suggestVal;
    nearbyCenter = null;
    hideDetail();
    render();
    const matched = getFiltered().filter(hasLocation);
    if (matched.length) {
      const avgLat = matched.reduce((s, p) => s + p.lat, 0) / matched.length;
      const avgLng = matched.reduce((s, p) => s + p.lng, 0) / matched.length;
      mapCtrl.flyToAddress(avgLat, avgLng);
    }
  } else if (suggestKind === 'address') {
    const nLat = Number(lat);
    const nLng = Number(lng);
    nearbyCenter = { lat: nLat, lng: nLng, label: suggestVal };
    $('search').value = suggestVal;
    mapCtrl.flyToAddress(nLat, nLng);
    hideDetail();
    render();
    const count = getFiltered().length;
    toast(
      count
        ? `${count} ${count === 1 ? 'imóvel próximo' : 'imóveis próximos'} a ${suggestVal}`
        : `Nenhum imóvel cadastrado próximo a ${suggestVal}`
    );
  } else {
    $('search').value = suggestVal;
    nearbyCenter = null;
    hideDetail();
    render();
    const matched = getFiltered().filter(hasLocation);
    if (matched.length) {
      const avgLat = matched.reduce((s, p) => s + p.lat, 0) / matched.length;
      const avgLng = matched.reduce((s, p) => s + p.lng, 0) / matched.length;
      mapCtrl.flyToAddress(avgLat, avgLng);
    }
  }
});

$('search')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const firstBtn = $('searchSuggest')?.querySelector('button[data-suggest-kind]');
    if (firstBtn && !$('searchSuggest').hidden) {
      e.preventDefault();
      firstBtn.click();
    }
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search')) $('searchSuggest').hidden = true;
  if (
    active &&
    !e.composedPath().some(node => node instanceof Element && node.matches('#panel, [data-open], .t360-marker, .leaflet-marker-icon, .leaflet-popup, dialog'))
  ) {
    hideDetail();
    if (isMobile()) setPanel(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('searchSuggest').hidden = true;
});

(function initPanelDrag() {
  const handle = $('panelHandle');
  const panel = $('panel');
  if (!handle || !panel) return;
  let startY = 0;
  let deltaY = 0;
  let dragging = false;

  // Expand detail sheet near header when scrolling down on mobile
  panel.addEventListener('scroll', () => {
    if (!isMobile() || !panel.classList.contains('detailopen')) return;
    if (panel.scrollTop > 24) {
      panel.classList.add('expanded');
    } else if (panel.scrollTop <= 2) {
      panel.classList.remove('expanded');
    }
  }, { passive: true });

  handle.addEventListener('pointerdown', (e) => {
    if (!isMobile()) return;
    dragging = true;
    startY = e.clientY;
    deltaY = 0;
    panel.style.transition = 'none';
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    deltaY = Math.max(0, e.clientY - startY);
    panel.style.transform = 'translateY(' + deltaY + 'px)';
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    panel.style.transition = '';
    panel.style.transform = '';
    if (deltaY > 55) {
      panel.classList.remove('detailopen', 'expanded');
      setPanel(false);
      if (active) hideDetail();
    }
  };

  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
})();


document.addEventListener('click',e=>{const a=e.target.closest('[data-source-offer]');if(a){const p=all().find(p=>(p.allOffers||p.offers).some(o=>o.id===a.dataset.sourceOffer)),o=(p?.allOffers||p?.offers||[]).find(o=>o.id===a.dataset.sourceOffer);if(o)recordBusinessEvent('source_click',o.agency_id,o.id,p.id);}});
