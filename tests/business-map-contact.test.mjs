import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContactMessage, whatsappUrl } from '../site/js/contact-message.mjs';
import { layoutOffers, markerZoomStyle } from '../site/js/map-layout.mjs';
test('message identifies actual offer and omits unknown facts',()=>{const text=buildContactMessage({id:'property',title:'Casa'}, {id:'offer',source_reference:'REF-7',source_url:'https://agency.test/7',deal_type:'Aluguel'});assert.match(text,/REF-7/);assert.match(text,/https:\/\/agency.test\/7/);assert.doesNotMatch(text,/undefined|null|m²/);assert.equal(new URL(whatsappUrl('51999999999',text)).searchParams.get('text'),text);assert.equal(whatsappUrl('',text),'');});
test('offer anchors and identities stay fixed at every zoom',()=>{
  const p={id:'p',lat:-29,lng:-52,offers:[{id:'b'},{id:'a'}]};
  const first=layoutOffers([p]);
  assert.equal(first.length,2);
  assert.deepEqual(first.map(x=>x.offer.id),['a','b']);
  for(const zoom of [10,14,18,22]) assert.deepEqual(layoutOffers([p],zoom,()=>({x:zoom*100,y:0})),first);
  assert.ok(first.every(x=>x.lat===p.lat&&x.lng===p.lng));
});
test('street references remain regional and do not merge different coordinates',()=>{
  const rows=[{id:'p',lat:1,lng:2,offers:[{id:'a'},{id:'b'}]},
    {id:'q',lat:1,lng:2,location_precision:'street',address:'Rua A',offers:[{id:'c'}]},
    {id:'r',lat:2,lng:3,location_precision:'street',address:'Rua A',offers:[{id:'d'}]}];
  const regions=layoutOffers(rows).filter(x=>x.regional);
  assert.equal(regions.length,2);assert.deepEqual(regions.map(x=>[x.lat,x.lng]),[[1,2],[2,3]]);
});
test('message is human readable without internal IDs and includes visit and platform link',()=>{const text=buildContactMessage({id:'internal-property',title:'Casa central',area:120},{id:'internal-offer',price:300000,deal_type:'Venda'});assert.doesNotMatch(text,/internal-property|internal-offer/);assert.match(text,/Venda/);assert.match(text,/visita/);assert.match(text,/https:\/\/imobiaires.vercel.app/);});
test('coincident offers keep separate identities and original coordinates for temporary visual expansion',()=>{
  const offers=Array.from({length:100},(_,id)=>({id:String(id)}));
  const layout=layoutOffers([{id:'p',lat:1,lng:2,offers}]);
  assert.equal(layout.length,100);assert.equal(new Set(layout.map(x=>x.key)).size,100);
  assert.ok(layout.every(x=>x.lat===1&&x.lng===2));
});
import { filterProperties, getShortLabel } from '../site/js/catalog.js';
test('unfiltered catalog preserves all sale and rent offers for same property',()=>{const offers=[{id:'sale',deal_type:'Venda',price:500000},{id:'rent',deal_type:'Aluguel',price:2000}];const p={id:'p',title:'Casa',district:'Centro',type:'Casa',deal:'Venda',offers:[offers[0]],allOffers:offers};const result=filterProperties([p],{search:'',mode:'all',fav:new Set(),type:'Todos',filters:{}});assert.equal(result.length,1);assert.deepEqual(result[0].offers.map(o=>o.id),['sale','rent']);assert.equal(getShortLabel({type:'Casa',deal:'Venda'}),'Casa');});

test('price and agency filter retain only eligible offers without duplicating property',()=>{const offers=[{id:'sale',agency_id:'a',deal_type:'Venda',price:500000},{id:'rent',agency_id:'b',deal_type:'Aluguel',price:2000}];const p={id:'p',title:'Casa',district:'Centro',type:'Casa',deal:'Venda',offers,allOffers:offers};const result=filterProperties([p],{search:'',mode:'all',fav:new Set(),type:'Todos',filters:{maxPrice:3000,agencyId:'b'}});assert.equal(result.length,1);assert.deepEqual(result[0].offers.map(o=>o.id),['rent']);assert.equal(result[0].deal,'Aluguel');});

test('regional anchors never move and are independent of offer order',()=>{
  const rows=[{id:'p',lat:1,lng:2,offers:[{id:'a'}]},
    {id:'r',lat:1,lng:2,district:'Centro',location_precision:'district',offers:[{id:'c'}]},
    {id:'s',lat:1,lng:2,district:'Centro',location_precision:'district',offers:[{id:'d'}]}];
  const region=layoutOffers(rows).find(x=>x.regional);
  assert.equal(region.lat,1);assert.equal(region.lng,2);assert.equal(region.rows.length,2);
  assert.deepEqual(layoutOffers([...rows].reverse()),layoutOffers(rows));
});

test('zoom changes marker presentation without clustering or coordinate layout',()=>{
  assert.deepEqual(markerZoomStyle(10),{mode:'dots',size:7});
  assert.deepEqual(markerZoomStyle(12),{mode:'dots',size:8});
  assert.deepEqual(markerZoomStyle(13),{mode:'dots',size:10});
  assert.deepEqual(markerZoomStyle(14),{mode:'dots',size:14});
  assert.equal(markerZoomStyle(15).mode,'compact');
  assert.equal(markerZoomStyle(16).size,26);
  assert.equal(markerZoomStyle(17).mode,'full');
  assert.equal(markerZoomStyle(22).mode,'full');
});
