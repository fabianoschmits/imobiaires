import { fold, hash, plain } from '../utils/text.mjs';
import { normalizeAddress, isLocal,propertyAddress } from '../utils/address.mjs';
import { inferAreas } from '../utils/property-facts.mjs';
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
export function area(v) { const n=price(v);return n==null?null:n*(/hectare|hectre|\bha\b/i.test(String(v))?10000:1); }
export const contentHash = p => hash(Object.fromEntries(Object.entries(p).filter(([k])=>!['contentHash','firstSeenAt','lastSeenAt','sourceId','agencyId'].includes(k)).sort(([a],[b])=>a.localeCompare(b))));
const count=v=>v==null||v===''?null:(Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null);
export function normalizeListing(raw,source) {
 const p={...raw,sourceId:source.id,agencyId:source.agency_id,title:plain(raw.title),description:plain(raw.description),city:plain(raw.city)||null,state:plain(raw.state)||null};
 p.cityConfirmed=isLocal(p.city,p.state);p.originalAddress=raw.originalAddress||raw.fullAddress||raw.street||null;
 const parsed=propertyAddress(raw.street||raw.fullAddress||raw.originalAddress,raw.streetNumber);
 p.street=parsed.street||(raw.addressEvidence==='property-ficha'?normalizeAddress(raw.street)||null:null);p.streetNumber=parsed.streetNumber;
 p.fullAddress=normalizeAddress(p.street?[p.street,p.streetNumber,raw.complement,raw.district,p.city,p.state,raw.postalCode].filter(Boolean).join(', '):raw.fullAddress||[raw.district,p.city,p.state].filter(Boolean).join(', '))||null;
 const classify=v=>{const s=fold(v);return /apartamento|apartment|cobertura|kitnet|studio/.test(s)?'Apartamento':/rural|chacara|sitio|fazenda|areas? de terras?/.test(s)?'Rural':/terreno|lote|\bland\b|areas? industriais/.test(s)?'Terreno':/comercial|sala|loja|galpao|pavilhao|\bstore\b/.test(s)?'Comercial':/casa|house|residence|sobrado|geminado|chale/.test(s)?'Casa':null;};
 p.propertyType=classify(raw.propertyType)||classify(p.title.split(/[,;]|\b(?:com|area|terreno de)\b/i)[0])||'Outro';
 p.salePrice=price(raw.salePrice);p.rentPrice=price(raw.rentPrice);p.condominiumFee=price(raw.condominiumFee);p.iptu=price(raw.iptu);
 p.deals=[...(raw.deals||[]),...(p.salePrice?['Venda']:[]),...(p.rentPrice?['Aluguel']:[])].filter((v,i,a)=>['Venda','Aluguel'].includes(v)&&a.indexOf(v)===i);
 const inferred=inferAreas(p.title,p.description,p.propertyType);p.areaEvidence={...inferred.evidence,...raw.areaEvidence};
 for(const k of ['totalArea','builtArea','privateArea','landArea','front','depth'])p[k]=area(raw[k]??inferred.values[k]);
 const preferred=['Terreno','Rural'].includes(p.propertyType)?['landArea','totalArea','builtArea','privateArea']:['privateArea','builtArea','totalArea','landArea'];
 p.displayAreaKind=preferred.find(k=>p[k]!=null)||null;p.displayArea=p.displayAreaKind?p[p.displayAreaKind]:null;
 const countText=[p.title,p.description].join(' ');
 for(const [k,pattern]of [['bedrooms',/(\d+)\s*(?:dormit[óo]rios?|quartos?)/i],['bathrooms',/(\d+)\s*banheiros?/i],['suites',/(\d+)\s*su[íi]tes?/i],['parkingSpaces',/(\d+)\s*vagas?(?:\s*de garagem)?/i]])p[k]=count(raw[k]??countText.match(pattern)?.[1]);
 p.externalId=String(raw.externalId||new URL(raw.sourceUrl).pathname);const url=new URL(raw.canonicalUrl||raw.sourceUrl);url.hash='';for(const key of [...url.searchParams.keys()])if(/utm_|fbclid|gclid/i.test(key))url.searchParams.delete(key);
 p.canonicalUrl=url.href;p.sourceUrl=raw.sourceUrl;p.currency='BRL';p.status=raw.status||'active';
 p.latitude=raw.latitude==null?null:Number(raw.latitude);p.longitude=raw.longitude==null?null:Number(raw.longitude);
 p.locationPrecision=raw.locationPrecision||'unknown';p.photos=[...new Set(Array.isArray(raw.photos)?raw.photos:raw.photos?[raw.photos]:[])];p.coverPhoto=p.photos[0]||null;
 const rejected=source.configuration?.rejectedCoordinates?.some(c=>p.latitude!=null&&p.longitude!=null&&Math.abs(p.latitude-Number(c.lat))<0.000001&&Math.abs(p.longitude-Number(c.lng))<0.000001);
 if(rejected&&!raw.locationLocked){p.rejectedLocation={latitude:p.latitude,longitude:p.longitude,reason:'source-default-point'};p.latitude=null;p.longitude=null;p.locationPrecision='unknown';p.locationProvider=null;p.coordinateEvidence=null;}
 p.extractionVersion=2;p.contentHash=contentHash(p);
 return p;
}
