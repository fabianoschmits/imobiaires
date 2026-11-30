import { plain } from '../utils/text.mjs';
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
 bedrooms:entity.numberOfBedrooms,bathrooms:entity.numberOfBathroomsTotal,parkingSpaces:get(/vagas|garagem/i),totalArea:get(/área total/i),builtArea:entity.floorSize?.value,
 photos:listing?.image||entity.image||[],features:props.filter(x=>x.value===true).map(x=>x.name),originalCreatedAt:listing?.datePosted,deals:[]};
 if(typeof raw.externalId==='object')raw.externalId=raw.externalId.value;
 const street=address.streetAddress||'';
 if(/^(rua|r\.|avenida|av\.|rodovia|estrada|travessa|tv\.)\s/i.test(street)){raw.street=street.replace(/,?\s+\d+[a-z]?\s*$/i,'');raw.streetNumber=street.match(/(?:,|\s)\s*(\d+[a-z]?)\s*$/i)?.[1]||null;}else raw.district=street||null;
 if(entity.geo?.latitude!=null&&entity.geo?.longitude!=null){raw.latitude=entity.geo.latitude;raw.longitude=entity.geo.longitude;raw.coordinateEvidence='property';raw.locationPrecision='exact';}
 for(const o of offers){const rent=/rent|lease|loca|alug/i.test([o['@type'],o.businessFunction,o.category,url].join(' '));const deal=rent?'Aluguel':'Venda';raw.deals.push(deal);raw[rent?'rentPrice':'salePrice']=o.price??o.priceSpecification?.price;
  const specifications=Array.isArray(o.priceSpecification)?o.priceSpecification:[o.priceSpecification].filter(Boolean);
  for(const spec of specifications){if(/condom[ií]nio/i.test(spec.name||''))raw.condominiumFee=spec.price;if(/IPTU/i.test(spec.name||''))raw.iptu=spec.price;}
  if(/SoldOut/i.test(o.availability||''))raw.status=rent?'rented':'sold';
  else if(/OutOfStock|Discontinued/i.test(o.availability||''))raw.status='inactive';
 }
 if(!raw.title)raw.title=plain($('h1').first().text());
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
