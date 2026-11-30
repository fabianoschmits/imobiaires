// Shared with the small worker smoke suite. The database validates publication too.
export function reviewIssues(p) {
 const issues=[];
 const add=(field,message,blocking=true)=>issues.push({field,message,blocking});
 // Server check is authoritative; optional fields never block publication here.
 const labels={imovel_importado_nao_encontrado:'Imóvel importado não encontrado.',bloqueado_pelo_administrador:'Publicação bloqueada pelo administrador.',titulo_ausente:'Título ausente.',municipio_nao_confirmado:'Município não confirmado.',municipio_contraditorio:'Informações contraditórias sobre o município.',verificacao_duplicidade_falhou:'A verificação de duplicidade falhou.',possivel_duplicidade:'Possível duplicidade aguardando revisão.',sem_oferta_elegivel:'Nenhuma oferta elegível.',fonte_desabilitada:'Fonte desabilitada.',imobiliaria_inativa:'Imobiliária inativa.',anuncio_indisponivel:'Anúncio indisponível.',modalidade_desconhecida:'Modalidade desconhecida.',identidade_invalida:'Identidade externa inválida.',url_original_invalida:'Link original inválido.'};
 for(const message of p.publication_check?.blockers||[])add('publication',labels[message]||message.replaceAll('_',' '));
 if(!p.title?.trim())add('title','Informe o título do imóvel.');
 if(p.duplicate_pending)add('duplicate','Possível duplicidade ainda não resolvida.');
 if(!p.address?.trim())add('address','Endereço não divulgado; o visitante será orientado a confirmar.',false);
 if(!p.district?.trim())add('district','Bairro ou localidade não informado.',false);
 if(p.area==null)add('area','Metragem não informada no anúncio original.',false);
 if(p.offers?.some(o=>o.price==null))add('price',p.metadata?.characteristics?.priceOnRequest===true?'Preço sob consulta.':'Preço não informado; será exibido como consulta à imobiliária.',false);
 if(!p.photo_url&&!p.photos?.length)add('photo','Fotografias não disponibilizadas.',false);
 return issues;
}

export function reviewPayload(form) {
 const text=name=>String(form.get(name)||'').trim();
 const number=(name,label,integer=false)=>{
  const value=text(name);if(value==='')return null;
  const n=Number(value);if(!Number.isFinite(n)||(name!=='lat'&&name!=='lng'&&(n<0||integer&&!Number.isInteger(n))))throw new Error(label+' inválido.');
  return n;
 };
 let characteristics;try{characteristics=JSON.parse(text('characteristics')||'{}');}catch{throw new Error('Características: JSON inválido.');}if(!characteristics||Array.isArray(characteristics)||typeof characteristics!=='object')throw new Error('Características devem ser um objeto JSON.');
 return {characteristics,title:text('title'),type:text('type'),address:text('address'),district:text('district'),description:text('description'),area:number('area','Área'),beds:number('beds','Quartos',true),lat:number('lat','Latitude'),lng:number('lng','Longitude')};
}
