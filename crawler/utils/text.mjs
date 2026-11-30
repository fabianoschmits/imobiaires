import { createHash } from 'node:crypto';
import { load } from 'cheerio';
export const fold = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
export const hash = v => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
export const plain = v => { const $=load(String(v??''),{},false);$('script,style').remove();$('br').replaceWith('\n');$('p,div,li,h1,h2,h3,h4,section').after(' ');return $.root().text().replace(/\s+/g,' ').trim(); };
