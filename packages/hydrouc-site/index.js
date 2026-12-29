'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { Handler, PRIV, UserModel, db } = require('hydrooj');
const seed = require('./content/site.json');
const {
  cleanBoolean,
  cleanString,
  InputError,
  parseVoucherLines,
  token,
} = require('./lib/core');
const { createPortalStore } = require('./lib/store');

const FILE_TYPES = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/octet-stream': 'bin',
  'text/plain': 'txt',
});
const MAX_FILE_BYTES = 4 * 1024 * 1024;

function requestBody(handler, args) {
  return handler.request.body && typeof handler.request.body === 'object'
    ? handler.request.body
    : args || {};
}

function isManager(handler) {
  return handler.user && handler.user._id > 1 && handler.user.hasPriv(PRIV.PRIV_EDIT_SYSTEM);
}

function requireUser(handler) {
  if (!handler.user || !(handler.user._id > 0)) throw new InputError('请先登录');
  return handler.user._id;
}

function requireManager(handler) {
  if (!isManager(handler)) throw new InputError('需要系统管理权限');
}

function json(handler, value, status = 200) {
  handler.response.status = status;
  handler.response.type = 'application/json; charset=utf-8';
  handler.response.body = value;
}

function fail(handler, error) {
  const known = error instanceof InputError;
  json(handler, { message: known ? error.message : '服务暂时无法处理该请求' }, known ? 400 : 500);
  if (!known) console.error('[hydrouc-site]', error);
}

function uploadRoot() {
  return process.env.HYDROUC_PORTAL_FILES || path.resolve(process.cwd(), 'portal-files');
}

function safeFileName(name) {
  const base = path.basename(String(name || 'file').replace(/\\/g, '/'));
  const normalized = base.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim();
  return (normalized || 'file').slice(0, 120);
}

function decodeUpload(input) {
  const type = cleanString(input.type, 80);
  if (!FILE_TYPES[type]) throw new InputError('不支持这种文件类型');
  const base64 = cleanString(input.base64, Math.ceil(MAX_FILE_BYTES / 3) * 4 + 100, { required: true });
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new InputError('文件编码无效');
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length || buffer.length > MAX_FILE_BYTES) throw new InputError('附件必须小于 4 MB');
  return { buffer, type, name: safeFileName(input.name), purpose: cleanString(input.purpose, 30) || 'private' };
}

function createHandlers(store, filesCollection) {
  class PortalSiteHandler extends Handler {
    async post(args) {
      try {
        const uid = this.user && this.user._id > 0 ? this.user._id : 0;
        json(this, await store.getSite(uid, { manager: isManager(this) }));
      } catch (error) {
        fail(this, error);
      }
    }
  }

  class PortalActionHandler extends Handler {
    async post(args) {
      try {
        const action = cleanString(args.action, 30);
        const body = requestBody(this, args);
        const uid = this.user && this.user._id > 0 ? this.user._id : 0;
        if (action === 'profile') {
          requireUser(this);
          json(this, await store.updateProfile(uid, body.profile || {}));
          return;
        }
        if (action === 'apply') {
          requireUser(this);
          json(this, await store.createApplication(uid, body.application || {}));
          return;
        }
        if (action === 'entry') {
          requireUser(this);
          if (body.op === 'create') {
            const form = (await store.ensure(), await db.collection('hydrouc.forms').findOne({ id: cleanString(body.fid, 64) }));
            const input = { ...body, others: await resolveOthers(this, body.others) };
            json(this, await store.createEntry(uid, form?.id || '', input));
          } else if (body.op === 'invite') {
            json(this, await store.transitionEntry(uid, cleanString(body.id, 64), 'invite', cleanBoolean(body.accept)));
          } else if (body.op === 'withdraw') {
            json(this, await store.transitionEntry(uid, cleanString(body.id, 64), 'withdraw', false));
          } else {
            throw new InputError('未知的报名操作');
          }
          return;
        }
        if (action === 'search') {
          requireUser(this);
          if (typeof this.limitRate === 'function') await this.limitRate('hydrouc_search', 60, 12);
          json(this, await store.searchVoucher(uid, cleanString(body.id, 64), body.input || {}));
          return;
        }
        if (action === 'upload') {
          requireUser(this);
          const parsed = decodeUpload(body);
          if (!['private', 'avatar', 'article', 'public'].includes(parsed.purpose)) throw new InputError('附件用途无效');
          if (['article', 'public'].includes(parsed.purpose) && !isManager(this)) throw new InputError('只有管理员可以发布公共附件');
          if (!isManager(this)) {
            const used = await filesCollection.find({ owner: uid }).toArray();
            const total = used.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
            if (total + parsed.buffer.length > 64 * 1024 * 1024) throw new InputError('个人附件总量超过 64 MB');
          }
          const id = token(16);
          const root = uploadRoot();
          await fs.mkdir(root, { recursive: true, mode: 0o700 });
          const target = path.join(root, `${id}.${FILE_TYPES[parsed.type]}`);
          await fs.writeFile(target, parsed.buffer, { flag: 'wx', mode: 0o600 });
          const doc = {
            _id: id,
            id,
            owner: uid,
            name: parsed.name,
            type: parsed.type,
            size: parsed.buffer.length,
            purpose: parsed.purpose,
            public: ['avatar', 'article', 'public'].includes(parsed.purpose),
            createdAt: Date.now(),
          };
          await filesCollection.insertOne(doc);
          json(this, { id, name: doc.name, type: doc.type, url: `/api/portal/file/${id}` });
          return;
        }
        if (action === 'admin') {
          requireManager(this);
          json(this, await adminAction(this, store, body));
          return;
        }
        throw new InputError('未知操作');
      } catch (error) {
        fail(this, error);
      }
    }
  }

  class PortalFileHandler extends Handler {
    noCheckPermView = true;

    async get(args) {
      try {
        const id = cleanString(args.id, 40);
        if (!/^(?:[a-f0-9]{24}|[a-f0-9]{32})$/.test(id)) throw new InputError('文件不存在');
        const doc = await filesCollection.findOne({ id });
        const uid = this.user && this.user._id > 0 ? this.user._id : 0;
        if (!doc || (!doc.public && doc.owner !== uid && !isManager(this))) throw new InputError('文件不存在或无权访问');
        const suffix = FILE_TYPES[doc.type];
        if (!suffix) throw new InputError('文件类型无效');
        const data = await fs.readFile(path.join(uploadRoot(), `${id}.${suffix}`));
        this.response.status = 200;
        this.response.type = doc.type;
        this.context.set('X-Content-Type-Options', 'nosniff');
        this.context.set('Content-Disposition', `${doc.type.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
        this.response.body = data;
        this.response.template = null;
      } catch (error) {
        fail(this, error);
      }
    }
  }

  return { PortalSiteHandler, PortalActionHandler, PortalFileHandler };
}

async function resolveOthers(handler, value) {
  const values = Array.isArray(value)
    ? value
    : String(value || '').split(/[\n,，、;；|]+/).map((item) => item.trim()).filter(Boolean);
  const result = [];
  const seen = new Set([String(handler.user._id)]);
  if (values.length > 8) throw new InputError('单个队伍最多再填写 8 名队友');
  for (const account of values) {
    const uname = cleanString(account, 80);
    if (!uname) continue;
    const udoc = await UserModel.getByUname(handler.args.domainId || 'system', uname);
    if (!udoc) throw new InputError(`找不到账号 ${uname}`);
    const id = String(udoc._id);
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

async function adminAction(handler, store, body) {
  const op = cleanString(body.op, 40);
  const input = body.input && typeof body.input === 'object' ? body.input : {};
  if (op === 'snapshot') return store.adminSnapshot();
  if (op === 'saveContent') return store.saveContent(input);
  if (op === 'saveForm') return store.saveForm(input);
  if (op === 'removeForm') {
    await store.removeForm(cleanString(input.id, 64));
    return { ok: true };
  }
  if (op === 'decideApplication') {
    return store.decideApplication(cleanString(input.id, 64), cleanString(input.decision, 20), input.reply || '');
  }
  if (op === 'transitionEntry') {
    return store.decideEntry(cleanString(input.id, 64), cleanString(input.decision, 20));
  }
  if (op === 'saveQuery') return store.saveQuery(input);
  if (op === 'importVouchers') {
    const queryId = cleanString(input.id, 64, { required: true });
    const query = (await store.adminSnapshot()).queries.find((item) => item.id === queryId);
    if (!query) throw new InputError('查询入口不存在');
    const records = parseVoucherLines(queryId, query.inputs, input.text || '');
    const count = await store.replaceVouchers(queryId, records);
    return { count };
  }
  throw new InputError('未知管理操作');
}

function apply(ctx) {
  if (process.env.HYDRO_CLI) return;
  const store = createPortalStore(db, { seed });
  const filesCollection = db.collection('hydrouc.files');
  const { PortalSiteHandler, PortalActionHandler, PortalFileHandler } = createHandlers(store, filesCollection);
  ctx.Route('hydrouc_portal_site', '/api/portal/site', PortalSiteHandler);
  ctx.Route('hydrouc_portal_file', '/api/portal/file/:id', PortalFileHandler);
  ctx.Route('hydrouc_portal_action', '/api/portal/:action', PortalActionHandler);
}

module.exports = {
  apply,
  name: 'hydrouc-site',
};
