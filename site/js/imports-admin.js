import { syncAdminRequest } from './supabase.js';
import { esc, money, publicUrl, hasLocation } from './catalog.js';
let reviewMap=null;
export function mountSyncAdmin({session,isAdmin,onBack}){
 let nav=document.getElementById('navImports');if(!nav){nav=document.createElement('button');nav.id='navImports';nav.className='subnav-btn';nav.textContent='Importações automáticas';document.getElementById('navAnuncios').after(nav);}
 nav.hidden=!isAdmin;let view=document.getElementById('importsView');if(!view){view=document.createElement('section');view.id='importsView';view.hidden=true;document.querySelector('#dashScreen main').append(view);}
 if(!isAdmin)return {hide:()=>{view.hidden=true;}};
 const api=(method,path,body)=>syncAdminRequest(session,method,path,body);
 const message=text=>{document.getElementById('syncMessage').textContent=text;};
 const run=async action=>{try{await action();}catch(e){message(e.message.includes('duplicate key')?'Já há uma solicitação pendente para esta fonte.':e.message);}};
 let sources=[],agencies=[];
 const load=async()=>{
  if(reviewMap){reviewMap.remove();reviewMap=null;}
  view.innerHTML='<h2>Importações automáticas</h2><p id="syncMessage" role="status">Carregando…</p>';
  try{
   const [stats,ss,aa,runs,errors,queue,candidates,locations,v2]=await Promise.all([
    api('POST','rpc/import_dashboard_stats',{}),api('GET','import_sources?select=*&order=name'),api('GET','agencies?select=id,name&order=name'),
    api('GET','import_runs?select=*&order=started_at.desc&limit=20'),api('GET','import_errors?select=*&order=created_at.desc&limit=15'),
    api('GET','import_requests?select=*&order=requested_at.desc&limit=15'),api('GET','duplicate_candidates?status=eq.pending&select=*&limit=20'),
    api('GET','properties?origin=eq.imported&select=id,title,address,lat,lng,location_precision,location_locked,metadata&order=created_at.desc&limit=100'),api('POST','rpc/import_v2_metrics',{})]);
   Object.assign(stats,v2,{properties:v2.imported,...v2.locations});
   sources=ss;agencies=aa;
   const labels={sources:'Fontes habilitadas',properties:'Imóveis importados',published:'Publicados',review:'Em revisão',unavailable:'Indisponíveis',manual:'Localização manual',street:'Localização por rua',district:'Localização por bairro',sale:'Ofertas de venda',rent:'Ofertas de aluguel',exact:'Coordenadas exatas',interpolated:'Interpoladas',approximate:'Aproximadas',unknown:'Sem localização',duplicates:'Possíveis duplicidades',errors:'Fontes com erros',new:'Novos na última execução',updated:'Atualizados na última execução'};
   view.innerHTML=`<div class="painel-top"><h2>Importações automáticas</h2><button class="secondary" id="syncRefresh">Atualizar</button></div>
    <p id="syncMessage" role="status">A fila será processada quando o worker executar. Anúncios elegíveis são publicados automaticamente. Apenas problemas bloqueantes exigem revisão.</p>
    <div class="painel-stats">${Object.entries(labels).map(([key,label])=>`<div class="stat-card"><small>${label}</small><strong>${esc(stats[key]??0)}</strong></div>`).join('')}</div>
    <p>Geoapify: ${esc(v2.api_requests??0)} consultas registradas ${v2.api_day?'em '+esc(v2.api_day):''} (consumo deste worker).</p><p>Próximas execuções: 00:00, 06:00, 12:00 e 18:00 (Brasília; pode haver atraso do GitHub).</p><p>Última sincronização: ${stats.lastSync?esc(new Date(stats.lastSync).toLocaleString('pt-BR')):'Ainda não concluída'}</p>
    <div class="sync-actions"><a class="primary" href="/painel-revisao">Revisar e publicar imóveis</a><button class="secondary" data-sync="">Sincronizar agora</button><button class="primary" id="syncPublishEligible">Publicar todos os elegíveis</button><button class="secondary" id="syncGeocode">Processar geocodificação</button><button class="secondary" id="syncNew">Cadastrar fonte</button></div>
    <div id="syncEditor" hidden></div>
    <h3>Fontes</h3><div class="sync-table"><table><thead><tr><th>Fonte</th><th>Adaptador</th><th>Estado</th><th>Ações</th></tr></thead><tbody>${sources.map(s=>`<tr><td>${esc(s.name)}<small>${esc(s.configuration?.note||'')}</small></td><td>${esc(s.adapter_type)}</td><td>${s.enabled?'Habilitada':'Desabilitada'} · ${s.configuration?.publish?'Publicada':'Em revisão'}</td><td><button data-source-edit="${esc(s.id)}">Editar</button><button data-sync="${esc(s.id)}" ${!s.enabled?'disabled':''}>Sincronizar agora</button></td></tr>`).join('')}</tbody></table></div>
    <h3>Solicitações</h3><div class="sync-table">${table(queue,['source_id','kind','status','requested_at','result'])}</div>
    <h3>Execuções recentes</h3><div class="sync-table">${table(runs,['source_id','status','is_complete','discovered_count','imported_count','updated_count','error_count','started_at'])}</div>
    <h3>Falhas e revisão de município</h3><div class="sync-table">${table(errors,['source_id','error_type','message','source_url'])}</div>
    <h3>Possíveis duplicidades</h3><div id="duplicateReview"></div>${candidates.length?candidates.map(c=>`<p>${esc(c.confidence_score)} pontos <button data-duplicate="${esc(c.id)}">Comparar anúncios</button></p>`).join(''):'Nenhum candidato pendente.'}
    <h3>Revisão de localização</h3><label>Precisão<select id="syncLocationFilter"><option value="all">Todas (100 mais recentes)</option><option value="unknown">Sem coordenadas</option><option value="approximate">Aproximadas</option><option value="manual">Manuais</option></select></label>
    <div id="locationReview"></div><div id="locationRows"></div>`;
   document.getElementById('syncLocationFilter').onchange=()=>renderLocations(locations);
   renderLocations(locations);
   view.onclick=e=>{const b=e.target.closest('button');if(!b)return;
    if(b.id==='syncRefresh')run(load);
    if(b.hasAttribute('data-sync'))run(async()=>{await api('POST','import_requests',{source_id:b.dataset.sync||null,kind:'sync'});message('Solicitação na fila. O processamento começa quando o worker executar.');});
    if(b.id==='syncPublishEligible')run(async()=>{b.disabled=true;let after='',published=0,blocked=0;try{for(;;){const result=await api('POST','rpc/publish_eligible_imports',{p_limit:100,p_after:after});published+=result.published||0;blocked+=result.blocked||0;message(`Processando: ${published} publicados, ${blocked} bloqueados.`);if(!result.processed||!result.next_after||result.next_after===after)break;after=result.next_after;}await load();message(`Publicação concluída: ${published} publicados; ${blocked} com problemas bloqueantes. Consulte a revisão.`);}finally{b.disabled=false;}});
    if(b.id==='syncGeocode')run(async()=>{await api('POST','import_requests',{kind:'geocode'});message('Geocodificação solicitada; aguardando worker e chave do provedor.');});
    if(b.id==='syncNew'||b.dataset.sourceEdit)editSource(sources.find(s=>s.id===b.dataset.sourceEdit));
    if(b.dataset.location)locationEditor(locations.find(p=>p.id===b.dataset.location));
    if(b.dataset.retryGeo)run(async()=>{await api('POST','rpc/review_import_location',{p_property_id:b.dataset.retryGeo,p_retry:true});message('Endereço enviado novamente à fila de geocodificação.');});
    if(b.dataset.duplicate)run(()=>duplicateEditor(candidates.find(c=>c.id===b.dataset.duplicate)));
   };
  }catch(e){message('Importações indisponíveis: '+e.message);}
 };
 function table(rows,keys){return rows.length?`<table><thead><tr>${keys.map(k=>`<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${keys.map(k=>`<td>${esc(typeof r[k]==='object'?JSON.stringify(r[k]):r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`:'Nenhum registro.';}
 function editSource(source={}){
  const el=document.getElementById('syncEditor');el.hidden=false;el.innerHTML=`<form id="syncSourceForm" class="perfil-card"><h3>${source.id?'Editar':'Cadastrar'} fonte</h3><div class="formgrid">
   <label>Identificador<input name="id" required pattern="[a-z0-9-]+" value="${esc(source.id||'')}" ${source.id?'readonly':''}></label>
   <label>Nome<input name="name" required value="${esc(source.name||'')}"></label><label>Website HTTPS<input name="website_url" type="url" required value="${esc(source.website_url||'')}"></label>
   <label>Feed XML autorizado<input name="feed_url" type="url" value="${esc(source.feed_url||'')}"></label>
   <label>Imobiliária<select name="agency_id"><option value="">Criar registro comercial com o nome acima</option>${agencies.map(a=>`<option value="${esc(a.id)}" ${source.agency_id===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label>
   <label>Adaptador<select name="adapter_type">${['generic','tecimob','imobibrasil','sisduplex','painelimobiliario','widesys','houzez','xml','kenlo','imobzi'].map(a=>`<option ${source.adapter_type===a?'selected':''}>${a}</option>`).join('')}</select></label>
   <label>Intervalo (minutos)<input name="interval" type="number" min="60" required value="${source.sync_interval_minutes||360}"></label><label><input name="enabled" type="checkbox" ${source.enabled?'checked':''}> Habilitar fonte validada</label></div>
   <label>Configuração do adaptador (JSON: startUrls, detailPattern, catalogPattern, allowedHosts, photoHosts)<textarea name="configuration" rows="6">${esc(JSON.stringify(source.configuration||{publish:false},null,2))}</textarea></label><button class="primary">Salvar fonte</button></form>`;
  document.getElementById('syncSourceForm').onsubmit=e=>{e.preventDefault();run(async()=>{const f=new FormData(e.target),url=new URL(f.get('website_url'));if(url.protocol!=='https:'||url.username||url.password||/localhost|\.local$|^[\d.]+$|:/.test(url.hostname))throw new Error('Informe domínio público HTTPS.');
   let agency=f.get('agency_id');if(!agency){const result=await api('POST','agencies',{name:f.get('name'),slug:f.get('id'),status:'active',is_demo:false});agency=result[0].id;}
   const configuration=JSON.parse(f.get('configuration'));configuration.allowedHosts=configuration.allowedHosts||[url.hostname];configuration.photoHosts=configuration.photoHosts||[url.hostname];
   const body={id:f.get('id'),name:f.get('name'),website_url:url.href,agency_id:agency,feed_url:f.get('feed_url')||null,adapter_type:f.get('adapter_type'),enabled:f.has('enabled'),sync_interval_minutes:Number(f.get('interval')),configuration};
   await api(source.id?'PATCH':'POST',source.id?'import_sources?id=eq.'+encodeURIComponent(source.id):'import_sources',body);await load();message('Fonte salva. Habilite somente após validar a extração real.');});};
 }
 function renderLocations(rows){const mode=document.getElementById('syncLocationFilter').value;document.getElementById('locationRows').innerHTML=rows.filter(p=>mode==='all'||mode==='unknown'&&p.lat==null||mode==='manual'&&p.location_precision==='manual'||mode==='approximate'&&['street','district','interpolated'].includes(p.location_precision)).map(p=>`<p><strong>${esc(p.title)}</strong> · ${esc(p.location_precision)} ${p.location_locked?'· Bloqueada':''}<br>${esc(p.metadata?.originalAddress||p.address||'Endereço não disponibilizado')} <button data-location="${esc(p.id)}">Corrigir marcador</button> <button data-retry-geo="${esc(p.id)}">Tentar geocodificar novamente</button></p>`).join('')||'Nenhum imóvel neste filtro.';}
 function locationEditor(p){const el=document.getElementById('locationReview');el.innerHTML=`<form id="locationForm" class="perfil-card"><h4>${esc(p.title)}</h4><p>Original: ${esc(p.metadata?.originalAddress||'Não disponível')}<br>Normalizado: ${esc(p.address||'Não disponível')}<br>Precisão: ${esc(p.location_precision)}</p><div id="syncReviewMap" style="height:280px"></div><div class="formgrid"><label>Latitude<input name="lat" type="number" step="any" required value="${p.lat??''}"></label><label>Longitude<input name="lng" type="number" step="any" required value="${p.lng??''}"></label></div><button class="primary">Confirmar e bloquear posição</button></form>`;
  if(reviewMap)reviewMap.remove();if(window.L){reviewMap=L.map('syncReviewMap').setView(hasLocation(p)?[p.lat,p.lng]:[-29.606,-52.192],hasLocation(p)?17:12);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap'}).addTo(reviewMap);let marker;
   const place=(lat,lng)=>{if(marker)reviewMap.removeLayer(marker);marker=L.marker([lat,lng],{draggable:true}).addTo(reviewMap);const set=()=>{const pos=marker.getLatLng();document.getElementById('locationForm').elements.lat.value=pos.lat;document.getElementById('locationForm').elements.lng.value=pos.lng;};set();marker.on('dragend',set);};
   if(hasLocation(p))place(p.lat,p.lng);reviewMap.on('click',e=>place(e.latlng.lat,e.latlng.lng));}
  document.getElementById('locationForm').onsubmit=e=>{e.preventDefault();run(async()=>{const f=new FormData(e.target);await api('POST','rpc/review_import_location',{p_property_id:p.id,p_lat:Number(f.get('lat')),p_lng:Number(f.get('lng'))});await load();message('Localização confirmada e protegida contra alterações automáticas.');});};
 }
 async function duplicateEditor(c){const rows=await api('GET',`properties?id=in.(${encodeURIComponent(c.property_a_id)},${encodeURIComponent(c.property_b_id)})&select=*,offers(price,deal_type,source_url,agencies(name))`);const el=document.getElementById('duplicateReview');el.innerHTML=`<div class="sync-compare">${rows.map(p=>`<article class="perfil-card"><h4>${esc(p.title)}</h4>${publicUrl(p.photo_url)?`<img src="${esc(publicUrl(p.photo_url))}" alt="Foto do anúncio" style="width:100%;max-height:200px;object-fit:contain">`:''}<p>${esc(p.address||p.metadata?.originalAddress||'Sem endereço')}<br>${esc(p.area??'Área não informada')} m² · ${esc(p.beds??'?')} quartos</p>${p.offers.map(o=>`<p>${esc(o.agencies?.name)} · ${esc(o.deal_type)} · ${money(o.price)} ${publicUrl(o.source_url)?`<a href="${esc(publicUrl(o.source_url))}" target="_blank" rel="noopener">Anúncio original</a>`:''}</p>`).join('')}</article>`).join('')}</div><button id="confirmDuplicate">Confirmar mesmo imóvel</button> <button id="rejectDuplicate">Rejeitar associação</button>`;
  for(const [id,confirmValue]of [['confirmDuplicate',true],['rejectDuplicate',false]])document.getElementById(id).onclick=()=>run(async()=>{await api('POST','rpc/review_import_duplicate',{p_candidate_id:c.id,p_confirm:confirmValue});await load();message('Revisão registrada.');});
 }
 nav.onclick=()=>{onBack();for(const id of ['anunciosView','perfilView','senhaView'])document.getElementById(id).hidden=true;view.hidden=false;run(load);};
 return {hide:()=>{view.hidden=true;}};
}
