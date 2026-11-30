import { structured } from './generic.mjs';
import { plain } from '../utils/text.mjs';
export function extract($,url){const raw=structured($,url);if(!raw)return null;
 const text=plain($('body').text());raw.district=raw.district||text.match(/REF\s+\S+\s+(.+?),\s*Venâncio Aires/)?.[1];
 raw.landArea=text.match(/Terreno\s*\(?([\d.,]+)\)?\s*m/)?.[1];raw.privateArea=text.match(/Área útil\s*([\d.,]+)\s*m/)?.[1];
 raw.propertyType=raw.propertyType==='House'?'Casa':raw.propertyType==='Apartment'?'Apartamento':raw.propertyType;
 return raw;}
