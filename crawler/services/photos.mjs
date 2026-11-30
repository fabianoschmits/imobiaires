import { validateUrl, safeFetch } from '../utils/network.mjs';
import { hash } from '../utils/text.mjs';
export function photoUrls(values,source){return [...new Set((Array.isArray(values)?values:[values]).map(v=>{try{const u=validateUrl(new URL(typeof v==='object'?v.url:v,source.website_url).href,source.configuration.photoHosts||[]);return /logo|placeholder|avatar|banner|loading|favicon|icon\./i.test(u.pathname)?null:u.href;}catch{return null;}}).filter(Boolean))];}
export async function photosFor(p,source,db,budget,mode){
 const urls=photoUrls(p.photos,source);if(mode==='disabled')return [];if(mode==='remote')return urls;if(mode!=='storage')throw new Error('PHOTO_MODE inválido');
 const output=[];for(const url of urls){if(budget.remaining<=0)break;const key=`sync/${source.id}/${hash(url)}`;const {data,error}=await db.storage.from('property-photos').list(`sync/${source.id}`,{search:hash(url),limit:1});if(error)throw error;
 if(!data?.some(x=>x.name===hash(url))){budget.remaining--;const r=await safeFetch(url,source.configuration.photoHosts,{maxBytes:8*1024*1024});if(r.status!==200||!/^image\/(jpeg|png|webp)/i.test(r.headers['content-type']||''))continue;const {error}=await db.storage.from('property-photos').upload(key,r.body,{contentType:r.headers['content-type'],upsert:false});if(error&&!/exists/i.test(error.message))throw error;}
 output.push(db.storage.from('property-photos').getPublicUrl(key).data.publicUrl);}
 return output;
}
