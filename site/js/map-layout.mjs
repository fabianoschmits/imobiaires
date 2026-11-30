/** Stable geographic references; Leaflet handles clustering and temporary spiderfy. */
export function layoutOffers(properties) {
  const regions = new Map(), offers = [];
  const rows = properties.flatMap(property => (property.offers || []).map(offer => ({property, offer})))
    .sort((a,b) => String(a.offer.id).localeCompare(String(b.offer.id)) || String(a.property.id).localeCompare(String(b.property.id)));
  for (const row of rows) {
    const p = row.property;
    if (['district','street'].includes(p.location_precision)) {
      const label = p.location_precision === 'street' ? p.address || p.district || 'Rua' : p.district || 'Localidade';
      // Distinct source references are never merged by fuzzy name or screen proximity.
      const key = JSON.stringify(['region', p.location_precision, label.trim(), p.lat, p.lng]);
      if (!regions.has(key)) regions.set(key, {key, regional:true, label, lat:p.lat, lng:p.lng, rows:[]});
      regions.get(key).rows.push(row);
    } else offers.push({key:'offer:'+row.offer.id, ...row, lat:p.lat, lng:p.lng});
  }
  return [...offers, ...regions.values()];
}
