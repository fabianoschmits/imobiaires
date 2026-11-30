import {fold,plain} from './text.mjs';
import { propertyAddress } from './address.mjs';

const measure='([\\d][\\d.,]*)\\s*(m²|m2\\b|m\\^2|metros? quadrados?|hectares?|hectres?|ha\\b)';
export function areaField(label){
 const s=fold(label).replace(/[:?]/g,'').trim();
 if(/valor|preco|por m/.test(s))return null;
 if(/terreno|terra\b/.test(s)&&/area|total/.test(s))return 'landArea';
 if(/area.*(?:privativa|util)/.test(s))return 'privateArea';
 if(/area.*(?:construida|edificada)|construcao/.test(s))return 'builtArea';
 if(/area.*total/.test(s))return 'totalArea';
 return null;
}
export function labeledFacts(raw,entries){
 const measured=entries.filter(([label,value])=>areaField(label)&&/\d/.test(value));
 // A generic schema floorSize can be the land area. A labeled ficha is authoritative.
 if(measured.length&&raw.schemaFloorSize){raw.builtArea=null;delete raw.schemaFloorSize;}
 raw.sourceFacts={...raw.sourceFacts};
 for(const [label,value]of entries){
  const key=plain(label),v=plain(value);if(!key||!v)continue;raw.sourceFacts[key]=v;
  const field=areaField(key);if(field&&/\d/.test(v)){raw[field]=v;raw.areaEvidence={...raw.areaEvidence,[field]:{label:key,value:v,source:'property-ficha'}};}
  const f=fold(key).replace(/[:?]\s*$/,'').trim();
  if(/^(?:bairro|localidade)$/.test(f))raw.district=v.replace(/\s*›\s*$/,'');
  if(/^(?:dormitorios|quartos)$/.test(f))raw.bedrooms=v.match(/\d+/)?.[0];
  if(/^banheiros?$/.test(f))raw.bathrooms=v.match(/\d+/)?.[0];
  if(/^(?:suites)$/.test(f))raw.suites=v.match(/\d+/)?.[0];
  if(/^(?:garagens?|vagas(?: de garagem)?)$/.test(f))raw.parkingSpaces=v.match(/\d+/)?.[0];
  if(/^(?:terreno )?frente$/.test(f))raw.front=v;
  if(/^(?:terreno )?profundidade$/.test(f))raw.depth=v;
  if(/^(?:endereco|logradouro|rua)$/.test(f)){raw.originalAddress=v;raw.fullAddress=f==='rua'&&!/^rua\b/i.test(v)?'Rua '+v:v;raw.addressEvidence='property-ficha';}
  if(/^(?:numero|numero do imovel|n[º°])$/.test(f))raw.streetNumber=v;
 }
 if(raw.fullAddress){const parsed=propertyAddress(raw.fullAddress,raw.streetNumber);if(parsed.street)Object.assign(raw,parsed);else if(raw.addressEvidence==='property-ficha'&&fold(raw.fullAddress)!==fold(raw.district))raw.street=raw.fullAddress;}
 return raw;
}
export function inferAreas(title,description,type){
 const result={},evidence={};
 // Title/ficha labels precede narrative fallbacks, which can contradict structured values.
 for(const text of [title,description]){
  const s=fold(text);
  for(const [field,label]of [['landArea','(?:area (?:total )?(?:do |de )?terreno|terreno(?: area total)?)'],['privateArea','area (?:privativa|util)'],['builtArea','(?:area (?:construida(?: total)?|edificada)|construcao)'],['totalArea','area total']]){
   const prefix=new RegExp(label+'\\s*(?:de|com|:|=)?\\s*(?:(?:aproximadamente|impressionantes|cerca de)\\s+)?'+measure,'gi');
   const reverse=new RegExp(measure+'\\s*(?:de |de area |de uma area )'+(field==='landArea'?'terreno':label.replace(/^area /,'')),'gi');
   const m=prefix.exec(s),r=m?null:reverse.exec(s),value=m?m[1]+' '+m[2]:r?r[1]+' '+r[2]:null;
   if(value&&!result[field]){result[field]=value;evidence[field]={source:'property-text',text:(m||r)[0]};}
  }
  for(const [field,context]of [['landArea','(?:chacara|sitio|terreno|lote)'],['builtArea','(?:casa|apartamento|imovel|alvenaria)']]){
   const m=new RegExp(context+'(?: de esquina)?\\s+(?:(?:com|medindo)\\s+)?(?:aproximadamente\\s+)?(?:de\\s+)?'+measure,'i').exec(s);
   if(m&&!result[field]){result[field]=m[1]+' '+m[2];evidence[field]={source:'property-text',text:m[0]};}
  }
  // Unqualified area does not establish usable/built area. Respect the nearest
  // named subject when it is a plot or a house inside a rural property.
  const bareArea=new RegExp('\\barea\\s*(?:de|com|:)?\\s*'+measure,'i').exec(s);
  const before=bareArea?s.slice(Math.max(0,bareArea.index-70),bareArea.index):'';
  const subjects=[...before.matchAll(/\b(terreno|lote|chacara|sitio|casa|apartamento)\b/g)];
  const subject=subjects.at(-1)?.[1];
  const primary=/terreno|lote|chacara|sitio/.test(subject||'')?'landArea':/casa|apartamento/.test(subject||'')?'builtArea':['Terreno','Rural'].includes(type)?'landArea':'totalArea';
  if(!result[primary]){
   const area=bareArea;
   if(area&&!/sala|quarto|cozinha|quiosque|piscina|garagem|sacada|varanda|galpao|anexo/.test(s.slice(Math.max(0,area.index-70),area.index))){result[primary]=area[1]+' '+area[2];evidence[primary]={source:'property-text',text:area[0]};}
  }
  if(['Terreno','Rural'].includes(type)&&!result.landArea){
   const total=new RegExp('(?:totalizando|sao)\\s*'+measure,'i').exec(s);
   const hectares=[...s.matchAll(/([\d][\d.,]*)\s*(hectares?|hectres?|ha\b)/gi)];
   const sameHectares=hectares.length&&new Set(hectares.map(m=>m[1])).size===1;
   const m=total||(sameHectares?hectares[0]:null);
   if(m){result.landArea=m[1]+' '+m[2];evidence.landArea={source:'property-text',text:m[0]};}
   else{const measures=[...s.matchAll(new RegExp(measure,'gi'))];if(measures.length===1){const m=measures[0],prefix=s.slice(Math.max(0,m.index-100),m.index);if(/medidas|tamanho|dimensoes/.test(prefix)&&!/quiosque|piscina|sala|garagem|galpao|sacada/.test(prefix)){result.landArea=m[1]+' '+m[2];evidence.landArea={source:'property-text',text:prefix+m[0]};}}}
  }
  if(type==='Apartamento'&&!result.privateArea){
   const m=new RegExp('(?:[.!?;]\\s*com|distribuid[oa]s? em)\\s*'+measure,'i').exec(s);
   if(m&&!/sala|quarto|cozinha|garagem|sacada/.test(s.slice(Math.max(0,m.index-70),m.index))){result.privateArea=m[1]+' '+m[2];evidence.privateArea={source:'property-text',text:m[0]};}
  }
 }
 return {values:result,evidence};
}

// Only labeled property facts and explicitly enumerated amenities establish traits.
export function propertyCharacteristics(raw){
 const values={},evidence={};
 const set=(key,value,label)=>{if(value==null||value==='')return;values[key]=value;evidence[key]={source:'property-ficha',label};};
 const labels={bedrooms:/^(dormitorios|quartos)$/,bathrooms:/^banheiros?$/,suites:/^suites?$/,parkingSpaces:/^(garagens?|vagas(?: de garagem| estac\.)?|box garagem)$/,halfBathrooms:/^lavabos?$/,livingRooms:/^(salas|salas de estar)$/,front:/^(?:terreno )?frente$/,back:/^(fundos|largura dos fundos|terreno fundo|area fundos)$/,depth:/^(?:terreno )?profundidade$/,leftDepth:/^(lateral esquerda|terreno esquerda)$/,rightDepth:/^(lateral direita|terreno direita)$/,topography:/^topografia$/,condominiumFee:/^(valor do )?condominio$/,propertyTax:/^(valor do )?iptu(?: anual| mensal)?$/,floor:/^(andar|pavimento)$/,sunOrientation:/^(orientacao|posicao) solar$/,paymentTerms:/^condicoes de pagamento$/};
 const bools={kitchen:'cozinha',laundry:'area de servico|lavanderia',balcony:'sacada|varanda',barbecue:'churrasqueira',office:'escritorio',storage:'deposito',furnished:'mobiliado|mobiliada|mobilia|possui mobilia',pool:'piscina',garden:'jardim',yard:'patio',gazebo:'quiosque',solarEnergy:'energia solar|painel solar|paineis solares',electronicGate:'portao eletronico',fenced:'cercado|cercamento',elevator:'elevador',concierge:'portaria',partyRoom:'salao de festas',gym:'academia',playground:'playground',acceptsFinancing:'aceita financiamento|financiamento',acceptsExchange:'aceita permuta|permuta',deed:'escritura|escriturado',registered:'averbado|averbada|averbacao'};
 for(const [label,value]of Object.entries(raw.sourceFacts||{})){
  const f=fold(label).replace(/[:?]/g,'').replace(/^qtd\.\s*/,'').trim(),v=plain(value),n=fold(v);
  if(f==='iptu isento'&&n==='sim'&&values.propertyTax===undefined)set('propertyTax',0,label);
  let areaKey=areaField(f);if(/area.*util/.test(f))areaKey='usefulArea';if(areaKey)set(areaKey,v,label);
  for(const [key,re]of Object.entries(labels))if(re.test(f)){set(key,v,label);if(key==='propertyTax'&&/anual|mensal/.test(f))set('propertyTaxPeriod',/anual/.test(f)?'annual':'monthly',label);}
  for(const [key,words]of Object.entries(bools))if(new RegExp('^(?:'+words+')$').test(f)&&!/possibil|projeto|a consultar/.test(n)){
   if(/^(sim|possui|com|disponivel|aceita|true|1)$/.test(n))set(key,true,label);
   else if(/^(nao|sem|false|0)$/.test(n))set(key,false,label);
  }
 }
 const listed=[...(Array.isArray(raw.features)?raw.features:[])];
 for(const [heading,text]of Object.entries(raw.sourceSections||{}))if(/^(caracteristicas|caracteristicas do imovel|comodidades|diferenciais|infraestrutura|condominio)$/.test(fold(heading)))listed.push(...String(text).split(/[\n;,|•]/));
 for(const item of listed){const s=fold(plain(item));if(!s||/possibil|projeto|espaco para|pode|opcional|previsao|futur|necessita/.test(s))continue;
  for(const [key,words]of Object.entries(bools))if(new RegExp('^(?:(?:com|possui) )?(?:'+words+')(?: (?:completa|completo|individual|coletiva|aquecida|24 horas|24h))?$').test(s)&&values[key]===undefined){set(key,true,plain(item));evidence[key].source='property-amenity';}
 }
 return {values,evidence};
}
