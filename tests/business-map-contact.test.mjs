import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContactMessage, whatsappUrl } from '../site/js/contact-message.mjs';
import { layoutOffers, markerZoomStyle, visibleOfferKeys } from '../site/js/map-layout.mjs';
test('message identifies actual offer and omits unknown facts',()=>{const text=buildContactMessage({id:'property',title:'Casa'}, {id:'offer',source_reference:'REF-7',source_url:'https://agency.test/7',deal_type:'Aluguel'});assert.match(text,/REF-7/);assert.match(text,/https:\/\/agency.test\/7/);assert.doesNotMatch(text,/undefined|null|m²/);assert.equal(new URL(whatsappUrl('51999999999',text)).searchParams.get('text'),text);assert.equal(whatsappUrl('',text),'');});
test('offer anchors and identities stay fixed at every zoom',()=>{
  const p={id:'p',lat:-29,lng:-52,offers:[{id:'b'},{id:'a'}]};
  const first=layoutOffers([p]);
  assert.equal(first.length,2);
  assert.deepEqual(first.map(x=>x.offer.id),['a','b']);
  for(const zoom of [10,14,18,22]) assert.deepEqual(layoutOffers([p],zoom,()=>({x:zoom*100,y:0})),first);
  assert.ok(first.every(x=>x.lat===p.lat&&x.lng===p.lng));
});
test('approximate references produce individual offer plaques at their original coordinate',()=>{
  const p={id:'p',lat:1,lng:2,location_precision:'district',district:'Centro',offers:[{id:'b'},{id:'a'}]};
  const rows=layoutOffers([p]);assert.equal(rows.length,2);
  assert.ok(rows.every(row=>row.offer&&row.lat===1&&row.lng===2&&!row.rows));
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

test('all geographic references remain stable and independent of offer order',()=>{
  const rows=[{id:'p',lat:1,lng:2,offers:[{id:'a'}]},
    {id:'r',lat:1,lng:2,district:'Centro',location_precision:'district',offers:[{id:'c'}]},
    {id:'s',lat:1,lng:2,district:'Centro',location_precision:'district',offers:[{id:'d'}]}];
  assert.equal(layoutOffers(rows).length,3);
  assert.deepEqual(layoutOffers([...rows].reverse()),layoutOffers(rows));
});
test('every zoom uses price plaques, progressively sized without dots',()=>{
  for(const zoom of [10,12,13,14,15,16]) assert.equal(markerZoomStyle(zoom).mode,'compact');
  assert.ok(markerZoomStyle(10).size>=20);
  assert.ok(markerZoomStyle(16).size>markerZoomStyle(10).size);
  assert.equal(markerZoomStyle(17).mode,'full');assert.equal(markerZoomStyle(22).mode,'full');
});
const box=(key,left,top,width=80,height=26)=>({key,rect:{left,top,right:left+width,bottom:top+height}});
test('density uses measured rectangles and deterministic offer identity',()=>{
  const rows=[box('b',40,0),box('a',0,0),box('c',0,50)];
  assert.deepEqual([...visibleOfferKeys(rows)],['a','c']);
  assert.deepEqual([...visibleOfferKeys([...rows].reverse())],['a','c']);
});
test('previously visible plaques persist during small movements and selection has priority',()=>{
  const rows=[box('a',0,0),box('b',40,0)];
  assert.deepEqual([...visibleOfferKeys(rows,new Set(['b']))],['b']);
  assert.deepEqual([...visibleOfferKeys(rows,new Set(['b']),'a')],['a']);
});
test('more plaques are revealed only when their measured rectangles have room',()=>{
  assert.equal(visibleOfferKeys([box('a',0,0),box('b',40,0)]).size,1);
  assert.equal(visibleOfferKeys([box('a',0,0),box('b',100,0)]).size,2);
  assert.equal(visibleOfferKeys([box('a',0,0,120),box('b',100,0)]).size,1);
});
