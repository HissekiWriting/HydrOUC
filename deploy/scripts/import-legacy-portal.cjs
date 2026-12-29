'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const [runtimeDirectory, dumpFile, mongoUrl, filesDirectory] = process.argv.slice(2);
if (!runtimeDirectory || !dumpFile || !mongoUrl || !filesDirectory) {
  console.error('usage: import-legacy-portal.cjs <runtime> <legacy.json> <mongo-url> <portal-files-dir>');
  process.exit(2);
}
const { MongoClient } = require(path.join(runtimeDirectory, 'node_modules/mongodb'));
const dump = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
if (dump.schemaVersion !== 1 || !Array.isArray(dump.entities)) throw new Error('不是有效的旧门户导出文件');
const rows = new Map();
for (const entity of dump.entities) {
  if (!rows.has(entity.kind)) rows.set(entity.kind, []);
  rows.get(entity.kind).push({ id: String(entity.id), ...entity.body });
}
const all = (kind) => rows.get(kind) || [];
const newId = () => crypto.randomBytes(12).toString('hex');
const mimeSuffix = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'application/pdf': 'pdf', 'text/plain': 'txt', 'application/octet-stream': 'bin',
};

async function main() {
  const client = new MongoClient(mongoUrl);
  await client.connect();
  try {
    const db = client.db();
    const siteCollection = db.collection('hydrouc.site_content');
    const files = db.collection('hydrouc.files');
    const queries = db.collection('hydrouc.queries');
    const vaults = db.collection('hydrouc.voucher_vault');
    const legacy = db.collection('hydrouc.legacy_records');
    await fs.promises.mkdir(filesDirectory, { recursive: true, mode: 0o700 });

    const profiles = new Map(all('profile').map((item) => [item.id, item]));
    const students = new Map(all('student').map((item) => [item.id, item]));
    const profileForStudent = (person) => {
      const student = all('student').find((item) => item.学号 === person.学号 && item.姓名 === person.姓名);
      return student ? profiles.get(student.id) : null;
    };
    const assetMap = new Map();
    async function copyPublicAsset(oldId) {
      if (!oldId) return '';
      if (assetMap.has(oldId)) return assetMap.get(oldId);
      const asset = all('asset').find((item) => item.id === oldId);
      const suffix = asset && mimeSuffix[asset.type];
      if (!asset || !suffix || !['article', 'avatar'].includes(asset.purpose)) return '';
      const id = newId();
      const content = Buffer.from(asset.body, 'base64');
      await fs.promises.writeFile(path.join(filesDirectory, `${id}.${suffix}`), content, { mode: 0o600, flag: 'wx' });
      await files.insertOne({
        _id: id, id, owner: 0, name: String(asset.name || `asset.${suffix}`).slice(0, 120),
        type: asset.type, size: content.length, purpose: asset.purpose, public: true, createdAt: Date.now(),
      });
      const url = `/api/portal/file/${id}`;
      assetMap.set(oldId, url);
      return url;
    }

    const articles = [];
    for (const item of all('article').filter((row) => row.published)) {
      articles.push({
        id: item.id, title: item.title, section: item.section || '新闻动态', tag: item.tag || '',
        body: item.body || '', photo: await copyPublicAsset(item.photo), file: '', published: true,
        createdAt: item.n || Date.now(), updatedAt: item.updated || item.n || Date.now(),
      });
    }
    const members = [];
    for (const item of all('member').filter((row) => row.published)) {
      const profile = profiles.get(all('student').find((row) => row.学号 === item.学号 && row.姓名 === item.姓名)?.id);
      if (!profile?.showPage) continue;
      members.push({
        id: profile.slug || newId(), name: profile.nick || '集训队队员',
        avatar: profile.showPhoto ? await copyPublicAsset(profile.avatar) : '', status: item.状态 === '现役' ? '现任' : '历届',
        grade: item.年级 || '', joinedAt: item.入队时间 || '', leftAt: item.离队时间 || '',
        direction: profile.showBio ? profile.data?.['擅长方向'] || '' : '',
        bio: profile.showBio ? profile.data?.['个人简介'] || '' : '',
        github: profile.showBio ? profile.data?.GitHub || '' : '', blog: profile.showBio ? profile.data?.['个人博客'] || '' : '',
        public: true,
      });
    }
    const awards = [];
    for (const item of all('award').filter((row) => row.published)) {
      awards.push({
        id: item.id, year: item.年份, contest: item.赛事, award: item.奖项, team: item.队名 || '',
        people: item.people.flatMap((person) => {
          const profile = profileForStudent(person);
          return profile?.showName ? [{ name: person.姓名 }] : [];
        }),
        public: true,
      });
    }
    if (articles.length || awards.length || members.length) {
      await siteCollection.updateOne(
        { _id: 'site' },
        { $set: { articles, awards, members, updatedAt: Date.now() }, $inc: { revision: 1 } },
        { upsert: true },
      );
    }

    let migratedQueries = 0;
    let migratedVaults = 0;
    for (const query of all('published').filter((item) => item.published && item.voucher)) {
      const vault = all('voucherVault').find((item) => item.id === query.id);
      if (!vault) continue;
      await queries.replaceOne(
        { id: query.id },
        {
          id: query.id, title: query.title, intro: query.intro || '',
          inputs: query.inputs || ['姓名', '学号', '联系方式'], voucher: true, open: !query.end || query.end > Date.now(),
          start: query.start || 0, end: query.end || 0, createdAt: query.n || Date.now(), updatedAt: Date.now(),
        },
        { upsert: true },
      );
      await vaults.replaceOne(
        { _id: query.id },
        { _id: query.id, queryId: query.id, salt: vault.salt, items: vault.items, updatedAt: Date.now() },
        { upsert: true },
      );
      migratedQueries += 1;
      migratedVaults += 1;
    }

    let preservedPrivate = 0;
    for (const [kind, list] of rows) {
      if (['user', 'profile', 'student', 'request', 'asset', 'entry', 'published', 'voucherVault'].includes(kind)) {
        for (const item of list) {
          await legacy.replaceOne(
            { kind, legacyId: item.id },
            { kind, legacyId: item.id, body: item, importedAt: Date.now() },
            { upsert: true },
          );
          preservedPrivate += 1;
        }
      }
    }
    console.log(JSON.stringify({
      articles: articles.length, awards: awards.length, publicMembers: members.length,
      queries: migratedQueries, encryptedVaults: migratedVaults, preservedLegacyRecords: preservedPrivate,
    }, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
