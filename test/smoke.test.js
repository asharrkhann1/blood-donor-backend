const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const IDS = {
  adminAuth: '11111111-1111-4111-8111-111111111111',
  adminProfile: '11111111-1111-4111-8111-111111111112',
  userAuth: '22222222-2222-4222-8222-222222222221',
  userProfile: '22222222-2222-4222-8222-222222222222',
  donorAuth: '33333333-3333-4333-8333-333333333331',
  donorProfile: '33333333-3333-4333-8333-333333333332',
  pendingDonorProfile: '44444444-4444-4444-8444-444444444442',
  oNegDonorProfile: '55555555-5555-4555-8555-555555555552',
  requestOpen: '66666666-6666-4666-8666-666666666661',
  connectionPending: '77777777-7777-4777-8777-777777777771',
};

function createFakeDb() {
  const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date().toISOString();

  const tables = {
    profiles: [
      {
        id: IDS.adminProfile,
        auth_user_id: IDS.adminAuth,
        full_name: 'Admin User',
        phone: '03000000001',
        role: 'admin',
        blood_group: 'O+',
        karachi_area: 'Clifton',
        is_verified: true,
        last_donation_date: null,
        last_active_at: nowIso,
        created_at: nowIso,
      },
      {
        id: IDS.userProfile,
        auth_user_id: IDS.userAuth,
        full_name: 'Recipient User',
        phone: '03000000002',
        role: 'user',
        blood_group: 'A+',
        karachi_area: 'Gulshan-e-Iqbal',
        is_verified: false,
        last_donation_date: null,
        last_active_at: nowIso,
        created_at: nowIso,
      },
      {
        id: IDS.donorProfile,
        auth_user_id: IDS.donorAuth,
        full_name: 'Verified A+ Donor',
        phone: '03000000003',
        role: 'donor',
        blood_group: 'A+',
        karachi_area: 'Gulshan-e-Iqbal',
        is_verified: true,
        is_available_today: true,
        last_donation_date: null,
        last_active_at: nowIso,
        created_at: nowIso,
      },
      {
        id: IDS.oNegDonorProfile,
        auth_user_id: '55555555-5555-4555-8555-555555555551',
        full_name: 'Verified O- Donor',
        phone: '03000000004',
        role: 'donor',
        blood_group: 'O-',
        karachi_area: 'Gulshan-e-Iqbal',
        is_verified: true,
        is_available_today: true,
        last_donation_date: nowIso.slice(0, 10),
        last_active_at: '2020-01-01T00:00:00.000Z',
        created_at: nowIso,
      },
      {
        id: IDS.pendingDonorProfile,
        auth_user_id: '44444444-4444-4444-8444-444444444441',
        full_name: 'Pending Donor',
        phone: '03000000005',
        role: 'donor',
        blood_group: 'B+',
        karachi_area: 'DHA',
        is_verified: false,
        is_available_today: true,
        last_donation_date: null,
        last_active_at: nowIso,
        created_at: nowIso,
      },
    ],
    blood_requests: [
      {
        id: IDS.requestOpen,
        user_id: IDS.userProfile,
        patient_name: 'Patient Zero',
        blood_group: 'A+',
        units_needed: 2,
        hospital: 'Aga Khan',
        karachi_area: 'Gulshan-e-Iqbal',
        urgency: 'Urgent',
        contact_phone: '03000000002',
        status: 'Active',
        created_at: nowIso,
        expires_at: futureIso,
      },
    ],
    connection_requests: [
      {
        id: IDS.connectionPending,
        user_id: IDS.userProfile,
        donor_id: IDS.donorProfile,
        blood_request_id: IDS.requestOpen,
        message: 'Need help',
        status: 'Pending',
        created_at: nowIso,
        expires_at: futureIso,
        responded_at: null,
      },
    ],
    messages: [],
  };

  function getRows(tableName) {
    if (tableName === 'donor_directory_view') {
      return tables.profiles
        .filter((p) => p.role === 'donor' && p.is_verified === true)
        .map((p) => ({ ...p }));
    }
    return tables[tableName];
  }

  class QueryBuilder {
    constructor(tableName) {
      this.tableName = tableName;
      this.filters = [];
      this.orders = [];
      this.action = 'select';
      this.payload = null;
      this.singleMode = null;
    }

    select() { return this; }
    insert(payload) { this.action = 'insert'; this.payload = payload; return this; }
    update(payload) { this.action = 'update'; this.payload = payload; return this; }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this; }
    in(col, vals) { this.filters.push((r) => vals.includes(r[col])); return this; }
    gt(col, val) { this.filters.push((r) => r[col] > val); return this; }
    ilike(col, val) {
      const target = String(val).replace(/\\%/g, '%').replace(/\\_/g, '_').toLowerCase();
      this.filters.push((r) => String(r[col] || '').toLowerCase() === target);
      return this;
    }
    or(expr) {
      const parts = expr.split(',').map((p) => p.split('.'));
      this.filters.push((r) => parts.some(([col, op, val]) => op === 'eq' && r[col] === val));
      return this;
    }
    order(col, { ascending = true } = {}) {
      this.orders.push({ col, ascending });
      return this;
    }
    maybeSingle() { this.singleMode = 'maybe'; return this.exec(); }
    single() { this.singleMode = 'single'; return this.exec(); }

    then(resolve, reject) {
      return this.exec().then(resolve, reject);
    }

    async exec() {
      const rows = getRows(this.tableName);
      const match = (r) => this.filters.every((fn) => fn(r));

      if (this.action === 'insert') {
        const row = {
          id: `${Date.now()}-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`.slice(-36),
          created_at: new Date().toISOString(),
          ...this.payload,
        };
        rows.push(row);
        return { data: this.singleMode ? row : [row], error: null };
      }

      if (this.action === 'update') {
        const updated = [];
        for (let i = 0; i < rows.length; i += 1) {
          if (match(rows[i])) {
            rows[i] = { ...rows[i], ...this.payload };
            updated.push(rows[i]);
          }
        }
        if (this.singleMode === 'single') return { data: updated[0] || null, error: null };
        if (this.singleMode === 'maybe') return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      let result = rows.filter(match).map((r) => ({ ...r }));
      for (let i = this.orders.length - 1; i >= 0; i -= 1) {
        const { col, ascending } = this.orders[i];
        result.sort((a, b) => {
          if (a[col] === b[col]) return 0;
          if (a[col] === undefined || a[col] === null) return 1;
          if (b[col] === undefined || b[col] === null) return -1;
          return (a[col] < b[col] ? -1 : 1) * (ascending ? 1 : -1);
        });
      }

      if (this.singleMode === 'maybe') return { data: result[0] || null, error: null };
      if (this.singleMode === 'single') return { data: result[0] || null, error: null };
      return { data: result, error: null };
    }
  }

  return {
    auth: {
      async getUser(token) {
        const map = {
          'admin-token': { id: IDS.adminAuth },
          'user-token': { id: IDS.userAuth },
          'donor-token': { id: IDS.donorAuth },
        };
        if (map[token]) return { data: { user: map[token] }, error: null };
        return { data: { user: null }, error: { message: 'Invalid token' } };
      },
    },
    from(tableName) {
      return new QueryBuilder(tableName);
    },
  };
}

const supabaseModule = require('../lib/supabase');
const fakeDb = createFakeDb();
supabaseModule.supabase = fakeDb;
supabaseModule.getDbClient = () => fakeDb;

const app = require('../app');

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('GET /api/donors filters verified donors by compatibility and karachi_area with flags', async () => {
  const res = await fetch(`${baseUrl}/api/donors?blood_group=A%2B&compatible=true&karachi_area=Gulshan-e-Iqbal`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.count, 2);
  assert.equal(body.data.every((d) => d.is_verified === true), true);
  const oNeg = body.data.find((d) => d.id === IDS.oNegDonorProfile);
  const aPos = body.data.find((d) => d.id === IDS.donorProfile);
  assert.equal(oNeg.on_cooldown, true);
  assert.equal(oNeg.active_today, false);
  assert.equal(aPos.on_cooldown, false);
  assert.equal(aPos.active_today, true);
});

test('admin pending donors and verify workflow enforces admin role', async () => {
  const nonAdmin = await fetch(`${baseUrl}/api/admin/donors/pending`, {
    headers: { Authorization: 'Bearer user-token' },
  });
  assert.equal(nonAdmin.status, 403);

  const pendingRes = await fetch(`${baseUrl}/api/admin/donors/pending`, {
    headers: { Authorization: 'Bearer admin-token' },
  });
  assert.equal(pendingRes.status, 200);
  const pendingBody = await pendingRes.json();
  assert.equal(pendingBody.count, 1);

  const approveRes = await fetch(`${baseUrl}/api/admin/donors/${IDS.pendingDonorProfile}/verify`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ approved: true }),
  });
  assert.equal(approveRes.status, 200);
  const approveBody = await approveRes.json();
  assert.equal(approveBody.action, 'approved');
  assert.equal(approveBody.donor.is_verified, true);
});

test('POST /api/donors/:id/complete-donation sets last_donation_date to today and cooldown', async () => {
  const res = await fetch(`${baseUrl}/api/donors/${IDS.donorProfile}/complete-donation`, {
    method: 'POST',
    headers: { Authorization: 'Bearer donor-token' },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.last_donation_date, new Date().toISOString().slice(0, 10));
  assert.equal(body.data.on_cooldown, true);
  assert.equal(body.data.cooldown_days_remaining, 90);
});

test('blood requests list, create (48h expiry), and fulfill', async () => {
  const createRes = await fetch(`${baseUrl}/api/requests`, {
    method: 'POST',
    headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      patient_name: 'Ali',
      blood_group: 'O+',
      units_needed: 2,
      hospital: 'LNH',
      karachi_area: 'PECHS',
      contact_phone: '03001112233',
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()).data;
  const diffHours = (new Date(created.expires_at) - Date.now()) / (60 * 60 * 1000);
  assert.equal(diffHours > 47.9 && diffHours <= 48.1, true);

  const listRes = await fetch(`${baseUrl}/api/requests`);
  assert.equal(listRes.status, 200);
  assert.equal((await listRes.json()).count, 2);

  const fulfillRes = await fetch(`${baseUrl}/api/requests/${created.id}/fulfill`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer user-token' },
  });
  assert.equal(fulfillRes.status, 200);
  assert.equal((await fulfillRes.json()).data.status, 'Fulfilled');
});

test('connections create, list by user/donor, and respond', async () => {
  const createRes = await fetch(`${baseUrl}/api/connections`, {
    method: 'POST',
    headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ donor_id: IDS.donorProfile, message: 'Urgent help' }),
  });
  assert.equal(createRes.status, 201);

  const userConns = await fetch(`${baseUrl}/api/connections/user/${IDS.userProfile}`, {
    headers: { Authorization: 'Bearer user-token' },
  });
  assert.equal(userConns.status, 200);
  assert.equal((await userConns.json()).count >= 2, true);

  const donorConns = await fetch(`${baseUrl}/api/connections/donor/${IDS.donorProfile}`, {
    headers: { Authorization: 'Bearer donor-token' },
  });
  assert.equal(donorConns.status, 200);

  const respondRes = await fetch(`${baseUrl}/api/connections/${IDS.connectionPending}/respond`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer donor-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'Accepted' }),
  });
  assert.equal(respondRes.status, 200);
  assert.equal((await respondRes.json()).data.status, 'Accepted');
});

test('request messages allow verified donors on open requests and block non-donors', async () => {
  const nonDonor = await fetch(`${baseUrl}/api/requests/${IDS.requestOpen}/messages`, {
    method: 'POST',
    headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'Hello' }),
  });
  assert.equal(nonDonor.status, 403);

  const donorMsg = await fetch(`${baseUrl}/api/requests/${IDS.requestOpen}/messages`, {
    method: 'POST',
    headers: { Authorization: 'Bearer donor-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'I can donate today' }),
  });
  assert.equal(donorMsg.status, 201);

  const listRes = await fetch(`${baseUrl}/api/requests/${IDS.requestOpen}/messages`, {
    headers: { Authorization: 'Bearer user-token' },
  });
  assert.equal(listRes.status, 200);
  assert.equal((await listRes.json()).count, 1);
});

test('malformed JSON returns 400 and server stays healthy', async () => {
  const bad = await fetch(`${baseUrl}/api/requests`, {
    method: 'POST',
    headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
    body: '{invalid',
  });
  assert.equal(bad.status, 400);

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
});
