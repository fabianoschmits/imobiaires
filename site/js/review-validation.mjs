// Shared with the small worker smoke suite. The database validates publication too.
export function reviewIssues(p) {
 const issues=[];
 const add=(field,message,blocking=true)=>issues.push({field,message,blocking});
 if(!p.title?.trim())add('title','Informe o título do imóvel.');
 if(!p.address?.trim())add('address','Confira e preencha o endereço.');
 if(!p.district?.trim())add('district','Informe o bairro ou a localidade.');
 if(!['Terreno','Casa','Apartamento','Comercial','Rural'].includes(p.type))add('type','Confirme o tipo do imóvel.');
 const lat=p.lat,lng=p.lng;
 if(lat==null||lng==null||!Number.isFinite(Number(lat))||!Number.isFinite(Number(lng))||Number(lat)<-29.85||Number(lat)>-29.2||Number(lng)<-52.65||Number(lng)>-51.8||!['exact','manual'].includes(p.location_precision))add('location','Marque e confirme a localização no mapa.');
 if(!p.offers?.some(o=>['published','import_staged'].includes(o.status))||!p.listings?.some(l=>l.status==='active'))add('offers','O anúncio não tem oferta ativa na fonte. Sincronize e confira sua disponibilidade.');
 if(p.duplicate_pending)add('duplicate','Há uma possível duplicidade. Resolva em Importações automáticas antes de publicar.');
 if(p.area==null)add('area','Área não informada; ficará sem metragem.',false);
 if(p.offers?.some(o=>o.price==null))add('price','Preço não informado; será exibido como “Consulte a imobiliária”.',false);
 if(!p.photo_url&&!p.photos?.length)add('photo','O anúncio está sem foto.',false);
 return issues;
}

export function reviewPayload(form) {
 const text=name=>String(form.get(name)||'').trim();
 const number=(name,label,integer=false)=>{
  const value=text(name);if(value==='')return null;
  const n=Number(value);if(!Number.isFinite(n)||(name!=='lat'&&name!=='lng'&&(n<0||integer&&!Number.isInteger(n))))throw new Error(label+' inválido.');
  return n;
 };
 return {title:text('title'),type:text('type'),address:text('address'),district:text('district'),description:text('description'),area:number('area','Área'),beds:number('beds','Quartos',true),lat:number('lat','Latitude'),lng:number('lng','Longitude')};
}
