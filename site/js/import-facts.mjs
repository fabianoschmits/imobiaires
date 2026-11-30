export const locationLabel = p => ({manual:'Localização confirmada pelo administrador.',exact:'Localização do endereço.',interpolated:'Localização estimada pelo número do endereço.',street:'Localização aproximada da rua.',district:'Referência aproximada do bairro ou localidade.'})[p.location_precision] || 'Localização não divulgada.';
export function missingInformation(p){
 if(p.origin!=='imported')return [];
 const c=p.characteristics||{},land=['Terreno','Rural'].includes(p.type),residential=['Casa','Apartamento'].includes(p.type),warnings=[];
 if(!p.address||!['manual','exact'].includes(p.location_precision))warnings.push('Endereço exato não divulgado ou não confirmado. Consulte a imobiliária para confirmar a localização.');
 if(p.area==null)warnings.push('Metragem não informada no anúncio original.');
 if(residential&&p.beds==null)warnings.push('Número de dormitórios não informado.');
 if(!land&&p.bathrooms==null)warnings.push('Número de banheiros não informado.');
 if(!land&&p.parkingSpaces==null)warnings.push('Vagas de garagem não informadas.');
 if(p.type==='Apartamento'&&c.condominiumFee==null)warnings.push('Valor do condomínio não informado.');
 if(c.propertyTax==null)warnings.push('IPTU não informado.');
 if(!p.photos?.length&&!p.photo_url)warnings.push('Fotografias não disponibilizadas.');
 if(!p.description)warnings.push('Descrição não disponibilizada pela imobiliária.');
 if(!p.offers?.some(o=>o.price>0))warnings.push(c.priceOnRequest===true?'Preço sob consulta.':'Preço não informado no anúncio original.');
 return warnings;
}
export function factsSections(p){
 const c=p.characteristics||{};
 const period=value=>({monthly:'mês',annual:'ano'})[value]||value;
 const known=(rows)=>rows.filter(([,value])=>value!==null&&value!==undefined&&value!=='');
 return [
 ['Características principais',known([['Dormitórios',p.beds],['Banheiros',p.bathrooms],['Suítes',c.suites],['Vagas',p.parkingSpaces],['Lavabos',c.halfBathrooms],['Salas',c.livingRooms],['Andar',c.floor]])],
 ['Dimensões',known([['Área total',c.totalArea],['Área construída',c.builtArea],['Área privativa',c.privateArea],['Área útil',c.usefulArea],['Área do terreno',c.landArea],['Frente',p.front??c.front],['Fundos',c.back],['Profundidade',p.depth??c.depth],['Lateral esquerda',c.leftDepth],['Lateral direita',c.rightDepth],['Topografia',c.topography]]).map(([k,v])=>[k,typeof v==='number'?v.toLocaleString('pt-BR')+(k.startsWith('Área')?' m²':' m'):v])],
 ['Diferenciais',known([['Cozinha',c.kitchen],['Área de serviço',c.laundry],['Sacada',c.balcony],['Churrasqueira',c.barbecue],['Escritório',c.office],['Depósito',c.storage],['Mobiliado',c.furnished],['Piscina',c.pool],['Jardim',c.garden],['Pátio',c.yard],['Quiosque',c.gazebo],['Energia solar',c.solarEnergy],['Portão eletrônico',c.electronicGate],['Cercamento',c.fenced],['Orientação solar',c.sunOrientation],['Elevador',c.elevator],['Portaria',c.concierge],['Salão de festas',c.partyRoom],['Academia',c.gym],['Playground',c.playground]]).filter(([,v])=>v!==false)],
 ['Valores e negociação',known([['Condomínio',c.condominiumFee],['IPTU',c.propertyTax],['Financiamento',c.acceptsFinancing],['Permuta',c.acceptsExchange],['Condições de pagamento',c.paymentTerms],['Escritura',c.deed],['Averbação',c.registered]]).map(([k,v])=>[k,typeof v==='number'&&['IPTU','Condomínio'].includes(k)?v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+((k==='Condomínio'?c.condominiumFeePeriod:c.propertyTaxPeriod)?' / '+period(k==='Condomínio'?c.condominiumFeePeriod:c.propertyTaxPeriod):' (periodicidade não informada)'):v])]
 ].filter(([,rows])=>rows.length);
}
