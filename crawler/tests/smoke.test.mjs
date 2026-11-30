import test from 'node:test';
import assert from 'node:assert/strict';
import { price, area, normalizeListing } from '../services/normalizer.mjs';
import { normalizeAddress } from '../utils/address.mjs';
import { safeToReconcile } from '../services/synchronization.mjs';
import { classifyGeoResult } from '../services/geocoding.mjs';
test('preços brasileiros, desconhecidos e áreas explícitas',()=>{
 for(const [input,expected] of [['R$ 350.000,00',350000],['350000',350000],['350,000.00',350000],['R$ 1.500,00/mês',1500],['R$ 1,5 milhão',1500000],['Sob consulta',null],['Consulte',null],['0',null]]) assert.equal(price(input),expected);
 assert.equal(area('120,50 m²'),120.5);assert.equal(area('1.000 m²'),1000);assert.equal(area('2 hectares'),20000);
 assert.equal(normalizeAddress('R. Reinaldo, 1209'),'Rua Reinaldo, 1209');
});
test('modalidades distintas e município não inferido da imobiliária',()=>{
 const p=normalizeListing({title:'Casa',sourceUrl:'https://example.com/imovel/1',city:'Venâncio Aires',state:'RS',salePrice:350000,rentPrice:1500},{});
 assert.deepEqual(p.deals,['Venda','Aluguel']);assert.equal(p.cityConfirmed,true);
 assert.equal(normalizeListing({title:'Casa',sourceUrl:'https://example.com/1',salePrice:2},{}).cityConfirmed,false);
});
test('falha, limite e queda anormal preservam ofertas',()=>{
 assert.equal(safeToReconcile({complete:false,count:3,previous:100}),false);
 assert.equal(safeToReconcile({complete:true,count:0,previous:100}),false);
 assert.equal(safeToReconcile({complete:true,count:20,previous:100}),false);
 assert.equal(safeToReconcile({complete:true,count:95,previous:100}),true);
});
test('geocodificação exige município, rua, número e precisão',()=>{
 const query={street:'Rua Reinaldo Schmaedker',streetNumber:'1209'};
 const result={city:'Venâncio Aires',state_code:'RS',street:'Rua Reinaldo Schmaedker',housenumber:'1209',result_type:'building',rank:{match_type:'full_match',confidence:0.99,confidence_building_level:0.99},lat:-29.6,lon:-52.19};
 assert.equal(classifyGeoResult(query,result),'exact');
 assert.equal(classifyGeoResult(query,{...result,rank:{confidence:0.4}}),null);
 assert.equal(classifyGeoResult(query,{...result,datasource:{raw:{'addr:interpolation':'all'}}}),'interpolated');
 assert.equal(classifyGeoResult(query,{...result,housenumber:undefined,result_type:'street'}),'street');
 assert.equal(classifyGeoResult(query,{...result,city:'Lajeado'}),null);
 assert.equal(classifyGeoResult({district:'Centro'}, {...result,street:undefined,suburb:'Centro',result_type:'suburb'}),'district');
});
globalThis.window={};
const { fromSupabaseRow, money, filterProperties, sortAndBoundProperties }=await import('../../site/js/catalog.js');
test('catálogo preserva consulta e coordenadas nulas; separa venda e aluguel',()=>{
 const p=fromSupabaseRow({id:'real-shape',title:'Casa',deal:'Venda',lat:null,lng:null,offers:[{price:null,deal_type:'Venda',status:'published'},{price:1500,deal_type:'Aluguel',status:'published'}]});
 assert.equal(p.lat,null);assert.equal(p.offers[0].price,null);assert.equal(money(null),'Consulte a imobiliária');
 const rows=filterProperties([p],{search:'',mode:'all',fav:new Set(),type:'Todos',filters:{negocio:'Aluguel'}});assert.equal(rows[0].offers[0].price,1500);assert.equal(rows[0].deal,'Aluguel');
 assert.equal(sortAndBoundProperties([p],{map:{getBounds:()=>({contains:()=>false})},withinBounds:true,sort:'low'}).length,1);
 const outline=[[-29.606,-52.192],[-29.607,-52.192],[-29.606,-52.193]];
 assert.deepEqual(fromSupabaseRow({id:'import-point',origin:'imported',points:outline}).points,[]);
 assert.deepEqual(fromSupabaseRow({id:'manual-outline',origin:'manual',points:outline}).points,outline);
});
import { contentHash } from '../services/normalizer.mjs';
test('enriquecimento posterior das fotos altera o hash persistido',()=>{const p={title:'Casa',photos:[]};assert.notEqual(contentHash(p),contentHash({...p,photos:['https://example.com/photo.jpg']}));});

import { duplicateEvidence } from '../services/deduplicator.mjs';
test('duplicidades conservadoras rejeitam unidades e características contraditórias',()=>{
const a={city:'Venâncio Aires',street:'Rua A',streetNumber:'100',propertyType:'Apartamento',complement:'201',totalArea:80,bedrooms:2};
assert.equal(duplicateEvidence(a,{...a,complement:'202'}),null);assert.equal(duplicateEvidence(a,{...a,bedrooms:3}),null);assert.equal(duplicateEvidence(a,{...a,totalArea:120}),null);assert.equal(duplicateEvidence(a,{...a,complement:null}).evidence.apartmentUnitUnknown,true);
});
import { load } from 'cheerio';
import { structured } from '../adapters/generic.mjs';
test('BuyAction de venda e RentAction de aluguel são reconhecidos separadamente',()=>{
 const page=type=>load('<script type="application/ld+json">'+JSON.stringify({'@type':type,object:{'@type':'Place',name:'Apartamento',address:{addressLocality:'Venâncio Aires',addressRegion:'RS'}}})+'</script>');
 assert.deepEqual(structured(page('BuyAction'),'https://example.com/imovel/1').deals,['Venda']);
 assert.deepEqual(structured(page('RentAction'),'https://example.com/imovel/2').deals,['Aluguel']);
});
import { extract as painelExtract } from '../adapters/painelimobiliario.mjs';
test('município vem da localização do anúncio, sem capturar o texto em aluguel',()=>{
 const $=load('<title>Apartamento em aluguel, R$ 1.300,00, Centro em Venâncio Aires | HS Imóveis</title><div class="title-imovel"><h1 class="detimov">Apartamento</h1><p class="mt0">Centro, Venâncio Aires - RS</p></div><div id="FavoritarAnchor"><p><b>Finalidade</b> › Aluguel</p></div>');
 const p=painelExtract($,'https://www.imobiliariahs.com.br/imovel/venancio-aires/apartamentos/HS1680');assert.equal(p.city,'Venâncio Aires');assert.equal(p.state,'RS');assert.deepEqual(p.deals,['Aluguel']);
});
