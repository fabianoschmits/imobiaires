/** Display-only screen positions. Property coordinates are never modified. */
export function layoutOffers(properties, zoom, project) {
  const entries = properties.flatMap(property => (property.offers || []).map(offer => ({property, offer, point: project(property)}))).sort((a,b)=>String(a.offer.id).localeCompare(String(b.offer.id)));
  const regions = new Map(), precise=[];
  for (const row of entries) {
    if (['district','street'].includes(row.property.location_precision)) {
      const p=row.property, key=p.location_precision+'|'+(p.location_precision==='street' ? p.address : p.district)+'|'+(p.district||'');
      if(!regions.has(key)) regions.set(key, {regional:true,point:row.point,rows:[]});
      regions.get(key).rows.push(row);
    } else precise.push(row);
  }
  const groups=[];
  for(const row of precise) {
    const distance=zoom<17?64:100;
    let group=groups.find(g=>Math.hypot(g.point.x-row.point.x,g.point.y-row.point.y)<distance);
    if(!group) {group={point:row.point,rows:[]};groups.push(group);} group.rows.push(row);
  }
  const result=[];
  for(const group of groups) {
    if((zoom<17&&group.rows.length>1)||group.rows.length>8) result.push(group);
    else group.rows.forEach((row,i)=>{
      const count=group.rows.length, angle=2*Math.PI*i/count-Math.PI/2;
      const radius=count>1?Math.max(84,count*23):0;
      result.push({...row,anchor:row.point,point:{x:row.point.x+Math.cos(angle)*radius,y:row.point.y+Math.sin(angle)*radius}});
    });
  }
  // Regional references remain regional; move only their screen labels when another badge covers them.
  const placed=result.map(item=>item.point);
  for(const region of regions.values()) {
    const anchor={...region.point};let point=anchor;
    const covered=p=>placed.some(other=>Math.abs(other.x-p.x)<190&&Math.abs(other.y-p.y)<46);
    for(let step=1;covered(point)&&step<=80;step++) {
      const ring=Math.ceil(step/8),angle=((step-1)%8)*Math.PI/4;
      point={x:anchor.x+Math.cos(angle)*ring*195,y:anchor.y+Math.sin(angle)*ring*50};
    }
    region.anchor=anchor;region.point=point;placed.push(point);
  }
  return [...result,...regions.values()];
}
