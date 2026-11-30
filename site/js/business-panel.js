import { businessRpc, syncAdminRequest, fetchPublicAgencies, getMyAgencies, uploadPhoto } from './supabase.js';
import { esc, money } from './catalog.js';

const roles={owner:'Proprietário',manager:'Gerente',broker:'Corretor',staff:'Funcionário'};
const roleOptions=(selected='broker')=>Object.entries(roles).map(([k,v])=>`<option value="${k}" ${selected===k?'selected':''}>${v}</option>`).join('');
export function mountBusinessPanel({session,admin,onAgencyChange,onBack,toast}){
 const nav=document.createElement('button');nav.className='subnav-btn';nav.textContent='Imobiliárias';nav.type='button';
 document.querySelector('.painel-subnav-inner').prepend(nav);
 const view=document.createElement('section');view.hidden=true;view.className='business-view';document.querySelector('.painel-main').append(view);
 let agencies=[],memberships=[],dashboard=null,selectedAgency=null;
 const api=(name,args)=>businessRpc(session,name,args);
 async function refresh(){
  agencies=await fetchPublicAgencies();memberships=await getMyAgencies(session);
  dashboard=admin?await api('business_admin_dashboard'):null;
  selectedAgency=selectedAgency||memberships[0]?.id||agencies[0]?.id;
  const requests=admin?dashboard.requests:await syncAdminRequest(session,'GET','agency_access_requests?select=*&order=created_at.desc');
  view.innerHTML=`<div class="painel-top"><h2>Imobiliárias</h2><button class="secondary" data-business-back>Voltar aos anúncios</button></div>
   <p>O acesso comercial depende de aprovação do administrador. O cargo solicitado não concede permissões.</p>
   <form id="businessRequest"><h3>Solicitar acesso</h3><label>Imobiliária<select name="agency_id">${agencies.map(a=>`<option value="${a.id}" ${new URLSearchParams(location.search).get('agency')===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label>
   <label>Seu nome<input name="name" maxlength="100" required value="${esc(session.user?.user_metadata?.name||'')}"></label>
   <label>Cargo pretendido<select name="requested_role">${roleOptions()}</select></label><label>E-mail de contato<input name="email" type="email" required value="${esc(session.user?.email||'')}"></label>
   <label>Telefone comercial<input name="phone" maxlength="30" required></label><label>CRECI pessoal (opcional)<input name="creci" maxlength="40"></label>
   <label>Justificativa e comprovação do vínculo<textarea name="justification" required maxlength="3000" placeholder="Descreva seu vínculo e uma referência comercial pública que permita confirmá-lo. Não envie documentos pessoais."></textarea></label><button class="primary">Enviar solicitação</button></form>
   <h3>${admin?'Solicitações de acesso':'Minhas solicitações'}</h3><select id="requestStatus"><option value="">Todos os estados</option>${['pending','approved','rejected','cancelled'].map(s=>`<option>${s}</option>`).join('')}</select><div id="businessRequests"></div>
   <h3>Perfil e estatísticas</h3><label>Empresa ativa<select id="businessAgency">${(admin?agencies:memberships).map(a=>`<option value="${a.id}" ${selectedAgency===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label><div id="businessCompany"></div>`;
  const renderRequests=()=>{const filter=view.querySelector('#requestStatus').value;view.querySelector('#businessRequests').innerHTML=(requests||[]).filter(r=>!filter||r.status===filter).map(r=>`<article class="business-box"><strong>${esc(agencies.find(a=>a.id===r.agency_id)?.name||'Imobiliária')}</strong> · ${esc(r.status)}<p>${esc(r.data?.name||'')} · ${esc(roles[r.data?.requested_role]||r.data?.requested_role||'')}</p><p>${esc(r.data?.email||'')} · ${esc(r.data?.phone||'')} · ${esc(r.data?.creci||'')}</p><p>${esc(r.data?.justification||'')}</p><small>${r.granted_role?'Função concedida: '+esc(roles[r.granted_role]||r.granted_role)+' · ':''}${esc(r.decision_note||'')} ${esc(r.created_at?.slice(0,10)||'')}</small>${r.status==='pending'?(admin?`<select data-role="${r.id}">${roleOptions()}</select><input data-note="${r.id}" placeholder="Observação da decisão" maxlength="2000"><button class="primary" data-approve="${r.id}">Aprovar</button><button class="secondary" data-reject="${r.id}">Recusar</button>`:`<button class="secondary" data-cancel="${r.id}">Cancelar solicitação</button>`):''}</article>`).join('')||'<p>Nenhuma solicitação.</p>';};
  view.querySelector('#requestStatus').onchange=renderRequests;renderRequests();
  if(admin){const section=document.createElement('section');section.innerHTML='<h3>Correções de imóveis compartilhados</h3>'+(dashboard.corrections||[]).map(c=>`<article class="business-box"><a href="/?property=${encodeURIComponent(c.property_id)}" target="_blank">Ver imóvel</a> · ${esc(c.status)}<pre style="white-space:pre-wrap">${esc(JSON.stringify(c.patch,null,2))}</pre>${c.status==='pending'?`<input data-correction-note="${c.id}" placeholder="Observação"><button class="primary" data-correction-approve="${c.id}">Aprovar correção</button><button class="secondary" data-correction-reject="${c.id}">Recusar correção</button>`:''}<p>${esc(c.decision_note||'')}</p></article>`).join('');view.append(section);}

  view.querySelector('#businessRequest').onsubmit=async e=>{e.preventDefault();await run(async()=>{const data=Object.fromEntries(new FormData(e.target));await api('request_agency_access',{p_agency_id:data.agency_id,p_data:data});toast('Solicitação enviada para análise.');await refresh();});};
  view.querySelector('#businessAgency').onchange=async e=>{selectedAgency=e.target.value;await company();};
  if(admin||memberships.length)await company();
 }
 async function company(){
  const a=(admin?dashboard.agencies:memberships).find(a=>a.id===selectedAgency);if(!a)return;
  const box=view.querySelector('#businessCompany'),canProfile=admin||['owner','manager'].includes(a.member_role);
  const [stats,team,runs]=await Promise.all([
   api('get_agency_business_stats',{p_agency_id:a.id,p_days:30}),
   admin?Promise.resolve(dashboard.members.filter(m=>m.agency_id===a.id)):api('get_agency_team',{p_agency_id:a.id}),
   api('get_agency_sync_history',{p_agency_id:a.id})
  ]);
  box.innerHTML=`<article class="business-box"><a href="/${encodeURIComponent(a.slug)}" target="_blank">Abrir página pública</a><button class="secondary" data-use-agency="${a.id}">Usar esta imobiliária nos anúncios</button><h3>Últimos 7 e 30 dias</h3><div id="businessStats"></div><h3>Perfil comercial</h3><p>Última atualização da fonte: ${esc(a.profile_last_synced_at||'Ainda não realizada')}. Dados ausentes: ${['phone','whatsapp','email','address','creci','logo_url'].filter(k=>!a[k]).join(', ')||'nenhum dos campos básicos'}.</p><p>Campos alterados aqui ficam protegidos contra a sincronização.</p>
   ${canProfile?`<form id="businessProfile">${['name','phone','whatsapp','email','creci','website_url','address','logo_url','cover_photo_url'].map(k=>`<label>${esc({name:'Nome',phone:'Telefone',whatsapp:'WhatsApp confirmado',email:'E-mail',creci:'CRECI',website_url:'Site oficial',address:'Endereço comercial',logo_url:'URL do logotipo',cover_photo_url:'URL da capa'}[k])}<input name="${k}" value="${esc(a[k]||'')}" maxlength="2000"></label>`).join('')}<label>Descrição<textarea name="description" maxlength="10000">${esc(a.description||'')}</textarea></label><label>Horários (JSON)<textarea name="business_hours">${esc(JSON.stringify(a.business_hours||{}))}</textarea></label><label>Redes sociais (JSON)<textarea name="social_links">${esc(JSON.stringify(a.social_links||{}))}</textarea></label><label>Enviar novo logotipo<input name="logo_file" type="file" accept="image/jpeg,image/png,image/webp"></label><button class="primary">Salvar perfil</button></form><label>Restaurar campos da fonte (nomes separados por vírgula)<input id="restoreProfileFields" placeholder="phone,whatsapp"></label><button class="secondary" data-restore-profile="${a.id}">Restaurar dados da fonte</button>`:'<p>Seu cargo possui acesso de leitura ao perfil.</p>'}
   <h3>Equipe</h3>${(team||[]).map(m=>`<p>${esc(m.user_name||m.user_id)} · ${esc(roles[m.role]||m.role)} · ${m.active?'ativo':'revogado'} · ${esc(m.created_at?.slice(0,10)||'')} ${admin?`<select data-member-role="${m.user_id}">${roleOptions(m.role)}</select><button data-member="${m.user_id}" class="secondary">Salvar função</button><button data-revoke="${m.user_id}" class="secondary">Revogar</button>`:''}</p>`).join('')||'<p>Nenhum representante aprovado.</p>'}
   ${admin?'<h3>Histórico da equipe</h3>'+(dashboard.member_history||[]).filter(h=>h.agency_id===a.id).slice(0,20).map(h=>`<p>${esc(h.created_at)} · ${esc(h.action)} · ${esc(h.role)} · ${esc(h.user_id)}</p>`).join(''):''}<h3>Sincronização</h3><button class="secondary" data-sync-agency="${a.id}">${admin?'Atualizar perfil comercial':'Solicitar sincronização dos anúncios'}</button><p>Solicitações aguardam o worker; não indicam execução concluída.</p>${(runs||[]).map(r=>`<p>${esc(r.finished_at||r.started_at||'')} · ${esc(r.status)}</p>`).join('')||'<p>Nenhuma execução registrada.</p>'}</article>`;
  const rows=Array.isArray(stats)?stats:stats?.daily||[];
  box.querySelector('#businessStats').innerHTML=[7,30].map(days=>{const since=new Date(Date.now()-(days-1)*86400000).toISOString().slice(0,10);const selected=rows.filter(r=>(r.date||r.day)>=since);return `<p>${days} dias: ${selected.reduce((n,r)=>n+(['agency_view','profile_view','property_view','offer_view'].includes(r.metric)?Number(r.count):0),0)} visualizações · ${selected.reduce((n,r)=>n+(r.metric==='whatsapp_click'?Number(r.count):0),0)} cliques no WhatsApp · ${selected.reduce((n,r)=>n+(['source_click','website_click'].includes(r.metric)?Number(r.count):0),0)} cliques em links oficiais.</p>`;}).join('');
  box.querySelector('#businessProfile')?.addEventListener('submit',async e=>{e.preventDefault();await run(async()=>{const data=Object.fromEntries(new FormData(e.target)),file=data.logo_file;delete data.logo_file;data.social_links=JSON.parse(data.social_links);data.business_hours=JSON.parse(data.business_hours);if(file?.size){if(file.size>2*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Imagem deve ser JPG, PNG ou WebP até 2 MB.');data.logo_url=await uploadPhoto(session,file,'agency-logo');}const patch=Object.fromEntries(Object.entries(data).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(a[k]??'')));await api('update_agency_profile',{p_agency_id:a.id,p_patch:patch});toast('Perfil salvo e protegido.');await refresh();});});
 }
 async function run(fn){try{await fn();}catch(e){toast('Não foi possível concluir: '+e.message);}}
 view.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;await run(async()=>{
  if(b.hasAttribute('data-business-back')){view.hidden=true;onBack();}
  if(b.dataset.cancel){await api('cancel_agency_access_request',{p_request_id:b.dataset.cancel});await refresh();}
  const id=b.dataset.approve||b.dataset.reject;if(id){await api('decide_agency_access_request',{p_request_id:id,p_approve:!!b.dataset.approve,p_role:view.querySelector(`[data-role="${id}"]`).value,p_note:view.querySelector(`[data-note="${id}"]`).value});await refresh();}
  const correction=b.dataset.correctionApprove||b.dataset.correctionReject;if(correction){await api('decide_agency_property_correction',{p_request_id:correction,p_approve:!!b.dataset.correctionApprove,p_note:view.querySelector(`[data-correction-note="${correction}"]`).value});await refresh();}
  if(b.dataset.useAgency){await onAgencyChange(b.dataset.useAgency);view.hidden=true;onBack();}
  if(b.dataset.member||b.dataset.revoke){const uid=b.dataset.member||b.dataset.revoke;await api('manage_agency_member',{p_agency_id:selectedAgency,p_user_id:uid,p_role:view.querySelector(`[data-member-role="${uid}"]`).value,p_revoke:!!b.dataset.revoke});await refresh();}
  if(b.dataset.restoreProfile){await api('update_agency_profile',{p_agency_id:selectedAgency,p_patch:{},p_restore_fields:view.querySelector('#restoreProfileFields').value.split(',').map(s=>s.trim()).filter(Boolean)});await refresh();}
  if(b.dataset.syncAgency){await api('request_agency_sync',{p_agency_id:selectedAgency,p_profiles_only:admin});toast('Solicitação enfileirada; aguardando worker.');}
 });});
 nav.onclick=async()=>{onBack();for(const id of ['anunciosView','perfilView','senhaView'])document.getElementById(id).hidden=true;view.hidden=false;await run(refresh);};
 return {hide(){view.hidden=true;},destroy(){nav.remove();view.remove();}};
}
