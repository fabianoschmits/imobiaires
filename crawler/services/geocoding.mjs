import { readFileSync } from 'node:fs';
import { fold } from '../utils/text.mjs';
import { isLocal, addressKey,normalizeAddress,houseNumber } from '../utils/address.mjs';
const boundary=JSON.parse(readFileSync(new URL('../config/venancio-aires.geojson',import.meta.url)));
function inRing(x,y,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inside=!inside;}return inside;}
export function inMunicipality(lat,lng){if(!Number.isFinite(lat)||!Number.isFinite(lng))return false;return boundary.features.some(({geometry:g})=>(g.type==='Polygon'?[g.coordinates]:g.coordinates).some(poly=>inRing(lng,lat,poly[0])&&!poly.slice(1).some(r=>inRing(lng,lat,r))));}
export function classifyGeoResult(query,r){
 if(!isLocal(r.city||r.town||r.municipality,r.state_code||r.state))return null;
 if(!query.street||!query.streetNumber||fold(normalizeAddress(query.street))!==fold(normalizeAddress(r.street))||houseNumber(query.streetNumber)!==houseNumber(r.housenumber))return null;
 if(r.result_type==='building'){
  if((r.rank?.confidence??0)<0.95)return null;
  if(r.datasource?.raw?.['addr:interpolation']||r.datasource?.sourcename==='interpolated'||r.rank?.match_type==='interpolated')return 'interpolated';
  if((r.rank?.confidence??0)>=0.95&&(r.rank?.confidence_building_level??r.rank?.confidence??0)>=0.95)return 'exact';
 }
 return null;
}
export async function geocode(p,db,budget,{dryRun=false}={}){
 if(p.locationLocked)return p;
 if(inMunicipality(p.latitude,p.longitude)&&p.coordinateEvidence==='property'&&['exact','manual','interpolated','unknown'].includes(p.locationPrecision))return {...p,locationPrecision:p.locationPrecision==='unknown'?'exact':p.locationPrecision,locationProvider:p.locationProvider||'source'};
 p={...p,latitude:null,longitude:null,locationPrecision:'unknown',locationProvider:null};
 const provider=process.env.GEOCODING_PROVIDER||'geoapify';
 if(!p.cityConfirmed||!p.street||!p.streetNumber||provider!=='geoapify'||!process.env.GEOCODING_API_KEY)return p;
 const key=addressKey(p,provider);
 if(db){const {data,error}=await db.from('geocoding_cache').select('*').eq('address_hash',key).gt('expires_at',new Date().toISOString()).maybeSingle();if(error)throw error;if(data&&['exact','interpolated'].includes(data.precision)&&inMunicipality(data.latitude,data.longitude))return {...p,latitude:data.latitude,longitude:data.longitude,locationPrecision:data.precision,locationProvider:provider};if(data?.status==='not_found')return p;}
 if(budget.remaining<=0)return p;budget.remaining--;
 const q=new URLSearchParams({street:p.street,housenumber:p.streetNumber,city:p.city,state:p.state,country:'Brasil',filter:'countrycode:br',format:'json',limit:'3',apiKey:process.env.GEOCODING_API_KEY});
 if(p.postalCode)q.set('postcode',p.postalCode);
 const response=await fetch('https://api.geoapify.com/v1/geocode/search?'+q,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw new Error('Geocoding HTTP '+response.status);
 const results=(await response.json()).results||[];
 const r=results.filter(r=>classifyGeoResult(p,r)&&inMunicipality(r.lat,r.lon)).sort((a,b)=>(classifyGeoResult(p,b)==='exact')-(classifyGeoResult(p,a)==='exact')||(b.rank?.confidence??0)-(a.rank?.confidence??0))[0];
 const precision=r?classifyGeoResult(p,r):'unknown';
 if(db&&!dryRun){const {error}=await db.from('geocoding_cache').upsert({address_hash:key,normalized_address:p.fullAddress,provider,latitude:r?.lat??null,longitude:r?.lon??null,precision,returned_address:r?.formatted??null,confidence:r?.rank?.confidence??null,status:r?'found':'not_found',external_id:r?.place_id??null,expires_at:new Date(Date.now()+30*86400000).toISOString()});if(error)throw error;}
 return {...p,latitude:r?.lat??null,longitude:r?.lon??null,locationPrecision:precision,locationProvider:provider};
}
