'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const core = require('../packages/hydrouc-site/lib/core');

const root = path.resolve(__dirname, '..');

test('公开站点种子只含已核验的公开内容', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(root, 'packages/hydrouc-site/content/site.json'), 'utf8'));
  assert.equal(seed.articles.length, 2);
  assert.equal(seed.awards.length, 2);
  assert.equal(seed.members.length, 0);
  assert.deepEqual(Object.keys(seed).sort(), ['articles', 'awards', 'capturedAt', 'members', 'schemaVersion', 'sections', 'source']);
  const serialized = JSON.stringify(seed);
  for (const forbidden of ['studentNo', 'phone', 'identities']) {
    assert.equal(serialized.includes(`\"${forbidden}\"`), false, `公开种子不得包含 ${forbidden}`);
  }
  assert.equal('queries' in seed, false);
  assert.ok(fs.statSync(path.join(root, 'packages/hydrouc-site/public/hydrouc/cacc-award.png')).size > 10000);
});

test('Hydro 内置导航保留右侧返回集训队入口', () => {
  const nav = fs.readFileSync(path.join(root, 'packages/hydrouc-site/templates/partials/nav.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'packages/hydrouc-site/public/hydrouc/hydro-nav.css'), 'utf8');
  assert.match(nav, /hydro-nav\.css/);
  assert.match(nav, /class="hydrouc-return" href="\/"/);
  assert.match(nav, /\/hydrouc\/ouc\.svg/);
  assert.match(nav, /返回集训队/);
  assert.ok(nav.indexOf('hydrouc-return-list') < nav.indexOf('nav__list--secondary'));
  assert.match(css, /\.nav__list--secondary\s*\{[^}]*margin-right/s);
});

test('Markdown 输出转义 HTML 并拒绝危险链接协议', () => {
  const html = core.renderMarkdown('### 标题\n\n<script>alert(1)</script> [坏链接](javascript:alert(1)) [官网](https://example.com/a?b=1&c=2) **重点**');
  assert.match(html, /<h4>标题<\/h4>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/);
  assert.match(html, /<strong>重点<\/strong>/);
});

test('资料清洗限制长度、格式与公开字段', () => {
  const profile = core.normalizeProfile({
    nick: ' 小林 ', email: 'lin@example.com', phone: '+86 1234567', github: 'https://github.com/example',
    showPage: true, showBio: false, unexpected: 'not-persisted',
  });
  assert.equal(profile.nick, '小林');
  assert.equal(profile.unexpected, undefined);
  assert.equal(profile.showPage, true);
  assert.deepEqual(core.publicProfile(7, { ...profile, showPage: false }), null);
  const publicView = core.publicProfile(7, { ...profile, showPage: true });
  assert.equal(publicView.bio, '');
  assert.equal(publicView.blog, '');
  assert.throws(() => core.normalizeProfile({ email: 'bad' }), /格式不正确/);
  assert.throws(() => core.normalizeProfile({ blog: 'javascript:alert(1)' }), /http/);
});

test('身份申请按类别校验并移除未授权字段', () => {
  const student = core.normalizeApplication({ kind: 'student', data: { name: '张三', studentNo: '001', role: 'admin' } });
  assert.deepEqual(student.data, { name: '张三', studentNo: '001' });
  assert.throws(() => core.normalizeApplication({ kind: 'student', data: { name: '张三' } }), /必填/);
  const award = core.normalizeApplication({ kind: 'award', data: { year: '2027', contest: 'CACC', award: '二等奖' } });
  assert.equal(award.data.contest, 'CACC');
});

test('报名创建校验必填字段、组队状态与撤回权限', () => {
  const form = core.normalizeForm({
    title: '校内赛报名', mode: 'team', fields: [
      { key: 'grade', label: '年级', type: 'select', options: ['2026', '2027'], required: true },
      { key: 'contact', label: '联系方式', required: true },
    ],
  });
  const entry = core.normalizeEntry(form, { name: '海大一队', others: ['2'], answers: { grade: '2026', contact: 'secret@example.com' } }, 1, 100);
  assert.deepEqual(entry.members, ['1', '2']);
  assert.equal(entry.status, '组队中');
  core.entryTransition(entry, 2, 'invite', true);
  assert.equal(entry.status, '已组队');
  assert.throws(() => core.entryTransition(entry, 3, 'withdraw', false), /不能撤回/);
  core.entryTransition(entry, 1, 'withdraw', false);
  assert.equal(entry.status, '已撤回');
  assert.throws(() => core.normalizeEntry(form, { name: '缺字段', answers: { grade: '2026' } }, 1, 100), /联系方式/);
});

test('查询数据按规范化字段完全匹配，CSV 支持表头与引号', () => {
  const query = { inputs: ['姓名', '学号', '联系方式'] };
  const record = core.normalizeQueryRecord({
    queryId: 'q1',
    identities: { 姓名: '张 三', 学号: '００１', 联系方式: '123-4567' },
    voucher: 'ONLY-FOR-ME',
  });
  assert.ok(core.matchVoucherRecord([record], query, { 姓名: '张三', 学号: '001', 联系方式: '123-4567' }));
  assert.equal(core.matchVoucherRecord([record], query, { 姓名: '张三', 学号: '002', 联系方式: '123-4567' }), null);
  const records = core.parseVoucherLines('q1', query.inputs, '姓名,学号,联系方式,兑换码\n"张,三",001,1234567,ABC\n李四,002,7654321,DEF');
  assert.equal(records.length, 2);
  assert.equal(records[0].identities.姓名, '张,三');
  assert.throws(() => core.parseVoucherLines('q1', query.inputs, '姓名,学号,联系方式,兑换码\n缺一列'), /应为 3 项/);
});

test('公开查询对象不会序列化兑换码或身份数据', () => {
  const source = fs.readFileSync(path.join(root, 'packages/hydrouc-site/lib/store.js'), 'utf8');
  const publicQuerySource = source.slice(source.indexOf('function publicQuery'), source.indexOf('function publicMember'));
  assert.doesNotMatch(publicQuerySource, /identities|records|voucher:\s*doc\./);
  assert.match(publicQuerySource, /voucher:\s*!!doc\.voucher/);
});

test('兑换码以身份派生密钥加密，错误身份无法解密', async () => {
  const query = { id: 'query-1', inputs: ['姓名', '学号', '联系方式'] };
  const vault = await core.encryptVoucherRecords('query-1', query.inputs, [{
    identities: { 姓名: '张三', 学号: '001', 联系方式: '1234567' },
    voucher: 'ONLY-FOR-ZHANG',
  }]);
  assert.equal(JSON.stringify(vault).includes('ONLY-FOR-ZHANG'), false);
  assert.equal(JSON.stringify(vault).includes('张三'), false);
  assert.equal(await core.decryptVoucher(vault, query, { 姓名: '张三', 学号: '001', 联系方式: '1234567' }), 'ONLY-FOR-ZHANG');
  assert.equal(await core.decryptVoucher(vault, query, { 姓名: '张三', 学号: '002', 联系方式: '1234567' }), null);
});
