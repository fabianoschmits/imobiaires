/**
 * ImobiAires — Automated Security & Integration Audit Tests
 * Reads SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY from env.
 * Always cleans up temporary test records in finally {}.
 */
import assert from 'node:assert/strict';

const SUPABASE_URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !ANON_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_ANON_KEY env vars');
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

  try {
    console.log('1. Creating two temporary test users...');
    sessA = await createTempUser(emailA, pass);
    sessB = await createTempUser(emailB, pass);
    assert.ok(sessA?.access_token, 'User A should have access_token');
    assert.ok(sessB?.access_token, 'User B should have access_token');

    console.log('2. Testing privilege escalation block on agency_members...');
    const privEsc = await req(
      `${SUPABASE_URL}/rest/v1/agency_members`,
      'POST',
      { agency_id: '00000000-0000-0000-0000-000000000000', user_id: sessA.user.id, role: 'admin' },
      sessA.access_token
    );
    assert.equal(privEsc.ok, false, 'Regular user must NOT be able to insert into agency_members directly');

    console.log('3. Testing transactional create_agency_with_owner RPC...');
    agA = await req(
      `${SUPABASE_URL}/rest/v1/rpc/create_agency_with_owner`,
      'POST',
      { p_name: `Audit Agency A ${ts}`, p_slug: `audit-a-${ts}`, p_owner_name: 'Owner A', p_creci: '12345', p_phone: '51999990001' },
      sessA.access_token
    );
    assert.equal(agA.ok, true, `RPC create_agency_with_owner failed: ${JSON.stringify(agA.data)}`);

    agB = await req(
      `${SUPABASE_URL}/rest/v1/rpc/create_agency_with_owner`,
      'POST',
      { p_name: `Audit Agency B ${ts}`, p_slug: `audit-b-${ts}`, p_owner_name: 'Owner B', p_creci: '54321', p_phone: '51999990002' },
      sessB.access_token
    );
    assert.equal(agB.ok, true, 'Agency B RPC should succeed');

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

    console.log('5. Testing cross-agency offer isolation...');
    const offerA = await req(
      `${SUPABASE_URL}/rest/v1/offers`,
      'POST',
      { property_id: propIdA, agency_id: agA.data.id, deal_type: 'Venda', price: 150000, status: 'published' },
      sessA.access_token
    );
    assert.equal(offerA.ok, true, 'Agency A should be able to create its own offer');

    const spoofOffer = await req(
      `${SUPABASE_URL}/rest/v1/offers`,
      'POST',
      { property_id: propIdA, agency_id: agA.data.id, deal_type: 'Venda', price: 999, status: 'published' },
      sessB.access_token
    );
    assert.equal(spoofOffer.ok, false, 'User B must NOT be able to create an offer for Agency A');

    console.log('6. Testing public fetchProperties with logo_url...');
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
    if (propIdA && sessA?.access_token) {
      await req(`${SUPABASE_URL}/rest/v1/properties?id=eq.${propIdA}`, 'DELETE', null, sessA.access_token).catch(() => {});
    }
    if (SERVICE_KEY) {
      if (agA?.data?.id) await req(`${SUPABASE_URL}/rest/v1/agencies?id=eq.${agA.data.id}`, 'DELETE', null, SERVICE_KEY).catch(() => {});
      if (agB?.data?.id) await req(`${SUPABASE_URL}/rest/v1/agencies?id=eq.${agB.data.id}`, 'DELETE', null, SERVICE_KEY).catch(() => {});
      if (sessA?.user?.id) await req(`${SUPABASE_URL}/auth/v1/admin/users/${sessA.user.id}`, 'DELETE', null, SERVICE_KEY).catch(() => {});
      if (sessB?.user?.id) await req(`${SUPABASE_URL}/auth/v1/admin/users/${sessB.user.id}`, 'DELETE', null, SERVICE_KEY).catch(() => {});
    }
  }
}

run().catch((err) => {
  console.error('AUDIT TEST FAILED:', err);
  process.exit(1);
});
