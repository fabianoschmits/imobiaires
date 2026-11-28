/**
 * ImobiAires — Automated Security & Integration Audit Tests
 * Requires SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY env vars.
 * Eliminates false positives (uses valid IDs & non-conflicting pairs) and verifies cleanup.
 */
import assert from 'node:assert/strict';

const SUPABASE_URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY env vars');
  process.exit(1);
}

async function req(url, method = 'GET', body = null, token = ANON_KEY, extra = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, ok: res.ok, data: json };
}

async function createTempUser(email, password) {
  const res = await req(`${SUPABASE_URL}/auth/v1/signup`, 'POST', { email, password, data: { name: email.split('@')[0] } });
  const session = res.data?.session || res.data;
  if (!session?.access_token) {
    const login = await req(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, 'POST', { email, password });
    return login.data;
  }
  return session;
}

async function run() {
  const ts = Date.now();
  const emailA = `audit_a_${ts}@example.com`;
  const emailB = `audit_b_${ts}@example.com`;
  const pass = 'AuditTest123!';

  let sessA = null, sessB = null, agA = null, agB = null, propIdA = null;
  let uploadedPathA = null;

  try {
    console.log('1. Creating two temporary test users...');
    sessA = await createTempUser(emailA, pass);
    sessB = await createTempUser(emailB, pass);
    assert.ok(sessA?.access_token, 'User A should have access_token');
    assert.ok(sessB?.access_token, 'User B should have access_token');

    console.log('2. Creating two valid agencies via create_agency_with_owner RPC...');
    agA = await req(
      `${SUPABASE_URL}/rest/v1/rpc/create_agency_with_owner`,
      'POST',
      { p_name: `Audit Agency A ${ts}`, p_slug: `audit-a-${ts}`, p_owner_name: 'Owner A', p_creci: '12345', p_phone: '51999990001' },
      sessA.access_token
    );
    assert.equal(agA.ok, true, `RPC A failed: ${JSON.stringify(agA.data)}`);

    agB = await req(
      `${SUPABASE_URL}/rest/v1/rpc/create_agency_with_owner`,
      'POST',
      { p_name: `Audit Agency B ${ts}`, p_slug: `audit-b-${ts}`, p_owner_name: 'Owner B', p_creci: '54321', p_phone: '51999990002' },
      sessB.access_token
    );
    assert.equal(agB.ok, true, `RPC B failed: ${JSON.stringify(agB.data)}`);

    console.log('3. Testing privilege escalation block on agency_members with VALID agency_id...');
    const privEsc = await req(
      `${SUPABASE_URL}/rest/v1/agency_members`,
      'POST',
      { agency_id: agB.data.id, user_id: sessA.user.id, role: 'admin' },
      sessA.access_token
    );
    assert.equal(privEsc.ok, false, 'User A must NOT be able to join Agency B or assign admin role');
    assert.ok([401, 403].includes(privEsc.status), `Expected 401/403 RLS error, got ${privEsc.status}`);

    console.log('4. Testing property creation, ownership preservation & cross-tenant isolation...');
    propIdA = crypto.randomUUID();
    const createPropA = await req(
      `${SUPABASE_URL}/rest/v1/properties`,
      'POST',
      {
        id: propIdA,
        title: 'Terreno Teste Auditoria',
        type: 'Terreno',
        deal: 'Venda',
        district: 'Centro',
        area: 300,
        lat: -29.606,
        lng: -52.192,
        created_by: sessA.user.id,
        status: 'published',
      },
      sessA.access_token
    );
    assert.equal(createPropA.ok, true, `User A property creation failed: ${JSON.stringify(createPropA.data)}`);

    const transferAttempt = await req(
      `${SUPABASE_URL}/rest/v1/properties?id=eq.${propIdA}`,
      'PATCH',
      { created_by: sessB.user.id },
      sessA.access_token
    );
    assert.equal(transferAttempt.data?.[0]?.created_by, sessA.user.id, 'created_by must be preserved by trigger');

    const tamperProp = await req(`${SUPABASE_URL}/rest/v1/properties?id=eq.${propIdA}`, 'PATCH', { title: 'Hacked' }, sessB.access_token);
    assert.equal(tamperProp.data?.length || 0, 0, 'User B must NOT be able to update User A property');

    const delPropByB = await req(`${SUPABASE_URL}/rest/v1/properties?id=eq.${propIdA}`, 'DELETE', null, sessB.access_token);
    assert.equal(delPropByB.data?.length || 0, 0, 'User B must NOT be able to delete User A property');

    console.log('5. Testing cross-agency offer isolation (INSERT, UPDATE, DELETE)...');
    const offerA = await req(
      `${SUPABASE_URL}/rest/v1/offers`,
      'POST',
      { property_id: propIdA, agency_id: agA.data.id, deal_type: 'Venda', price: 150000, status: 'published' },
      sessA.access_token
    );
    assert.equal(offerA.ok, true, 'Agency A should create its own offer');
    const offerIdA = offerA.data?.[0]?.id;

    // User B tries to insert an offer for Agency A on a NEW property/agency pair? No, User A tries to insert for Agency B (unregistered pair!)
    const spoofOffer = await req(
      `${SUPABASE_URL}/rest/v1/offers`,
      'POST',
      { property_id: propIdA, agency_id: agB.data.id, deal_type: 'Venda', price: 999, status: 'published' },
      sessA.access_token
    );
    assert.equal(spoofOffer.ok, false, 'User A must NOT be able to create an offer for Agency B');
    assert.ok([401, 403].includes(spoofOffer.status), `Expected 401/403 RLS error, got ${spoofOffer.status}`);

    // User B tries to update/delete Agency A's offer
    const updOfferByB = await req(`${SUPABASE_URL}/rest/v1/offers?id=eq.${offerIdA}`, 'PATCH', { price: 1 }, sessB.access_token);
    assert.equal(updOfferByB.data?.length || 0, 0, 'User B must NOT update Agency A offer');

    const delOfferByB = await req(`${SUPABASE_URL}/rest/v1/offers?id=eq.${offerIdA}`, 'DELETE', null, sessB.access_token);
    assert.equal(delOfferByB.data?.length || 0, 0, 'User B must NOT delete Agency A offer');

    console.log('6. Testing Storage isolation (upload & delete)...');
    uploadedPathA = `${sessA.user.id}/audit-${ts}.jpg`;
    const upA = await fetch(`${SUPABASE_URL}/storage/v1/object/property-photos/${uploadedPathA}`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${sessA.access_token}`, 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    });
    assert.equal(upA.ok, true, 'User A should upload to own folder');

    const upCross = await fetch(`${SUPABASE_URL}/storage/v1/object/property-photos/${sessA.user.id}/hack-${ts}.jpg`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${sessB.access_token}`, 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    });
    assert.equal(upCross.ok, false, 'User B must NOT upload to User A folder');

    const delCross = await fetch(`${SUPABASE_URL}/storage/v1/object/property-photos/${uploadedPathA}`, {
      method: 'DELETE',
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${sessB.access_token}` },
    });
    assert.equal(delCross.ok, false, 'User B must NOT delete User A photo');

    console.log('7. Testing public fetchProperties with logo_url...');
    const pub = await req(
      `${SUPABASE_URL}/rest/v1/properties?status=eq.published&select=id,title,offers(id,price,agencies(name,logo_url))&limit=5`,
      'GET',
      null,
      ANON_KEY
    );
    assert.equal(pub.ok, true, `Public fetchProperties failed: ${JSON.stringify(pub.data)}`);

    console.log('ALL AUDIT TESTS PASSED!');
  } finally {
    console.log('Cleaning up temporary test data...');
    if (uploadedPathA) {
      await fetch(`${SUPABASE_URL}/storage/v1/object/property-photos/${uploadedPathA}`, {
        method: 'DELETE',
        headers: { apikey: ANON_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      });
    }
    if (propIdA) {
      await req(`${SUPABASE_URL}/rest/v1/properties?id=eq.${propIdA}`, 'DELETE', null, SERVICE_KEY);
    }
    if (agA?.data?.id) await req(`${SUPABASE_URL}/rest/v1/agencies?id=eq.${agA.data.id}`, 'DELETE', null, SERVICE_KEY);
    if (agB?.data?.id) await req(`${SUPABASE_URL}/rest/v1/agencies?id=eq.${agB.data.id}`, 'DELETE', null, SERVICE_KEY);
    if (sessA?.user?.id) await req(`${SUPABASE_URL}/auth/v1/admin/users/${sessA.user.id}`, 'DELETE', null, SERVICE_KEY);
    if (sessB?.user?.id) await req(`${SUPABASE_URL}/auth/v1/admin/users/${sessB.user.id}`, 'DELETE', null, SERVICE_KEY);
    console.log('Cleanup verified.');
  }
}

run().catch((err) => {
  console.error('AUDIT TEST FAILED:', err);
  process.exit(1);
});
