import { plain } from '../utils/text.mjs';
export function extract($,url){
 const text=plain($('body').text());const field=label=>text.match(new RegExp(label+':\\s*([^:]+?)(?=Dormitórios:|Suítes:|Banheiros:|Garagens:|Código:|Tipo:|Finalidade:|Situação:|Endereço|Cidade:|Compartilhar|$)','i'))?.[1]?.trim();
 const title=plain($('[itemprop="name"]').first().text());if(!title||!url.includes('/imovel/'))return null;
 const raw={sourceUrl:url,title,externalId:field('Código'),propertyType:field('Tipo'),description:plain($('[itemprop="description"]').text()),district:field('Bairro'),city:field('Cidade')?.split('/')[0]?.trim(),state:field('Cidade')?.split('/')[1]?.trim(),
 bedrooms:field('Dormitórios'),bathrooms:field('Banheiros'),suites:field('Suítes'),parkingSpaces:field('Garagens'),deals:[url.includes('/venda/')?'Venda':'Aluguel'],
 photos:$('img[data-large]').map((i,e)=>$(e).attr('data-large')).get()};
 raw[raw.deals[0]==='Venda'?'salePrice':'rentPrice']=plain($('[itemprop="price"]').first().text());
 raw.totalArea=text.match(/Área (?:Total|total)[:\s]+([\d.,]+)\s*m/)?.[1];
 raw.status=/Situação:\s*Vendido/i.test(text)?'sold':/Situação:\s*Alugado/i.test(text)?'rented':'active';
 return raw;
}
