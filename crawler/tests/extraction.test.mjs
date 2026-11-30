import test from 'node:test';
import assert from 'node:assert/strict';
import {load} from 'cheerio';
import {extract as urbaniza} from '../adapters/imobibrasil.mjs';
import {extract as generic} from '../adapters/generic.mjs';
import {extract as weber} from '../adapters/sisduplex.mjs';
import {normalizeListing} from '../services/normalizer.mjs';
import {geocode,classifyGeoResult} from '../services/geocoding.mjs';
import {propertyAddress} from '../utils/address.mjs';

const source={id:'test',agency_id:'agency',website_url:'https://example.com'};
test('área sem rótulo não confunde terreno ou dependência com construção',()=>{
 for(const description of ['Sala de estar com área de 30 m².','Piscina com área de 20 m².']){
  const p=normalizeListing({sourceUrl:'https://example.com/imovel/1',title:'Casa',description},source);assert.equal(p.builtArea,null);assert.equal(p.totalArea,null);
 }
 const land=normalizeListing({sourceUrl:'https://example.com/imovel/1',title:'Casa',description:'Casa em terreno com área de 400 m².'},source);
 assert.equal(land.landArea,400);assert.equal(land.builtArea,null);
 const generic=normalizeListing({sourceUrl:'https://example.com/imovel/1',title:'Casa',description:'Área de 50 m².'},source);
 assert.equal(generic.totalArea,50);assert.equal(generic.builtArea,null);
});
const schema=(title='Casa',entity={})=>`<script type="application/ld+json">${JSON.stringify({'@type':'RealEstateListing',name:title,description:'Resumo curto',mainEntity:{'@type':'House',address:{addressLocality:'Venâncio Aires',addressRegion:'RS'},...entity},offers:{price:300000}})}</script>`;
test('Urbaniza: ficha útil/total e galeria própria, sem imagens de outros imóveis',()=>{
 const $=load(schema('Casa para Venda, área total 665 m², área útil 189 m²')+`<h1>Casa para Venda</h1><div id="desc_tags"><p>Bairro:<b><style>.bad{color:red}</style>Centro</b></p><p>Área Total:<b>665 m²</b></p><p>Área Útil:<b>189 m²</b></p></div><div id="desc_descricao">Terreno de 665 m².</div><div id="main-slider"><img src="https://example.com/imagens/imoveis/own.jpg"></div><div id="id_outrosimoveis"><img src="https://example.com/imagens/imoveis/foreign.jpg"></div>`);
 const p=normalizeListing(urbaniza($,'https://example.com/imovel/123/casa'),source);
 assert.equal(p.privateArea,189);assert.equal(p.totalArea,665);assert.equal(p.landArea,665);assert.equal(p.propertyType,'Casa');
 assert.deepEqual(p.photos,['https://example.com/imagens/imoveis/own.jpg']);
 assert.equal(p.district,'Centro');assert.doesNotMatch(p.sourceFacts['Bairro:'],/color:red/);
});
test('formatos explícitos adicionais não confundem área de cômodo ou unidades diferentes',()=>{
 const base={sourceUrl:'https://example.com/imovel/1',title:'Área Rural',propertyType:'Rural'};
 assert.equal(normalizeListing({...base,description:'Área de 20,6 hectares.'},source).landArea,206000);
 assert.equal(normalizeListing({...base,title:'Casa',propertyType:'Casa',description:'Com uma área construída de impressionantes 1080 m².'},source).builtArea,1080);
 assert.equal(normalizeListing({...base,title:'Apartamento',propertyType:'Apartamento',description:'APARTAMENTO SEMI-MOBILIADO. Móveis planejados. Com 76 m², dois dormitórios.'},source).privateArea,76);
 assert.equal(normalizeListing({...base,title:'Terreno',propertyType:'Terreno',description:'Terreno pronto para construir. Medidas: 11 x 33 metros (363 m²).'},source).landArea,363);
 assert.equal(normalizeListing({...base,title:'Apartamento',propertyType:'Apartamento',description:'Unidades com 36 m² e 46 m².'},source).displayArea,null);
});
test('Tecimob: ficha rotulada e descrição completa prevalecem sobre resumo/floorSize genéricos',()=>{
 const $=load(schema('Casa',{floorSize:{value:665}})+`<div class="Side"><div class="Line"><span class="Line_title">Área Construída</span><span class="Line_value">189m²</span></div><div class="Line"><span class="Line_title">Terreno Área Total</span><span class="Line_value">665m²</span></div></div><div class="Body"><section><h2>Descrição do imóvel</h2><div><p>Casa ampla com jardim.</p><p>Descrição completa sem truncamento.</p></div></section></div>`);
 const p=normalizeListing(generic($,'https://example.com/imovel/casa/1'),source);
 assert.equal(p.builtArea,189);assert.equal(p.landArea,665);assert.match(p.description,/sem truncamento/);
});
test('Normalização distingue área do imóvel de quiosque, terreno e preço por m²',()=>{
 const base={sourceUrl:'https://example.com/imovel/1',city:'Venâncio Aires',state:'RS',salePrice:100000,propertyType:'Casa'};
 const p=normalizeListing({...base,title:'Casa em terreno de 665 m²',description:'Casa com 85m² de área construída. Terreno de 665 m². Quiosque de 22 m².'},source);
 assert.equal(p.propertyType,'Casa');assert.equal(p.builtArea,85);assert.equal(p.landArea,665);
 assert.equal(normalizeListing({...base,title:'Casa',description:'Valor por m²: R$ 5.000,00. Quiosque de 22 m².'},source).builtArea,null);
 assert.equal(normalizeListing({...base,title:'Casa',description:'Sala de estar com 30 m².'},source).builtArea,null);
 assert.equal(normalizeListing({...base,title:'Casa',description:'Sala de estar com área de 30 m².'},source).builtArea,null);
 assert.equal(normalizeListing({...base,propertyType:'Rural',title:'Chácara',description:'Chácara com aproximadamente 9.000m².'},source).landArea,9000);
});
test('Weber usa dados do imóvel e texto após Benefícios, nunca área de relacionados',()=>{
 const $=load(`<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Casa</h1><div class="col-xs-12 col-md-8"><h4><span itemprop="description">Benefícios</span></h4>Casa com 85m² de área construída.</div><div><ul><li><b>Código:</b>12</li><li><b>Tipo:</b>Casa</li><li><b>Bairro:</b>Centro</li><li><b>Cidade:</b>Venâncio Aires / RS</li></ul></div><div class="es-carousel"><img data-large="/arquivos/imoveis/8/12/own.jpg"></div></div><div class="related">Área Total: 999m²<img data-large="/arquivos/imoveis/8/13/foreign.jpg"></div>`);
 const p=normalizeListing(weber($,'https://example.com/imovel/venda/residencial/centro/12/'),source);
 assert.match(p.description,/85m²/);assert.equal(p.builtArea,85);assert.equal(p.totalArea,null);assert.deepEqual(p.photos,['/arquivos/imoveis/8/12/own.jpg']);
});
test('quantidades do título não se perdem quando a descrição resumida omite os cômodos',()=>{
 const p=normalizeListing({sourceUrl:'https://example.com/imovel/1',title:'Casa, 2 dormitórios, sendo 1 suíte, 2 banheiros, 1 vaga de garagem',description:'Área Privativa de 91 m².'},source);
 assert.equal(p.bedrooms,2);assert.equal(p.suites,1);assert.equal(p.bathrooms,2);assert.equal(p.parkingSpaces,1);
});
test('geocodificação por endereço exige número correspondente, rejeita centróides e normaliza rua',()=>{
 const q={street:'R. Osvaldo Aranha',streetNumber:'1209',district:'Centro',city:'Venâncio Aires',state:'RS'};
 const result={street:'Rua Osvaldo Aranha',housenumber:'1209',city:'Venâncio Aires',state_code:'RS',result_type:'building',rank:{confidence:1,confidence_building_level:1}};
 assert.equal(classifyGeoResult(q,result),'exact');
 assert.equal(classifyGeoResult(q,{...result,housenumber:'1210'}),null);
 assert.equal(classifyGeoResult(q,{...result,result_type:'street'}),'street');
 assert.equal(classifyGeoResult({...q,streetNumber:null},result),null);
 assert.equal(classifyGeoResult({...q,streetNumber:'01209'},result),'exact');
 assert.equal(classifyGeoResult(q,{...result,rank:{confidence:0.4},datasource:{raw:{'addr:interpolation':'all'}}}),null);
});
test('geocodificação descarta cache inválido e prefere número exato ao centro da rua',async()=>{
 const previousKey=process.env.GEOCODING_API_KEY,previousProvider=process.env.GEOCODING_PROVIDER,previousFetch=globalThis.fetch;
 process.env.GEOCODING_API_KEY='local-test-only';process.env.GEOCODING_PROVIDER='geoapify';
 const query={cityConfirmed:true,city:'Venâncio Aires',state:'RS',street:'Rua Osvaldo Aranha',streetNumber:'1209'};
 const exact={city:'Venâncio Aires',state_code:'RS',street:query.street,housenumber:'1209',result_type:'building',rank:{confidence:1,confidence_building_level:1},lat:-29.606,lon:-52.192};let calls=0;
 globalThis.fetch=async url=>{calls++;const u=new URL(url);assert.equal(u.searchParams.get('housenumber'),'1209');assert.equal(u.searchParams.has('text'),false);return {ok:true,json:async()=>({results:[{...exact,result_type:'street',housenumber:null},exact]})};};
 try{
  for(const cached of [{precision:'unknown',latitude:-29.606,longitude:-52.192,status:'found'},{precision:'exact',latitude:0,longitude:0,status:'found'}]){
   const builder={select(){return this;},eq(){return this;},gt(){return this;},maybeSingle:async()=>({data:cached})};
   const p=await geocode(query,{from:()=>builder},{remaining:1},{dryRun:true});assert.equal(p.latitude,exact.lat);assert.equal(p.locationPrecision,'exact');
  }
  assert.equal(calls,2);
  globalThis.fetch=async()=>{calls++;return {ok:true,json:async()=>({results:[{...exact,result_type:'street',housenumber:null}]})};};
  const regionalBudget={remaining:1};const street=await geocode({...query,streetNumber:null},null,regionalBudget,{dryRun:true});assert.equal(street.locationPrecision,'street');
  await geocode({...query,streetNumber:null,district:'Outro bairro'},null,regionalBudget,{dryRun:true});assert.equal(calls,3);
 }finally{globalThis.fetch=previousFetch;if(previousKey===undefined)delete process.env.GEOCODING_API_KEY;else process.env.GEOCODING_API_KEY=previousKey;if(previousProvider===undefined)delete process.env.GEOCODING_PROVIDER;else process.env.GEOCODING_PROVIDER=previousProvider;}
});
test('endereço separa número de rua numerada e bairro sem copiar endereço da agência',()=>{
 assert.deepEqual(propertyAddress('R. Sete de Setembro, 1209A - Centro'),{street:'Rua Sete de Setembro',streetNumber:'1209A'});
 assert.deepEqual(propertyAddress('Rua 7 de Setembro, 1209, Centro'),{street:'Rua 7 de Setembro',streetNumber:'1209'});
 assert.deepEqual(propertyAddress('Rua 7','154'),{street:'Rua 7',streetNumber:'154'});
 assert.deepEqual(propertyAddress('Rua 7, 154','154'),{street:'Rua 7',streetNumber:'154'});
 assert.deepEqual(propertyAddress('Rodovia RSC 453, 2500'),{street:'Rodovia RSC 453',streetNumber:'2500'});
 assert.deepEqual(propertyAddress('Rodovia RSC 453'),{street:'Rodovia RSC 453',streetNumber:null});
 assert.deepEqual(propertyAddress('Rua Central, 154, apartamento 201'),{street:'Rua Central',streetNumber:'154'});
 assert.deepEqual(propertyAddress('R Central Nº 00154, apartamento 201'),{street:'Rua Central',streetNumber:'00154'});
 assert.deepEqual(propertyAddress('Rua Central S/N'),{street:'Rua Central',streetNumber:null});
 assert.deepEqual(propertyAddress('Centro'),{street:null,streetNumber:null});
 const $=load(`<script type="application/ld+json">{"@type":"RealEstateAgent","address":{"streetAddress":"Rua da Agência, 921","addressLocality":"Venâncio Aires","addressRegion":"RS"}}</script>`+schema('Casa',{address:{streetAddress:'Centro',addressLocality:'Venâncio Aires',addressRegion:'RS'}}));
 const p=normalizeListing(generic($,'https://example.com/imovel/1'),source);assert.equal(p.street,null);assert.equal(p.streetNumber,null);assert.equal(p.district,'Centro');
});
test('geocodificação preserva procedência de coordenadas válidas já obtidas',async()=>{
 const p={latitude:-29.606,longitude:-52.192,coordinateEvidence:'property',locationPrecision:'exact',locationProvider:'geoapify'};
 assert.equal((await geocode(p,null,{remaining:0})).locationProvider,'geoapify');
});
test('ponto padrão repetido e rejeitado pela fonte não vira coordenada exata',()=>{
 const p=normalizeListing({sourceUrl:'https://example.com/imovel/1',title:'Casa',latitude:-29.6245229,longitude:-52.1938854,coordinateEvidence:'property',locationPrecision:'exact'}, {...source,configuration:{rejectedCoordinates:[{lat:-29.6245229,lng:-52.1938854}]}});
 assert.equal(p.latitude,null);assert.equal(p.longitude,null);assert.equal(p.locationPrecision,'unknown');assert.equal(p.rejectedLocation.reason,'source-default-point');
});

test('características usam ficha e lista confirmada, preservando zero e contexto de valores',()=>{
 const p=normalizeListing({sourceUrl:'https://example.com/imovel/extras',title:'Casa',city:'Venâncio Aires',state:'RS',deals:['Venda'],salePrice:'Sob consulta',sourceFacts:{'Área útil':'91 m²','IPTU':'R$ 500 anual','Condomínio':'R$ 0 mensal','Lavabos':'1','Financiamento':'Não','Piscina':'Sim'},features:['Possibilidade de churrasqueira','Jardim','Escritura'],description:'Consulte as condições.'},source);
 assert.equal(p.characteristics.usefulArea,91);assert.equal(p.characteristics.propertyTax,500);assert.equal(p.characteristics.propertyTaxPeriod,'annual');assert.equal(p.characteristics.condominiumFee,0);assert.equal(p.characteristics.acceptsFinancing,false);assert.equal(p.characteristics.pool,true);assert.equal(p.characteristics.garden,true);assert.equal(p.characteristics.barbecue,undefined);assert.equal(p.priceOnRequest.Venda,true);const again=normalizeListing({...p,sourceFacts:{}},source);assert.equal(again.characteristics.propertyTaxPeriod,'annual');assert.equal(again.characteristics.condominiumFeePeriod,'monthly');
 const other=normalizeListing({sourceUrl:'https://example.com/imovel/foreign',title:'Sítio de 72 hectares em Rio Pardo',city:'Venâncio Aires',state:'RS',deals:['Venda'],description:'Consulte as condições de financiamento.'},source);assert.equal(other.cityConfirmed,false);assert.equal(other.municipalityConflict,true);assert.equal(other.priceOnRequest.Venda,false);
});
test('rua sem correspondência usa bairro confirmado e reutiliza cache regional sem perder endereço',async()=>{
 const oldKey=process.env.GEOCODING_API_KEY,oldFetch=globalThis.fetch;process.env.GEOCODING_API_KEY='test';let calls=0;
 globalThis.fetch=async url=>{calls++;return {ok:true,json:async()=>({results:new URL(url).searchParams.get('text')?.startsWith('Gressler,')?[{city:'Venâncio Aires',state_code:'RS',suburb:'Gressler',result_type:'suburb',rank:{confidence:1},lat:-29.6180198,lon:-52.2051063}]:[]})};};
 try{const p={cityConfirmed:true,city:'Venâncio Aires',state:'RS',street:'Rua inexistente',streetNumber:'123',district:'Gressler'},budget={remaining:3};const first=await geocode(p,null,budget,{dryRun:true});assert.equal(first.locationPrecision,'district');assert.equal(first.street,p.street);assert.equal(first.streetNumber,'123');assert.equal(calls,3);const again=await geocode({...p,street:'Outra rua sem resultado'},null,budget,{dryRun:true});assert.equal(again.locationPrecision,'district');assert.equal(calls,3);const cached=await geocode(p,null,budget,{dryRun:true});assert.equal(cached.locationPrecision,'district');assert.equal(calls,3);}finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.GEOCODING_API_KEY;else process.env.GEOCODING_API_KEY=oldKey;}
});
