import { plain } from '../utils/text.mjs';
import { labeledFacts } from '../utils/property-facts.mjs';
export function catalog(json,source,request){const page=json.imoveis;if(!page||!Array.isArray(page.data))throw new Error('Catálogo Painel Imobiliário alterado');const slug=x=>String(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9\s-]/g,'').trim().replace(/\s+/g,'-');
 const result={detail:page.data.map(x=>new URL(`/imovel/${slug(x.cidade)}/${slug(x.categoriarel.categoria)}/${x.codigo_interno||x.id}`,source.website_url).href),catalog:page.next_page_url?[page.next_page_url]:[]};
 if(request?.method==='POST'){result.catalog=[];const body=JSON.parse(request.payload);result.requests=page.next_page_url?[{url:page.next_page_url,method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},payload:JSON.stringify({...body,pageNow:page.current_page+1}),uniqueKey:`${source.id}:${body.finalidade}:${page.current_page+1}`}]:[];}
 return result;
}
export function extract($,url){
 const meta=plain($('title').text());
 const title=plain($('h1.detimov').text()) || plain($('meta[property="og:title"]').attr('content')) || meta.split('|')[0].trim();if(!title||!$('.title-imovel').length)return null;
 const text=plain($('body').text());
 const head=$('.title-imovel').first();const headerText=plain(head.text());
 const locationText=plain(head.find('p.mt0').first().text());
 const city=locationText.match(/,\s*(.+?)\s*-\s*[A-Z]{2}\b/)?.[1]?.trim() || meta.match(/\bem\s+([^|,]+)\s*\|/i)?.[1]?.trim();
 const property=$('#FavoritarAnchor');const scope=property.length?property:$('main');
 const field=label=>plain(scope.find('p').filter((i,e)=>$(e).find('b').first().text().trim()===label).first().text()).replace(new RegExp('^'+label+'\\s*›?\\s*'),'');
 const priceText=meta.match(/R\$\s*[\d.,]+/)?.[0]||(/a consultar|sob consulta/i.test(meta)?'Sob consulta':null);const deal=field('Finalidade');
 const cover=$('meta[property="og:image"]').attr('content');
 const raw={sourceUrl:url,canonicalUrl:$('meta[property="og:url"]').attr('content')||url,title,externalId:field('Cód. do Imóvel')||url.split('/').pop(),description:field('Descrição'),propertyType:field('Tipo'),city,state:headerText.match(/\s-\s([A-Z]{2})\b/)?.[1]||null,
 district:plain(head.find('p.mt0').text()).split(',')[0]||null,deals:/venda/i.test(deal)?['Venda']:/alug|loca/i.test(deal)?['Aluguel']:[],salePrice:/venda/i.test(deal)?priceText:null,rentPrice:/alug|loca/i.test(deal)?priceText:null,
 totalArea:field('Área Total')||null,landArea:field('Área Terreno')||null,privateArea:field('Área Privativa')||null,
 bedrooms:field('Dormitórios')||null,bathrooms:field('Banheiros')||null,parkingSpaces:field('Garagem')||null,photos:cover?[cover]:[],photoEvidence:'property-cover'};
 return labeledFacts(raw,scope.find('p').filter((i,e)=>$(e).find('b').length).map((i,e)=>{const label=$(e).find('b').first().text().trim();return [[label,field(label)]];}).get().filter(([label])=>label!=='Descrição'));
}
