import assert from 'node:assert/strict';

const base = process.argv[2] || process.env.HYDROUC_TEST_URL || 'http://127.0.0.1:18888';
const admin = {
  uname: process.env.HYDROUC_TEST_ADMIN || 'alpha',
  password: process.env.HYDROUC_TEST_ADMIN_PASSWORD,
};
const member = {
  uname: process.env.HYDROUC_TEST_MEMBER || 'beta',
  password: process.env.HYDROUC_TEST_MEMBER_PASSWORD,
};
const invitee = {
  uname: process.env.HYDROUC_TEST_INVITEE || 'gamma',
  password: process.env.HYDROUC_TEST_INVITEE_PASSWORD,
};
for (const [role, account] of Object.entries({ admin, member, invitee })) {
  if (!account.password) {
    console.error(`missing password for ${role}: set HYDROUC_TEST_${role.toUpperCase()}_PASSWORD`);
    process.exit(2);
  }
}
const unique = Date.now().toString(36);
const voucher = `SMOKE-${unique}`;

async function login(account) {
  const response = await fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ uname: account.uname, password: account.password, rememberme: 'on' }),
  });
  assert.equal(response.status, 302, `${account.uname} could not log in`);
  const cookies = response.headers.getSetCookie?.() || [response.headers.get('set-cookie') || ''];
  assert.ok(cookies.some((item) => item.includes('hydro') || item.includes('sid')), 'login did not set a session cookie');
  return cookies.map((item) => item.split(';', 1)[0]).join('; ');
}

async function portal(cookie, action, payload = {}) {
  const response = await fetch(`${base}/api/portal/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  return { status: response.status, body };
}

async function ok(cookie, action, payload) {
  const result = await portal(cookie, action, payload);
  assert.equal(result.status, 200, `${action}: ${JSON.stringify(result.body)}`);
  return result.body;
}

const home = await fetch(`${base}/`, { headers: { Accept: 'text/html' } });
assert.equal(home.status, 200);
assert.match(await home.text(), /中国海洋大学程序设计集训队/);
const publicSite = await ok('', 'site');
assert.ok(publicSite.articles.length >= 2);
assert.ok(publicSite.awards.length >= 2);
assert.equal(publicSite.user, null);
assert.equal(publicSite.manager, false);

for (const path of ['/hydrouc/app.js', '/hydrouc/app.css', '/hydrouc/ouc.svg', '/p']) {
  const response = await fetch(`${base}${path}`);
  assert.equal(response.status, 200, `${path} returned ${response.status}`);
}

const adminCookie = await login(admin);
const memberCookie = await login(member);
const inviteeCookie = await login(invitee);
const adminSite = await ok(adminCookie, 'site');
assert.equal(adminSite.manager, true);
assert.equal(adminSite.user.id, 1001);

const profile = await ok(memberCookie, 'profile', {
  profile: { nick: `烟雾测试 ${unique}`, direction: '图论', showPage: true, showBio: true, phone: '13800000000' },
});
assert.equal(profile.nick, `烟雾测试 ${unique}`);
const refreshed = await ok(memberCookie, 'site');
assert.equal(refreshed.profile.nick, profile.nick);
assert.equal(refreshed.profile.phone, '13800000000');
assert.equal((await ok('', 'site')).profile, null, 'anonymous response must not include profile');

const formId = `smoke${unique}`;
await ok(adminCookie, 'admin', {
  op: 'saveForm',
  input: {
    id: formId,
    title: `集成验收报名 ${unique}`,
    intro: '自动化验收临时表单',
    mode: 'team',
    open: true,
    fields: [{ key: 'grade', label: '年级', type: 'text', required: true }],
  },
});
const entry = await ok(memberCookie, 'entry', {
  op: 'create',
  fid: formId,
  name: '集成验收队',
  others: invitee.uname,
  answers: { grade: '2026' },
});
assert.equal(entry.members.length, 2);
let inviteeSite = await ok(inviteeCookie, 'site');
assert.ok(inviteeSite.entries.some((item) => item.id === entry.id));
await ok(inviteeCookie, 'entry', { op: 'invite', id: entry.id, accept: true });
inviteeSite = await ok(inviteeCookie, 'site');
assert.equal(inviteeSite.entries.find((item) => item.id === entry.id).status, '已组队');

const queryId = `q${unique}`;
await ok(adminCookie, 'admin', {
  op: 'saveQuery',
  input: { id: queryId, title: `集成验收查询 ${unique}`, intro: '自动化验收', inputs: ['姓名', '学号'], voucher: true, open: true },
});
const imported = await ok(adminCookie, 'admin', {
  op: 'importVouchers',
  input: { id: queryId, text: `姓名,学号,结果\n验收员,${unique},${voucher}` },
});
assert.equal(imported.count, 1);
const found = await ok(memberCookie, 'search', {
  id: queryId,
  input: { 姓名: '验收员', 学号: unique },
});
assert.equal(found.voucher, voucher);
assert.equal((await portal(memberCookie, 'search', { id: queryId, input: { 姓名: '验收员', 学号: 'wrong' } })).status, 400);
assert.equal(JSON.stringify(await ok('', 'site')).includes(voucher), false, 'public site leaked voucher');

const upload = await ok(memberCookie, 'upload', {
  purpose: 'private',
  name: 'smoke.png',
  type: 'image/png',
  base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64'),
});
assert.match(upload.id, /^[a-f0-9]{32}$/);
assert.equal((await fetch(`${base}${upload.url}`)).status, 400, 'anonymous user read a private file');
const ownFile = await fetch(`${base}${upload.url}`, { headers: { Cookie: memberCookie } });
assert.equal(ownFile.status, 200);

console.log(JSON.stringify({
  ok: true,
  checks: ['homepage', 'assets', 'authentication', 'profile-privacy', 'form', 'team-invite', 'encrypted-query', 'private-file'],
  formId,
  queryId,
}, null, 2));
