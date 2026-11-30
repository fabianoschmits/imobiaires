import { readFileSync } from 'node:fs';
import { fold } from '../utils/text.mjs';
import { isLocal, addressKey, streetKey, houseNumber } from '../utils/address.mjs';
const boundary=JSON.parse(readFileSync(new URL('../config/venancio-aires.geojson',import.meta.url)));
function inRing(x,y,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inside=!inside;}return inside;}
export function inMunicipality(lat,lng){if(!Number.isFinite(lat)||!Number.isFinite(lng))return false;return boundary.features.some(({geometry:g})=>(g.type==='Polygon'?[g.coordinates]:g.coordinates).some(poly=>inRing(lng,lat,poly[0])&&!poly.slice(1).some(r=>inRing(lng,lat,r))));}
export const geocodingQueryKind=p=>p.street?(houseNumber(p.streetNumber)?'address':'street'):p.district?'district':null;
export const geocodingPriority=p=>({address:0,street:2,district:3}[geocodingQueryKind(p)]??4);
const score={unknown:0,district:1,street:2,interpolated:3,exact:4,manual:5};
export function classifyGeoResult(query,r){
 if(!isLocal(r.city||r.town||r.municipality,r.state_code||r.state))return null;
 const confidence=r.rank?.confidence??0;
 if(query.street){
  if(streetKey(query.street)!==streetKey(r.street))return null;
  if(query.streetNumber&&houseNumber(query.streetNumber)===houseNumber(r.housenumber)&&r.result_type==='building'&&confidence>=0.95){
   if(r.datasource?.raw?.['addr:interpolation']||r.datasource?.sourcename==='interpolated'||r.rank?.match_type==='interpolated')return 'interpolated';
   if((r.rank?.confidence_building_level??confidence)>=0.95)return 'exact';
  }
  if(r.result_type==='street'&&confidence>=0.8&&(r.rank?.confidence_street_level??confidence)>=0.8)return 'street';
  return null;
 }
 if(query.district&&['suburb','district','locality'].includes(r.result_type)&&confidence>=0.8&&[r.suburb,r.district,r.village,r.hamlet,r.name].some(v=>fold(v)===fold(query.district)))return 'district';
 return null;
}
export async function geocode(input,db,budget,{dryRun=false,cacheOnly=false}={}){
 if(input.locationLocked)return {...input,geocodingStatus:'found'};
 const validPrevious=inMunicipality(input.latitude,input.longitude)&&input.coordinateEvidence==='property'&&score[input.locationPrecision]>0&&(!input.rejectedLocation||input.locationProvider==='geoapify');
 if(validPrevious&&['exact','manual'].includes(input.locationPrecision))return {...input,locationProvider:input.locationProvider||'source',geocodingStatus:'found'};
 const p={...input,latitude:null,longitude:null,locationPrecision:'unknown',locationProvider:null};
 const finish=(result,status)=>({...((validPrevious&&score[input.locationPrecision]>score[result.locationPrecision])?input:result),geocodingStatus:status});
 const provider=process.env.GEOCODING_PROVIDER||'geoapify',kind=geocodingQueryKind(p);
 const complete=async(result,status,onlyCache=false)=>{
  if(result.latitude==null&&p.street&&p.district){
   const regional=await geocode({...p,street:null,streetNumber:null},db,budget,{dryRun,cacheOnly:cacheOnly||onlyCache});
   if(regional.latitude!=null)return finish({...p,latitude:regional.latitude,longitude:regional.longitude,locationPrecision:regional.locationPrecision,locationProvider:regional.locationProvider},'found');
  }
  return finish(result,status);
 };
 if(!p.cityConfirmed||!kind)return finish(p,'insufficient');
 if(provider!=='geoapify'||!process.env.GEOCODING_API_KEY)return finish(p,'temporary_error');
 // Versioned, level-specific keys prevent reuse of old centroids as exact positions.
 const key=addressKey({...p,streetNumber:kind==='address'?p.streetNumber:null,district:kind==='street'?null:p.district,postalCode:kind==='address'?p.postalCode:null},`${provider}:v2:${kind}`);
 budget.cache??=new Map();
 const apply=data=>complete({...p,latitude:data.latitude,longitude:data.longitude,locationPrecision:data.precision,locationProvider:provider},data.status==='found'?'found':'not_found');
 if(budget.cache.has(key))return apply(budget.cache.get(key));
 if(db){const {data,error}=await db.from('geocoding_cache').select('*').eq('address_hash',key).gt('expires_at',new Date().toISOString()).maybeSingle();if(error)throw error;if(data&&(data.status==='not_found'||(['exact','interpolated','street','district'].includes(data.precision)&&inMunicipality(data.latitude,data.longitude)))){budget.cache.set(key,data);return apply(data);}}
 if(cacheOnly||budget.remaining<=0||budget.exhausted)return complete(p,'quota',true);
 const base={city:p.city||'Venâncio Aires',state:p.state||'RS',country:'Brasil',filter:'countrycode:br',format:'json',limit:'5',apiKey:process.env.GEOCODING_API_KEY};
 const textBase={filter:base.filter,format:base.format,limit:base.limit,apiKey:base.apiKey};
 const queries=[];
 if(p.street){queries.push({...base,street:p.street,...(p.streetNumber?{housenumber:houseNumber(p.streetNumber)}:{}),...(p.postalCode?{postcode:p.postalCode}:{})});}
 else queries.push({...textBase,text:[p.district,p.city,p.state,'Brasil'].filter(Boolean).join(', ')});
 if(p.street)queries.push({...textBase,text:[p.street,p.streetNumber,p.district,p.city,p.state,'Brasil'].filter(Boolean).join(', ')});
 let best=null,attempts=0;
 try{
  for(const q of queries){
   if(budget.remaining<=0||budget.exhausted)break;
   if(db&&!dryRun){const {data:allowed,error}=await db.rpc('reserve_geocoding_requests',{p_count:1,p_limit:Number(process.env.GEOCODING_MAX_REQUESTS_PER_DAY)||400});if(error)throw error;if(!allowed){budget.exhausted=true;return complete(best||p,best?'found':'quota',true);}}
   budget.remaining--;budget.requests=(budget.requests||0)+1;
   attempts++;
   const response=await fetch('https://api.geoapify.com/v1/geocode/search?'+new URLSearchParams(q),{signal:AbortSignal.timeout(30000)});
   if(response.status===429){budget.exhausted=true;return complete(best||p,best?'found':'quota',true);}
   if(!response.ok)return finish(best||p,best?'found':'temporary_error');
   for(const r of (await response.json()).results||[]){const precision=classifyGeoResult(p,r);if(!precision||!inMunicipality(r.lat,r.lon))continue;if(!best||score[precision]>score[best.locationPrecision])best={...p,latitude:r.lat,longitude:r.lon,locationPrecision:precision,locationProvider:provider,geoResult:r};}
   if(best&&(kind!=='address'||['exact','interpolated'].includes(best.locationPrecision)))break;
  }
 }catch{return finish(best||p,best?'found':'temporary_error');}
 if(!best&&attempts<queries.length)return complete(p,'quota',true);
 const r=best?.geoResult,data={address_hash:key,normalized_address:[kind,p.street,p.streetNumber,p.district,p.city,p.state].filter(Boolean).join(', '),provider,latitude:best?.latitude??null,longitude:best?.longitude??null,precision:best?.locationPrecision||'unknown',returned_address:r?.formatted??null,confidence:r?.rank?.confidence??null,status:best?'found':'not_found',external_id:r?.place_id??null,expires_at:new Date(Date.now()+(best?30:7)*86400000).toISOString()};
 budget.cache.set(key,data);
 if(db&&!dryRun){const {error}=await db.from('geocoding_cache').upsert(data);if(error)throw error;}
 if(best)delete best.geoResult;
 return complete(best||p,best?'found':'not_found');
}
