import { fold } from '../utils/text.mjs';
import { normalizeAddress } from '../utils/address.mjs';
export function duplicateEvidence(a,b){
 if(!a.street||!a.streetNumber||!b.street||!b.streetNumber||fold(a.city)!==fold(b.city)||fold(a.street)!==fold(b.street)||a.streetNumber!==b.streetNumber||a.propertyType!==b.propertyType)return null;
 if(a.complement&&b.complement&&fold(a.complement)!==fold(b.complement))return null;
 const areaA=a.privateArea||a.builtArea||a.totalArea,areaB=b.privateArea||b.builtArea||b.totalArea;
 if(areaA&&areaB&&Math.abs(areaA-areaB)/Math.max(areaA,areaB)>0.1)return null;
 for(const k of ['bedrooms','bathrooms','parkingSpaces'])if(a[k]!=null&&b[k]!=null&&a[k]!==b[k])return null;
 const sharedPhotos=[...new Set(a.photos||[])].filter(url=>(b.photos||[]).includes(url)).length;
 return {score:45+(areaA&&areaB?15:0)+(a.bedrooms!=null&&b.bedrooms!=null?10:0)+(sharedPhotos>=2?20:0),evidence:{address:true,requiresReview:true,sharedPhotos,apartmentUnitUnknown:a.propertyType==='Apartamento'&&(!a.complement||!b.complement)}};
}
export async function findDuplicates(db,p,pid){if(!p.street||!p.streetNumber)return;
 const {data,error}=await db.from('properties').select('id,origin,metadata,address,type,area,beds').neq('id',pid).eq('city','Venâncio Aires').eq('type',p.propertyType).eq('metadata->>street',p.street).eq('metadata->>streetNumber',p.streetNumber).limit(30);if(error)throw error;
 const manual=await db.from('properties').select('id,origin,metadata,address,type,area,beds,city').eq('origin','manual').eq('city','Venâncio Aires').eq('type',p.propertyType).ilike('address','%'+p.street.replace(/[%_]/g,'')+'%').limit(30);if(manual.error)throw manual.error;
 for(const row of manual.data){const address=normalizeAddress(row.address);const number=address.match(/(?:,|\s)\s*(\d+[a-z]?)(?:\s*,|\s*$)/i)?.[1];if(!number)continue;row.metadata={city:row.city,propertyType:row.type,street:address.split(/,\s*\d|\s+\d/)[0],streetNumber:number,totalArea:row.area,bedrooms:row.beds};data.push(row);}
 for(const row of data){const match=duplicateEvidence(p,row.metadata);if(!match)continue;const [a,b]=[row.id,pid].sort();const {data:created,error}=await db.from('duplicate_candidates').upsert({property_a_id:a,property_b_id:b,confidence_score:match.score,evidence:match.evidence},{onConflict:'property_a_id,property_b_id',ignoreDuplicates:true}).select('id');if(error)throw error;
  if(row.origin==='imported'&&match.score>=90&&created?.[0]){const result=await db.rpc('auto_merge_import_duplicate',{p_candidate_id:created[0].id});if(result.error)throw result.error;}
 }
}
