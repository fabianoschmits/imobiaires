import { fold, hash, plain } from '../utils/text.mjs';
import { normalizeAddress, isLocal } from '../utils/address.mjs';
export function price(v) {
 if(v==null || /consult|combinar|indispon/i.test(String(v))) return null;
 if(typeof v==='number') return Number.isFinite(v)&&v>0?v:null;
 let s=String(v).match(/\d[\d.,]*\d|\d/)?.[0]?.replace(/[.,]+$/,'');if(!s) return null;
 if(s.includes(',')&&s.includes('.')&&s.lastIndexOf('.')>s.lastIndexOf(','))s=s.replace(/,/g,'');
 else if(s.includes(',')) s=s.replace(/\./g,'').replace(',','.');
 else if(/^\d{1,3}(\.\d{3})+$/.test(s)) s=s.replace(/\./g,'');
 let n=Number(s);if(/milh[oõãa]/i.test(v)) n*=1000000;
 return Number.isFinite(n)&&n>0?Math.round(n*100)/100:null;
}
export function area(v) { const n=price(v);return n==null?null:n*(/hectare|\bha\b/i.test(String(v))?10000:1); }
export const contentHash = p => hash(Object.fromEntries(Object.entries(p).filter(([k])=>!['contentHash','firstSeenAt','lastSeenAt','sourceId','agencyId'].includes(k)).sort(([a],[b])=>a.localeCompare(b))));
const count=v=>v==null||v===''?null:(Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null);
export function normalizeListing(raw,source) {
 const p={...raw,sourceId:source.id,agencyId:source.agency_id,title:plain(raw.title),description:plain(raw.description),city:plain(raw.city)||null,state:plain(raw.state)||null};
 p.cityConfirmed=isLocal(p.city,p.state);p.originalAddress=raw.originalAddress||raw.fullAddress||raw.street||null;
 p.street=normalizeAddress(raw.street)||null;p.streetNumber=raw.streetNumber?String(raw.streetNumber):null;
 p.fullAddress=normalizeAddress(raw.fullAddress||[p.street,p.streetNumber,raw.district,p.city,p.state].filter(Boolean).join(', '))||null;
 const type=fold([raw.propertyType,raw.title].filter(Boolean).join(' '));
 p.propertyType=/terreno|lote/.test(type)?'Terreno':/apartamento|apartment|cobertura|kitnet|studio/.test(type)?'Apartamento':/comercial|sala|loja|galpao|pavilhao/.test(type)?'Comercial':/rural|chacara|sitio|fazenda/.test(type)?'Rural':/casa|house|sobrado|geminado/.test(type)?'Casa':'Outro';
 p.salePrice=price(raw.salePrice);p.rentPrice=price(raw.rentPrice);p.condominiumFee=price(raw.condominiumFee);p.iptu=price(raw.iptu);
 p.deals=[...(raw.deals||[]),...(p.salePrice?['Venda']:[]),...(p.rentPrice?['Aluguel']:[])].filter((v,i,a)=>['Venda','Aluguel'].includes(v)&&a.indexOf(v)===i);
 for(const k of ['totalArea','builtArea','privateArea','landArea','front','depth'])p[k]=area(raw[k]);
 for(const k of ['bedrooms','bathrooms','suites','parkingSpaces'])p[k]=count(raw[k]);
 p.externalId=String(raw.externalId||new URL(raw.sourceUrl).pathname);const url=new URL(raw.canonicalUrl||raw.sourceUrl);url.hash='';for(const key of [...url.searchParams.keys()])if(/utm_|fbclid|gclid/i.test(key))url.searchParams.delete(key);
 p.canonicalUrl=url.href;p.sourceUrl=raw.sourceUrl;p.currency='BRL';p.status=raw.status||'active';
 p.latitude=raw.latitude==null?null:Number(raw.latitude);p.longitude=raw.longitude==null?null:Number(raw.longitude);
 p.locationPrecision=raw.locationPrecision||'unknown';p.photos=[...new Set(Array.isArray(raw.photos)?raw.photos:raw.photos?[raw.photos]:[])];p.coverPhoto=p.photos[0]||null;
 p.contentHash=contentHash(p);
 return p;
}
