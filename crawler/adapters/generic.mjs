import { plain,fold } from '../utils/text.mjs';
import { labeledFacts } from '../utils/property-facts.mjs';
import { propertyAddress } from '../utils/address.mjs';
export function structured($,url){
 const nodes=[];function visit(v){if(Array.isArray(v))v.forEach(visit);else if(v&&typeof v==='object'){nodes.push(v);if(v['@graph'])visit(v['@graph']);}}
 $('script[type="application/ld+json"]').each((i,e)=>{try{visit(JSON.parse($(e).text()))}catch{}});
 const listing=nodes.find(x=>x['@type']==='RealEstateListing');
 const action=nodes.find(x=>['SellAction','BuyAction','RentAction'].includes(x['@type']));
 if(!listing&&!action)return null;
 const offers=listing?.offers?(Array.isArray(listing.offers)?listing.offers:[listing.offers]):action?[action]:[];
 const entity=listing?.about||offers[0]?.itemOffered||action?.object||listing?.mainEntity||{};
 const address=entity.address||{};
 const props=[...(entity.additionalProperty||[]),...(entity.amenityFeature||[])];
 const get=(regex)=>props.find(p=>regex.test(p.name))?.value;
 const raw={sourceUrl:url,title:listing?.name||entity.name,description:listing?.description||entity.description,externalId:listing?.identifier,propertyType:entity.accommodationCategory||entity['@type'],
 city:address.addressLocality,state:address.addressRegion,postalCode:address.postalCode,originalAddress:address.streetAddress||null,
 bedrooms:entity.numberOfBedrooms,bathrooms:entity.numberOfBathroomsTotal,parkingSpaces:get(/vagas|garagem/i),totalArea:get(/área total/i),builtArea:entity.floorSize?.value, schemaFloorSize:entity.floorSize||null,
 photos:listing?.image||entity.image||[],features:props.filter(x=>x.value===true).map(x=>x.name),originalCreatedAt:listing?.datePosted,deals:[]};
 if(typeof raw.externalId==='object')raw.externalId=raw.externalId.value;
 if(raw.externalId!=null&&!/^https?:|^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(String(raw.externalId)))raw.sourceReference=String(raw.externalId);
 const street=typeof address==='string'?address:address.streetAddress||'';
 Object.assign(raw,propertyAddress(street,address.streetNumber||address.houseNumber));
 raw.fullAddress=raw.street?street:null;
 raw.district=address.addressDistrict||address.neighborhood||(!raw.street?street:null)||null;
 if(raw.street&&!raw.district){const district=street.match(/\s+-\s+([^,-]+)\s*$/)?.[1]?.trim();if(district&&!/\d/.test(district)&&![fold(raw.city),fold(raw.state)].includes(fold(district)))raw.district=district;}
 if(entity.geo?.latitude!=null&&entity.geo?.longitude!=null){raw.latitude=entity.geo.latitude;raw.longitude=entity.geo.longitude;raw.coordinateEvidence='property';raw.locationPrecision='exact';}
 for(const o of offers){const modality=[o['@type'],o.businessFunction,o.category].join(' ');const rent=/rent|lease|loca|alug/i.test(modality)||(!/sell|buy|sale|venda/i.test(modality)&&/rent|lease|loca|alug/i.test(url));const deal=rent?'Aluguel':'Venda';raw.deals.push(deal);raw[rent?'rentPrice':'salePrice']=o.price??o.priceSpecification?.price;
  const specifications=Array.isArray(o.priceSpecification)?o.priceSpecification:[o.priceSpecification].filter(Boolean);
  for(const spec of specifications){if(/condom[ií]nio/i.test(spec.name||''))raw.condominiumFee=spec.price;if(/IPTU/i.test(spec.name||''))raw.iptu=spec.price;}
  raw.dealStatuses??={};
  raw.dealStatuses[deal]=/SoldOut/i.test(o.availability||'')?(rent?'rented':'sold'):/OutOfStock|Discontinued/i.test(o.availability||'')?'inactive':'active';
 }
 if(raw.dealStatuses)raw.status=Object.values(raw.dealStatuses).includes('active')?'active':Object.values(raw.dealStatuses)[0];
 if(!raw.title)raw.title=plain($('h1').first().text());
 // Tecimob publishes a truncated schema description and a generic floorSize.
 // Its property ficha and main description have the full, labeled values.
 const entries=$('.Side .Line').map((i,e)=>[[$(e).find('.Line_title').text(),$(e).find('.Line_value').text()]]).get();
 labeledFacts(raw,entries);
 const description=$('.Body section').filter((i,e)=>fold($(e).find('h2,h3').first().text())==='descricao do imovel').first().children('div').first();
 if(description.length)raw.description=plain(description.html());
 raw.sourceSections={};
 $('.Body section').each((i,e)=>{const heading=plain($(e).find('h2,h3').first().text());if(!heading||['descricao do imovel','localizacao'].includes(fold(heading)))return;const content=$(e).clone();content.children('h2,h3').remove();const text=plain(content.html());if(text)raw.sourceSections[heading]=text;});
 raw.photoEvidence='property-schema';
 // Consultation is an explicit property-price label, never a missing/zero price.
 const priceLabel=$('.Detail__info.highlight-info').find('span').filter((i,e)=>/^consulte(?: o pre[cç]o)?$/i.test(plain($(e).text()))).first().text();
 if(priceLabel&&raw.deals.length===1)raw.priceOnRequest={[raw.deals[0]]:true};
 return raw;
}
export const linkMatches=(url,pattern)=>new RegExp(pattern,'i').test(url);
export function links($,base,source){
 const detail=[],catalog=[];
 $('a[href],loc').each((i,e)=>{try{const href=e.tagName==='loc'?$(e).text():$(e).attr('href');const u=new URL(href,base);u.hash='';if(u.hostname!==new URL(source.website_url).hostname)return;
 if(linkMatches(u.href,source.configuration.detailPattern))detail.push(u.href);
 else if(source.configuration.catalogPattern&&linkMatches(u.href,source.configuration.catalogPattern)){
  const pagination=[...u.searchParams.keys()].some(key=>['pag','page','pagina','start','limitstart','offset'].includes(key)) || /\/page\/\d+\/?$/.test(u.pathname);
  if(e.tagName==='loc' || /sitemap.*\.xml/i.test(u.pathname) || pagination)catalog.push(u.href);
 }
 }catch{}});return {detail:[...new Set(detail)],catalog:[...new Set(catalog)]};
}
export const extract=structured;
