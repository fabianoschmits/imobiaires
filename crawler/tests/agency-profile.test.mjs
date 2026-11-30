import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAgencyProfile,normalizeCommercialPhone } from '../services/agency-profile.mjs';
test('commercial profile accepts official whatsapp link and rejects invented contact',()=>{
 const p=extractAgencyProfile('<a href="tel:+555137412093">Telefone</a><a href="https://wa.me/5551999999999">Contato</a><p>CRECI 12345-J</p>', 'https://example.com/', {name:'Teste'});
 assert.equal(p.phone,'+555137412093');assert.equal(p.whatsapp,'5551999999999');assert.equal(p.creci,'12345-J');
 assert.equal(extractAgencyProfile('<p>51 99999-9999</p>','https://example.com/',{}).whatsapp,undefined);
});
test('only organization JSON-LD contributes office coordinates',()=>{
 const html='<script type="application/ld+json">{"@type":"RealEstateAgent","address":{"streetAddress":"Rua A, 10","addressLocality":"Venâncio Aires","addressRegion":"RS"},"geo":{"latitude":-29.6,"longitude":-52.1}}</script>';
 const p=extractAgencyProfile(html,'https://example.com/',{});assert.match(p.address,/Rua A/);assert.equal(p.latitude,-29.6);
});

test('Brazil commercial phones preserve published digits and add country code',()=>{assert.equal(normalizeCommercialPhone('(51) 3741-2093'),'+555137412093');assert.equal(normalizeCommercialPhone('(51) 9779-7670'),'+555197797670');assert.equal(normalizeCommercialPhone('5551999860655'),'+5551999860655');assert.equal(normalizeCommercialPhone('123'),null);});
