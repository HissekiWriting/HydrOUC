'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);

const LIMITS = Object.freeze({
  short: 120,
  text: 4000,
  body: 50000,
  answers: 60,
  collection: 2000,
  imports: 5000,
});

const APPLICATION_KINDS = Object.freeze(['student', 'member', 'award']);
const ENTRY_DECISIONS = Object.freeze(['accepted', 'rejected', 'withdrawn']);
const FORM_MODES = Object.freeze(['solo', 'team', 'open']);
const PROFILE_FIELDS = Object.freeze([
  'nick', 'avatar', 'school', 'campus', 'college', 'major', 'grade', 'className',
  'phone', 'email', 'qq', 'shirt', 'codeforces', 'atcoder', 'nowcoder', 'luogu',
  'vjudge', 'bio', 'direction', 'github', 'blog',
]);
const PRIVATE_PROFILE_FIELDS = Object.freeze(['phone', 'email', 'qq', 'shirt']);

class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
    this.status = 400;
  }
}

function token(bytes = 12) {
  return crypto.randomBytes(bytes).toString('hex');
}

function cleanString(value, max = LIMITS.short, { required = false, multiline = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') value = String(value);
  let text = value.replace(/\r\n?/g, '\n').trim();
  if (!multiline) text = text.replace(/[\n\t]+/g, ' ');
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  if (required && !text) throw new InputError('缺少必填内容');
  if (text.length > max) throw new InputError(`内容不能超过 ${max} 个字符`);
  return text;
}

function cleanBoolean(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
}

function cleanInteger(value, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const result = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(result) || result < min || result > max) throw new InputError('数字超出允许范围');
  return result;
}

function normalizeKey(value) {
  return cleanString(value, LIMITS.short).normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/\s+/g, '');
}

function safeHttpUrl(value) {
  const text = cleanString(value, 500);
  if (!text) return '';
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.href;
  } catch {
    return '';
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(raw) {
  let text = escapeHtml(cleanString(raw, LIMITS.body, { multiline: true }));
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_all, label, url) => {
    const href = safeHttpUrl(url.replace(/&amp;/g, '&'));
    return href ? `<a href="${escapeHtml(href)}" rel="noreferrer noopener" target="_blank">${label}</a>` : label;
  });
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[\s（(])(https?:\/\/[^\s<]+)/g, (_all, prefix, url) => {
    const href = safeHttpUrl(url.replace(/&amp;/g, '&').replace(/[，。；]+$/, ''));
    return href ? `${prefix}<a href="${escapeHtml(href)}" rel="noreferrer noopener" target="_blank">${escapeHtml(href)}</a>` : `${prefix}${url}`;
  });
  return text;
}

function renderMarkdown(raw) {
  const source = cleanString(raw, LIMITS.body, { multiline: true });
  if (!source) return '';
  const lines = source.split('\n');
  const html = [];
  let paragraph = [];
  const flush = () => {
    if (!paragraph.length) return;
    html.push(`<p>${paragraph.map(renderInlineMarkdown).join('<br>')}</p>`);
    paragraph = [];
  };
  for (const line of lines) {
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      const level = Math.min(4, heading[1].length + 1);
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
    } else if (!line.trim()) {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return html.join('\n');
}

function normalizeProfile(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('资料格式错误');
  const result = {};
  for (const key of PROFILE_FIELDS) {
    if (!(key in input)) continue;
    const max = ['bio'].includes(key) ? LIMITS.text : key === 'avatar' ? 240 : LIMITS.short;
    result[key] = cleanString(input[key], max, { multiline: key === 'bio' });
  }
  for (const key of ['phone', 'email']) {
    if (!result[key]) continue;
    if (key === 'email' ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result[key]) : !/^[0-9+()\-\s]{5,30}$/.test(result[key])) {
      throw new InputError(`${key === 'email' ? '邮箱' : '联系方式'}格式不正确`);
    }
  }
  for (const key of ['github', 'blog']) {
    if (result[key] && !safeHttpUrl(result[key])) throw new InputError('链接必须是 http 或 https 地址');
  }
  for (const key of ['showPage', 'showPhoto', 'showBio', 'showName']) {
    if (key in input) result[key] = cleanBoolean(input[key]);
  }
  return result;
}

function publicProfile(uid, profile = {}) {
  if (!profile.showPage) return null;
  return {
    id: String(uid),
    name: profile.nick || `用户 ${uid}`,
    avatar: profile.showPhoto ? profile.avatar || '' : '',
    direction: profile.showBio ? profile.direction || '' : '',
    bio: profile.showBio ? profile.bio || '' : '',
    github: profile.showBio ? profile.github || '' : '',
    blog: profile.showBio ? profile.blog || '' : '',
  };
}

function normalizeApplication(input = {}) {
  const kind = cleanString(input.kind, 20);
  if (!APPLICATION_KINDS.includes(kind)) throw new InputError('认证类别无效');
  const data = input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? input.data : {};
  const normalized = {};
  const keys = kind === 'student'
    ? ['name', 'studentNo']
    : kind === 'member'
      ? ['status', 'grade', 'joinedAt', 'leftAt', 'experience']
      : ['year', 'contest', 'award', 'team', 'members'];
  for (const key of keys) normalized[key] = cleanString(data[key], ['experience', 'members'].includes(key) ? LIMITS.text : LIMITS.short, { multiline: ['experience'].includes(key) });
  if (kind === 'student' && (!normalized.name || !normalized.studentNo)) throw new InputError('姓名和学号为必填项');
  if (kind === 'member' && !['现任', '历届'].includes(normalized.status)) throw new InputError('队员状态无效');
  if (kind === 'award' && (!normalized.year || !normalized.contest || !normalized.award)) throw new InputError('年份、赛事和奖项为必填项');
  return {
    kind,
    data: normalized,
    note: cleanString(input.note, LIMITS.text, { multiline: true }),
    file: cleanString(input.file, 80),
  };
}

function normalizeForm(input = {}) {
  const title = cleanString(input.title, LIMITS.short, { required: true });
  const mode = cleanString(input.mode, 20) || 'solo';
  if (!FORM_MODES.includes(mode)) throw new InputError('报名方式无效');
  const rawFields = Array.isArray(input.fields) ? input.fields : [];
  if (rawFields.length > 30) throw new InputError('表单字段过多');
  const fields = rawFields.map((field, index) => ({
    key: cleanString(field.key, 40) || `field_${index + 1}`,
    label: cleanString(field.label, LIMITS.short, { required: true }),
    type: ['text', 'textarea', 'number', 'select', 'file'].includes(field.type) ? field.type : 'text',
    required: cleanBoolean(field.required),
    hint: cleanString(field.hint, 300),
    options: Array.isArray(field.options) ? field.options.slice(0, 50).map((item) => cleanString(item, LIMITS.short)).filter(Boolean) : [],
  }));
  if (new Set(fields.map((field) => field.key)).size !== fields.length) throw new InputError('表单字段标识重复');
  return {
    id: cleanString(input.id, 64) || token(),
    title,
    intro: cleanString(input.intro, LIMITS.text, { multiline: true }),
    mode,
    open: input.open !== false,
    edit: input.edit !== false,
    withdraw: input.withdraw !== false,
    start: input.start ? cleanInteger(input.start) : 0,
    end: input.end ? cleanInteger(input.end) : 0,
    fields,
  };
}

function normalizeEntry(form, input = {}, uid, now = Date.now()) {
  if (!form || !form.open) throw new InputError('该报名尚未开放或已关闭');
  if (form.start && now < form.start) throw new InputError('该报名尚未开始');
  if (form.end && now > form.end) throw new InputError('该报名已截止');
  const name = cleanString(input.name || '', LIMITS.short, { required: true });
  const rawOthers = Array.isArray(input.others) ? input.others : String(input.others || '').split(/[\n,，、;；|]+/);
  const others = rawOthers.map((item) => cleanString(item, 80)).filter(Boolean).slice(0, 8);
  if (form.mode === 'solo' && others.length) throw new InputError('个人报名不应填写队友');
  const rawAnswers = input.answers && typeof input.answers === 'object' && !Array.isArray(input.answers) ? input.answers : {};
  const answers = {};
  for (const field of form.fields || []) {
    let value = rawAnswers[field.key];
    if (field.type === 'file') {
      value = cleanString(value, 80);
    } else if (field.type === 'textarea') {
      value = cleanString(value, LIMITS.text, { multiline: true });
    } else {
      value = cleanString(value, field.type === 'number' ? 40 : LIMITS.short);
    }
    if (field.required && !value) throw new InputError(`请填写“${field.label}”`);
    if (value && field.type === 'select' && field.options.length && !field.options.includes(value)) throw new InputError(`“${field.label}”选项无效`);
    answers[field.key] = value;
  }
  return {
    id: token(),
    fid: form.id,
    title: form.title,
    owner: uid,
    name,
    others,
    members: [String(uid), ...others],
    accepted: others.length ? [String(uid)] : [String(uid)],
    answers,
    status: others.length ? '组队中' : '已提交',
    withdrawn: false,
    code: crypto.randomBytes(5).toString('hex').toUpperCase(),
    createdAt: now,
    updatedAt: now,
  };
}

function entryTransition(entry, actorUid, action, accept) {
  const actor = String(actorUid);
  if (!entry) throw new InputError('报名记录不存在');
  if (action === 'withdraw') {
    if (entry.owner !== actorUid && entry.owner !== actor) throw new InputError('不能撤回他人的报名');
    if (entry.withdrawn) throw new InputError('报名已经撤回');
    entry.withdrawn = true;
    entry.status = '已撤回';
    return entry;
  }
  if (action === 'invite') {
    if (entry.members.includes(actor) && actor !== String(entry.owner)) {
      if (accept) {
        if (!entry.accepted.includes(actor)) entry.accepted.push(actor);
        entry.status = entry.members.every((member) => entry.accepted.includes(member)) ? '已组队' : '组队中';
      } else {
        entry.members = entry.members.filter((member) => member !== actor);
        entry.status = entry.members.length === 1 ? '已提交' : '组队中';
      }
      return entry;
    }
    if (actor === String(entry.owner)) {
      entry.status = accept ? '已提交' : '已撤回';
      if (!accept) entry.withdrawn = true;
      return entry;
    }
  }
  throw new InputError('无权处理该报名');
}

function normalizeQueryRecord(input = {}) {
  const queryId = cleanString(input.queryId, 32, { required: true });
  const identities = input.identities && typeof input.identities === 'object' ? input.identities : {};
  const normalized = {};
  for (const [key, value] of Object.entries(identities)) normalized[normalizeKey(key)] = normalizeKey(value);
  const voucher = cleanString(input.voucher, 500, { required: true });
  if (!Object.keys(normalized).length) throw new InputError('查询记录缺少身份字段');
  return { id: token(), queryId, identities: normalized, voucher, createdAt: Date.now() };
}

function matchVoucherRecord(records, query, inputs) {
  const labels = query.inputs || [];
  if (!labels.length) throw new InputError('查询条件未配置');
  const wanted = labels.map((label) => normalizeKey(inputs?.[label] ?? ''));
  if (wanted.some((value) => !value)) throw new InputError('请完整填写查询信息');
  const keys = labels.map(normalizeKey);
  for (const record of records) {
    if (keys.every((key, index) => record.identities?.[key] === wanted[index])) return record;
  }
  return null;
}

async function voucherKey(parts, salt) {
  const bytes = await scrypt(JSON.stringify(parts), salt, 64);
  return {
    index: bytes.subarray(0, 32).toString('hex'),
    key: bytes.subarray(32),
  };
}

async function encryptVoucherRecords(queryId, inputs, records) {
  if (!Array.isArray(inputs) || !inputs.length) throw new InputError('查询条件未配置');
  if (!Array.isArray(records) || records.length > LIMITS.imports) throw new InputError('导入记录数量无效');
  const salt = crypto.randomBytes(24).toString('hex');
  const items = {};
  const seenIndexes = new Set();
  for (const record of records) {
    const parts = inputs.map((label) => cleanString(record.identities?.[label] ?? '', 100, { required: true }));
    const { index, key } = await voucherKey(parts, salt);
    if (seenIndexes.has(index)) throw new InputError('导入数据中存在重复身份信息');
    seenIndexes.add(index);
    const voucher = cleanString(record.voucher, 500, { required: true });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(queryId));
    const encrypted = Buffer.concat([cipher.update(voucher, 'utf8'), cipher.final()]);
    items[index] = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  return { salt, items, count: records.length };
}

async function decryptVoucher(vault, query, inputs) {
  if (!vault?.salt || !vault.items) return null;
  const parts = query.inputs.map((label) => {
    const value = inputs?.[label];
    if (typeof value !== 'string' || !value || value.length > 100) throw new InputError('请完整填写查询信息');
    return value;
  });
  const { index, key } = await voucherKey(parts, vault.salt);
  const encoded = vault.items[index];
  if (!encoded) return null;
  try {
    const bytes = Buffer.from(encoded, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(query.id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function parseVoucherLines(queryId, inputs, text) {
  const labels = Array.isArray(inputs) ? inputs.map((item) => cleanString(item, LIMITS.short, { required: true })) : [];
  if (!labels.length) throw new InputError('请先配置查询字段');
  const lines = cleanString(text, 500000, { multiline: true }).split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length > LIMITS.imports) throw new InputError(`单次导入不能超过 ${LIMITS.imports} 条`);
  const first = splitCsvLine(lines[0]);
  const hasHeader = first.length >= labels.length + 1 && labels.every((label, index) => normalizeKey(first[index]) === normalizeKey(label));
  const body = hasHeader ? lines.slice(1) : lines;
  return body.map((line, index) => {
    const cells = splitCsvLine(line);
    if (cells.length !== labels.length + 1) throw new InputError(`第 ${index + 1} 行应为 ${labels.length} 项身份信息和 1 项结果`);
    const identities = {};
    labels.forEach((label, cell) => { identities[label] = cells[cell]; });
    return normalizeQueryRecord({ queryId, identities, voucher: cells[labels.length] });
  });
}

function splitCsvLine(line) {
  const result = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (quoted) throw new InputError('CSV 中存在未闭合的引号');
  result.push(current.trim());
  return result;
}

module.exports = {
  APPLICATION_KINDS,
  ENTRY_DECISIONS,
  FORM_MODES,
  LIMITS,
  PRIVATE_PROFILE_FIELDS,
  PROFILE_FIELDS,
  InputError,
  cleanBoolean,
  cleanInteger,
  cleanString,
  decryptVoucher,
  encryptVoucherRecords,
  entryTransition,
  escapeHtml,
  matchVoucherRecord,
  normalizeApplication,
  normalizeEntry,
  normalizeForm,
  normalizeKey,
  normalizeProfile,
  normalizeQueryRecord,
  parseVoucherLines,
  publicProfile,
  renderMarkdown,
  safeHttpUrl,
  token,
};
