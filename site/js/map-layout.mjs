/** One geographic anchor per offer, including disclosed approximate references. */
export function layoutOffers(properties) {
  return properties.flatMap(property => (property.offers || []).map(offer => ({
    key:'offer:'+offer.id, property, offer, lat:property.lat, lng:property.lng,
  }))).sort((a,b)=>String(a.offer.id).localeCompare(String(b.offer.id)));
}

export function markerZoomStyle(zoom) {
  return {mode:zoom<17?'compact':'full', size:zoom<17?Math.min(28,20+Math.max(0,zoom-12)*2):36};
}

/** Real measured rectangles, indexed in screen cells; never moves a geographic anchor. */
export function visibleOfferKeys(candidates, previous=new Set(), preferred=null) {
  const cells=new Map(), visible=new Set(), cellSize=96, padding=4;
  const ordered=[...candidates].sort((a,b)=>
    Number(b.key===preferred)-Number(a.key===preferred) ||
    Number(previous.has(b.key))-Number(previous.has(a.key)) || a.key.localeCompare(b.key));
  for (const {key,rect} of ordered) {
    const box={left:rect.left-padding,top:rect.top-padding,right:rect.right+padding,bottom:rect.bottom+padding};
    const left=Math.floor(box.left/cellSize),right=Math.floor(box.right/cellSize);
    const top=Math.floor(box.top/cellSize),bottom=Math.floor(box.bottom/cellSize);
    let collision=false;
    for(let x=left;x<=right&&!collision;x++) for(let y=top;y<=bottom&&!collision;y++) {
      collision=(cells.get(x+':'+y)||[]).some(other=>box.left<other.right&&box.right>other.left&&box.top<other.bottom&&box.bottom>other.top);
    }
    if(collision) continue;
    visible.add(key);
    for(let x=left;x<=right;x++) for(let y=top;y<=bottom;y++) {
      const cell=x+':'+y;
      if(!cells.has(cell)) cells.set(cell,[]);
      cells.get(cell).push(box);
    }
  }
  return visible;
}
