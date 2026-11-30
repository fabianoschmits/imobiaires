export function buildContactMessage(property, offer) {
  const facts = [offer.deal_type || property.deal, property.district, property.area > 0 ? `${property.area} m²` : '', offer.price > 0 ? Number(offer.price).toLocaleString('pt-BR', {style:'currency',currency:'BRL'}) + (offer.deal_type === 'Aluguel' ? '/mês' : '') : ''].filter(Boolean);
  return [`Olá! Tenho interesse em ${property.title || 'seu imóvel'}${facts.length ? ' (' + facts.join(' · ') + ')' : ''}.`, offer.source_reference ? `Referência do anúncio: ${offer.source_reference}` : '', offer.source_url ? `Anúncio: ${offer.source_url}` : '', 'O imóvel ainda está disponível? Gostaria de mais informações e de agendar uma visita.', 'Enviado via ImobiAires: https://imobiaires.vercel.app'].filter(Boolean).join('\n');
}
export function whatsappUrl(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!/^\d{10,15}$/.test(digits)) return '';
  return 'https://wa.me/' + (digits.length <= 11 ? '55' : '') + digits + '?text=' + encodeURIComponent(message);
}
