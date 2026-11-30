import { structured } from './generic.mjs';
import { plain } from '../utils/text.mjs';
import { labeledFacts } from '../utils/property-facts.mjs';
export function extract($,url){
 const raw=structured($,url);if(!raw)return null;
 raw.propertyType=$('h1').first().text().split(' para ')[0]||raw.title;
 raw.district=raw.title.match(/bairro\s+([^,]+)/i)?.[1]?.trim()||raw.district;
 const text=plain($('#desc_descricao').html());raw.description=text.replace(/^Descrição do Imóvel\s*/, '');
 raw.totalArea=text.match(/Área Total de\s*([\d.,]+)\s*m/i)?.[1]||raw.totalArea;
 raw.builtArea=text.match(/Área Constru[íi]da[^\d]*([\d.,]+)\s*m/i)?.[1];
 raw.bedrooms=text.match(/(\d+)\s*dormit[óo]rio/i)?.[1]??raw.bedrooms;raw.bathrooms=text.match(/(\d+)\s*banheiro/i)?.[1]??raw.bathrooms;raw.parkingSpaces=text.match(/(\d+)\s*vaga/i)?.[1]??raw.parkingSpaces;
 labeledFacts(raw,$('#desc_tags > p').map((i,e)=>{const value=plain($(e).find('b').first().html());const label=$(e).clone().children().remove().end().text();return [[label,value]];}).get());
 raw.externalId=new URL(url).pathname.match(/\/imovel\/(\d+)/)?.[1];
 if(raw.deals.length===1&&/R\$\s*Consulte|sob consulta/i.test($('.info > .info__row').text()))raw.priceOnRequest={[raw.deals[0]]:true};
 // Only the property's gallery. Related cards also use /imagens/imoveis/ URLs.
 const gallery=$('#galeria-inicial,#main-slider,#thumbnail-slider');
 const own=gallery.find('a[href],img').map((i,e)=>$(e).attr('data-src')||$(e).attr('src')||$(e).attr('href')).get().filter(x=>/\/imagens\/imoveis\//i.test(x));
 raw.photos=own.length?own:raw.photos;raw.photoEvidence=own.length?'property-gallery':'property-schema';
 return raw;
}
