/**
 * ImobiAires – Supabase client wrapper
 * Uses the anon key (safe for browser). RLS enforces access control.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './env.js';

const H = (extra = {}) => ({
  apikey: SUPABASE_ANON_KEY,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
  ...extra,
});

function authHeader(session) {
  return session?.access_token ? { Authorization: 'Bearer ' + session.access_token } : {};
}

async function req(method, path, body, session, extraHeaders = {}) {
  const res = await fetch(SUPABASE_URL + path, {
    method,
    headers: { ...H(authHeader(session)), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Supabase ${method} ${path} → ${res.status}: ${err}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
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
  await fetch(SUPABASE_URL + '/auth/v1/logout', {
    method: 'POST',
    headers: H(authHeader(session)),
  });
}

export async function getUser(session) {
  if (!session?.access_token) return null;
  const res = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: H(authHeader(session)) });
  if (!res.ok) return null;
  return res.json();
}

/* ─── Admin check ─── */
export async function isAdmin(session) {
  if (!session) return false;
  const user = await getUser(session);
  return user?.email === 'fabiano.schmits@outlook.com';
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
  // Only include logo_url if column exists (migration has been applied)
  if (logo_url !== undefined) payload.logo_url = logo_url;
  // Try with logo_url first, fall back without it if column doesn't exist yet
  try {
    const data = await req(
      'PATCH',
      `/rest/v1/agencies?id=eq.${encodeURIComponent(agencyId)}&select=id,name,slug,phone,owner_name,creci,logo_url`,
      payload,
      session
    );
    return data?.[0] || null;
  } catch {
    // Column might not exist yet — retry without logo_url
    delete payload.logo_url;
    const data = await req(
      'PATCH',
      `/rest/v1/agencies?id=eq.${encodeURIComponent(agencyId)}&select=id,name,slug,phone,owner_name,creci`,
      payload,
      session
    );
    return data?.[0] || null;
  }
}

export async function updatePassword(session, password) {
  const res = await fetch(SUPABASE_URL + '/auth/v1/user', {
    method: 'PUT',
    headers: H(authHeader(session)),
    body: JSON.stringify({ password }),
  });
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
  return req(
    'GET',
    `/rest/v1/properties?status=eq.published&select=*,offers!inner(id,price,deal_type,agency_id,agencies(name,phone,creci,slug,logo_url))&offers.agency_id=eq.${encodeURIComponent(agencyId)}&order=created_at.desc`,
    null,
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
  return req(
    'GET',
    '/rest/v1/properties?status=eq.published&select=*,offers(id,price,deal_type,agency_id,agencies(name,phone,creci,slug,logo_url))&order=created_at.desc',
    null,
    null
  );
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
    return req(
      'GET',
      '/rest/v1/properties?select=*,offers(id,price,deal_type,agency_id,agencies(name,phone))&order=created_at.desc',
      null,
      session
    );
  }
  // Regular agency: only properties created by this user
  return req(
    'GET',
    `/rest/v1/properties?created_by=eq.${session.user.id}&select=*,offers(id,price,deal_type,agency_id,agencies(name,phone))&order=created_at.desc`,
    null,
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

  // Delete photos from storage
  if (photoPaths.length) {
    try {
      await fetch(`${SUPABASE_URL}/storage/v1/object/property-photos`, {
        method: 'DELETE',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: photoPaths }),
      });
    } catch { /* non-critical */ }
  }
}

/* ─── Offers ─── */
export async function upsertOffer(session, { property_id, agency_id, deal_type, price }) {
  await req(
    'POST',
    '/rest/v1/offers?on_conflict=property_id,agency_id',
    { property_id, agency_id, deal_type, price, status: 'published' },
    session,
    { Prefer: 'resolution=merge-duplicates,return=representation' }
  );
}

/* ─── Storage ─── */
export async function uploadPhoto(session, file, propertyId) {
  const path = `${session.user.id}/${propertyId || 'tmp'}-${Date.now()}.jpg`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/property-photos/${path}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + session.access_token,
      'Content-Type': 'image/jpeg',
    },
    body: file,
  });
  if (!res.ok) throw new Error('Upload falhou: ' + (await res.text()));
  return `${SUPABASE_URL}/storage/v1/object/public/property-photos/${path}`;
}
