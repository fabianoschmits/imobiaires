import { safeMessage } from '../utils/logger.mjs';
import { CheerioCrawler, Configuration, log } from '@crawlee/cheerio';
import robotsParser from 'robots-parser';
import { load } from 'cheerio';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { safeFetch,validateUrl,safeLookup } from '../utils/network.mjs';
import { links } from '../adapters/generic.mjs';
import { parseFeed } from '../adapters/xml.mjs';
import { settings } from '../config/settings.mjs';
const adapters={generic:()=>import('../adapters/generic.mjs'),tecimob:()=>import('../adapters/generic.mjs'),imobibrasil:()=>import('../adapters/imobibrasil.mjs'),widesys:()=>import('../adapters/widesys.mjs'),sisduplex:()=>import('../adapters/sisduplex.mjs'),painelimobiliario:()=>import('../adapters/painelimobiliario.mjs'),houzez:()=>import('../adapters/houzez.mjs'),kenlo:()=>import('../adapters/kenlo.mjs'),imobzi:()=>import('../adapters/imobzi.mjs')};
export async function collect(source,{limit=settings.maxListings,onListing=async()=>{},resume=false}={}){
 const hosts=source.configuration.allowedHosts||[new URL(source.website_url).hostname];const start=Date.now();const robotsUrl=new URL('/robots.txt',source.website_url).href;
 const robotsResponse=await safeFetch(robotsUrl,hosts,{maxBytes:512000});
 if(![200,404].includes(robotsResponse.status))throw new Error('robots.txt indisponível: HTTP '+robotsResponse.status);
 const robots=robotsParser(robotsUrl,robotsResponse.status===200?robotsResponse.body.toString(): '');
 const allowed=url=>robots.isAllowed(url,'ImobiAiresSync')!==false;
 const pending=new Map();let count=0,pages=0,errors=0,limited=false;const seen=new Set();const messages=[];const processing=[];
 const adapter=source.adapter_type==='xml'?null:await (adapters[source.adapter_type]||(()=>{throw new Error('Adaptador não suportado')}))();
 const config=new Configuration({persistStorage:false,purgeOnStart:true});log.setLevel(log.LEVELS.OFF);
 let initial=source.feed_url?[source.feed_url]:source.configuration.startRequests||source.configuration.startUrls||[source.website_url];
 if(resume){try{const checkpoint=JSON.parse(await readFile(new URL(`../.local/${source.id}-checkpoint.json`,import.meta.url),'utf8'));if(checkpoint.pending?.length){initial=checkpoint.pending;limited=true;}}catch{}}
 const scheduled=new Set(initial.map(r=>typeof r==='string'?r:r.uniqueKey||r.url));initial.forEach(r=>pending.set(typeof r==='string'?r:r.uniqueKey||r.url,r));
 const crawler=new CheerioCrawler({
 maxConcurrency:settings.concurrency,maxRequestRetries:2,requestHandlerTimeoutSecs:90,navigationTimeoutSecs:30,
 maxRequestsPerCrawl:settings.maxPages,maxRequestsPerMinute:60,minConcurrency:1,
 useSessionPool:false,retryOnBlocked:false,
 preNavigationHooks:[async({request},options)=>{
  validateUrl(request.url,hosts);if(!allowed(request.url))throw new Error('Bloqueado por robots.txt');
  if(request.retryCount)await delay(1000*2**request.retryCount);
  if(Date.now()-start>settings.maxSeconds*1000){limited=true;await crawler.autoscaledPool?.abort();throw new Error('Limite de tempo');}
  options.headers={...options.headers,'User-Agent':settings.userAgent};options.dnsLookup=safeLookup;options.http2=false;
  options.hooks={...options.hooks,beforeRedirect:[async(o)=>{validateUrl(o.url.href,hosts);if(!allowed(o.url.href))throw new Error('Redirect bloqueado por robots.txt');}]};
 }],
 requestHandler:async({request,$,body,response})=>{
  pages++;pending.delete(request.url);pending.delete(request.uniqueKey);
  if(response.statusCode!==200)throw new Error('HTTP '+response.statusCode);
  const add=async urls=>{const valid=urls.filter(url=>{try{validateUrl(url,hosts);if(scheduled.has(url))return false;if(!allowed(url)){errors++;messages.push('robots: '+url);return false;}scheduled.add(url);pending.set(url,url);return true;}catch{errors++;return false;}});await crawler.addRequests(valid);};
  const emit=async raw=>{if(!raw||!raw.title)throw new Error('Anúncio não reconhecido');validateUrl(raw.sourceUrl,hosts);if(seen.has(raw.sourceUrl))return;seen.add(raw.sourceUrl);if(count>=limit){limited=true;pending.set(request.url,request.url);return;}count++;const task=onListing(raw);processing.push(task);await task;};
  if(source.adapter_type==='xml'){const rows=parseFeed(body.toString());for(const row of rows)await emit(row);}
  else if(source.adapter_type==='painelimobiliario'&&request.url.includes('/api/')){const page=adapter.catalog(JSON.parse(body.toString()),source,request);await add(page.detail);await add(page.catalog);for(const next of page.requests||[]){validateUrl(next.url,hosts);if(!allowed(next.url))throw new Error('API bloqueada por robots');if(!scheduled.has(next.uniqueKey)){scheduled.add(next.uniqueKey);pending.set(next.uniqueKey,next);await crawler.addRequests([next]);}}}
  else if(new RegExp(source.configuration.detailPattern,'i').test(request.url)){await emit(adapter.extract($,request.loadedUrl||request.url));}
  else {const found=links($,request.loadedUrl||request.url,source);await add(found.detail);await add(found.catalog);}
  if(count>=limit){limited=true;await crawler.autoscaledPool?.abort();}
 },
 failedRequestHandler:async({request})=>{errors++;pending.delete(request.url);messages.push(`${request.url}: ${(request.errorMessages?.at(-1)||'Falha HTTP').split('\n')[0]}`);},
 },config);
 await crawler.run(initial);await Promise.all(processing);if(pages>=settings.maxPages||Date.now()-start>=settings.maxSeconds*1000)limited=true;
 await mkdir(new URL('../.local/',import.meta.url),{recursive:true});
 await writeFile(new URL(`../.local/${source.id}-checkpoint.json`,import.meta.url),JSON.stringify({pending:[...pending.values()],updatedAt:new Date().toISOString()}));
 return {count,pages,errors,complete:!limited&&errors===0,messages:messages.slice(0,15).map(safeMessage)};
}
export async function discover(sources){const result=[];for(const s of sources){try{const hosts=[new URL(s.website_url).hostname];const r=await safeFetch(s.website_url,hosts,{maxBytes:2*1024*1024});const $=load(r.body);result.push({id:s.id,status:r.status,title:$('title').text().trim(),enabled:s.enabled,platform:s.platform,note:s.configuration.note||null});}catch(e){result.push({id:s.id,error:e.message});}}return result;}
