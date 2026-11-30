import { fold, hash } from './text.mjs';
export const normalizeAddress = v => String(v ?? '').trim().replace(/^R\.\s*/i,'Rua ').replace(/^Av\.\s*/i,'Avenida ').replace(/^Rod\.\s*/i,'Rodovia ').replace(/^Tv\.\s*/i,'Travessa ').replace(/\s+/g,' ');
export const addressKey = (p,provider) => hash([provider,p.street,p.streetNumber,p.complement,p.district,p.city,p.state,p.postalCode].map(fold).join('|'));
export const isLocal = (city,state) => fold(city)==='venancio aires' && ['rs','rio grande do sul'].includes(fold(state));
