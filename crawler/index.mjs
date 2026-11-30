import { collectAgencyProfile,PROFILE_SOURCE_IDS } from './services/agency-profile.mjs';
import { safeMessage,log } from './utils/logger.mjs';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { openSync,writeFileSync,readFileSync,unlinkSync,mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { collect,discover } from './services/discovery.mjs';
import { normalizeListing, contentHash } from './services/normalizer.mjs';
import { addressKey,propertyAddress } from './utils/address.mjs';
import { photosFor } from './services/photos.mjs';
import { geocode,geocodingPriority } from './services/geocoding.mjs';
import { findDuplicates } from './services/deduplicator.mjs';
import { database,checked } from './services/supabase.mjs';
import { settings } from './config/settings.mjs';
const {values:args}=parseArgs({options:{source:{type:'string'},'dry-run':{type:'boolean'},limit:{type:'string'},'geocode-only':{type:'boolean'},'agency-profiles-only':{type:'boolean'},discover:{type:'boolean'},resume:{type:'boolean'},'seed-sources':{type:'boolean'},'ignore-frequency':{type:'boolean'}}});
if(args['agency-profiles-only']&&args['geocode-only'])throw new Error('Escolha perfis comerciais ou geocodificação, separadamente');
const configured=JSON.parse(await readFile(new URL('./config/sources.json',import.meta.url),'utf8'));
const dry=!!args['dry-run'];const limit=args.limit?Number(args.limit):settings.maxListings;
if(!Number.isInteger(limit)||limit<1)throw new Error('--limit deve ser um inteiro positivo');
const geoBudget={remaining:settings.geocodeLimit};const photoBudget={remaining:Number(process.env.PHOTO_MAX_DOWNLOADS)||30};
if(args.discover){log(await discover(configured));process.exit(0);}
const db=dry?null:database();
if(args['seed-sources']){
 if(dry)throw new Error('seed-sources não permite dry-run');
 for(const source of configured){const agencies=checked(await db.from('agencies').select('id').eq('slug',source.id));let agency=agencies[0];
  if(!agency)agency=checked(await db.from('agencies').insert({name:source.name,slug:source.id,phone:source.configuration.commercialPhone||'',status:'active',is_demo:false}).select('id').single());
  const existing=checked(await db.from('import_sources').select('id').eq('id',source.id));if(!existing.length)checked(await db.from('import_sources').insert({...source,agency_id:agency.id}));
 }console.log('Fontes verificadas cadastradas; preferências existentes preservadas.');process.exit(0);
}
if(!dry&&!settings.enabled)throw new Error('IMPORT_ENABLED=false: habilite explicitamente no executor backend para gravar');
if(!dry&&!args.source&&!args['geocode-only']){
 const lock=new URL('./.local/full-sync.lock',import.meta.url);mkdirSync(new URL('./.local/',import.meta.url),{recursive:true});
 try{const pid=Number(readFileSync(lock,'utf8'));let alive=true;try{process.kill(pid,0);}catch(e){alive=e.code!=='ESRCH';}if(alive)throw new Error('Já existe uma sincronização completa local em execução');unlinkSync(lock);}catch(e){if(e.code!=='ENOENT')throw e;}
 const fd=openSync(lock,'wx');writeFileSync(fd,String(process.pid));process.on('exit',()=>{try{if(readFileSync(lock,'utf8')===String(process.pid))unlinkSync(lock);}catch{}});
}
let leaseLost=false,leaseTimer=null,leaseDeadline=0;const leaseOwner=randomUUID();
if(db){if(!checked(await db.rpc('acquire_import_lease',{p_owner:leaseOwner,p_seconds:300})))throw new Error('Outro worker possui a sincronização; tente novamente depois');leaseDeadline=Date.now()+300000;
 leaseTimer=setInterval(async()=>{try{if(!checked(await db.rpc('acquire_import_lease',{p_owner:leaseOwner,p_seconds:300})))leaseLost=true;else leaseDeadline=Date.now()+300000;}catch{leaseLost=true;}},60000);leaseTimer.unref();}
const assertLease=()=>{if(leaseLost||db&&Date.now()>=leaseDeadline)throw new Error('Lease compartilhado perdido; gravações interrompidas');};
try{
let sources=dry?configured.filter(s=>s.enabled):checked(await db.from('import_sources').select('*').eq('enabled',true));
if(args.source)sources=sources.filter(s=>s.id===args.source);
if(args.source&&!sources.length)throw new Error('Fonte não habilitada ou inexistente');
const requests=db?checked(await db.rpc('claim_import_requests',{p_source:args.source||null,p_geocode_only:!!args['geocode-only'],p_agency_profiles_only:!!args['agency-profiles-only']})):[];
const reports=[];
async function runGeo(){
 if(!db)return {pending:true,reason:'dry-run sem banco'};
 if(!process.env.GEOCODING_API_KEY)return {pending:true,reason:'GEOCODING_API_KEY não configurada'};
 const jobs=[];for(let offset=0;offset<10000;offset+=500){const page=checked(await db.from('geocoding_queue').select('*,properties(*)').in('status',['pending','quota','temporary_error','not_found','insufficient']).lte('next_attempt_at',new Date().toISOString()).order('property_id').range(offset,offset+499));jobs.push(...page);if(page.length<500)break;}
 const queryFor=row=>({...row.metadata,...propertyAddress(row.address,row.metadata?.streetNumber),street:propertyAddress(row.address,row.metadata?.streetNumber).street||(row.address===row.metadata?.fullAddress?row.metadata?.street:null),fullAddress:row.address,district:row.district,city:row.city,state:row.state,cityConfirmed:row.metadata?.cityConfirmed===true,latitude:row.lat,longitude:row.lng,locationPrecision:row.location_precision,locationProvider:row.location_provider,coordinateEvidence:['exact','manual','interpolated'].includes(row.location_precision)?'property':null});
 jobs.sort((a,b)=>geocodingPriority(queryFor(a.properties))-geocodingPriority(queryFor(b.properties))||a.attempts-b.attempts);let located=0,processed=0,quota=0;
 for(const job of jobs){assertLease();const row=job.properties;if(!row)continue;if(row.location_locked){checked(await db.from('geocoding_queue').update({status:'done'}).eq('property_id',row.id));continue;}
  try{const p=await geocode(queryFor(row),db,geoBudget);const status=p.geocodingStatus||'found';if(status==='quota'){quota++;checked(await db.from('geocoding_queue').update({status:'quota',last_error:'quota',next_attempt_at:new Date(Date.now()+6*3600000).toISOString()}).eq('property_id',row.id));continue;}
   if(p.latitude!=null){checked(await db.from('properties').update({lat:p.latitude,lng:p.longitude,location_precision:p.locationPrecision,location_provider:p.locationProvider}).eq('id',row.id).eq('location_locked',false));located++;}
   const days=status==='insufficient'?30:status==='not_found'?30:status==='temporary_error'?1:p.locationPrecision==='exact'||p.locationPrecision==='manual'?null:30;
   checked(await db.from('geocoding_queue').update({status:days==null?'done':status==='found'?'pending':status,attempts:job.attempts+1,last_error:status==='found'?null:status,next_attempt_at:new Date(Date.now()+(days??30)*86400000).toISOString()}).eq('property_id',row.id));processed++;
  }catch{checked(await db.from('geocoding_queue').update({status:'temporary_error',attempts:job.attempts+1,last_error:'temporary_error',next_attempt_at:new Date(Date.now()+86400000).toISOString()}).eq('property_id',row.id));}
 }return {processed,located,quota,requests:geoBudget.requests||0};
}
if(!args['geocode-only']&&!args['agency-profiles-only'])for(const source of sources){
 const requested=requests.some(r=>r.kind==='sync'&&(!r.source_id||r.source_id===source.id));
 if(db&&!requested&&!args.source&&!args['ignore-frequency']&&source.last_successful_sync&&Date.now()-Date.parse(source.last_successful_sync)<source.sync_interval_minutes*60000)continue;
 let run=null;const sample=[];let accepted=0,review=0,writeErrors=0;const out={source:source.id,dryRun:dry};
 const previous=new Map();let batch=[];
 const flush=async()=>{
  if(!db||!batch.length)return;assertLease();const items=batch;batch=[];
  const results=checked(await db.rpc('sync_external_listings',{p_source_id:source.id,p_run_id:run.id,p_listings:items,p_publish:false}));
  for(const result of results){if(result.error){writeErrors++;continue;}const p=items.find(p=>p.externalId===result.externalId);try{await findDuplicates(db,p,result.property_id);checked(await db.rpc('mark_import_duplicate_check',{p_property_id:result.property_id,p_success:true}));}catch(e){review++;checked(await db.rpc('mark_import_duplicate_check',{p_property_id:result.property_id,p_success:false}));throw new Error('Verificação de duplicidades falhou: '+safeMessage(e.message));}}
 };
 try{
  if(db){
   checked(await db.from('import_runs').update({status:'failed',finished_at:new Date().toISOString(),details:{reason:'worker lease expired'}}).eq('source_id',source.id).eq('status','running').lt('started_at',new Date(Date.now()-5*60000).toISOString()));
   run=checked(await db.from('import_runs').insert({source_id:source.id}).select('id').single());
   checked(await db.from('import_sources').update({last_attempt_at:new Date().toISOString()}).eq('id',source.id));
   for(let offset=0;;offset+=500){const rows=checked(await db.from('external_listings').select('external_id,normalized_data,property_id,properties(lat,lng,location_precision,location_locked,location_provider)').eq('source_id',source.id).range(offset,offset+499));rows.forEach(row=>previous.set(row.external_id,row));if(rows.length<500)break;}
  }
  Object.assign(out,await collect(source,{limit,resume:args.resume,onListing:async raw=>{
   assertLease();let p=normalizeListing(raw,source);
   if(!p.cityConfirmed||!p.deals.length){if(db&&previous.has(p.externalId))checked(await db.rpc('record_import_rejected_listing',{p_source_id:source.id,p_run_id:run.id,p_data:p}));}
   if(!p.cityConfirmed&&p.city&&p.state)return;
   if(!p.cityConfirmed||!p.deals.length){review++;if(db)checked(await db.from('import_errors').insert({source_id:source.id,run_id:run.id,source_url:p.sourceUrl,error_type:'review',message:'Município/UF ou modalidade não confirmados',details:{title:p.title,city:p.city,state:p.state}}));return;}
   p.photos=await photosFor(p,source,db,photoBudget,dry?'remote':settings.photoMode);p.coverPhoto=p.photos[0]||null;
   if(db){const existing=previous.get(p.externalId);if(existing&&(existing.properties?.location_locked||!p.rejectedLocation&&addressKey(existing.normalized_data,'address')===addressKey(p,'address'))){const loc=existing.properties;if(loc?.lat!=null){p={...p,latitude:loc.lat,longitude:loc.lng,locationPrecision:loc.location_precision,locationProvider:loc.location_provider,locationLocked:loc.location_locked,coordinateEvidence:'property'};}}}
   try{p=await geocode(p,db,geoBudget,{dryRun:dry});}catch{p={...p,latitude:null,longitude:null,locationPrecision:'unknown'};}
   p.contentHash=contentHash(p);
   accepted++;if(sample.length<5)sample.push(p);
   if(db){batch.push(p);if(batch.length>=20)await flush();}
  }}));
  await flush();out.accepted=accepted;out.review=review;out.writeErrors=writeErrors;
  if(db)out.status=checked(await db.rpc('finish_import_run',{p_run_id:run.id,p_complete:out.complete&&review===0,p_count:accepted,p_errors:out.errors+writeErrors,p_details:{pages:out.pages,review,messages:out.messages}}));
 }catch(e){out.error=safeMessage(e.message).slice(0,400);if(db&&run){try{checked(await db.rpc('finish_import_run',{p_run_id:run.id,p_complete:false,p_count:accepted,p_errors:1,p_details:{error:out.error}}));}catch{}}}
 await mkdir(new URL('./.local/',import.meta.url),{recursive:true});await writeFile(new URL(`./.local/${source.id}-sample.json`,import.meta.url),JSON.stringify(sample,null,2));
 reports.push(out);log(out);
}
if(!args['geocode-only'])for(const source of sources.filter(s=>PROFILE_SOURCE_IDS.includes(s.id))){
 const requested=requests.some(r=>r.kind==='agency_profiles'&&(!r.source_id||r.source_id===source.id));
 if(!args['agency-profiles-only']&&!requested)continue;
 const out={source:source.id,kind:'agency_profiles',dryRun:dry};
 try{assertLease();const result=await collectAgencyProfile(source);Object.assign(out,result);if(db){assertLease();checked(await db.rpc('sync_agency_profile',{p_source_id:source.id,p_profile:result.profile}));}}catch(e){out.error=safeMessage(e.message);}
 reports.push(out);log(out);
}
if(!dry&&!args['agency-profiles-only'])reports.push({geocoding:await runGeo()});
if(db&&settings.publish&&!args['agency-profiles-only']){assertLease();let after='';let totals={processed:0,published:0,blocked:0};for(let page=0;page<1000;page++){const r=checked(await db.rpc('publish_eligible_imports',{p_limit:100,p_after:after}));for(const key of Object.keys(totals))totals[key]+=Number(r[key]||0);if(!r.next_after||r.next_after===after)break;after=r.next_after;if(!r.remaining)break;}reports.push({publication:totals});}
for(const request of requests){const relevant=request.kind==='geocode'?reports.filter(r=>r.geocoding):reports.filter(r=>!r.geocoding&&(request.kind==='agency_profiles'?r.kind==='agency_profiles':r.kind!=='agency_profiles')&&(!request.source_id||r.source===request.source_id));const failed=!relevant.length||relevant.some(r=>r.error||r.writeErrors||r.errors||['failed','partial','suspect'].includes(r.status)||r.geocoding?.pending);checked(await db.from('import_requests').update({status:failed?'failed':'complete',finished_at:new Date().toISOString(),result:{reports:relevant,message:failed?'Coleta incompleta, fonte desabilitada ou configuração pendente; consulte execuções.':'Worker finalizado'}}).eq('id',request.id).eq('status','processing'));}
await mkdir(new URL('./.local/',import.meta.url),{recursive:true});await writeFile(new URL('./.local/last-report.json',import.meta.url),JSON.stringify(reports,null,2));
if(reports.some(r=>r.error||r.writeErrors||r.errors))process.exitCode=1;

}finally{if(leaseTimer)clearInterval(leaseTimer);if(db){try{checked(await db.rpc('release_import_lease',{p_owner:leaseOwner}));}catch{}}}
