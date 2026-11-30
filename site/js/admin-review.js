import { getUser, isAdmin, syncAdminRequest } from './supabase.js';
import { readStorage } from './storage.js';
import { esc, money, publicUrl } from './catalog.js';
import { reviewIssues, reviewPayload } from './review-validation.mjs';

const $=id=>document.getElementById(id);
let session=readStorage('sb-session',null),rows=[],sources=[],offset=0,total=0,selected=null,map=null,marker=null,busy=false,dirty=false,locationConfirmed=false,errorOffset=0;
const pageSize=30;
const api=(method,path,body)=>syncAdminRequest(session,method,path,body);
const safeLink=(url,label)=>publicUrl(url)?`<a href="${esc(publicUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`:'';
function status(text,error=false){$('reviewStatus').textContent=text;$('reviewStatus').classList.toggle('is-error',error);}
function readableError(e){
 const match=e.message.match(/\{.*\}$/s);if(match){try{return JSON.parse(match[0]).message||'Não foi possível salvar.';}catch{ /* plain transport error */ }}
 return e.message==='Failed to fetch'?'Sem conexão. Confira a internet e tente novamente.':e.message;
}
function changed(){dirty=true;}
function canLeave(){return !dirty||confirm('Há alterações não salvas. Descartar as alterações e continuar?');}
function setBusy(value){busy=value;document.querySelectorAll('#reviewApp button,#reviewApp input,#reviewApp select,#reviewApp textarea').forEach(el=>el.disabled=value);if(marker?.dragging){if(value)marker.dragging.disable();else marker.dragging.enable();}if(!value){$('reviewPrev').disabled=offset===0;$('reviewNext').disabled=offset+pageSize>=total;}}
async function action(fn){if(busy)return;setBusy(true);try{await fn();}catch(e){status(readableError(e),true);}finally{setBusy(false);}}

async function loadQueue(preferredId){
 const f=$('reviewFilters').elements;
 const data=await api('POST','rpc/import_review_queue',{p_status:f.status.value,p_source:f.source.value,p_search:f.search.value.trim(),p_offset:offset});
 rows=data.rows;total=data.total;
 if(!rows.length&&offset>0){offset=Math.max(0,offset-pageSize);return loadQueue(preferredId);}
 $('queueCount').textContent=`${total} ${total===1?'imóvel':'imóveis'}`;
 $('reviewPage').textContent=total?`${offset+1}–${offset+rows.length} de ${total}`:'Nenhum resultado';
 renderRows();
 if(preferredId&&rows.some(p=>p.id===preferredId))openProperty(rows.find(p=>p.id===preferredId));
 else if(selected){destroyMap();selected=null;$('reviewDetail').innerHTML='<div class="review-empty">Selecione um imóvel para revisar.</div>';}
 $('reviewPrev').disabled=offset===0;$('reviewNext').disabled=offset+pageSize>=total;
}
function renderRows(){
 $('reviewRows').innerHTML=rows.map(p=>{const n=reviewIssues(p).filter(i=>i.blocking).length;return `<button type="button" class="review-row" data-property="${esc(p.id)}" aria-current="${p.id===selected?.id}"><strong>${esc(p.title||'Imóvel sem título')}</strong><small>${esc(p.district||'Bairro ausente')}<br>${esc(p.offers.map(o=>o.agency_name).filter((v,i,a)=>a.indexOf(v)===i).join(', '))}</small><span class="review-badge ${n?'':'is-ready'}">${n?`${n} ${n===1?'pendência':'pendências'}`:p.status==='published'?'Publicado':'Pronto para validar'}</span></button>`;}).join('')||'<p>Nenhum imóvel neste filtro.</p>';
}
function destroyMap(){if(map)map.remove();map=null;marker=null;}
function field(name,label,value,type='text',extra=''){
 const issue=reviewIssues(selected).find(i=>i.field===name&&i.blocking);
 return `<label class="${issue?'field-error':''} ${name==='title'||name==='address'?'review-wide':''}">${label}<input name="${name}" type="${type}" value="${esc(value??'')}" ${extra} ${issue?'aria-invalid="true" aria-describedby="hint-'+name+'"':''}>${issue?`<span id="hint-${name}" class="field-hint">${esc(issue.message)}</span>`:''}</label>`;
}
function openProperty(p){
 destroyMap();selected=p;dirty=false;locationConfirmed=false;renderRows();
 const issues=reviewIssues(p),blocking=issues.filter(i=>i.blocking),warnings=issues.filter(i=>!i.blocking),photo=publicUrl(p.photo_url||p.photos?.[0]);
 $('reviewDetail').innerHTML=`<h2>${esc(p.title||'Imóvel sem título')}</h2><p>${p.status==='published'?'Publicado no site público.':'Aguardando revisão. Ainda não publicado.'} ${p.metadata?.admin_review?'Correções anteriores protegidas contra sincronização.':''}</p>
  <div class="review-original">${photo?`<img src="${esc(photo)}" alt="Foto do imóvel" loading="lazy">`:''}<div>${p.offers.map(o=>`<p><strong>${esc(o.agency_name)}</strong> · ${esc(o.deal_type)} · ${money(o.price)}</p>`).join('')}${p.listings.map(l=>`<p>${safeLink(l.source_url,'Conferir anúncio original')} · ${esc(({active:'Ativo',inactive:'Inativo',missing:'Ausente',sold:'Vendido',rented:'Alugado'})[l.status]||l.status)}</p>`).join('')}</div></div>
  <div id="detailIssues">${issuesHtml(blocking,warnings)}</div>
  ${p.geocoding_error?`<p class="review-issues">Falha de localização: ${esc(p.geocoding_error)}</p>`:''}
  <form id="propertyReviewForm"><div class="review-fields">
   ${field('title','Título',p.title,'text','maxlength="300"')}
   <label class="${p.type==='Outro'?'field-error':''}">Tipo<select name="type">${['Terreno','Casa','Apartamento','Comercial','Rural','Outro'].map(t=>`<option ${t===p.type?'selected':''}>${t}</option>`).join('')}</select></label>
   ${field('district','Bairro ou localidade',p.district,'text','maxlength="200"')}
   ${field('address','Endereço confirmado em Venâncio Aires / RS',p.address,'text','maxlength="500"')}
   ${field('area','Área (m², opcional)',p.area,'number','min="0" step="any"')}${field('beds','Quartos (opcional)',p.beds,'number','min="0" step="1"')}
   <label class="review-wide">Características adicionais (JSON; null = desconhecido, false = não)<textarea name="characteristics" rows="8">${esc(JSON.stringify(p.metadata?.characteristics||{},null,2))}</textarea></label>
   <label class="review-wide">Descrição<textarea name="description" rows="5" maxlength="30000">${esc(p.description||'')}</textarea></label>
  </div>
  <h3>Localização no mapa</h3><p class="review-map-help">Clique no local do imóvel ou arraste o marcador. Você também pode preencher latitude e longitude e usar “Aplicar coordenadas”. A posição precisa estar dentro de Venâncio Aires.</p>
  <div id="propertyReviewMap" class="review-map ${blocking.some(i=>i.field==='location')?'has-error':''}" aria-label="Mapa de correção da localização"></div>
  <div class="review-fields">${field('lat','Latitude',p.lat,'number','step="any" min="-90" max="90"')}${field('lng','Longitude',p.lng,'number','step="any" min="-180" max="180"')}</div>
  <button type="button" id="applyCoordinates" class="secondary">Aplicar coordenadas</button>
  <label style="margin:18px 0;display:block"><input style="width:auto;margin-right:8px" type="checkbox" name="confirm_location" id="confirmLocation"> Confirmo que o marcador corresponde ao imóvel, em Venâncio Aires / RS.</label>
  <div class="review-actions"><button type="submit" class="secondary">Salvar correções</button><button type="button" id="publishProperty" class="publish">${p.status==='published'?'Salvar e atualizar anúncio':'Publicar anúncio'}</button></div>
  <button type="button" id="toggleAutoPublication" class="secondary">${p.metadata?.publicationBlocked?'Permitir publicação automática':'Bloquear publicação automática'}</button>
  <p class="review-map-help">Publicar torna este imóvel visível no site público. Preço sob consulta e área desconhecida podem permanecer assim. Somente os dados deste imóvel serão publicados.</p>
  </form>`;
 const form=$('propertyReviewForm');form.addEventListener('input',changed);
 $('toggleAutoPublication').onclick=()=>action(async()=>{await api('POST','rpc/set_import_publication_block',{p_property_id:p.id,p_blocked:!p.metadata?.publicationBlocked});await loadQueue(p.id);status('Preferência de publicação automática salva.');});
 if(window.L){
  const located=p.lat!=null&&p.lng!=null;
  map=L.map('propertyReviewMap').setView(located?[p.lat,p.lng]:[-29.606,-52.192],located?17:12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap'}).addTo(map);
  if(located)placeMarker(p.lat,p.lng,false);
  map.on('click',e=>{if(!busy)placeMarker(e.latlng.lat,e.latlng.lng,true);});
 }else $('propertyReviewMap').textContent='O mapa não carregou. Recarregue a página; ou preencha as coordenadas conhecidas.';
 form.elements.lat.addEventListener('input',unconfirmLocation);form.elements.lng.addEventListener('input',unconfirmLocation);
 $('confirmLocation').onchange=()=>{locationConfirmed=$('confirmLocation').checked;};
 $('applyCoordinates').onclick=()=>{
  if(!form.elements.lat.value||!form.elements.lng.value)return status('Informe latitude e longitude antes de aplicar.',true);
  const lat=Number(form.elements.lat.value),lng=Number(form.elements.lng.value);
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat< -29.85||lat> -29.2||lng< -52.65||lng> -51.8)return status('Confira as coordenadas: o imóvel deve ficar em Venâncio Aires.',true);
  placeMarker(lat,lng,true);if(map)map.setView([lat,lng],17);status('Marcador aplicado. Confira a posição e confirme a localização.');
 };
 form.onsubmit=e=>{e.preventDefault();save(false);};$('publishProperty').onclick=()=>{if(form.reportValidity())save(true);};
 if(window.matchMedia('(max-width:850px)').matches)$('reviewDetail').scrollIntoView({block:'start'});
}
function unconfirmLocation(){locationConfirmed=false;$('confirmLocation').checked=false;}
function placeMarker(lat,lng,edited){
 if(map){if(marker)marker.setLatLng([lat,lng]);else{marker=L.marker([lat,lng],{draggable:true}).addTo(map);marker.on('dragend',()=>{const p=marker.getLatLng();placeMarker(p.lat,p.lng,true);});}}
 if(edited){const f=$('propertyReviewForm');f.elements.lat.value=Number(lat).toFixed(7);f.elements.lng.value=Number(lng).toFixed(7);unconfirmLocation();changed();}
}
function issuesHtml(blocking,warnings){return (blocking.length?`<div class="review-issues"><strong>Corrija antes de publicar</strong><ul>${blocking.map(i=>`<li>${esc(i.message)}</li>`).join('')}</ul></div>`:'<p class="review-badge is-ready">Dados obrigatórios conferidos.</p>')+(warnings.length?`<div class="review-warnings">${warnings.map(i=>esc(i.message)).join('<br>')}</div>`:'');}
function save(publish){
 const form=$('propertyReviewForm');let data;
 try{data=reviewPayload(new FormData(form));}catch(e){return status(e.message,true);}
 data.confirm_location=locationConfirmed;
 const candidate={...selected,...data,location_precision:locationConfirmed?'manual':selected.location_precision};
 const blocking=reviewIssues(candidate).filter(i=>i.blocking);
 $('detailIssues').innerHTML=issuesHtml(blocking,reviewIssues(candidate).filter(i=>!i.blocking));
 // Backend revalidates current data after saving corrections; displayed checks may describe the previous snapshot.
 if(publish&&!confirm('Publicar este imóvel no site público com os dados e a posição conferidos?'))return;
 const id=selected.id;
 action(async()=>{await api('POST','rpc/review_import_property',{p_property_id:id,p_data:data,p_publish:publish});dirty=false;await loadQueue(id);status(publish?'Imóvel publicado. Anúncio disponível no catálogo público.':'Correções salvas. O imóvel mantém seu estado de publicação.');});
}
async function loadErrors(reset=false){
 if(reset){errorOffset=0;$('sourceErrors').innerHTML='';}
 const errors=await api('GET',`import_errors?select=id,source_id,source_url,error_type,message,created_at&order=created_at.desc,id.desc&limit=20&offset=${errorOffset}`);
 $('sourceErrors').insertAdjacentHTML('beforeend',errors.map(e=>`<article class="review-source-error"><strong>${esc(sources.find(s=>s.id===e.source_id)?.name||e.source_id||'Coleta')} · ${esc(e.error_type)}</strong><p>${esc(e.message)}</p><p>${safeLink(e.source_url,'Abrir anúncio na fonte')} · ${esc(new Date(e.created_at).toLocaleString('pt-BR'))}</p>${e.source_id?`<button class="secondary" type="button" data-retry-source="${esc(e.source_id)}">Solicitar nova coleta</button>`:''}</article>`).join('')||(!errorOffset?'<p>Nenhuma falha registrada.</p>':''));
 errorOffset+=errors.length;$('moreErrors').hidden=errors.length<20;
}
async function init(){
 try{
  if(!session||!await getUser(session)){status('Entre na sua conta de administrador para acessar a revisão.');$('reviewStatus').insertAdjacentHTML('beforeend',' <a href="/painel">Entrar no painel</a>');return;}
  if(!await isAdmin(session)){status('Esta página é exclusiva do administrador.',true);return;}
  sources=await api('GET','import_sources?select=id,name&order=name');
  $('reviewFilters').elements.source.insertAdjacentHTML('beforeend',sources.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join(''));
  $('reviewApp').hidden=false;
  await loadQueue();await loadErrors(true);status('Selecione um imóvel. Erros em vermelho impedem a publicação; avisos indicam informações opcionais.');
  $('reviewFilters').onsubmit=e=>{e.preventDefault();if(canLeave()){dirty=false;offset=0;action(()=>loadQueue());}};
  for(const [id,delta]of [['reviewPrev',-pageSize],['reviewNext',pageSize]])$(id).onclick=()=>{if(canLeave()){dirty=false;offset=Math.max(0,offset+delta);action(()=>loadQueue());}};
  $('reviewRows').onclick=e=>{const b=e.target.closest('[data-property]');if(!b||busy||!canLeave())return;openProperty(rows.find(p=>p.id===b.dataset.property));status('Corrija os campos destacados e confira os avisos; localização é opcional.');};
  $('moreErrors').onclick=()=>action(()=>loadErrors());
  $('sourceErrors').onclick=e=>{const b=e.target.closest('[data-retry-source]');if(!b)return;action(async()=>{await api('POST','import_requests',{source_id:b.dataset.retrySource,kind:'sync'});status('Nova coleta solicitada. Será processada quando o worker executar.');});};
 }catch(e){status('Não foi possível carregar a revisão: '+readableError(e),true);}
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
init();
