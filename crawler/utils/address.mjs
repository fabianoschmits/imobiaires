import { fold, hash } from './text.mjs';
export const normalizeAddress = v => String(v ?? '').trim().replace(/^R(?:\.|\s)\s*/i,'Rua ').replace(/^Av\.?\s+/i,'Avenida ').replace(/^Rod\.?\s+/i,'Rodovia ').replace(/^Tv\.?\s+/i,'Travessa ').replace(/\s+/g,' ');
export const streetKey = v => fold(normalizeAddress(v)).replace(/[.,;:/-]+/g,' ').replace(/\s+/g,' ').trim();
export function propertyAddress(value,explicitNumber=null){
 const text=normalizeAddress(value);if(!text)return {street:null,streetNumber:null};
 const prefixed=/^(?:rua|avenida|rodovia|estrada|travessa|alameda|beco|largo)\s/i.test(text);
 const number=explicitNumber==null?null:String(explicitNumber).trim().toUpperCase();
 // An unprefixed name needs corroborating property-level house number data.
 if(!prefixed&&!/^\d+[A-Z]?$/.test(number||''))return {street:null,streetNumber:null};
 const comma=text.match(/^(.+?)(?:,\s*|\s+(?:n[º°o.]?|numero)\s*)(?:n[º°o.]?\s*)?(\d+[a-z]?)(?=\s*(?:[,;/-]|$))/i);
 const first=text.split(/[,;]|\s+-\s+/)[0].trim();
 const suffix=/\b(?:apartamento|apto|apt|bloco|cep|codigo)\b/i.test(first)?null:first.match(/^(.+)\s+(\d+[a-z]?)\s*$/i);
 const match=comma||suffix;
 if(match){
  const street=match[1].replace(/\s+n[º°o.]?$/i,'').trim(),candidate=match[2].toUpperCase();
  const hasName=!/^(?:rua|avenida|rodovia|estrada|travessa|alameda|beco|largo)$/i.test(street);
  const corroborated=!number||houseNumber(number)===houseNumber(candidate);
  const roadNumber=/^(?:rodovia|estrada)\b/i.test(text)&&!comma&&!number;
  if(hasName&&corroborated&&!roadNumber)return {street,streetNumber:candidate};
 }
 const street=text.split(/[,;]|\s+-\s+|\s+\b(?:s\s*\/\s*n|sem numero|apartamento|apto|bloco)\b/i)[0].trim();
 return {street,streetNumber:/^\d+[A-Z]?$/.test(number||'')?number:null};
}
export const houseNumber = value => String(value??'').trim().toUpperCase().replace(/^0+(?=\d)/,'');
export const addressKey = (p,provider) => hash([provider,streetKey(p.street),houseNumber(p.streetNumber),p.district,p.city,p.state,p.postalCode].map(fold).join('|'));
export const isLocal = (city,state) => fold(city)==='venancio aires' && ['rs','rio grande do sul'].includes(fold(state));
