import { fold, hash, plain } from '../utils/text.mjs';
import { normalizeAddress, isLocal,propertyAddress } from '../utils/address.mjs';
import { inferAreas,propertyCharacteristics } from '../utils/property-facts.mjs';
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
const amount=v=>v===0||/^0(?:[,.]0+)*$/.test(String(v).match(/\d[\d.,]*/)?.[0]||'')?0:price(v);
export function normalizeListing(raw,source) {
 const p={...raw,sourceId:source.id,agencyId:source.agency_id,title:plain(raw.title),description:plain(raw.description),city:plain(raw.city)||null,state:plain(raw.state)||null};
 p.cityConfirmed=isLocal(p.city,p.state);p.originalAddress=raw.originalAddress||raw.fullAddress||raw.street||null;
 const parsed=propertyAddress(raw.street||raw.fullAddress||raw.originalAddress,raw.streetNumber);
 p.street=parsed.street||(raw.addressEvidence==='property-ficha'?normalizeAddress(raw.street)||null:null);p.streetNumber=parsed.streetNumber;
 p.fullAddress=normalizeAddress(p.street?[p.street,p.streetNumber,raw.complement,raw.district,p.city,p.state,raw.postalCode].filter(Boolean).join(', '):raw.fullAddress||[raw.district,p.city,p.state].filter(Boolean).join(', '))||null;
 const classify=v=>{const s=fold(v);return /apartamento|apartment|cobertura|kitnet|studio/.test(s)?'Apartamento':/rural|chacara|sitio|fazenda|areas? de terras?/.test(s)?'Rural':/terreno|lote|\bland\b|areas? industriais/.test(s)?'Terreno':/comercial|sala|loja|galpao|pavilhao|\bstore\b/.test(s)?'Comercial':/casa|house|residence|sobrado|geminado|chale/.test(s)?'Casa':null;};
 p.propertyType=classify(raw.propertyType)||classify(p.title.split(/[,;]|\b(?:com|area|terreno de)\b/i)[0])||'Outro';
 if(!p.title&&p.propertyType!=='Outro')p.title=p.propertyType+(p.district?' em '+p.district:p.city?' em '+p.city:'');
 const foreign='Rio Pardo|Vale Verde|Santa Cruz do Sul|Passo do Sobrado|General Câmara|Taquari|Mato Leitão|Lajeado|Cruzeiro do Sul';
 const titleForeign=new RegExp('\\b(?:em|no municipio de|na cidade de)\\s+('+foreign+')\\b','i').exec(p.title);
 const descriptionForeign=new RegExp('(?:localizad[oa]|situad[oa]|imovel|hectares?|chacara|sitio)[, ]+(?:em|no municipio de|na cidade de)\\s+('+foreign+')\\b','i').exec(p.description);
 const headerForeign=new RegExp('^.{0,55}\\b('+foreign+')\\b','i').exec(p.description);
 p.municipalityConflictCity=titleForeign?.[1]||descriptionForeign?.[1]||(p.propertyType==='Rural'?headerForeign?.[1]:null)||null;p.municipalityConflict=!!p.municipalityConflictCity;if(p.municipalityConflict)p.cityConfirmed=false;
 p.salePrice=price(raw.salePrice);p.rentPrice=price(raw.rentPrice);p.condominiumFee=price(raw.condominiumFee);p.iptu=price(raw.iptu);
 p.deals=[...(raw.deals||[]),...(p.salePrice?['Venda']:[]),...(p.rentPrice?['Aluguel']:[])].filter((v,i,a)=>['Venda','Aluguel'].includes(v)&&a.indexOf(v)===i);
 const consult=v=>/sob consulta|consulte|a consultar|a combinar|consultar valor|preco.*consulta/i.test(String(v||''));
 const descriptionConsult=/(?:preco|valor)(?: de venda| do aluguel| de locacao)?\s*(?::|e)?\s*(?:sob consulta|a consultar|a combinar)|(?:consulte|consultar)\s+(?:o\s+)?(?:preco|valor)/i.test(fold(p.description));
 p.priceOnRequest={Venda:p.deals.includes('Venda')&&!p.salePrice&&(raw.priceOnRequest?.Venda===true||consult(raw.salePrice)||(p.deals.length===1&&descriptionConsult)),Aluguel:p.deals.includes('Aluguel')&&!p.rentPrice&&(raw.priceOnRequest?.Aluguel===true||consult(raw.rentPrice)||(p.deals.length===1&&descriptionConsult))};
 const inferred=inferAreas(p.title,p.description,p.propertyType);p.areaEvidence={...inferred.evidence,...raw.areaEvidence};
 for(const k of ['totalArea','builtArea','privateArea','landArea','front','depth'])p[k]=area(raw[k]??inferred.values[k]);
 const preferred=['Terreno','Rural'].includes(p.propertyType)?['landArea','totalArea','builtArea','privateArea']:['privateArea','builtArea','totalArea','landArea'];
 p.displayAreaKind=preferred.find(k=>p[k]!=null)||null;p.displayArea=p.displayAreaKind?p[p.displayAreaKind]:null;
 const countText=[p.title,p.description].join(' ');
 for(const [k,pattern]of [['bedrooms',/(\d+)\s*(?:dormit[óo]rios?|quartos?)/i],['bathrooms',/(\d+)\s*banheiros?/i],['suites',/(\d+)\s*su[íi]tes?/i],['parkingSpaces',/(\d+)\s*vagas?(?:\s*de garagem)?/i]])p[k]=count(raw[k]??countText.match(pattern)?.[1]);
 const traits=propertyCharacteristics(raw);p.characteristics={...raw.characteristics,...traits.values};p.traitEvidence={...raw.traitEvidence,...traits.evidence};
 for(const k of ['totalArea','builtArea','privateArea','landArea','front','depth','bedrooms','bathrooms','suites','parkingSpaces'])if(p[k]!=null)p.characteristics[k]=p[k];
 for(const k of ['usefulArea','back','leftDepth','rightDepth'])if(p.characteristics[k]!=null)p.characteristics[k]=area(p.characteristics[k]);
 for(const k of ['halfBathrooms','livingRooms','floor'])if(p.characteristics[k]!=null)p.characteristics[k]=count(String(p.characteristics[k]).match(/\d+/)?.[0]);
 for(const [key,rawKey]of [['condominiumFee','condominiumFee'],['propertyTax','iptu']]){const v=traits.values[key]??raw[rawKey]??p.characteristics[key];if(v!=null){p.characteristics[key]=amount(v);const period=/mensal|mes|mês|\/m[eê]s/i.test(String(v))?'monthly':/anual|ano|\/ano/i.test(String(v))?'annual':null;p.characteristics[key+'Period']=traits.values[key+'Period']||raw[key+'Period']||period||p.characteristics[key+'Period']||null;}}
 p.characteristics.priceOnRequest=Object.values(p.priceOnRequest).some(Boolean);
 p.sourceReference=raw.sourceReference||Object.entries(raw.sourceFacts||{}).find(([key])=>/^(c[oó]digo|refer[eê]ncia|ref|c[oó]d\.? do im[oó]vel)$/i.test(key.trim()))?.[1]||null;
 p.externalId=String(raw.externalId||new URL(raw.sourceUrl).pathname);const url=new URL(raw.canonicalUrl||raw.sourceUrl);url.hash='';for(const key of [...url.searchParams.keys()])if(/utm_|fbclid|gclid/i.test(key))url.searchParams.delete(key);
 p.canonicalUrl=url.href;p.sourceUrl=raw.sourceUrl;p.currency='BRL';p.status=raw.status||'active';
 p.latitude=raw.latitude==null?null:Number(raw.latitude);p.longitude=raw.longitude==null?null:Number(raw.longitude);
 p.locationPrecision=raw.locationPrecision||'unknown';p.photos=[...new Set(Array.isArray(raw.photos)?raw.photos:raw.photos?[raw.photos]:[])];p.coverPhoto=p.photos[0]||null;
 const rejected=source.configuration?.rejectedCoordinates?.some(c=>p.latitude!=null&&p.longitude!=null&&Math.abs(p.latitude-Number(c.lat))<0.000001&&Math.abs(p.longitude-Number(c.lng))<0.000001);
 if(rejected&&!raw.locationLocked){p.rejectedLocation={latitude:p.latitude,longitude:p.longitude,reason:'source-default-point'};p.latitude=null;p.longitude=null;p.locationPrecision='unknown';p.locationProvider=null;p.coordinateEvidence=null;}
 p.extractionVersion=2;p.contentHash=contentHash(p);
 return p;
}
