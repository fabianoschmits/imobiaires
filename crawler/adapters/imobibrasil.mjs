import { structured } from './generic.mjs';
import { plain } from '../utils/text.mjs';
export function extract($,url){
 const raw=structured($,url);if(!raw)return null;
 raw.propertyType=$('h1').first().text().split(' para ')[0]||raw.title;
 const info=plain($('.info').text()||$('body').text());
 raw.district=raw.title.match(/bairro\s+([^,]+)/i)?.[1]?.trim()||raw.district;
 const text=plain($('#desc_descricao').html());raw.description=text.replace(/^Descrição do Imóvel\s*/, '');
 raw.totalArea=text.match(/Área Total de\s*([\d.,]+)\s*m/i)?.[1]||raw.totalArea;
 raw.builtArea=text.match(/Área Constru[íi]da[^\d]*([\d.,]+)\s*m/i)?.[1];
 raw.bedrooms=text.match(/(\d+)\s*dormit[óo]rio/i)?.[1];raw.bathrooms=text.match(/(\d+)\s*banheiro/i)?.[1];raw.parkingSpaces=text.match(/(\d+)\s*vaga/i)?.[1];
 raw.externalId=new URL(url).pathname.match(/\/imovel\/(\d+)/)?.[1];
 raw.photos=$('a[href],img').map((i,e)=>$(e).attr('href')||$(e).attr('data-src')||$(e).attr('src')).get().filter(x=>/\/imagens\/imoveis\//i.test(x));
 return raw;
}
