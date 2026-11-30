import { mountBusinessPanel } from './business-panel.js';
import { businessRpc, getMyAgencies, fetchPublicAgencies } from './supabase.js';
import { mountSyncAdmin } from './imports-admin.js';
'use strict';
import { signIn, signUp, signOut, refreshSession, updateAgency, updatePassword, getMyAgency, fetchMyProperties, upsertProperty, uploadPhoto, deleteProperty, upsertOffer, isAdmin, createPropertyWithOffer } from './supabase.js';
import { money, fmt, esc, renderIllustration, formatRefCode } from './catalog.js';
import { readStorage, writeStorage } from './storage.js';
import { icon } from './icons.js';

let businessPanel = null;
const MAX_PHOTOS = 10;
const $ = (s) => document.getElementById(s);
let session = null;
let myAgency = null;
let syncAdmin = null;
let adminMode = false; // true when logged in as admin
let toastTimer;

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.style.display = 'block';
  // Move toast into open dialog so it appears above the top layer
  const openDlg = document.querySelector('dialog[open]');
  if (openDlg && !openDlg.contains(el)) openDlg.appendChild(el);
  else if (!openDlg && el.parentElement !== document.body) document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.display = 'none'), 3500);
}

function showError(msg) {
  const el = $('authError');
  el.textContent = msg;
  el.hidden = !msg;
  if (msg) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function openDialog(id) { const d=$(id); if(!d.open) d.showModal(); }
function closeDialog(id) { $(id).close(); }

/* ─── Screens ─── */
function showAuth() {
  $('authScreen').hidden = false;
  $('dashScreen').hidden = true;
}

function updateBusinessControls(){ $('newPropBtn').hidden=!myAgency||!adminMode&&!['owner','manager','broker'].includes(myAgency.member_role);$('navPerfil').hidden=!myAgency;const link=$('navPublicPage');if(link){link.hidden=!myAgency?.slug;if(myAgency?.slug)link.href='/'+encodeURIComponent(myAgency.slug);}}

async function showDash() {
  $('authScreen').hidden = true;
  $('dashScreen').hidden = false;
  adminMode = await isAdmin(session);
  businessPanel?.destroy();
  businessPanel=mountBusinessPanel({session,admin:adminMode,toast,onBack:()=>switchDashTab('anuncios'),onAgencyChange:async id=>{myAgency=(await getMyAgencies(session)).find(a=>a.id===id)||(adminMode?(await fetchPublicAgencies()).find(a=>a.id===id):null);if(myAgency&&adminMode)myAgency.member_role='owner';updateBusinessControls();await renderDash();}});
  updateBusinessControls();
  if (!readStorage('welcomed', false)) {
    openDialog('welcomeDialog');
  }
  // Show admin banner if admin
  let banner = $('adminBanner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'adminBanner';
    banner.style.cssText = 'background:var(--blue);color:#fff;text-align:center;padding:8px 16px;font-size:12.5px;font-weight:600;';
    document.body.prepend(banner);
  }
  banner.hidden = !adminMode;
  banner.textContent = adminMode ? 'Modo Admin — visualizando todos os imóveis do sistema.' : '';
  const pubLink = $('navPublicPage');
  if (pubLink) {
    if (myAgency?.slug) {
      pubLink.href = '/' + encodeURIComponent(myAgency.slug);
      pubLink.hidden = false;
    } else {
      pubLink.hidden = true;
    }
  }
  syncAdmin = mountSyncAdmin({ session, isAdmin: adminMode, onBack: () => switchDashTab('anuncios') });
  let reviewLink = $('navReviewImports');
  if (!reviewLink) {
    reviewLink = document.createElement('a');
    reviewLink.id = 'navReviewImports';
    reviewLink.className = 'subnav-btn';
    reviewLink.href = '/painel-revisao';
    reviewLink.textContent = 'Revisar importações';
    $('navImports').after(reviewLink);
  }
  reviewLink.hidden = !adminMode;
  switchDashTab('anuncios');
  await renderDash();
}

function switchDashTab(tab) {
  syncAdmin?.hide();
  businessPanel?.hide();
  $('anunciosView').hidden = tab !== 'anuncios';
  $('perfilView').hidden = tab !== 'perfil';
  $('senhaView').hidden = tab !== 'senha';
  $('navAnuncios').classList.toggle('active', tab === 'anuncios');
  $('navPerfil').classList.toggle('active', tab === 'perfil' || tab === 'senha');
  if (tab === 'perfil') fillPerfilForm();
  if (tab === 'senha') $('senhaForm')?.reset();
}

function formatPhoneBR(val) {
  const d = String(val || '').replace(/\D/g, '').slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 3) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 8) return `(${d.slice(0, 2)}) ${d.slice(2, 3)} ${d.slice(3)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 3)} ${d.slice(3, 8)} ${d.slice(8)}`;
}

document.querySelectorAll('input[type="tel"]').forEach((inp) => {
  inp.addEventListener('input', () => {
    inp.value = formatPhoneBR(inp.value);
  });
});

function fillPerfilForm() {
  const form = $('perfilForm');
  if (!form) return;
  form.elements.name.value = myAgency?.name || '';
  form.elements.owner_name.value = myAgency?.owner_name || '';
  form.elements.creci.value = myAgency?.creci || '';
  form.elements.phone.value = formatPhoneBR(myAgency?.phone || '');
  const box = $('perfilLogoPreview');
  if (box) {
    box.innerHTML = myAgency?.logo_url
      ? `<img src="${esc(myAgency.logo_url)}" alt="Logo">`
      : icon('agency');
  }
}

/* ─── Dashboard ─── */
let props = [];
async function openCommercialEdit(p) {
 const ownOffer=p.offers?.find(o=>o.agency_id===myAgency?.id)||p.offers?.[0];
 const agencyId=myAgency?.id||ownOffer?.agency_id;
 if(!agencyId){toast('Selecione a empresa responsável em Imobiliárias.');return;}
 let dlg=$('commercialEdit');if(dlg)dlg.remove();
 dlg=document.createElement('dialog');dlg.id='commercialEdit';dlg.className='business-edit';
 const characteristics=p.metadata?.characteristics||p.characteristics||{};
 dlg.innerHTML=`<form><h2>Completar anúncio</h2><p>${esc(p.title)}</p><p>Preços e disponibilidade dos importados continuam sob responsabilidade da fonte. Correções em imóveis compartilhados serão enviadas para revisão.</p>
 ${['address','district','area','beds'].map(k=>`<label>${esc({address:'Endereço completo (rua e número)',district:'Bairro',area:'Área exibida (m²)',beds:'Dormitórios'}[k])}<input name="${k}" value="${esc(p[k]??'')}"></label>`).join('')}
 <label>Descrição<textarea name="description" maxlength="20000">${esc(p.description||'')}</textarea></label><label>Características adicionais (JSON: bathrooms, parking, suites e demais campos)<textarea name="characteristics" rows="6">${esc(JSON.stringify(characteristics,null,2))}</textarea></label>
 <label>Fotografias (uma URL HTTPS por linha)<textarea name="photos" rows="4">${esc((p.photos||[]).join('\n'))}</textarea></label><label>Adicionar fotografia<input name="photo_file" type="file" accept="image/jpeg,image/png,image/webp"></label>
 ${ownOffer?.origin==='manual'?`<label>Preço da oferta<input name="price" type="number" min="1" step="0.01" value="${esc(ownOffer?.price??'')}"></label><label>Link oficial opcional<input name="source_url" type="url" value="${esc(ownOffer?.source_url||'')}"></label>`:''}
 <div><button type="submit" class="primary">Salvar correções</button><button type="button" class="secondary" data-restore-offer>Restaurar publicação automática</button><button type="button" class="secondary" data-sync-offer>Solicitar sincronização</button><button type="button" class="secondary" data-close-commercial>Fechar</button></div></form>`;
 document.body.append(dlg);dlg.showModal();
 dlg.querySelector('[data-close-commercial]').onclick=()=>dlg.close();
 dlg.querySelector('[data-restore-offer]').onclick=async()=>{try{for(const o of p.offers||[])if(o.agency_id===agencyId)await businessRpc(session,'set_agency_offer_visibility',{p_agency_id:agencyId,p_offer_id:o.id,p_hidden:false});toast('Bloqueio comercial removido; a elegibilidade continua sendo validada.');await renderDash();}catch(e){toast(e.message);}};
 dlg.querySelector('[data-sync-offer]').onclick=async()=>{try{await businessRpc(session,'request_agency_sync',{p_agency_id:agencyId,p_profiles_only:false});toast('Solicitação enfileirada; aguardando worker.');}catch(e){toast(e.message);}};
 dlg.querySelector('form').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{
  const data=Object.fromEntries(new FormData(e.target)),patch={};for(const k of ['address','district','description'])if(data[k]!==String(p[k]||''))patch[k]=data[k];
  for(const k of ['area','beds'])if(data[k]!==String(p[k]??''))patch[k]=data[k]===''?null:Number(data[k]);
  const chars=JSON.parse(data.characteristics);if(JSON.stringify(chars)!==JSON.stringify(characteristics))patch.characteristics=chars;
  const photos=data.photos.split('\n').map(s=>s.trim()).filter(Boolean);const file=data.photo_file;
  if(file?.size){if(file.size>2*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Use JPG, PNG ou WebP até 2 MB.');photos.push(await uploadPhoto(session,file,p.id));}
  if(JSON.stringify(photos)!==JSON.stringify(p.photos||[])){patch.photos=photos;patch.photo_url=photos[0]||null;}
  const result=await businessRpc(session,'edit_commercial_property',{p_agency_id:agencyId,p_property_id:p.id,p_patch:patch});
  if(ownOffer?.origin==='manual')await businessRpc(session,'edit_agency_manual_offer',{p_agency_id:agencyId,p_offer_id:ownOffer.id,p_price:Number(data.price),p_source_url:data.source_url||null});
  dlg.close();toast(result?.status==='pending'?'Correção enviada para revisão administrativa.':'Correções salvas e protegidas.');await renderDash();
 }catch(err){toast(err.message);}finally{button.disabled=false;}};
}
async function renderDash() {
  props = [];
  try {
    props = await fetchMyProperties(session, myAgency?.id, adminMode);
  } catch (err) {
    if (String(err.message).includes('401')) {
      const refreshed = await refreshSession(session).catch(() => null);
      if (refreshed) {
        session = refreshed;
        writeStorage('sb-session', session);
        props = await fetchMyProperties(session, myAgency?.id, adminMode).catch(() => []);
      } else {
        writeStorage('sb-session', null);
        session = null;
        myAgency = null;
        showAuth();
        showError('Sua sessão expirou. Entre novamente.');
        return;
      }
    } else {
      toast('Erro ao carregar imóveis: ' + err.message);
    }
  }
  const allOffers=props.flatMap(p=>p.offers||[]);const totalOffers=allOffers.filter(o=>o.status==='published').length;

  $('painelStats').innerHTML = `
    <div class="stat-card"><small>${adminMode ? 'Total do sistema' : 'Imóveis cadastrados'}</small><strong>${props.length}</strong></div>
    <div class="stat-card"><small>Ofertas ativas</small><strong>${totalOffers}</strong></div>
    ${[['Venda',allOffers.filter(o=>o.deal_type==='Venda'&&o.status==='published').length],['Aluguel',allOffers.filter(o=>o.deal_type==='Aluguel'&&o.status==='published').length],['Importados',props.filter(p=>p.origin==='imported').length],['Manuais',props.filter(p=>p.origin==='manual').length],['Dados a completar',props.filter(p=>!p.area||p.beds==null||!p.address).length],['Localização pendente',props.filter(p=>p.lat==null||p.lng==null||!['manual','exact'].includes(p.location_precision)).length]].map(([label,count])=>`<div class="stat-card"><small>${label}</small><strong>${count}</strong></div>`).join('')}
  `;
  renderPropGrid();
}

function propSearchText(p) {
  const offer = p.offers?.[0];
  return [
    p.id,
    p.title,
    p.district,
    p.address,
    p.street,
    p.type,
    p.deal,
    p.description,
    p.area,
    p.rooms,
    offer?.price,
    offer?.agencies?.name,
  ]
    .filter((v) => v !== null && v !== undefined && v !== '')
    .join(' ')
    .toLowerCase();
}

function getFilteredProps() {
  const q = ($('painelSearchInput')?.value || '').trim().toLowerCase();
  const deal = $('painelSearchDeal')?.value || '';
  const type = $('painelSearchType')?.value || '';
  return props.filter((p) => {
    if (deal && p.deal !== deal) return false;
    if (type && p.type !== type) return false;
    if (q && !propSearchText(p).includes(q)) return false;
    return true;
  });
}

function renderPropGrid() {
  const list = getFilteredProps();
  $('emptyMsg').hidden = props.length > 0;

  if (!props.length) { $('propGrid').innerHTML = ''; return; }
  if (!list.length) {
    $('propGrid').innerHTML = '<p class="muted" style="grid-column:1/-1;text-align:center;padding:32px 0">Nenhum anúncio encontrado para essa pesquisa.</p>';
    return;
  }

  $('propGrid').innerHTML = list.map((p) => {
    const offer = p.offers?.[0];
    const price = offer?.price || 0;
    const coverUrl = p.photo_url || (Array.isArray(p.photos) && p.photos[0]) || null;
    const imgHtml = coverUrl
      ? `<img src="${esc(coverUrl)}" alt="Foto do imóvel" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.hidden=false)">`
      : renderIllustration({ ...p, photo_url: null, photos: [] });
    // Admin can edit any property; regular agency can only edit their own
    const canEdit = adminMode || ['owner','manager','broker'].includes(myAgency?.member_role);
    const agencyLabel = adminMode && offer?.agencies?.name
      ? `<div class="prop-card-agency">${icon('agency')}<span>${esc(offer.agencies.name)}</span></div>` : '';
    return `
      <div class="prop-card">
        <div class="prop-card-img">
          ${imgHtml}
          <span class="prop-card-tag">${esc(p.type)} · ${esc(p.deal)}</span>
        </div>
        <div class="prop-card-body">
          <div class="eyebrow" style="font-size:11px;margin-bottom:2px">Ref. ${esc(formatRefCode(p))}</div>
          <p class="prop-card-title">${esc(p.title)}</p>${p.metadata?.businessReviewReason?`<p class="muted">${esc(p.metadata.businessReviewReason)}</p>`:''}
          <div class="prop-card-loc">${icon('pin')}<span>${esc(p.district)} · Venâncio Aires</span></div>
          ${agencyLabel}
          <div class="prop-card-price">${price>0?money(price):'Preço sob consulta'}${p.deal === 'Aluguel' ? '<small style="font-size:12px">/mês</small>' : ''}</div>
          <div class="prop-card-meta">
            <span>${p.area>0?fmt(p.area)+' m²':'Área não informada'}</span>
            ${p.front ? `<span>· ${fmt(p.front)} × ${fmt(p.depth)} m</span>` : ''}
            ${p.beds ? `<span>· ${p.beds} quartos</span>` : ''}
            ${price && p.area ? `<span>· ${money(price / p.area)}/m²</span>` : ''}
          </div>
        </div>
        <div class="prop-card-actions">
          ${canEdit ? `<button type="button" class="secondary" data-edit="${p.id}">${icon('edit')} Editar</button>` : ''}
          ${canEdit ? `<button type="button" class="secondary" style="color:var(--danger)" data-delete="${p.id}">${icon('trash')} Ocultar minhas ofertas</button>` : '<span class="muted" style="font-size:12px">Somente leitura</span>'}
        </div>
      </div>`;
  }).join('');
}

/* ─── Map ─── */
let propMap = null, mapPoints = [], mapDrawLayer = null;

function initPropMap() {
  if (propMap) return;
  const CENTER = [-29.606, -52.192];
  // Mapa de ruas/construções (OSM) com overzoom até ~50 m
  propMap = window.L.map('propMap', { zoomControl: true, maxZoom: 22 }).setView(CENTER, 15);
  window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 22,
    maxNativeZoom: 19,
    attribution: '© OpenStreetMap contributors',
  }).addTo(propMap);
  mapDrawLayer = window.L.layerGroup().addTo(propMap);
  propMap.on('click', (e) => {
    mapPoints.push([e.latlng.lat, e.latlng.lng]);
    renderMapDraw();
  });
}

function renderMapDraw() {
  mapDrawLayer.clearLayers();
  mapPoints.forEach((pt, idx) => {
    const dotIcon = window.L.divIcon({
      className: '',
      html: '<div style="width:14px;height:14px;border-radius:50%;background:#1d4ed8;border:2.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.45);cursor:grab;"></div>',
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
    const marker = window.L.marker(pt, { icon: dotIcon, draggable: true }).addTo(mapDrawLayer);
    marker.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      mapPoints[idx] = [pos.lat, pos.lng];
      renderMapDraw();
    });
  });
  if (mapPoints.length > 1) window.L.polyline(mapPoints, { color: '#3b82f6', weight: 2 }).addTo(mapDrawLayer);
  if (mapPoints.length >= 3) window.L.polygon(mapPoints, { color: '#3b82f6', fillOpacity: 0.15 }).addTo(mapDrawLayer);
  $('undoMapPt').disabled = mapPoints.length === 0;
  updateHiddenInputs();
  const el = $('mapStatus');
  if (!mapPoints.length) el.textContent = 'Nenhuma posição marcada. Clique no mapa para começar.';
  else if (mapPoints.length === 1) el.textContent = `📍 Posição marcada (${mapPoints[0][0].toFixed(5)}, ${mapPoints[0][1].toFixed(5)}) — arraste para ajustar`;
  else el.textContent = mapPoints.length >= 3 ? `Polígono com ${mapPoints.length} pontos (arraste os pontos para ajustar)` : `${mapPoints.length} pontos — mais 1 para criar polígono`;
}

function updateHiddenInputs() {
  if (!mapPoints.length) { $('latInput').value = ''; $('lngInput').value = ''; $('pointsInput').value = ''; return; }
  const lat = mapPoints.reduce((s, p) => s + p[0], 0) / mapPoints.length;
  const lng = mapPoints.reduce((s, p) => s + p[1], 0) / mapPoints.length;
  $('latInput').value = lat; $('lngInput').value = lng;
  $('pointsInput').value = JSON.stringify(mapPoints.length >= 3 ? mapPoints : []);
}

/* ─── Photo ─── */
// photoItems: array of { url: string, file?: File } — index 0 is always the cover
let photoItems = [];

/* ─── Photo compressor ─── */
// Resize + compress to JPEG max 1280px wide, quality 0.78 (~200-400KB)
function compressImage(file) {
  return new Promise((resolve) => {
    const MAX_PX = 1280;
    const QUALITY = 0.78;
    const img = new Image();
    const blobUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(blobUrl);
      let { width, height } = img;
      if (width > MAX_PX || height > MAX_PX) {
        const ratio = Math.min(MAX_PX / width, MAX_PX / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', QUALITY);
    };
    img.onerror = () => { URL.revokeObjectURL(blobUrl); resolve(file); };
    img.src = blobUrl;
  });
}

function setupPhotoUpload() {
  $('photoUploadArea').addEventListener('click', (e) => {
    // Don't re-trigger when clicking the del, cover, or add-tile label
    if (e.target.closest('.photo-thumb-del, .photo-thumb-cover, .photo-thumb-add, label[id="photoLabel"]')) return;
    if (e.target.closest('#photoUploadArea') && !photoItems.length) $('photoInput').click();
  });
  $('photoInput').onchange = async (e) => {
    const files = [...(e.target.files || [])];
    for (const f of files) {
      if (photoItems.length >= MAX_PHOTOS) { toast(`Máximo de ${MAX_PHOTOS} fotos permitido.`); break; }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
        toast('Use JPG, PNG ou WebP.'); continue;
      }
      const compressed = await compressImage(f);
      photoItems.push({ url: URL.createObjectURL(compressed), file: compressed });
    }
    e.target.value = '';
    renderPhotoThumbs();
  };
  $('removePhoto')?.onclick && ($('removePhoto').onclick = null);
  $('photoPreview').addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-photo]');
    if (delBtn) {
      e.stopPropagation();
      const [removed] = photoItems.splice(+delBtn.dataset.delPhoto, 1);
      if (removed?.url?.startsWith('blob:')) URL.revokeObjectURL(removed.url);
      renderPhotoThumbs();
      return;
    }
    const coverBtn = e.target.closest('[data-cover-photo]');
    if (coverBtn) {
      e.stopPropagation();
      const idx = +coverBtn.dataset.coverPhoto;
      const [item] = photoItems.splice(idx, 1);
      photoItems.unshift(item);
      renderPhotoThumbs();
    }
  });
}

function renderPhotoThumbs() {
  const wrap = $('photoPreview');
  wrap.hidden = false;
  wrap.innerHTML = photoItems.map((item, i) => `
    <div class="photo-thumb ${i === 0 ? 'is-cover' : ''}" draggable="true" data-idx="${i}">
      <img src="${esc(item.url)}" alt="Foto ${i + 1}" loading="lazy">
      ${i === 0 ? '<span class="photo-thumb-badge">Capa</span>' : `<button type="button" class="photo-thumb-cover" data-cover-photo="${i}" title="Definir como capa">★</button>`}
      <button type="button" class="photo-thumb-del" data-del-photo="${i}" aria-label="Remover">✕</button>
    </div>
  `).join('') + (photoItems.length < MAX_PHOTOS ? `
    <label class="photo-thumb photo-thumb-add" title="Adicionar fotos">
      <span>+</span>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden id="photoInputExtra">
    </label>` : '');

  // wire the extra input
  const extra = wrap.querySelector('#photoInputExtra');
  if (extra) {
    extra.onchange = async (e) => {
      const files = [...(e.target.files || [])];
      for (const f of files) {
        if (photoItems.length >= MAX_PHOTOS) { toast(`Máximo de ${MAX_PHOTOS} fotos permitido.`); break; }
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) { toast('Use JPG, PNG ou WebP.'); continue; }
        const compressed = await compressImage(f);
        photoItems.push({ url: URL.createObjectURL(compressed), file: compressed });
      }
      e.target.value = '';
      renderPhotoThumbs();
    };
  }

  $('photoLabel').hidden = photoItems.length > 0;
}

/* ─── Property form ─── */
let editingId = null;

function formatPriceComma(val) {
  const digits = String(val || '').replace(/\D/g, '').slice(0, 12);
  return digits ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '';
}

function clearPropErrors() {
  const form = $('propForm');
  if (!form) return;
  form.querySelectorAll('.field-error').forEach((el) => el.classList.remove('field-error'));
  form.querySelectorAll('.field-error-msg').forEach((el) => el.remove());
}

function setFieldError(el, msg) {
  if (!el) return;
  el.classList.add('field-error');
  const label = el.closest('label');
  if (label && !label.querySelector('.field-error-msg')) {
    const span = document.createElement('span');
    span.className = 'field-error-msg';
    span.textContent = msg;
    label.appendChild(span);
  }
}

$('propForm')?.elements?.price?.addEventListener('input', (e) => {
  e.target.value = formatPriceComma(e.target.value);
});

function openNewProp() {
  editingId = null;
  photoItems = [];
  clearPropErrors();
  $('propDialogEyebrow').textContent = 'NOVO ANÚNCIO';
  $('propDialogTitle').textContent = 'Cadastrar imóvel';
  $('propForm').reset();
  $('photoInput').value = '';
  renderPhotoThumbs();
  mapPoints = [];
  setTimeout(() => { initPropMap(); propMap.invalidateSize(); propMap.setView([-29.606,-52.192], 14); renderMapDraw(); }, 80);
  openDialog('propDialog');
}

async function openEditProp(id) {
  const props = await fetchMyProperties(session, myAgency?.id, adminMode);
  const p = props.find(x => x.id === id);
  if (!p) { toast('Imóvel não encontrado ou sem permissão.'); return; }
  await openCommercialEdit(p);return;
  editingId = id;
  const existingPhotos = Array.isArray(p.photos) && p.photos.length
    ? p.photos
    : (p.photo_url ? [p.photo_url] : []);
  photoItems = existingPhotos.map((url) => ({ url }));
  $('propDialogEyebrow').textContent = 'EDITAR ANÚNCIO';
  $('propDialogTitle').textContent = 'Editar imóvel';
  clearPropErrors();
  const form = $('propForm');
  form.reset();
  form.elements.title.value = p.title || '';
  form.elements.type.value = p.type || 'Terreno';
  form.elements.deal.value = p.deal || 'Venda';
  form.elements.district.value = p.district || '';
  form.elements.price.value = formatPriceComma(p.offers?.[0]?.price ?? p.price ?? '');
  form.elements.area.value = p.area || '';
  form.elements.front.value = p.front || '';
  form.elements.depth.value = p.depth || '';
  form.elements.beds.value = p.beds || '';
  form.elements.description.value = p.description || '';
  // Pre-fill address search input if available
  const addrInput = $('propAddrInput');
  if (addrInput) addrInput.value = p.address || p.district || '';
  renderPhotoThumbs();
  mapPoints = Array.isArray(p.points) && p.points.length ? p.points : (p.lat && p.lng ? [[p.lat, p.lng]] : []);
  setTimeout(() => {
    initPropMap(); propMap.invalidateSize();
    if (mapPoints.length) propMap.setView(mapPoints[0], 17);
    renderMapDraw();
  }, 80);
  openDialog('propDialog');
}

$('propForm').onsubmit = async (e) => {
  e.preventDefault();
  clearPropErrors();
  const form = e.target;
  const f = Object.fromEntries(new FormData(form));
  const priceNum = Number(String(f.price || '').replace(/\D/g, ''));
  const areaNum = Number(f.area);
  let firstInvalid = null;

  const check = (el, ok, msg) => {
    if (!ok) {
      setFieldError(el, msg);
      if (!firstInvalid) firstInvalid = el;
    }
  };
  check(form.elements.title, String(f.title || '').trim().length >= 3, 'Informe o título do anúncio.');
  check(form.elements.district, String(f.district || '').trim().length >= 2, 'Informe o bairro.');
  check(form.elements.price, priceNum > 0, 'Informe o preço do imóvel.');
  check(form.elements.area, areaNum > 0, 'Informe a área em m².');

  if (firstInvalid) {
    firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
    firstInvalid.focus({ preventScroll: true });
    toast('Preencha os campos destacados antes de salvar.');
    return;
  }
  if (!f.lat || !f.lng) {
    $('propMap')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast('Marque a localização no mapa antes de salvar.');
    return;
  }

  $('savePropBtn').disabled = true;
  $('savePropBtn').textContent = 'Salvando...';
  try {
    const uploadedUrls = [];
    for (const item of photoItems) {
      if (item.file) {
        uploadedUrls.push(await uploadPhoto(session, item.file, editingId || 'new'));
      } else if (item.url) {
        uploadedUrls.push(item.url);
      }
    }
    const photoUrl = uploadedUrls[0] || null;

    let points = [];
    try { points = JSON.parse(f.points || '[]'); } catch {}

    const propPayload = {
      id: editingId || undefined,
      title: f.title,
      type: f.type,
      deal: f.deal,
      district: f.district,
      address: $('propAddrInput')?.value?.trim() || '',
      area: +f.area,
      front: +f.front || 0,
      depth: +f.depth || 0,
      beds: +f.beds || 0,
      description: f.description || '',
      lat: +f.lat,
      lng: +f.lng,
      points,
      photo_url: photoUrl,
      photos: uploadedUrls,
      status: 'published',
    };

    let propId;
    if (!editingId && myAgency) {
      // New property: use transactional RPC to create property + first offer atomically
      const rpcResult = await createPropertyWithOffer(session, {
        ...propPayload,
        agency_id: myAgency.id,
        price: priceNum,
      });
      propId = rpcResult?.id;
      if(f.source_url?.trim()){const own=(await fetchMyProperties(session,myAgency.id,false)).find(p=>p.id===propId)?.offers?.find(o=>o.agency_id===myAgency.id&&o.deal_type===f.deal);if(own)await businessRpc(session,'edit_agency_manual_offer',{p_agency_id:myAgency.id,p_offer_id:own.id,p_price:priceNum,p_source_url:f.source_url.trim()});}
    } else {
      const result = await upsertProperty(session, propPayload);
      propId = editingId || result?.id;
      // Update offer only when editing and agency exists (and not admin editing third-party)
      if (myAgency && (!adminMode || editingId)) {
        await upsertOffer(session, {
          property_id: propId,
          agency_id: myAgency.id,
          deal_type: f.deal,
          price: priceNum,
        });
      }
    }

    closeDialog('propDialog');
    toast(editingId ? 'Imóvel atualizado!' : 'Imóvel cadastrado!');
    await renderDash();
  } catch (err) {
    toast('Erro ao salvar: ' + err.message);
  } finally {
    $('savePropBtn').disabled = false;
    $('savePropBtn').textContent = 'Salvar imóvel';
  }
};

/* ─── Event delegation ─── */
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button,[data-close]');
  if (!b) return;
  if (b.dataset.close) { closeDialog(b.dataset.close); return; }
  if (b.id === 'logoutBtn') {
    await signOut(session);
    writeStorage('sb-session', null);
    session = null; myAgency = null;
    showAuth(); return;
  }
  if (b.id === 'toggleSearchBtn') {
    const box = $('painelSearchBox');
    const willShow = box.hidden;
    box.hidden = !willShow;
    b.classList.toggle('active', willShow);
    if (willShow) $('painelSearchInput')?.focus();
    return;
  }
  if (b.id === 'painelSearchClear') {
    $('painelSearchInput').value = '';
    $('painelSearchClear').hidden = true;
    $('painelSearchAuto').hidden = true;
    renderPropGrid();
    $('painelSearchInput').focus();
    return;
  }
  if (b.dataset.autoId) {
    const item = props.find((p) => String(p.id) === b.dataset.autoId);
    if (item) {
      $('painelSearchInput').value = item.title || '';
      $('painelSearchClear').hidden = !$('painelSearchInput').value;
      $('painelSearchAuto').hidden = true;
      renderPropGrid();
    }
    return;
  }
  if (b.id === 'newPropBtn') { openNewProp(); return; }
  if (b.id === 'navAnuncios' || b.id === 'backToAnuncios') { switchDashTab('anuncios'); return; }
  if (b.id === 'navPerfil' || b.id === 'backToPerfil') { switchDashTab('perfil'); return; }
  if (b.id === 'openSenhaBtn') { switchDashTab('senha'); return; }
  if (b.id === 'cancelPropBtn') { closeDialog('propDialog'); return; }
  if (b.dataset.edit) { await openEditProp(b.dataset.edit); return; }
  if (b.dataset.delete) {
    if (!myAgency) {toast('Selecione uma empresa em Imobiliárias para gerenciar suas ofertas.');return;}
    if (!confirm('Ocultar somente as ofertas desta imobiliária?')) return;
    try {
      await deleteProperty(session, b.dataset.delete, myAgency.id);
      toast('Ofertas da empresa ocultadas.');
      await renderDash();
    } catch (err) { toast('Erro ao excluir: ' + err.message); }
    return;
  }
  if (b.id === 'undoMapPt') { mapPoints.pop(); renderMapDraw(); return; }
  if (b.id === 'clearMapPts') { mapPoints = []; renderMapDraw(); return; }
});

/* ─── Auth tab switching & password toggle ─── */
document.querySelectorAll('.pw-toggle').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = btn.previousElementSibling;
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.classList.toggle('active', show);
    btn.innerHTML = icon(show ? 'eyeOff' : 'eye');
    btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
    btn.setAttribute('title', show ? 'Ocultar senha' : 'Mostrar senha');
  });
});

$('authTabLogin').onclick = () => {
  $('authTabLogin').classList.add('active');
  $('authTabRegister').classList.remove('active');
  $('loginForm').hidden = false;
  $('registerForm').hidden = true;
  showError('');
};
$('authTabRegister').onclick = () => {
  $('authTabRegister').classList.add('active');
  $('authTabLogin').classList.remove('active');
  $('registerForm').hidden = false;
  $('loginForm').hidden = true;
  showError('');
};

function validateAuthForm(form) {
  let firstInvalid = null;
  form.querySelectorAll('input').forEach((inp) => {
    const valid = inp.checkValidity();
    inp.classList.toggle('field-error', !valid);
    if (!valid && !firstInvalid) firstInvalid = inp;
  });
  if (firstInvalid) {
    firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
    firstInvalid.focus({ preventScroll: true });
    showError('Preencha os campos obrigatórios destacados em vermelho.');
    return false;
  }
  showError('');
  return true;
}

document.querySelectorAll('#loginForm input, #registerForm input').forEach((inp) => {
  inp.addEventListener('input', () => {
    if (inp.classList.contains('field-error') && inp.checkValidity()) {
      inp.classList.remove('field-error');
    }
  });
});

$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!validateAuthForm(e.target)) return;
  const f = Object.fromEntries(new FormData(e.target));
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Entrando...';
  try {
    session = await signIn(f.email.trim(), f.password);
    // Normalize session format
    if (session?.session?.access_token) session = session.session;
    writeStorage('sb-session', session);
    adminMode = await isAdmin(session);
    myAgency = await getMyAgency(session);
    await showDash();
  } catch {
    showError('Não foi possível entrar. Verifique seus dados e tente novamente.');
  } finally {
    btn.disabled = false; btn.textContent = 'Entrar';
  }
};

$('registerForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!validateAuthForm(e.target)) return;
  const f = Object.fromEntries(new FormData(e.target));
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Criando conta...';
  try {
    session = await signUp(f.email.trim(), f.password, f.owner_name.trim(), f.phone?.trim());
    // Normalize: Supabase may return { session: {...} } or flat { access_token, ... }
    if (session?.session?.access_token) session = session.session;
    if (!session?.access_token) {
      session = await signIn(f.email.trim(), f.password);
    }
    if (session?.session?.access_token) session = session.session;
    writeStorage('sb-session', session);
    myAgency = null;
    await showDash();
  } catch (err) {
    showError('Não foi possível criar a conta: ' + (err.message || 'Verifique os dados.'));
  } finally {
    btn.disabled = false; btn.textContent = 'Criar conta e entrar';
  }
};

/* ─── Profile form ─── */
$('perfilLogoInput')?.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  if (f.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
    toast('Use JPG, PNG ou WebP até 2 MB');
    e.target.value = '';
    return;
  }
  const box = $('perfilLogoPreview');
  if (box) box.innerHTML = `<img src="${URL.createObjectURL(f)}" alt="Logo">`;
});

$('perfilForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const btn = $('savePerfilBtn');
  btn.disabled = true;
  btn.textContent = 'Salvando...';
  try {
    let logoUrl;
    const logoFile = $('perfilLogoInput')?.files?.[0];
    if (logoFile) {
      logoUrl = await uploadPhoto(session, logoFile, 'logo');
    }
    if (myAgency) {
      const updated = await updateAgency(session, myAgency.id, {
        name: f.name.trim(),
        owner_name: f.owner_name?.trim() || '',
        creci: f.creci?.trim().toUpperCase() || '',
        phone: f.phone?.trim() || '',
        logo_url: logoUrl,
      });
      if (updated) myAgency = updated;
    }
    toast('Perfil atualizado com sucesso!');
    await showDash();
  } catch (err) {
    toast('Erro ao salvar perfil: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Salvar alterações';
  }
});

$('senhaForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const p1 = $('senhaNova').value;
  const p2 = $('senhaConfirma').value;
  if (p1.length < 6) {
    toast('A nova senha deve ter pelo menos 6 caracteres.');
    return;
  }
  if (p1 !== p2) {
    toast('As senhas não coincidem. Digite novamente.');
    return;
  }
  const btn = $('saveSenhaBtn');
  btn.disabled = true;
  btn.textContent = 'Atualizando...';
  try {
    await updatePassword(session, p1);
    toast('Senha atualizada com sucesso!');
    $('senhaForm').reset();
    switchDashTab('perfil');
  } catch (err) {
    toast('Erro ao atualizar senha: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Atualizar senha';
  }
});

/* ─── Search & Autocomplete ─── */
function updateSearchAuto() {
  const inp = $('painelSearchInput');
  const auto = $('painelSearchAuto');
  const clearBtn = $('painelSearchClear');
  if (!inp || !auto) return;
  const q = inp.value.trim().toLowerCase();
  if (clearBtn) clearBtn.hidden = !inp.value;
  if (!q) {
    auto.hidden = true;
    auto.innerHTML = '';
    return;
  }
  const matches = props.filter((p) => propSearchText(p).includes(q)).slice(0, 6);
  if (!matches.length) {
    auto.hidden = true;
    auto.innerHTML = '';
    return;
  }
  auto.innerHTML = matches
    .map((p) => {
      const price = p.offers?.[0]?.price ? 'R$ ' + Number(p.offers[0].price).toLocaleString('pt-BR') : '';
      return `<button type="button" class="painel-auto-item" data-auto-id="${esc(p.id)}">
        <span class="painel-auto-title">${esc(p.title || 'Sem título')}</span>
        <span class="painel-auto-meta">${esc(p.type)} · ${esc(p.deal)}${p.district ? ' · ' + esc(p.district) : ''}${price ? ' · ' + price : ''}</span>
      </button>`;
    })
    .join('');
  auto.hidden = false;
}

$('painelSearchInput')?.addEventListener('input', () => {
  updateSearchAuto();
  renderPropGrid();
});
$('painelSearchDeal')?.addEventListener('change', () => {
  updateSearchAuto();
  renderPropGrid();
});
$('painelSearchType')?.addEventListener('change', () => {
  updateSearchAuto();
  renderPropGrid();
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.painel-search-input-wrap')) {
    const auto = $('painelSearchAuto');
    if (auto) auto.hidden = true;
  }
});

$('perfilLogoInput')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  const nameEl = $('perfilLogoName');
  if (nameEl) nameEl.textContent = file ? file.name : '';
});

function closeWelcome() {
  writeStorage('welcomed', true);
  closeDialog('welcomeDialog');
}
$('closeWelcomeBtn')?.addEventListener('click', closeWelcome);
$('closeWelcomeX')?.addEventListener('click', closeWelcome);
$('welcomeDialog')?.addEventListener('click', (e) => {
  if (e.target === $('welcomeDialog')) closeWelcome();
});

/* ─── Property map address search ─── */
let addrDebounce = null;

async function geocodeAddr(q) {
  const query = encodeURIComponent(q + ', Venâncio Aires, RS, Brasil');
  const url = `https://nominatim.openstreetmap.org/search?q=${query}&format=json&limit=5&bounded=1&viewbox=-52.28,-29.52,-52.08,-29.69&accept-language=pt`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'ImobiAires/1.0' } });
    return await res.json();
  } catch { return []; }
}

function goToResult(item) {
  const lat = parseFloat(item.lat);
  const lon = parseFloat(item.lon);
  propMap.setView([lat, lon], 17);
  // drop a single point if map has no marks yet
  if (!mapPoints.length) {
    mapPoints.push([lat, lon]);
    renderMapDraw();
  }
  $('propAddrAuto').hidden = true;
  $('propAddrInput').value = item.display_name.split(',').slice(0, 2).join(',').trim();
}

$('propAddrInput')?.addEventListener('input', () => {
  clearTimeout(addrDebounce);
  const q = $('propAddrInput').value.trim();
  if (q.length < 3) { $('propAddrAuto').hidden = true; return; }
  addrDebounce = setTimeout(async () => {
    const results = await geocodeAddr(q);
    const auto = $('propAddrAuto');
    if (!results.length) { auto.hidden = true; return; }
    auto.innerHTML = results.map((r, i) => {
      const label = r.display_name.split(',').slice(0, 3).join(',').trim();
      return `<button type="button" class="painel-auto-item" data-addr-idx="${i}">${label}</button>`;
    }).join('');
    auto.__results = results;
    auto.hidden = false;
  }, 400);
});

$('propAddrAuto')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-addr-idx]');
  if (!btn) return;
  const results = $('propAddrAuto').__results || [];
  const item = results[Number(btn.dataset.addrIdx)];
  if (item) goToResult(item);
});

$('propAddrSearch')?.addEventListener('click', async () => {
  const q = $('propAddrInput').value.trim();
  if (!q) return;
  const results = await geocodeAddr(q);
  if (results.length) {
    goToResult(results[0]);
  } else {
    toast('Endereço não encontrado em Venâncio Aires.');
  }
});

$('propAddrInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('propAddrSearch')?.click(); }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.prop-addr-wrap')) {
    const auto = $('propAddrAuto');
    if (auto) auto.hidden = true;
  }
});

/* ─── Boot ─── */
setupPhotoUpload();
(async () => {
  const saved = readStorage('sb-session', null);
  // Normalize session object — Supabase signup sometimes wraps it in { session: {...}, user: {...} }
  const raw = saved?.access_token ? saved : (saved?.session?.access_token ? saved.session : null);

  if (raw?.access_token) {
    session = raw;
    // Always try to refresh to get a fresh token; if it fails, keep the existing token
    // (access_token might still be valid if page was just reloaded within the 1h window)
    try {
      const fresh = await refreshSession(session);
      if (fresh?.access_token) {
        session = fresh;
        writeStorage('sb-session', session);
      }
    } catch { /* keep existing session */ }

    if (session?.access_token) {
      adminMode = await isAdmin(session);
      myAgency = await getMyAgency(session).catch(() => null);
      // Always show dash if we have a valid token — user might not have agency yet but IS authenticated
      await showDash(); return;
    }
  }
  showAuth();
})();
