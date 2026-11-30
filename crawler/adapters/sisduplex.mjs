import { plain } from '../utils/text.mjs';
import { labeledFacts } from '../utils/property-facts.mjs';
export function extract($,url){
 const product=$('[itemtype="https://schema.org/Product"],[itemtype="http://schema.org/Product"]').first();
 if(!product.length)return null;
 const text=plain(product.text());const field=label=>product.find('li').filter((i,e)=>$(e).find('b').first().text().replace(/:/g,'').trim()===label).first().clone().children('b').remove().end().text().trim()||null;
 const title=plain($('[itemprop="name"]').first().text());if(!title||!url.includes('/imovel/'))return null;
 const descriptionHeading=product.find('h4').filter((i,e)=>$(e).find('[itemprop="description"]').length).first();
 const descriptionParts=[];if(descriptionHeading.length){let sibling=descriptionHeading[0].next;while(sibling&&!(sibling.type==='tag'&&/^h[1-6]$/.test(sibling.tagName))){descriptionParts.push(sibling.type==='text'?sibling.data:$.html(sibling));sibling=sibling.next;}}
 const raw={sourceUrl:url,title,externalId:field('Código'),propertyType:field('Tipo'),description:plain(descriptionParts.join(' ')),district:field('Bairro'),city:field('Cidade')?.split('/')[0]?.trim(),state:field('Cidade')?.split('/')[1]?.trim(),
 bedrooms:field('Dormitórios'),bathrooms:field('Banheiros'),suites:field('Suítes'),parkingSpaces:field('Garagens'),deals:[url.includes('/venda/')?'Venda':'Aluguel'],
 photos:product.find('.es-carousel img[data-large]').map((i,e)=>$(e).attr('data-large')).get(),photoEvidence:'property-gallery'};
 raw[raw.deals[0]==='Venda'?'salePrice':'rentPrice']=plain($('[itemprop="price"]').first().text());
 raw.status=/Situação:\s*Vendido/i.test(text)?'sold':/Situação:\s*Alugado/i.test(text)?'rented':'active';
 return labeledFacts(raw,product.find('li').filter((i,e)=>$(e).find('b').length).map((i,e)=>{const label=$(e).find('b').first().text().replace(/:/g,'').trim();return [[label,field(label)]];}).get());
}
