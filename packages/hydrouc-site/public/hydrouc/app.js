(() => {
  'use strict';

  const app = document.getElementById('app');
  const state = { data: null, admin: null, notice: '', error: '' };
  const labels = {
    about: '走进集训队', news: '新闻动态', honors: '荣誉殿堂', members: '队员风采',
    events: '赛事中心', learn: '学习资源', join: '加入我们', hall: '事务大厅', admin: '管理后台',
  };
  const pageTitles = { home: '首页', ...labels, my: '个人中心', form: '填写报名', search: '信息查询', post: '内容详情', member: '队员主页' };

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') el.className = value;
        else if (key === 'text') el.textContent = value;
        else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (key === 'checked' || key === 'selected' || key === 'disabled' || key === 'required' || key === 'open') el[key] = !!value;
        else if (key === 'value') el.value = value;
        else el.setAttribute(key, value === true ? '' : String(value));
      }
    }
    append(el, children);
    return el;
  }

  function append(parent, children) {
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return parent;
  }

  function safeUrl(value) {
    try {
      const url = new URL(value, location.origin);
      return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch {
      return '';
    }
  }

  function richInline(text) {
    const fragment = document.createDocumentFragment();
    const source = String(text || '');
    const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<，。；]+)/g;
    let cursor = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index > cursor) fragment.append(source.slice(cursor, match.index));
      const label = match[1] || match[3];
      const href = safeUrl(match[2] || match[3]);
      if (href) fragment.append(h('a', { href, target: '_blank', rel: 'noreferrer noopener', text: label }));
      else fragment.append(label);
      cursor = match.index + match[0].length;
    }
    if (cursor < source.length) fragment.append(source.slice(cursor));
    return fragment;
  }

  function richText(raw) {
    const root = h('div', { class: 'rich' });
    for (const line of String(raw || '').replace(/\r/g, '').split('\n')) {
      if (!line.trim()) continue;
      const heading = /^(#{1,4})\s+(.+)$/.exec(line);
      if (heading) root.append(h(heading[1].length >= 3 ? 'h4' : 'h3', null, richInline(heading[2])));
      else root.append(h('p', null, richInline(line)));
    }
    return root;
  }

  function formatTime(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' }).format(new Date(Number(value)));
  }

  async function call(action, payload = {}) {
    const response = await fetch(`/api/portal/${encodeURIComponent(action)}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-OUC': '1' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) state.data.user = null;
      throw new Error(data.message || '请求失败');
    }
    return data;
  }

  function notify(message, bad = false) {
    state.notice = message;
    document.querySelector('.toast')?.remove();
    const toast = h('div', { class: `toast${bad ? ' bad' : ''}`, role: 'status', text: message });
    document.body.append(toast);
    setTimeout(() => toast.remove(), bad ? 6000 : 3200);
  }

  async function run(task, success) {
    try {
      const result = await task();
      if (success) notify(typeof success === 'function' ? success(result) : success);
      return result;
    } catch (error) {
      notify(error.message || '操作失败', true);
      return null;
    }
  }

  async function loadSite() {
    state.data = await call('site');
    state.error = '';
  }

  function brand() {
    return h('a', { class: 'brand', href: '#home', 'aria-label': '返回首页' },
      h('img', { src: '/hydrouc/ouc.svg', alt: '', width: '44', height: '44' }),
      h('span', null, h('strong', { text: 'OUC ICPC' }), h('small', { text: '中国海洋大学程序设计集训队' })));
  }

  function link(hash, text, className = '') {
    return h('a', { href: `#${hash}`, class: className, text });
  }

  function header(route) {
    const user = state.data.user;
    const nav = h('nav', { 'aria-label': '主导航' },
      link('home', '首页'), link('about', '走进集训队'), link('news', '新闻动态'), link('honors', '荣誉殿堂'),
      link('events', '赛事中心'), link('learn', '学习资源'), link('hall', '事务大厅'),
      h('a', { class: 'oj-link', href: '/p', text: 'OJ 训练平台 ↗' }));
    const account = user
      ? h('div', { class: 'account' }, link('my', user.nick || '个人中心'), state.data.manager ? link('admin', '管理') : null,
        h('a', { href: '/logout', text: '退出' }))
      : h('div', { class: 'account' },
        h('a', { href: `/login?redirect=${encodeURIComponent('/')}`, text: '登录' }),
        h('a', { class: 'button small', href: '/register', text: '注册' }));
    return h('header', { class: 'site-header' }, h('div', { class: 'wrap header-row' }, brand(), nav, account));
  }

  function footer() {
    return h('footer', { class: 'site-footer' },
      h('div', { class: 'wrap footer-row' },
        h('div', null, h('strong', { text: 'OUC ICPC' }), h('p', { text: '以算法探索未知，与热爱编程的伙伴一起成长。' })),
        h('div', { class: 'footer-links' }, link('join', '加入我们'), link('members', '队员风采'), link('hall', '事务大厅'),
          h('a', { href: '/p', text: 'OJ 训练平台 ↗' }))),
      h('div', { class: 'wrap footer-end', text: `© ${new Date().getFullYear()} OUC ICPC · 中国海洋大学程序设计集训队` }));
  }

  function pageHead(name, subtitle, back) {
    return h('section', { class: 'page-head' }, h('div', { class: 'wrap' },
      h('div', { class: 'crumbs' }, back ? h('a', { href: `#${back}`, text: '← 返回' }) : link('home', '首页')),
      h('h1', { text: name }), subtitle ? h('p', { text: subtitle }) : null));
  }

  function card(title, ...body) {
    return h('article', { class: 'card' }, title ? h('h2', { text: title }) : null, ...body);
  }

  function empty(message) {
    return h('div', { class: 'empty', text: message || '暂无内容' });
  }

  function articleList(list) {
    if (!list.length) return empty('暂无已发布的内容');
    return h('div', { class: 'news-list' }, list.map((item) => h('a', { class: 'news-row', href: `#post/${item.id}` },
      h('span', { class: 'tag', text: item.tag || item.section }),
      h('strong', { text: item.title }),
      h('time', { text: formatTime(item.createdAt) }))));
  }

  function awardCard(item) {
    return card(null,
      h('div', { class: 'medal', text: `${item.year} · ${item.award}` }),
      h('h3', { text: item.contest }),
      item.team ? h('p', { text: item.team }) : null,
      h('div', { class: 'people', text: (item.people || []).map((person) => person.name).join('、') || '集训队' }));
  }

  function viewHome() {
    const data = state.data;
    const articles = data.articles.filter((item) => ['新闻动态', '赛事中心', '学习资源'].includes(item.section)).slice(0, 5);
    const quick = [
      ['活动报名', '赛事与集训报名', 'hall/forms', 'blue'], ['信息查询', '录取与分组查询', 'hall/queries', 'teal'],
      ['训练平台', '进入 OJ 练习与比赛', 'oj', 'violet'], ['荣誉殿堂', '历年竞赛成果', 'honors', 'orange'],
    ];
    return [
      h('section', { class: 'hero' }, h('div', { class: 'wrap' },
        h('div', { class: 'eyebrow', text: 'OUC ICPC TRAINING TEAM' }),
        h('h1', null, '中国海洋大学', h('br'), h('em', { text: '程序设计集训队' })),
        h('p', { text: '以算法探索未知，与热爱编程的伙伴一起成长。' }),
        h('div', { class: 'hero-actions' }, link('hall', '进入事务大厅', 'button'), link('about', '了解集训队', 'button outline')))),
      h('section', { class: 'wrap board' },
        h('div', null, h('div', { class: 'section-title' }, h('h2', { text: '最新动态' }), link('news', '更多动态 →')), articleList(articles)),
        h('div', null, h('h2', { text: '快捷入口' }), h('div', { class: 'quick-grid' }, quick.map(([title, sub, target, color]) =>
          h('a', { class: `quick ${color}`, href: target === 'oj' ? '/p' : `#${target}` },
            h('b', { text: title }), h('small', { text: sub }), h('span', { text: '↗' })))))),
      h('section', { class: 'awards-band' }, h('div', { class: 'wrap' },
        h('div', { class: 'section-title' }, h('h2', { text: '竞赛成果' }), link('honors', '查看全部 →')),
        data.awards.length ? h('div', { class: 'cards' }, [...data.awards].slice(0, 3).map(awardCard)) : empty('荣誉殿堂将展示历年竞赛获奖记录'))),
    ];
  }

  function viewSection(key) {
    const cards = state.data.sections[key] || [];
    const names = { about: ['走进集训队', '汇聚热爱算法与编程的同学'], join: ['加入我们', '关注招新通知并在线提交报名'], learn: ['学习资源', '课程、专题训练与进阶路线'], events: ['赛事中心', '校内竞赛与集训安排'] };
    const [name, subtitle] = names[key] || [labels[key], ''];
    const articles = state.data.articles.filter((item) => item.section === ({ about: '', join: '招新通知', learn: '学习资源', events: '赛事中心', news: '' }[key] || '__none__'));
    return [pageHead(name, subtitle), h('main', { class: 'wrap section stack', id: 'main' },
      cards.length ? h('div', { class: 'cards' }, cards.map(([title, body]) => card(title, h('p', { text: body })))) : null,
      key === 'join' ? h('div', null, link('hall/forms', '查看开放报名 →', 'button')) : null,
      articles.length ? h('section', null, h('h2', { text: key === 'learn' ? '课程内容' : '相关动态' }), articleList(articles)) : null)];
  }

  function viewNews() {
    const list = state.data.articles.filter((item) => ['新闻动态', '赛事中心', '学习资源'].includes(item.section));
    return [pageHead('新闻动态', '新闻动态、赛事通知与学习资源'), h('main', { class: 'wrap section', id: 'main' },
      h('div', { class: 'cards' }, list.map((item) => card(null,
        h('span', { class: 'tag', text: item.tag || item.section }), h('h3', null, h('a', { href: `#post/${item.id}`, text: item.title })),
        h('p', { text: formatTime(item.createdAt) })))))];
  }

  function viewHonors() {
    const list = state.data.awards;
    return [pageHead('荣誉殿堂', '记录集训队的竞赛成果'), h('main', { class: 'wrap section', id: 'main' },
      list.length ? h('div', { class: 'cards' }, list.map(awardCard)) : empty('暂无公开荣誉记录'))];
  }

  function viewMembers() {
    const list = state.data.members;
    return [pageHead('队员风采', '认识一起训练和比赛的伙伴'), h('main', { class: 'wrap section', id: 'main' },
      list.length ? h('div', { class: 'cards' }, list.map((member) => card(null,
        member.avatar ? h('img', { class: 'avatar', src: member.avatar, alt: '' }) : null,
        h('h3', null, h('a', { href: `#member/${member.id}`, text: member.name }), h('small', { text: member.status })),
        member.direction ? h('p', { text: member.direction }) : null, member.bio ? h('p', { text: member.bio }) : null))) : empty('暂无已公开的队员主页'))];
  }

  function viewPost(id) {
    const item = state.data.articles.find((article) => article.id === id && article.published !== false);
    if (!item) return [pageHead('内容已下架'), h('main', { class: 'wrap section', id: 'main' }, empty('这篇内容不存在或已下架'))];
    return [pageHead(item.title, `${formatTime(item.createdAt)}　${item.tag || item.section}`, 'news'),
      h('main', { class: 'wrap section narrow', id: 'main' }, card(null,
        item.photo ? h('img', { class: 'article-photo', src: safeUrl(item.photo), alt: '' }) : null,
        richText(item.body), item.file ? h('a', { href: `/api/portal/file/${encodeURIComponent(item.file)}`, text: '下载附件' }) : null,
        h('p', { class: 'after-article' }, link('hall', '前往事务大厅 →', 'button'))))];
  }

  function viewMember(id) {
    const member = state.data.members.find((item) => item.id === id && item.public !== false);
    if (!member) return [pageHead('队员主页', '', 'members'), h('main', { class: 'wrap section', id: 'main' }, empty('该队员主页不存在或未公开'))];
    return [pageHead(member.name, `${member.status}${member.grade ? ` · ${member.grade}级` : ''}`, 'members'),
      h('main', { class: 'wrap section narrow', id: 'main' }, card(null,
        member.avatar ? h('img', { class: 'avatar large', src: member.avatar, alt: '' }) : null,
        member.direction ? h('h3', { text: member.direction }) : null, member.bio ? h('p', { text: member.bio }) : null,
        member.github ? h('a', { href: safeUrl(member.github), target: '_blank', rel: 'noreferrer', text: 'GitHub ↗' }) : null,
        member.blog ? h('a', { href: safeUrl(member.blog), target: '_blank', rel: 'noreferrer', text: '个人博客 ↗' }) : null))];
  }

  function loginPrompt(text) {
    return card('需要登录', h('p', { text }), h('a', { class: 'button', href: `/login?redirect=${encodeURIComponent('/')}`, text: '登录 Hydro 账号' }),
      h('a', { href: '/register', text: '注册新账号' }));
  }

  function viewHall(part) {
    const data = state.data;
    const body = h('main', { class: 'wrap section stack', id: 'main' });
    if (!part || part === 'all' || part === 'forms') {
      body.append(h('section', null, h('h2', { text: '活动报名' }), data.forms.length
        ? h('div', { class: 'cards' }, data.forms.map((form) => card(null,
          h('span', { class: 'tag teal', text: { solo: '个人报名', team: '组队报名', open: '开放报名' }[form.mode] || form.mode }),
          h('h3', { text: form.title }), h('p', { text: form.intro }),
          form.end ? h('small', { text: `截止 ${formatTime(form.end)}` }) : null,
          h('div', null, h('a', { class: 'button plain', href: `#form/${form.id}`, text: '填写报名 →' })))))
        : empty('当前没有开放的报名')));
    }
    if (!part || part === 'all' || part === 'queries') {
      body.append(h('section', null, h('h2', { text: '信息查询' }), data.queries.length
        ? h('div', { class: 'cards' }, data.queries.map((query) => card(null,
          h('span', { class: 'tag', text: query.voucher ? '登录并核验信息' : '公开查询' }), h('h3', { text: query.title }), h('p', { text: query.intro }),
          h('div', null, h('a', { class: 'button plain', href: `#search/${query.id}`, text: '进入查询 →' })))))
        : empty('当前没有开放的查询')));
    }
    return [pageHead('事务大厅', '报名参加活动，查询个人结果，处理组队邀请'), body];
  }

  function fieldControl(field) {
    const common = { 'data-field': field.key, required: field.required, 'aria-label': field.label };
    if (field.type === 'textarea') return h('textarea', { ...common, rows: 4 });
    if (field.type === 'select') return h('select', common, h('option', { value: '', text: '请选择' }), field.options.map((option) => h('option', { value: option, text: option })));
    return h('input', { ...common, type: field.type === 'file' ? 'file' : field.type === 'number' ? 'number' : 'text' });
  }

  function fileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsDataURL(file);
    });
  }

  function viewForm(id) {
    const form = state.data.forms.find((item) => item.id === id);
    if (!form) return [pageHead('报名已关闭', '', 'hall/forms'), h('main', { class: 'wrap section', id: 'main' }, empty('该报名已关闭'))];
    if (!state.data.user) return [pageHead(form.title, '', 'hall/forms'), h('main', { class: 'wrap section narrow', id: 'main' }, loginPrompt('报名需要登录集训队账号。'))];
    const controls = new Map();
    const formEl = h('form', { class: 'form-grid', onsubmit: async (event) => {
      event.preventDefault(); const answers = {};
      for (const field of form.fields || []) {
        const control = controls.get(field.key);
        if (field.type === 'file') {
          const file = control.files[0];
          if (!file) { answers[field.key] = ''; continue; }
          const uploaded = await run(() => call('upload', { purpose: 'private', name: file.name, type: file.type, base64: fileBase64(file) }));
          if (!uploaded) return;
          answers[field.key] = uploaded.id;
        } else answers[field.key] = control.value;
      }
      const submitted = await run(() => call('entry', {
        op: 'create', fid: form.id, name: nameInput.value, others: othersInput.value, answers,
      }), '报名已提交');
      if (submitted) { await loadSite(); location.hash = 'my/entries'; render(); }
    } });
    const nameInput = h('input', { required: true, value: state.data.profile?.nick || '', placeholder: form.mode === 'team' ? '队伍联系名称' : '姓名' });
    const othersInput = h('input', { placeholder: '队友的 Hydro 用户名，用逗号分隔' });
    formEl.append(h('label', null, h('span', { text: form.mode === 'team' ? '报名名称' : '姓名' }), nameInput));
    if (form.mode === 'team') formEl.append(h('label', null, h('span', { text: '邀请队友' }), othersInput));
    for (const field of form.fields || []) {
      const control = fieldControl(field); controls.set(field.key, control);
      formEl.append(h('label', { class: field.type === 'textarea' ? 'wide' : '' }, h('span', null, field.label, field.required ? h('i', { text: ' *' }) : null),
        control, field.hint ? h('small', { text: field.hint }) : null));
    }
    formEl.append(h('div', { class: 'wide' }, h('button', { class: 'button', type: 'submit', text: '提交报名' })));
    return [pageHead(form.title, form.intro, 'hall/forms'), h('main', { class: 'wrap section narrow', id: 'main' }, card(null, richText(form.intro), formEl))];
  }

  function viewSearch(id) {
    const query = state.data.queries.find((item) => item.id === id && item.open !== false);
    if (!query) return [pageHead('查询入口不存在', '', 'hall/queries'), h('main', { class: 'wrap section', id: 'main' }, empty('该查询已关闭'))];
    if (!state.data.user) return [pageHead(query.title, '', 'hall/queries'), h('main', { class: 'wrap section narrow', id: 'main' }, loginPrompt('该查询需要登录并核验报名信息。'))];
    const controls = new Map();
    const result = h('div', { class: 'result', hidden: true });
    const formEl = h('form', { class: 'form-grid', onsubmit: async (event) => {
      event.preventDefault(); const input = {};
      for (const label of query.inputs) input[label] = controls.get(label).value;
      const found = await run(() => call('search', { id: query.id, input }));
      if (!found) return;
      result.hidden = false; result.replaceChildren(h('small', { text: '匹配成功，仅显示本人查询结果' }), h('strong', { text: found.voucher }));
    } }, query.inputs.map((label) => {
      const control = h('input', { required: true, autocomplete: 'off', 'data-label': label }); controls.set(label, control);
      return h('label', null, h('span', { text: label }), control);
    }), h('div', { class: 'wide' }, h('button', { class: 'button', type: 'submit', text: '核验并查询' })));
    return [pageHead(query.title, query.intro, 'hall/queries'), h('main', { class: 'wrap section narrow', id: 'main' }, card(null, formEl, result))];
  }

  function profileForm() {
    const fields = [
      ['nick', '昵称'], ['school', '学校'], ['campus', '校区'], ['college', '学院'], ['major', '专业'], ['grade', '年级'],
      ['className', '班级'], ['phone', '联系方式'], ['email', '邮箱'], ['qq', 'QQ'], ['shirt', 'T 恤尺码'],
      ['codeforces', 'Codeforces'], ['atcoder', 'AtCoder'], ['nowcoder', '牛客'], ['luogu', '洛谷'], ['vjudge', 'VJudge'],
      ['direction', '擅长方向'], ['bio', '个人简介'], ['github', 'GitHub 链接'], ['blog', '个人博客链接'],
    ];
    const controls = new Map();
    const formEl = h('form', { class: 'form-grid', onsubmit: async (event) => {
      event.preventDefault(); const profile = {};
      for (const [key] of fields) profile[key] = controls.get(key).value;
      for (const key of ['showPage', 'showPhoto', 'showBio', 'showName']) profile[key] = controls.get(key).checked;
      if (await run(() => call('profile', { profile }), '资料已保存')) { await loadSite(); render(); }
    } });
    for (const [key, label] of fields) {
      const control = key === 'bio' ? h('textarea', { rows: 3 }) : h('input', { type: key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text' });
      control.value = state.data.profile?.[key] || ''; controls.set(key, control);
      formEl.append(h('label', { class: key === 'bio' ? 'wide' : '' }, h('span', { text: label }), control));
    }
    for (const [key, label] of [['showPage', '公开队员主页与昵称'], ['showPhoto', '公开展示头像'], ['showBio', '公开展示简介、方向和链接'], ['showName', '在荣誉殿堂公开姓名']]) {
      const input = h('input', { type: 'checkbox' }); input.checked = !!state.data.profile?.[key]; controls.set(key, input);
      formEl.append(h('label', { class: 'check wide' }, input, label));
    }
    formEl.append(h('div', { class: 'wide' }, h('button', { class: 'button', type: 'submit', text: '保存资料' })));
    return card('我的资料', formEl);
  }

  function identityPanel() {
    const kindInput = h('select', null, h('option', { value: 'student', text: '学生身份' }), h('option', { value: 'member', text: '队员身份' }), h('option', { value: 'award', text: '奖项认证' }));
    const holder = h('div', { class: 'form-grid' });
    function draw() {
      holder.replaceChildren();
      const defs = kindInput.value === 'student'
        ? [['name', '姓名'], ['studentNo', '学号']]
        : kindInput.value === 'member'
          ? [['status', '状态'], ['grade', '年级'], ['joinedAt', '入队时间'], ['leftAt', '离队时间'], ['experience', '队内经历']]
          : [['year', '年份'], ['contest', '赛事'], ['award', '奖项'], ['team', '队名'], ['members', '团队成员']];
      for (const [key, label] of defs) holder.append(h('label', null, h('span', { text: label }), h('input', { 'data-identity': key })));
      holder.append(h('label', { class: 'wide' }, h('span', { text: '申请说明' }), h('textarea', { 'data-identity': 'note', rows: 3 })));
    }
    kindInput.addEventListener('change', draw); draw();
    const submit = h('button', { class: 'button', type: 'submit', text: '提交申请' });
    const form = h('form', { class: 'stack' }, h('label', null, h('span', { text: '认证类别' }), kindInput), holder, submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); const data = {};
      holder.querySelectorAll('[data-identity]').forEach((item) => { data[item.dataset.identity] = item.value; });
      const application = { kind: kindInput.value, data, note: data.note || '' }; delete data.note;
      if (await run(() => call('apply', { application }), '认证申请已提交')) { await loadSite(); render(); }
    });
    return card('身份认证', h('p', { text: '学生、队员和奖项认证提交后需要管理员审核。' }), form);
  }

  function entriesPanel() {
    const list = state.data.entries || [];
    if (!list.length) return card('我的报名', empty('还没有报名记录'));
    return card('我的报名', h('div', { class: 'stack' }, [...list].reverse().map((entry) => h('div', { class: 'record' },
      h('div', null, h('strong', { text: entry.title }), h('span', { class: 'tag', text: entry.withdrawn ? '已撤回' : entry.status })),
      h('p', { text: `${entry.name} · ${formatTime(entry.createdAt)}` }),
      entry.members.length > 1 ? h('p', { text: `成员：${entry.members.join('、')}` }) : null,
      entry.status !== '已撤回' ? h('div', { class: 'actions' },
        entry.members.includes(String(state.data.user.id)) && entry.owner !== state.data.user.id
          ? [h('button', { class: 'button small', text: '确认加入', onclick: async () => { if (await run(() => call('entry', { op: 'invite', id: entry.id, accept: true }), '已确认加入')) { await loadSite(); render(); } } }),
            h('button', { class: 'button plain small', text: '拒绝邀请', onclick: async () => { if (await run(() => call('entry', { op: 'invite', id: entry.id, accept: false }), '已拒绝邀请')) { await loadSite(); render(); } } })]
          : entry.owner === state.data.user.id ? h('button', { class: 'button plain small', text: '撤回报名', onclick: async () => { if (confirm('确定撤回整条报名记录？') && await run(() => call('entry', { op: 'withdraw', id: entry.id }), '报名已撤回')) { await loadSite(); render(); } } }) : null) : null))));
  }

  function applicationsPanel() {
    const list = state.data.applications || [];
    return card('审核记录', list.length ? h('div', { class: 'stack' }, [...list].reverse().map((item) => h('div', { class: 'record' },
      h('div', null, h('strong', { text: { student: '学生认证', member: '队员认证', award: '奖项认证' }[item.kind] }), h('span', { class: 'tag', text: item.state })),
      h('small', { text: formatTime(item.createdAt) }), item.reply ? h('p', { text: `回复：${item.reply}` }) : null))) : empty('暂无审核记录'));
  }

  function viewMy(section = 'profile') {
    if (!state.data.user) return [pageHead('个人中心'), h('main', { class: 'wrap section narrow', id: 'main' }, loginPrompt('登录后可以管理资料、认证和报名。'))];
    const tabs = [['profile', '我的资料'], ['identity', '身份认证'], ['entries', '我的报名'], ['applications', '审核记录']];
    const content = section === 'identity' ? identityPanel() : section === 'entries' ? entriesPanel() : section === 'applications' ? applicationsPanel() : profileForm();
    return [pageHead('个人中心', state.data.profile?.student ? `已认证：${state.data.profile.student.name} · ${state.data.profile.student.studentNo}` : ''),
      h('main', { class: 'wrap section layout', id: 'main' },
        h('aside', { class: 'side-tabs' }, h('div', { class: 'who' }, h('b', { text: state.data.user.nick || `用户 ${state.data.user.id}` }), h('small', { text: `@${state.data.user.id}` })),
          tabs.map(([key, text]) => link(`my/${key}`, text, section === key ? 'on' : '')),
          state.data.manager ? link('admin', '管理后台 →') : null, h('a', { href: '/home/settings/account', text: '账号安全' }), h('a', { href: '/logout', text: '退出登录' })), content)];
  }

  async function loadAdmin() {
    state.admin = await call('admin', { op: 'snapshot' });
  }

  function jsonEditor(title, value, save, template) {
    const area = h('textarea', { class: 'json-editor', spellcheck: 'false', rows: 18 });
    area.value = JSON.stringify(value, null, 2);
    const button = h('button', { class: 'button', type: 'button', text: '保存' });
    button.addEventListener('click', async () => {
      let parsed;
      try { parsed = JSON.parse(area.value); } catch (error) { notify(`JSON 格式错误：${error.message}`, true); return; }
      if (await run(() => save(parsed), '已保存并发布')) { await loadAdmin(); await loadSite(); render(); }
    });
    return h('details', { class: 'editor' }, h('summary', { text: title }), h('p', { class: 'hint', text: template }), area,
      h('div', { class: 'actions' }, button));
  }

  function viewAdmin() {
    if (!state.data.manager) return [pageHead('管理后台'), h('main', { class: 'wrap section', id: 'main' }, empty('需要 Hydro 系统管理权限'))];
    if (!state.admin) return [pageHead('管理后台'), h('main', { class: 'wrap section', id: 'main' }, empty('正在载入管理数据…'))];
    const admin = state.admin;
    const stack = h('main', { class: 'wrap section stack', id: 'main' });
    stack.append(h('section', null, h('h2', { text: '待审核身份申请' }), admin.applications.filter((item) => item.state === '待审核').map((item) =>
      h('div', { class: 'record' }, h('strong', { text: `${item.kind} · ${item.data.name || item.data.contest || ''}` }),
        h('pre', { text: JSON.stringify(item.data, null, 2) }),
        h('div', { class: 'actions' },
          h('button', { class: 'button small', text: '通过', onclick: async () => { if (await run(() => call('admin', { op: 'decideApplication', input: { id: item.id, decision: 'accepted', reply: '' } }), '已通过')) { await loadAdmin(); render(); } } }),
          h('button', { class: 'button plain small', text: '拒绝', onclick: async () => { const reply = prompt('拒绝说明（可留空）'); if (reply !== null && await run(() => call('admin', { op: 'decideApplication', input: { id: item.id, decision: 'rejected', reply } }), '已拒绝')) { await loadAdmin(); render(); } } }))))));
    const pendingEntries = admin.entries.filter((item) => !item.withdrawn && !['已通过', '未通过'].includes(item.status));
    stack.append(h('section', null, h('h2', { text: '报名审核' }), pendingEntries.length ? pendingEntries.map((item) =>
      h('div', { class: 'record' }, h('strong', { text: `${item.title} · ${item.name}` }),
        h('p', { text: `状态：${item.status}；成员：${item.members.join('、')}` }),
        h('pre', { text: JSON.stringify(item.answers, null, 2) }),
        h('div', { class: 'actions' },
          h('button', { class: 'button small', text: '通过', onclick: async () => { if (await run(() => call('admin', { op: 'transitionEntry', input: { id: item.id, decision: 'accepted' } }), '报名已通过')) { await loadAdmin(); render(); } } }),
          h('button', { class: 'button plain small', text: '不通过', onclick: async () => { if (await run(() => call('admin', { op: 'transitionEntry', input: { id: item.id, decision: 'rejected' } }), '报名已标记为不通过')) { await loadAdmin(); render(); } } })))) : empty('当前没有待处理报名')));
    stack.append(h('section', null, h('h2', { text: '内容发布' }),
      jsonEditor('文章、奖项、成员与栏目', admin.content, (input) => call('admin', { op: 'saveContent', input }), '保持现有 JSON 结构；图片使用 /hydrouc/ 路径或上传得到的文件编号。')));
    stack.append(h('section', null, h('h2', { text: '表单与查询' }),
      jsonEditor('报名表单数组', admin.forms, async (items) => { for (const item of items) await call('admin', { op: 'saveForm', input: item }); }, '每个表单包含 title、mode（solo/team/open）、intro、fields。'),
      jsonEditor('查询入口数组', admin.queries, async (items) => { for (const item of items) await call('admin', { op: 'saveQuery', input: item }); }, '每个查询包含 title、intro、inputs 数组。')));
    const querySelect = h('select', null, admin.queries.map((item) => h('option', { value: item.id, text: item.title })));
    const voucherArea = h('textarea', { class: 'json-editor', rows: 8, placeholder: '姓名,学号,联系方式,兑换码' });
    stack.append(h('section', null, h('h2', { text: '私密查询数据' }), h('p', { text: '整表替换所选入口的核验数据。内容只提交给本机 Hydro，不进入页面源码。' }),
      querySelect, voucherArea, h('button', { class: 'button', type: 'button', text: '校验并导入', onclick: async () => {
        const result = await run(() => call('admin', { op: 'importVouchers', input: { id: querySelect.value, text: voucherArea.value } }));
        if (result) notify(`已导入 ${result.count} 条核验记录`);
      } })));
    return [pageHead('管理后台', '官网内容、报名、认证、成员与私密查询'), stack];
  }

  async function ownerStatus() {
    if (!state.data.user) return [];
    return [];
  }

  function currentRoute() {
    const raw = location.hash.replace(/^#\/?/, '') || 'home';
    const parts = raw.split('/').map((part) => decodeURIComponent(part));
    return { raw, parts, page: parts[0] || 'home', id: parts[1] || '' };
  }

  async function render() {
    const route = currentRoute();
    if (route.page === 'admin' && state.data?.user && state.data.manager && !state.admin) {
      try { await loadAdmin(); } catch (error) { notify(error.message, true); }
    }
    document.title = `${pageTitles[route.page] || '官网'} · 中国海洋大学程序设计集训队`;
    let content;
    if (route.page === 'home') content = viewHome();
    else if (['about', 'join', 'learn', 'events'].includes(route.page)) content = viewSection(route.page);
    else if (route.page === 'news') content = viewNews();
    else if (route.page === 'honors') content = viewHonors();
    else if (route.page === 'members') content = viewMembers();
    else if (route.page === 'post') content = viewPost(route.id);
    else if (route.page === 'member') content = viewMember(route.id);
    else if (route.page === 'hall') content = viewHall(route.id);
    else if (route.page === 'form') content = viewForm(route.id);
    else if (route.page === 'search') content = viewSearch(route.id);
    else if (route.page === 'my') content = viewMy(route.id || 'profile');
    else if (route.page === 'admin') content = viewAdmin();
    else content = [pageHead('页面不存在', '', 'home'), h('main', { class: 'wrap section', id: 'main' }, empty('没有找到这个页面'))];
    app.replaceChildren(header(route), ...content, footer());
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function boot() {
    try {
      await loadSite();
    } catch (error) {
      app.replaceChildren(h('main', { class: 'fatal' }, h('h1', { text: 'HydrOUC 暂时无法载入' }), h('p', { text: '请稍后刷新。若问题持续出现，请联系管理员。' }),
        h('a', { class: 'button', href: '/p', text: '尝试进入 OJ 平台' })));
      console.error(error);
      return;
    }
    window.addEventListener('hashchange', render);
    await render();
  }

  boot();
})();
