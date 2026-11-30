/**
 * ImobiAires – Supabase client wrapper
 * Uses the anon key (safe for browser). RLS enforces access control.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './env.js';
import { writeStorage } from './storage.js';

const H = (extra = {}) => ({
  apikey: SUPABASE_ANON_KEY,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
  ...extra,
});

function authHeader(session) {
  return session?.access_token ? { Authorization: 'Bearer ' + session.access_token } : {};
}

async function authFetch(url, options = {}, session = null, _retried = false) {
  const headers = { ...H(authHeader(session)), ...(options.headers || {}) };
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 && session?.refresh_token && !_retried) {
    const fresh = await refreshSession(session);
    if (fresh?.access_token) {
      Object.assign(session, fresh);
      writeStorage('sb-session', session);
      return authFetch(url, options, session, true);
    }
  }
  return res;
}

async function req(method, path, body, session, extraHeaders = {}) {
  const res = await authFetch(
    SUPABASE_URL + path,
    { method, headers: extraHeaders, body: body ? JSON.stringify(body) : undefined },
    session
  );
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Supabase ${method} ${path} → ${res.status}: ${err}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function paginatedProperties(path,session=null){
  const rows=[],seen=new Set();
  for(let offset=0;;offset+=500){
    const page=await req('GET',path+'&limit=500&offset='+offset,null,session);
    for(const row of page)if(!seen.has(row.id)){seen.add(row.id);rows.push(row);}if(page.length<500)return rows;
  }
}

/* ─── Auth ─── */
export async function signUp(email, password, name, phone) {
  const res = await fetch(SUPABASE_URL + '/auth/v1/signup', {
    method: 'POST',
    headers: H(),
    body: JSON.stringify({
      email,
      password,
      data: { name, phone: phone || '' },
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || data.message);
  return data;
}

export async function signIn(email, password) {
  const res = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: H(),
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (data.error_description || data.error) throw new Error(data.error_description || data.error);
  // Normalize: some Supabase versions wrap in { session: {...} }
  return data?.session?.access_token ? data.session : data;
}

let refreshPromise = null;

export async function refreshSession(session) {
  if (!session?.refresh_token) return null;
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: H(),
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.access_token ? data : null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function signOut(session) {
  await authFetch(SUPABASE_URL + '/auth/v1/logout', { method: 'POST' }, session);
}

export async function getUser(session) {
  if (!session?.access_token) return null;
  const res = await authFetch(SUPABASE_URL + '/auth/v1/user', { method: 'GET' }, session);
  if (!res.ok) return null;
  return res.json();
}

/* ─── Admin check ─── */
export async function isAdmin(session) {
  if (!session) return false;
  return Boolean(await req('POST','/rest/v1/rpc/is_admin',{},session));
}

/* ─── Agencies ─── */
export async function createAgency(session, { name, owner_name, creci, phone }) {
  const baseSlug =
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'imobiliaria';
  const suffix = Math.random().toString(36).slice(2, 6);
  const slug = `${baseSlug}-${suffix}`;
  return req(
    'POST',
    '/rest/v1/rpc/create_agency_with_owner',
    {
      p_name: name,
      p_slug: slug,
      p_owner_name: owner_name || '',
      p_creci: creci || '',
      p_phone: phone || '',
    },
    session
  );
}

export async function updateAgency(session, agencyId, { name, owner_name, creci, phone, logo_url }) {
  const payload = { name, owner_name: owner_name || '', creci: creci || '', phone: phone || '' };
  if (logo_url !== undefined) payload.logo_url = logo_url;
  const data = await req(
    'PATCH',
    `/rest/v1/agencies?id=eq.${encodeURIComponent(agencyId)}&select=id,name,slug,phone,owner_name,creci,logo_url`,
    payload,
    session
  );
  return data?.[0] || null;
}

export async function updatePassword(session, password) {
  const res = await authFetch(
    SUPABASE_URL + '/auth/v1/user',
    { method: 'PUT', body: JSON.stringify({ password }) },
    session
  );
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.msg || data.error_description || data.error || 'Erro ao atualizar senha');
  return data;
}

export async function fetchAgencyBySlug(slug) {
  const data = await req(
    'GET',
    `/rest/v1/agencies?slug=eq.${encodeURIComponent(slug)}&select=id,name,slug,phone,owner_name,creci,logo_url`,
    null,
    null
  );
  return data?.[0] || null;
}

export async function fetchPropertiesByAgency(agencyId) {
  // PostgREST embedded filter: use the resource-embedding filter syntax
  return paginatedProperties(
    `/rest/v1/properties?status=eq.published&select=id,title,type,deal,district,address,lat,lng,area,front,depth,beds,description,points,photo_url,photos,origin,is_demo,created_by,location_precision,characteristics:metadata->characteristics,offers!inner(id,price,deal_type,status,source_url,previous_price,last_seen_at,agency_id,agencies(name,phone,creci,slug,logo_url))&offers.agency_id=eq.${encodeURIComponent(agencyId)}&order=created_at.desc,id.asc`,
    null
  );
}

export async function getMyAgency(session) {
  if (!session) return null;
  const userId = session.user?.id;
  // Try with logo_url first (after migration), fall back to without it
  try {
    const data = await req(
      'GET',
      `/rest/v1/agency_members?user_id=eq.${userId}&select=agency_id,role,agencies(id,name,slug,phone,owner_name,creci,logo_url)`,
      null,
      session
    );
    return data?.[0]?.agencies || null;
  } catch {
    const data = await req(
      'GET',
      `/rest/v1/agency_members?user_id=eq.${userId}&select=agency_id,role,agencies(id,name,slug,phone,owner_name,creci)`,
      null,
      session
    );
    return data?.[0]?.agencies || null;
  }
}

/* ─── Properties (public map) ─── */
export async function fetchProperties() {
  // Fetch published properties with their offers and agency info
  // Using LEFT JOIN (no !inner) so properties without offers still appear
  return paginatedProperties('/rest/v1/properties?status=eq.published&select=id,title,type,deal,district,address,lat,lng,area,front,depth,beds,description,points,photo_url,photos,origin,is_demo,created_by,location_precision,characteristics:metadata->characteristics,offers(id,price,deal_type,status,origin,source_url,previous_price,last_seen_at,agency_id,agencies(name,phone,creci,slug,logo_url))&order=created_at.desc,id.asc');
}

/* ─── Properties (painel) ─── */
/**
 * Fetch properties for the agency dashboard.
 * Admin (fabiano.schmits@outlook.com) sees ALL properties.
 * Regular agencies see only properties they created (by user id).
 */
export async function fetchMyProperties(session, agencyId, adminMode = false) {
  if (!session) return [];
  if (adminMode) {
    // Admin: return all properties
    return paginatedProperties(
      '/rest/v1/properties?select=*,offers(id,price,deal_type,status,origin,source_url,previous_price,last_seen_at,agency_id,agencies(name,phone))&order=created_at.desc,id.asc',
      session
    );
  }
  // Regular agency: only properties created by this user
  return paginatedProperties(
    `/rest/v1/properties?created_by=eq.${session.user.id}&select=*,offers(id,price,deal_type,status,origin,source_url,previous_price,last_seen_at,agency_id,agencies(name,phone))&order=created_at.desc,id.asc`,
    session
  );
}

export async function upsertProperty(session, prop) {
  const method = prop.id ? 'PATCH' : 'POST';
  const newId = !prop.id ? crypto.randomUUID() : null;
  // On PATCH (edit), preserve the original created_by — don't overwrite with admin's id
  const payload = method === 'POST'
    ? { ...prop, id: newId, created_by: session.user.id }
    : { ...prop };
  // Remove id from payload on PATCH (it's in the URL filter already)
  if (method === 'PATCH') delete payload.id;
  const path = prop.id
    ? `/rest/v1/properties?id=eq.${prop.id}`
    : '/rest/v1/properties?select=id';
  const data = await req(method, path, payload, session);
  if (method === 'POST') return { id: newId, ...(data?.[0] || {}) };
  return prop;
}

export async function deleteProperty(session, id) {
  // Fetch property photos before deleting so we can remove from storage
  let photoPaths = [];
  try {
    const propData = await req('GET', `/rest/v1/properties?id=eq.${id}&select=photos,photo_url`, null, session);
    const p = propData?.[0];
    const urls = [...(Array.isArray(p?.photos) ? p.photos : []), ...(p?.photo_url ? [p.photo_url] : [])];
    photoPaths = [...new Set(urls)].map((url) => {
      const match = url.match(/property-photos\/(.+)$/);
      return match ? match[1] : null;
    }).filter(Boolean);
  } catch { /* ignore */ }

  await req('DELETE', `/rest/v1/offers?property_id=eq.${id}`, null, session);
  await req('DELETE', `/rest/v1/properties?id=eq.${id}`, null, session);

  // Delete photos from storage using authFetch (respects RLS + auto-refresh)
  if (photoPaths.length) {
    try {
      const res = await authFetch(
        `${SUPABASE_URL}/storage/v1/object/property-photos`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefixes: photoPaths }),
        },
        session
      );
      if (!res.ok) console.warn('Storage delete partial:', await res.text());
    } catch (e) { console.warn('Storage delete error:', e.message); }
  }
}

/* ─── Offers ─── */
export async function upsertOffer(session, { property_id, agency_id, deal_type, price }) {
  await req(
    'POST',
    '/rest/v1/rpc/upsert_manual_offer',
    { p_property_id:property_id, p_agency_id:agency_id, p_deal_type:deal_type, p_price:price },
    session
  );
}

/**
 * Transactionally create a new property + its first offer via the DB RPC.
 * Returns { property_id, offer_id }.
 */
export async function createPropertyWithOffer(session, {
  title, type, deal, district, address = '', area, front = 0, depth = 0, beds = 0,
  description = '', lat, lng, points = [], photo_url = null, photos = [],
  status = 'published', agency_id, price,
}) {
  return req(
    'POST',
    '/rest/v1/rpc/create_property_with_offer',
    {
      p_title: title,
      p_type: type,
      p_deal: deal,
      p_district: district,
      p_address: address,
      p_area: area,
      p_front: front,
      p_depth: depth,
      p_beds: beds,
      p_description: description,
      p_lat: lat,
      p_lng: lng,
      p_points: points,
      p_photo_url: photo_url || '',
      p_photos: photos,
      p_status: status,
      p_agency_id: agency_id,
      p_price: price,
    },
    session
  );
}

/* ─── Storage ─── */
export async function uploadPhoto(session, file, propertyId) {
  const uid = crypto.randomUUID().slice(0, 8);
  const path = `${session.user.id}/${propertyId || 'tmp'}-${Date.now()}-${uid}.jpg`;
  const res = await authFetch(
    `${SUPABASE_URL}/storage/v1/object/property-photos/${path}`,
    { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: file },
    session
  );
  if (!res.ok) throw new Error('Upload falhou: ' + (await res.text()));
  return `${SUPABASE_URL}/storage/v1/object/public/property-photos/${path}`;
}

// Uses the existing authenticated transport; importer tables enforce admin RLS.
export const syncAdminRequest = (session,method,path,body) => req(method,'/rest/v1/'+path,body,session);

/** Public, reduced price history for a published property; internal provenance remains private. */
export async function fetchPublicPriceHistory(propertyId){return req('POST','/rest/v1/rpc/get_public_price_history',{p_property_id:propertyId},null);}
