import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
export function publicIP(ip){
 if(net.isIP(ip)===4){const [a,b]=ip.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&[0,168].includes(b)||a===100&&b>=64&&b<=127||a===198&&[18,19,51].includes(b)||a===203&&b===0);}
 return net.isIP(ip)===6&&/^[23][0-9a-f]{3}:/i.test(ip)&&!/^2001:(db8|0:)/i.test(ip);
}
export function validateUrl(value,hosts){const u=new URL(value);if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.port&&!['80','443'].includes(u.port)||net.isIP(u.hostname)||!hosts.includes(u.hostname.toLowerCase()))throw new Error('URL fora dos domínios públicos autorizados');return u;}
export function safeLookup(host,options,callback){dns.lookup(host,{all:true},(err,answers)=>{if(err)return callback(err);if(!answers.length||answers.some(x=>!publicIP(x.address)))return callback(new Error('DNS privado bloqueado'));const eligible=options?.family?answers.filter(x=>x.family===options.family):answers;if(!eligible.length)return callback(new Error('DNS sem endereço compatível'));if(options?.all)callback(null,eligible);else callback(null,eligible[0].address,eligible[0].family);});}
export async function safeFetch(value,hosts,{maxBytes=8*1024*1024,redirects=0}={}){
 const u=validateUrl(value,hosts);if(redirects>5)throw new Error('Muitos redirecionamentos');
 return new Promise((resolve,reject)=>{const req=(u.protocol==='https:'?https:http).get(u,{lookup:safeLookup,headers:{'User-Agent':'ImobiAiresSync/1.0 (+https://imobiaires.vercel.app)'}},res=>{
 if([301,302,303,307,308].includes(res.statusCode)){res.resume();return safeFetch(new URL(res.headers.location,u).href,hosts,{maxBytes,redirects:redirects+1}).then(resolve,reject);}
 let size=0;const chunks=[];res.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){res.destroy(new Error('Resposta excede limite'));return;}chunks.push(chunk)});res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks),url:u.href}));
 });req.setTimeout(30000,()=>req.destroy(new Error('HTTP timeout')));req.on('error',reject);});
}
