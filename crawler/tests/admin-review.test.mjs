import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewIssues, reviewPayload } from '../../site/js/review-validation.mjs';

const good={title:'Casa no Centro',type:'Casa',address:'Rua Osvaldo Aranha, 100',district:'Centro',city:'Venâncio Aires',state:'RS',lat:-29.606,lng:-52.192,location_precision:'manual',area:100,beds:2,photo_url:'https://example.com/photo.jpg',offers:[{status:'import_staged',price:200000}],listings:[{status:'active'}]};
test('revisão usa bloqueios do backend e aceita localização ausente',()=>{
 const issues=reviewIssues({...good,title:'',lat:null,lng:null,address:''});
 assert.deepEqual(issues.filter(i=>i.blocking).map(i=>i.field),['title']);
 assert.equal(reviewIssues(good).filter(i=>i.blocking).length,0);
 assert.equal(reviewIssues({...good,location_precision:'district'}).filter(i=>i.blocking).length,0);
 assert.ok(reviewIssues({...good,publication_check:{blockers:['Anúncio indisponível']}}).some(i=>i.blocking));
});
test('consulta e dimensões desconhecidas são avisos, zero coordenada nunca é localização válida',()=>{
 const issues=reviewIssues({...good,area:null,beds:0,offers:[{status:'import_staged',price:null}]});
 assert.equal(issues.filter(i=>i.blocking).length,0);
 assert.ok(issues.some(i=>i.field==='price'));
 assert.equal(reviewIssues({...good,lat:null,lng:null}).filter(i=>i.blocking).length,0);
});
test('formulário preserva campos desconhecidos e rejeita números inválidos',()=>{
 const form=new Map(Object.entries({title:' Casa ',type:'Casa',address:'Rua 1',district:'Centro',description:'',area:'',beds:'0',lat:'',lng:''}));
 assert.equal(reviewPayload(form).area,null);
 assert.equal(reviewPayload(form).beds,0);
 assert.equal(reviewPayload(form).lat,null);
 form.set('area','-1');assert.throws(()=>reviewPayload(form),/Área/);
 form.set('area','100');form.set('beds','1.5');assert.throws(()=>reviewPayload(form),/Quartos/);
});

test('avisos são adaptados ao tipo e características mantêm falso e desconhecido',async()=>{const {missingInformation,factsSections}=await import('../../site/js/import-facts.mjs');const p={origin:'imported',type:'Terreno',photos:[],offers:[],characteristics:{acceptsFinancing:false,pool:null}};assert.ok(!missingInformation(p).some(s=>/dormitórios|banheiros|garagem/.test(s)));assert.ok(factsSections(p).flatMap(([,r])=>r).some(([k,v])=>k==='Financiamento'&&v===false));});
