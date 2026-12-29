'use strict';

const {
  cleanBoolean,
  cleanInteger,
  cleanString,
  decryptVoucher,
  encryptVoucherRecords,
  entryTransition,
  InputError,
  LIMITS,
  normalizeApplication,
  normalizeEntry,
  normalizeForm,
  normalizeProfile,
  publicProfile,
  token,
} = require('./core');

function createPortalStore(db, { seed, now = () => Date.now() } = {}) {
  if (!db || typeof db.collection !== 'function') throw new Error('A MongoDB-compatible db is required');
  if (!seed) throw new Error('Portal seed content is required');
  const content = db.collection('hydrouc.site_content');
  const profiles = db.collection('hydrouc.profiles');
  const applications = db.collection('hydrouc.applications');
  const forms = db.collection('hydrouc.forms');
  const entries = db.collection('hydrouc.entries');
  const queries = db.collection('hydrouc.queries');
  const voucherVault = db.collection('hydrouc.voucher_vault');
  const files = db.collection('hydrouc.files');
  let initialized;

  async function ensure() {
    if (!initialized) initialized = (async () => {
      await Promise.all([
        forms.createIndex({ id: 1 }, { unique: true }),
        entries.createIndex({ id: 1 }, { unique: true }),
        entries.createIndex({ owner: 1, createdAt: -1 }),
        applications.createIndex({ uid: 1, createdAt: -1 }),
        queries.createIndex({ id: 1 }, { unique: true }),
        files.createIndex({ id: 1 }, { unique: true }),
      ]);
      await content.updateOne(
        { _id: 'site' },
        { $setOnInsert: { ...structuredClone(seed), revision: 1, updatedAt: now() } },
        { upsert: true },
      );
      const existingQuery = await queries.findOne({ _id: 'legacy-voucher-query' });
      if (!existingQuery) {
        await queries.insertOne({
          _id: 'legacy-voucher-query',
          id: '34fb3bf68ba2e0ce944ffc71887b495ae2e64282',
          title: '牛客寒假集训营兑换码查询',
          intro: '请先注册并登录集训队个人账号。姓名、学号、联系方式须与报名表原文完全一致，匹配后仅显示本人的兑换码。',
          inputs: ['姓名', '学号', '联系方式'],
          voucher: true,
          open: true,
          createdAt: now(),
          updatedAt: now(),
        });
      }
    })();
    return initialized;
  }

  async function getSite(uid, { manager = false } = {}) {
    await ensure();
    const [site, profile, ownApplications, ownEntries, allForms, allQueries] = await Promise.all([
      content.findOne({ _id: 'site' }),
      uid ? profiles.findOne({ _id: uid }) : null,
      uid ? applications.find({ uid }).sort({ createdAt: -1 }).limit(100).toArray() : [],
      uid ? entries.find({ $or: [{ owner: uid }, { members: String(uid) }] }).sort({ createdAt: -1 }).limit(100).toArray() : [],
      forms.find({}).sort({ createdAt: -1 }).toArray(),
      queries.find({ open: { $ne: false } }).sort({ createdAt: 1 }).toArray(),
    ]);
    return {
      articles: (site.articles || []).filter((item) => item.published !== false).sort((a, b) => b.createdAt - a.createdAt),
      awards: (site.awards || []).filter((item) => item.public !== false).sort((a, b) => String(b.year).localeCompare(String(a.year))),
      members: (site.members || []).filter((item) => item.public !== false),
      sections: site.sections || {},
      forms: manager ? allForms : allForms.filter((item) => item.open !== false),
      queries: allQueries.map(publicQuery),
      user: uid ? { id: uid, nick: profile?.nick || '' } : null,
      profile: uid ? profile || { _id: uid } : null,
      applications: ownApplications.map(({ uid: _uid, ...item }) => item),
      entries: ownEntries,
      manager,
      revision: site.revision || 1,
    };
  }

  async function updateProfile(uid, patch) {
    await ensure();
    const value = normalizeProfile(patch);
    if (!value.nick && patch.nick !== undefined) throw new InputError('昵称不能为空');
    const current = await profiles.findOne({ _id: uid }) || {};
    const next = { ...current, ...value, uid, updatedAt: now() };
    await profiles.replaceOne({ _id: uid }, next, { upsert: true });
    return next;
  }

  async function createApplication(uid, input) {
    await ensure();
    const value = normalizeApplication(input);
    const doc = {
      id: token(),
      uid,
      ...value,
      state: '待审核',
      reply: '',
      createdAt: now(),
      updatedAt: now(),
    };
    await applications.insertOne(doc);
    return doc;
  }

  async function decideApplication(id, decision, reply = '') {
    await ensure();
    if (!['accepted', 'rejected'].includes(decision)) throw new InputError('审核决定无效');
    const doc = await applications.findOne({ id });
    if (!doc) throw new InputError('申请不存在');
    if (doc.state !== '待审核') throw new InputError('申请已处理');
    const patch = {
      state: decision === 'accepted' ? '已通过' : '已拒绝',
      reply: cleanString(reply, LIMITS.text, { multiline: true }),
      updatedAt: now(),
    };
    await applications.updateOne({ id }, { $set: patch });
    const profile = await profiles.findOne({ _id: doc.uid }) || { _id: doc.uid, uid: doc.uid };
    if (decision === 'accepted' && doc.kind === 'student') {
      await profiles.updateOne(
        { _id: doc.uid },
        { $set: { student: { name: doc.data.name, studentNo: doc.data.studentNo }, updatedAt: now() } },
        { upsert: true },
      );
    }
    if (decision === 'accepted' && doc.kind === 'member') {
      await profiles.updateOne(
        { _id: doc.uid },
        { $set: { member: doc.data, updatedAt: now() } },
        { upsert: true },
      );
      const site = await content.findOne({ _id: 'site' });
      const members = (site.members || []).filter((item) => item.uid !== doc.uid);
      members.push(publicMember(doc.uid, profile, doc.data));
      await content.updateOne({ _id: 'site' }, { $set: { members, updatedAt: now() }, $inc: { revision: 1 } });
    }
    if (decision === 'accepted' && doc.kind === 'award') {
      const site = await content.findOne({ _id: 'site' });
      const awards = [...(site.awards || [])];
      if (!awards.some((item) => item.sourceApplication === id)) {
        awards.push({
          id: token(),
          public: true,
          year: doc.data.year,
          contest: doc.data.contest,
          award: doc.data.award,
          team: doc.data.team,
          people: [{ uid: doc.uid, name: doc.data.name || profile.nick || `用户 ${doc.uid}` }],
          sourceApplication: id,
        });
        await content.updateOne({ _id: 'site' }, { $set: { awards, updatedAt: now() }, $inc: { revision: 1 } });
      }
    }
    return { ...doc, ...patch };
  }

  async function saveForm(input) {
    await ensure();
    const value = normalizeForm(input);
    const existing = await forms.findOne({ id: value.id });
    if (existing) await forms.replaceOne({ id: value.id }, { ...existing, ...value, updatedAt: now() });
    else await forms.insertOne({ ...value, createdAt: now(), updatedAt: now() });
    return value;
  }

  async function removeForm(id) {
    await ensure();
    const doc = await forms.findOne({ id });
    if (!doc) throw new InputError('报名不存在');
    const count = await entries.countDocuments({ fid: id, withdrawn: { $ne: true } });
    if (count) throw new InputError('已有报名记录，只能关闭而不能再删除');
    await forms.deleteOne({ id });
  }

  async function createEntry(uid, fid, input) {
    await ensure();
    const form = await forms.findOne({ id: fid });
    const value = normalizeEntry(form, input, uid, now());
    const duplicate = await entries.findOne({ fid: fid, owner: uid, withdrawn: { $ne: true } });
    if (duplicate) throw new InputError('你已有尚未撤回的报名，请先处理原记录');
    await entries.insertOne(value);
    return value;
  }

  async function transitionEntry(uid, id, action, accept) {
    await ensure();
    const doc = await entries.findOne({ id });
    const changed = entryTransition(doc, uid, action, cleanBoolean(accept));
    await entries.replaceOne({ id }, { ...doc, updatedAt: now() });
    return changed;
  }

  async function decideEntry(id, decision) {
    await ensure();
    if (!['accepted', 'rejected'].includes(decision)) throw new InputError('报名审核决定无效');
    const doc = await entries.findOne({ id });
    if (!doc) throw new InputError('报名记录不存在');
    if (doc.withdrawn) throw new InputError('报名已撤回');
    const changed = decision === 'accepted'
      ? { ...doc, accepted: [...doc.members], status: '已通过', reviewedAt: now(), updatedAt: now() }
      : { ...doc, status: '未通过', reviewedAt: now(), updatedAt: now() };
    await entries.replaceOne({ id }, changed);
    return changed;
  }

  async function searchVoucher(uid, id, inputs) {
    await ensure();
    if (!uid) throw new InputError('请先登录');
    const query = await queries.findOne({ id, open: { $ne: false }, voucher: true });
    if (!query) throw new InputError('查询入口不存在或已关闭');
    const vault = await voucherVault.findOne({ _id: id });
    const voucher = await decryptVoucher(vault, query, inputs);
    if (!voucher) throw new InputError('填写的信息与记录不一致');
    return { title: query.title, voucher };
  }

  async function saveQuery(input) {
    await ensure();
    const id = cleanString(input.id, 64) || token();
    const value = {
      id,
      title: cleanString(input.title, LIMITS.short, { required: true }),
      intro: cleanString(input.intro, LIMITS.text, { multiline: true }),
      inputs: Array.isArray(input.inputs)
        ? input.inputs.map((item) => cleanString(item, LIMITS.short)).filter(Boolean).slice(0, 10)
        : String(input.inputs || '').split(/[,，、|]+/).map((item) => cleanString(item, LIMITS.short)).filter(Boolean).slice(0, 10),
      voucher: input.voucher !== false,
      open: input.open !== false,
      updatedAt: now(),
    };
    if (!value.inputs.length) throw new InputError('至少配置一个查询字段');
    const existing = await queries.findOne({ id });
    if (existing) await queries.replaceOne({ id }, { ...existing, ...value });
    else await queries.insertOne({ ...value, createdAt: now() });
    return value;
  }

  async function replaceVouchers(queryId, records) {
    await ensure();
    const query = await queries.findOne({ id: queryId });
    if (!query) throw new InputError('查询入口不存在');
    if (!Array.isArray(records)) throw new InputError('导入内容无效');
    const encrypted = await encryptVoucherRecords(queryId, query.inputs, records);
    await voucherVault.replaceOne(
      { _id: queryId },
      { _id: queryId, queryId, ...encrypted, updatedAt: now() },
      { upsert: true },
    );
    return encrypted.count;
  }

  async function saveContent(input) {
    await ensure();
    if (!input || typeof input !== 'object') throw new InputError('内容格式无效');
    const current = await content.findOne({ _id: 'site' });
    const articles = normalizeArticles(input.articles ?? current.articles ?? []);
    const awards = normalizeAwards(input.awards ?? current.awards ?? []);
    const members = normalizeMembers(input.members ?? current.members ?? []);
    const sections = normalizeSections(input.sections ?? current.sections ?? {});
    const patch = { articles, awards, members, sections, updatedAt: now() };
    await content.updateOne({ _id: 'site' }, { $set: patch, $inc: { revision: 1 } });
    return { ...current, ...patch, revision: (current.revision || 1) + 1 };
  }

  async function adminSnapshot() {
    await ensure();
    const [site, profileDocs, applicationDocs, formDocs, entryDocs, queryDocs] = await Promise.all([
      content.findOne({ _id: 'site' }),
      profiles.find({}).limit(LIMITS.collection).toArray(),
      applications.find({}).sort({ createdAt: -1 }).limit(LIMITS.collection).toArray(),
      forms.find({}).sort({ createdAt: -1 }).toArray(),
      entries.find({}).sort({ createdAt: -1 }).limit(LIMITS.collection).toArray(),
      queries.find({}).sort({ createdAt: 1 }).toArray(),
    ]);
    return {
      content: site,
      profiles: profileDocs,
      applications: applicationDocs,
      forms: formDocs,
      entries: entryDocs,
      queries: queryDocs,
    };
  }

  async function resolveAccounts(values) {
    // UserModel lookup is supplied by the Hydro adapter. Keeping this hook makes
    // account binding deterministic and prevents arbitrary strings entering rosters.
    return values;
  }

  return {
    adminSnapshot,
    createApplication,
    createEntry,
    decideApplication,
    decideEntry,
    ensure,
    getSite,
    profiles,
    removeForm,
    replaceVouchers,
    resolveAccounts,
    saveContent,
    saveForm,
    saveQuery,
    searchVoucher,
    transitionEntry,
    updateProfile,
  };
}

function publicQuery(doc) {
  return {
    id: doc.id,
    title: doc.title,
    intro: doc.intro,
    inputs: doc.inputs,
    voucher: !!doc.voucher,
    open: doc.open !== false,
  };
}

function publicMember(uid, profile, member) {
  return {
    id: String(uid),
    uid,
    name: profile.nick || `用户 ${uid}`,
    avatar: profile.showPhoto ? profile.avatar || '' : '',
    status: member.status || '现任',
    grade: member.grade || profile.grade || '',
    joinedAt: member.joinedAt || '',
    leftAt: member.leftAt || '',
    direction: profile.showBio ? profile.direction || '' : '',
    bio: profile.showBio ? profile.bio || '' : '',
    github: profile.showBio ? profile.github || '' : '',
    blog: profile.showBio ? profile.blog || '' : '',
    public: profile.showPage !== false,
  };
}

function normalizeArticles(values) {
  if (!Array.isArray(values) || values.length > 500) throw new InputError('文章列表无效');
  return values.map((item) => ({
    id: cleanString(item.id, 40) || token(),
    title: cleanString(item.title, LIMITS.short, { required: true }),
    section: cleanString(item.section, LIMITS.short) || '新闻动态',
    tag: cleanString(item.tag, LIMITS.short),
    body: cleanString(item.body, LIMITS.body, { multiline: true }),
    photo: cleanString(item.photo, 300),
    file: cleanString(item.file, 80),
    published: item.published !== false,
    createdAt: item.createdAt ? cleanInteger(item.createdAt) : Date.now(),
    updatedAt: Date.now(),
    legacyPhoto: item.legacyPhoto ? cleanString(item.legacyPhoto, 60) : undefined,
  }));
}

function normalizeAwards(values) {
  if (!Array.isArray(values) || values.length > LIMITS.collection) throw new InputError('奖项列表无效');
  return values.map((item) => ({
    id: cleanString(item.id, 40) || token(),
    year: cleanString(item.year, 20, { required: true }),
    contest: cleanString(item.contest, LIMITS.short, { required: true }),
    award: cleanString(item.award, LIMITS.short, { required: true }),
    team: cleanString(item.team, LIMITS.short),
    people: Array.isArray(item.people) ? item.people.slice(0, 50).map((person) => ({
      uid: Number.isSafeInteger(person.uid) ? person.uid : undefined,
      name: cleanString(person.name, LIMITS.short, { required: true }),
    })) : [],
    public: item.public !== false,
    sourceApplication: item.sourceApplication ? cleanString(item.sourceApplication, 40) : undefined,
  }));
}

function normalizeMembers(values) {
  if (!Array.isArray(values) || values.length > LIMITS.collection) throw new InputError('成员列表无效');
  return values.map((item) => ({
    id: cleanString(item.id, 40) || token(),
    uid: Number.isSafeInteger(item.uid) ? item.uid : undefined,
    name: cleanString(item.name, LIMITS.short, { required: true }),
    avatar: cleanString(item.avatar, 300),
    status: ['现任', '历届'].includes(item.status) ? item.status : '现任',
    grade: cleanString(item.grade, 30),
    joinedAt: cleanString(item.joinedAt, 30),
    leftAt: cleanString(item.leftAt, 30),
    direction: cleanString(item.direction, LIMITS.short),
    bio: cleanString(item.bio, LIMITS.text, { multiline: true }),
    github: cleanString(item.github, 300),
    blog: cleanString(item.blog, 300),
    public: item.public !== false,
  }));
}

function normalizeSections(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError('栏目内容格式无效');
  const result = {};
  for (const [section, cards] of Object.entries(value)) {
    if (!Array.isArray(cards)) throw new InputError('栏目内容格式无效');
    result[cleanString(section, 30)] = cards.slice(0, 20).map((card) => {
      const pair = Array.isArray(card) ? card : [card.title, card.body];
      return [cleanString(pair[0], LIMITS.short, { required: true }), cleanString(pair[1], LIMITS.text, { multiline: true })];
    });
  }
  return result;
}

module.exports = { createPortalStore };
