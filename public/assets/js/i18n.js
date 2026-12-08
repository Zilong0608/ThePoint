/* ============================================================
   THE POINT 一点 · i18n + 全站导航/登录态统一渲染
   - 中/EN 切换(localStorage: tp_lang)
   - 导航与页脚从 /api/sections 动态生成(单一来源)
   - 头部登录态(登录/注册 ↔ 我的一点)
   - 页脚低调「我要上一点」入口
   暴露全局 TP:{ lang, t, L, sections(), user(), esc, setLang }
   ============================================================ */
(function () {
  'use strict';

  const LANG_KEY = 'tp_lang';
  let lang = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'zh';

  /* ---------- UI 词典 ---------- */
  const DICT = {
    home: ['首页', 'Home'],
    council: ['物业查询', 'Property research'],
    login: ['登录 / 注册', 'Sign in'],
    me: ['我的一点', 'My Point'],
    logout: ['退出登录', 'Sign out'],
    join: ['我要上一点', 'List on The Point'],
    contact: ['预约洽谈', 'Enquire'],
    all: ['全部', 'All'],
    featured: ['一点精选', 'Editor’s Picks'],
    verified: ['一点认证', 'Verified'],
    vendors: ['优选入驻方', 'Featured Providers'],
    posts: ['最新发布', 'Latest'],
    loadMore: ['加载更多', 'Load more'],
    publish: ['发布', 'Publish'],
    price: ['价格', 'Price'],
    location: ['地点', 'Location'],
    contactInfo: ['联系方式', 'Contact'],
    viewHome: ['查看主页', 'View profile'],
    send: ['发送', 'Send'],
    empty: ['暂无内容', 'Nothing here yet'],
    pending: ['待审核', 'In review'],
    approved: ['已发布', 'Published'],
    rejected: ['未通过', 'Declined'],
    offline: ['已下架', 'Offline'],
    status_market: ['二手闲置', 'Marketplace'],
    status_service: ['服务', 'Service'],
    status_update: ['动态', 'Update'],
    status_event: ['活动', 'Event'],
    status_job: ['招聘', 'Job'],
    status_seek: ['求职', 'Seeking'],
    status_article: ['文章', 'Article'],
    status_video: ['视频', 'Video'],
    privacy: ['隐私声明', 'Privacy'],
    disclaimer: ['免责声明', 'Disclaimer'],
    adminEntry: ['管理入口', 'Admin'],
    investorRegister: ['投资意向登记', 'Investor register'],
    estate: ['一点房产', 'Estate'],
    experts: ['一点专家', 'Experts'],
    /* 顶部导航用短名,与「置业 / 顾问 / 教育」同一套说法;页脚仍是「一点专家」 */
    expertsNav: ['专家', 'Experts'],
    /* 顶部导航收成两组下拉之后新增的几个词 */
    directory: ['名录', 'Directory'],
    directoryAll: ['全部名录', 'Browse all'],
    servicesNav: ['工种服务', 'Trades'],
    sectionsNav: ['板块', 'Sections'],
    journal: ['一点资讯', 'Journal'],
    partners: ['一点伙伴', 'Partners'],
    services: ['一点服务', 'Services'],
    slogan: ['摆渡NZ,一点通', 'One Point, All Connected'],
    myPosts: ['我的发布', 'My posts'],
    newPost: ['发布新内容', 'New post'],
    search: ['搜索', 'Search'],
    searchSite: ['全站搜索', 'Search The Point'],
    searchPh: ['搜索房源、入驻方、二手、活动、资讯…', 'Search homes, providers, marketplace, events…'],
    notifications: ['通知', 'Notifications'],
    markAllRead: ['全部已读', 'Mark all read'],
    enquiries: ['收到的留言', 'Enquiries'],
    loginToView: ['登录后查看联系方式', 'Sign in to view contact details'],
    loginFree: ['免费注册,即刻查看', 'Free to join — view instantly'],
    noResults: ['未找到相关内容,换个关键词试试。', 'No results — try another keyword.'],
    results_properties: ['房源', 'Properties'],
    results_vendors: ['入驻方', 'Providers'],
    results_posts: ['信息', 'Posts'],
    results_news: ['资讯', 'Stories'],
    leaveMsg: ['给 TA 留言', 'Leave a message'],
    loading: ['加载中…', 'Loading…'],
    journalLead: ['市场洞察、生活方式与招商招租，尽在一点。', 'Market insights, city living and leasing opportunities, curated by The Point.'],
    leasing: ['Leasing · 招租', 'Leasing'],
    leasingTitle: ['中心商圈旗舰展厅', 'Flagship showroom in the CBD'],
    leasingDescription: ['Auckland CBD 核心地段，420㎡ 临街展厅，诚邀高端品牌入驻，享一点全渠道曝光。', 'A 420 m² street-front showroom in Auckland CBD, with opportunities for premium brands and promotion through The Point.'],
    leasingEnquiry: ['咨询招租', 'Enquire about leasing'],
    advertising: ['广告招租', 'Advertise with us'],
    advertisingDescription: ['一点资讯为合作伙伴提供高端、精准的品牌展示位。', 'Reach a focused audience through The Point Journal.'],
    learnPartnership: ['了解合作 →', 'Explore partnerships →'],
    popularTopics: ['热门话题', 'Popular topics'],
    topicWaterfront: ['海景住宅', 'Waterfront homes'],
    topicInvestment: ['资产配置', 'Property investment'],
    topicOverseas: ['跨境置业', 'Buying overseas'],
    topicArchitecture: ['建筑设计', 'Architecture'],
    subscribeJournal: ['订阅一点', 'Subscribe to The Point'],
    subscribeDescription: ['每月一封，精选市场洞察直达邮箱。', 'A monthly selection of market insights, delivered to your inbox.'],
    emailPlaceholder: ['您的邮箱', 'Your email address'],
    subscribe: ['订阅', 'Subscribe'],
    noNews: ['暂无资讯', 'No stories published yet.'],
    readMore: ['阅读详情', 'Read more'],
    newsDisclaimer: ['提示：新闻观点不代表本网立场。', 'Views expressed in articles do not necessarily reflect those of The Point.'],
    backJournal: ['← 返回资讯', '← Back to Journal'],
    originalChinese: ['此内容暂时仅有中文版本。', 'An English translation is not available yet. The original Chinese content is shown below.'],
    mapView: ['地图找房', 'Map'],
    gridView: ['网格', 'Grid'],
    listView: ['列表', 'List'],
    propertyMap: ['房源地图', 'Property map'],
    loadingLocations: ['正在加载房源位置…', 'Loading home locations…'],
    sending: ['发送中…', 'Sending…'],
    sent: ['已发送 ✓', 'Sent ✓'],
    menu: ['菜单', 'Menu'],
    close: ['关闭', 'Close']
  };
  const t = k => (DICT[k] || [k, k])[lang === 'en' ? 1 : 0];

  /* 内容字段双语:L(obj,'title') → title_zh / title_en,带回退 */
  function L(obj, field) {
    if (!obj) return '';
    const zh = obj[field + '_zh'] != null ? obj[field + '_zh'] : obj[field];
    const en = obj[field + '_en'];
    const v = lang === 'en' ? (en || zh) : (zh || en);
    return v == null ? '' : v;
  }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- 数据缓存 ----------
     导航是 buildNav 画的，而它要等 /api/sections 和 /api/auth/me 两个请求回来。
     在那之前，屏幕上显示的是 HTML 里写死的那套旧导航（「一点房产 / 一点专家」），
     所以翻页时会看到一下闪。英文站更明显 —— 闪出来的是中文。

     解法：结果存进 sessionStorage，下一页开场就能同步画出导航，同时后台重拉一次，
     发现变了再重画。之前把缓存整个去掉是因为新板块会被旧缓存挡住——
     重拉那一步解决的正是这个，所以不会回到老毛病。 */
  const NAV_CACHE = 'tp_nav_cache';
  function readNavCache() {
    try {
      const c = JSON.parse(sessionStorage.getItem(NAV_CACHE) || 'null');
      return c && Array.isArray(c.sections) ? c : null;
    } catch (e) { return null; }
  }
  function writeNavCache(secs, u) {
    try { sessionStorage.setItem(NAV_CACHE, JSON.stringify({ sections: secs, user: u })); } catch (e) {}
  }
  /* 登录 / 登出 / 改过板块之后由调用方清掉，不等本次会话结束 */
  function clearNavCache() { try { sessionStorage.removeItem(NAV_CACHE); } catch (e) {} }

  let _sections = null;
  async function sections() {
    if (_sections) return _sections;
    try {
      const res = await fetch('/api/sections');
      _sections = await res.json();
    } catch (e) { _sections = _sections || []; }
    return _sections;
  }

  let _user;
  async function user() {
    if (_user !== undefined) return _user;
    try {
      const res = await fetch('/api/auth/me');
      _user = res.ok ? await res.json() : null;
    } catch (e) { _user = null; }
    return _user;
  }

  function sectionUrl(s) {
    if (s.slug === 'property') return 'properties.html';
    if (s.slug === 'news') return 'news.html';
    return 'section.html?s=' + encodeURIComponent(s.slug);
  }
  const sname = s => lang === 'en' ? (s.name_en || s.name_zh) : s.name_zh;

  /* ---------- 导航重建 ---------- */
  async function buildNav() {
    /* 先用上一页存下的结果立即画一次，把写死的旧导航换掉；
       再拉最新的，不一样才重画。第一次进站没缓存，跟以前一样。 */
    const cache = readNavCache();
    if (cache) paintNav(cache.sections, cache.user);
    const secs = await sections();
    const u = await user();
    writeNavCache(secs, u);
    if (cache && JSON.stringify(cache.sections) === JSON.stringify(secs)
      && JSON.stringify(cache.user || null) === JSON.stringify(u || null)) return;
    paintNav(secs, u);
  }

  function paintNav(secs, u) {
    const here = location.pathname.split('/').pop() || 'index.html';
    const curSlug = new URLSearchParams(location.search).get('s');

    /* 顶部导航只留六个文字入口。之前把十个板块全摄平铺，手机上已经溢出，
       以后再加板块更放不下。分两组收起来：
         名录 —— 找人找机构（专家 / 合作机构 / 工种服务）
         板块 —— 按题目看内容（顾问 / 教育 / 生活……）
       首页的九域格子不动 —— 那是给第一次来的人看的地图，导航是给回头客用的捷径。 */
    const DIRECT = ['property', 'news'];                 /* 直接放顶层的板块 */
    const inSection = slug => here === 'section.html' && curSlug === slug;
    const sectionOn = s => (s.slug === 'property' && here === 'properties.html')
      || (s.slug === 'news' && here === 'news.html') || inSection(s.slug);
    const onDirectory = ['experts.html', 'expert.html', 'partners.html', 'services.html', 'directory.html'].includes(here)
      || inSection('trades');
    /* 菜单项中英两行，跟原来顶部导航的写法一致，也更好认 */
    const menuItem = (href, main, sub, on) =>
      `<a class="nav-mi${on ? ' active' : ''}" href="${href}" role="menuitem"><span>${esc(main)}</span>${sub ? `<i>${esc(sub)}</i>` : ''}</a>`;
    /* 开关交给 CSS：悬停用 :hover，点击/键盘用 .open。
       之前用 JS 管 hover，点一下关掉之后鼠标一动又被 mouseover 重新打开，
       看起来就是「关不掉」。hover 本来就不该用 JS 管。 */
    const dropdown = (id, label, links, active, landing) => `<div class="nav-group${active ? ' active' : ''}">
      <button type="button" class="nav-group-btn" aria-expanded="false" aria-controls="${id}"${landing ? ` data-landing="${landing}"` : ''}>${esc(label)}<svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
      <div class="nav-menu" id="${id}" role="menu">${links}</div></div>`;

    const nav = document.querySelector('.site-header .nav');
    if (nav) {
      const items = [];
      items.push(`<a ${here === 'index.html' ? 'class="active"' : ''} href="index.html">${t('home')}</a>`);
      const bySlug = Object.fromEntries(secs.map(s => [s.slug, s]));
      /* 置业是 MARS 的主业，单独留在顶层 */
      if (bySlug.property) items.push(`<a ${sectionOn(bySlug.property) ? 'class="active"' : ''} href="${sectionUrl(bySlug.property)}">${esc(sname(bySlug.property))}</a>`);
      /* 名录：三个「找人」的入口原来各占一个顶级位置，其实是同一件事 */
      const dirLinks = [
        menuItem('directory.html', t('directoryAll'), lang === 'en' ? '' : 'Browse all', here === 'directory.html' && !location.search),
        menuItem('directory.html?kind=agent', t('expertsNav'), lang === 'en' ? '' : 'Experts'),
        menuItem('directory.html?kind=partner', t('partners'), lang === 'en' ? '' : 'Partners'),
        menuItem('directory.html?kind=service', t('servicesNav'), lang === 'en' ? '' : 'Trades')
      ].join('');
      items.push(dropdown('nav-directory', t('directory'), dirLinks, onDirectory, 'directory.html'));
      /* 其余板块收进一个下拉 */
      const rest = secs.filter(s => !DIRECT.includes(s.slug) && s.slug !== 'trades');
      if (rest.length) {
        const links = rest.map(s => menuItem(sectionUrl(s), sname(s),
          lang === 'en' ? '' : (s.name_en || ''), inSection(s.slug))).join('');
        items.push(dropdown('nav-sections', t('sectionsNav'), links, rest.some(x => inSection(x.slug)), 'index.html#sections'));
      }
      if (bySlug.news) items.push(`<a ${sectionOn(bySlug.news) ? 'class="active"' : ''} href="${sectionUrl(bySlug.news)}">${esc(sname(bySlug.news))}</a>`);
      items.push(`<a ${here==='council.html'?'class="active"':''} href="council.html">${t('council')}</a>`);
      items.push(u
        ? `<a class="btn btn--ghost nav-cta" href="me.html">${t('me')}</a>`
        : `<a class="btn btn--ghost nav-cta" href="account.html">${t('login')}</a>`);
      items.push(`<a href="search.html" class="nav-ico" title="${t('search')}" aria-label="${t('search')}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/></svg></a>`);
      if (u) {
        const n = u.unread_notifications || 0;
        items.push(`<a href="me.html#notifications" class="nav-ico nav-bell" title="${t('notifications')}" aria-label="${t('notifications')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>
          ${n ? `<i class="ndot">${n > 9 ? '9+' : n}</i>` : ''}</a>`);
      }
      items.push(`<a href="#" id="lang-toggle" class="lang-toggle" title="中 / English">${lang === 'zh' ? 'EN' : '中'}</a>`);
      nav.innerHTML = items.join('');
      nav.classList.add('nav--portal');
    }

    const drawer = document.querySelector('.mobile-nav');
    if (drawer) {
      const close = `<button class="close" aria-label="${t('close')}">&times;</button>`;
      /* 抽屉里平铺，不做下拉 —— 抽屉本来就能滚，多一层点击反而麻烦。 */
      const items = [`<a href="index.html">${t('home')}</a>`];
      const bySlugM = Object.fromEntries(secs.map(s => [s.slug, s]));
      if (bySlugM.property) items.push(`<a href="${sectionUrl(bySlugM.property)}">${esc(sname(bySlugM.property))}</a>`);
      items.push(`<a class="drawer-head" href="directory.html">${t('directory')}</a>`);
      items.push(`<a class="drawer-sub" href="directory.html?kind=agent">${t('expertsNav')}</a>`);
      items.push(`<a class="drawer-sub" href="directory.html?kind=partner">${t('partners')}</a>`);
      items.push(`<a class="drawer-sub" href="directory.html?kind=service">${t('servicesNav')}</a>`);
      secs.filter(s => !['property', 'news', 'trades'].includes(s.slug))
        .forEach(s => items.push(`<a href="${sectionUrl(s)}">${esc(sname(s))}</a>`));
      if (bySlugM.news) items.push(`<a href="${sectionUrl(bySlugM.news)}">${esc(sname(bySlugM.news))}</a>`);
      items.push(`<a href="council.html">${t('council')}</a>`);
      items.push(`<a href="search.html">${t('search')}</a>`);
      items.push(u ? `<a href="me.html">${t('me')}${u.unread_notifications ? ` <i class="ndot" style="position:static;display:inline-flex">${u.unread_notifications}</i>` : ''}</a>` : `<a href="account.html">${t('login')}</a>`);
      items.push(`<a href="#" id="lang-toggle-m">${lang === 'zh' ? 'English' : '中文'}</a>`);
      drawer.innerHTML = close + items.join('');
      /* 重新绑定抽屉开关(script.js 绑定的引用已被替换) */
      const burger = document.querySelector('.burger');
      if (burger) {
        drawer.querySelector('.close').addEventListener('click', () => drawer.classList.remove('open'));
        drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', () => drawer.classList.remove('open')));
      }
      const lm = drawer.querySelector('#lang-toggle-m');
      if (lm) lm.addEventListener('click', e => { e.preventDefault(); setLang(lang === 'zh' ? 'en' : 'zh'); });
    }

    /* 下拉的开关：悬停交给 CSS，这里只管点击和键盘。
       整页只绑一次，导航重画后靠事件委托继续生效。 */
    if (!document.body.dataset.navGroupBound) {
      document.body.dataset.navGroupBound = '1';
      const closeAll = except => document.querySelectorAll('.nav-group.open').forEach(g => {
        if (g === except) return;
        g.classList.remove('open');
        const b = g.querySelector('.nav-group-btn');
        if (b) b.setAttribute('aria-expanded', 'false');
      });
      const hasHover = matchMedia('(hover:hover)').matches;
      document.addEventListener('click', e => {
        const btn = e.target.closest('.nav-group-btn');
        if (!btn) { closeAll(null); return; }       /* 点到外面就关 */
        e.preventDefault();
        /* 有鼠标的设备上，悬停已经把菜单展开了，再把点击当开关只会让人困惑 ——
           直接进这一组的落地页更顺。触屏没有悬停，那里才用点击展开。 */
        const landing = btn.dataset.landing;
        if (hasHover && landing) { location.href = landing; return; }
        const group = btn.closest('.nav-group');
        const willOpen = !group.classList.contains('open');
        closeAll(group);
        group.classList.toggle('open', willOpen);
        btn.setAttribute('aria-expanded', String(willOpen));
      });
      /* 键盘：Tab 进菜单内部时展开，焦点离开这一组就收起。
         不用 CSS 的 :focus-within，因为那会让鼠标点击留下的焦点也把菜单撑开。 */
      document.addEventListener('focusin', e => {
        const group = e.target.closest('.nav-group');
        if (!group) { closeAll(null); return; }
        if (e.target.closest('.nav-menu')) {
          closeAll(group);
          group.classList.add('open');
          const b = group.querySelector('.nav-group-btn');
          if (b) b.setAttribute('aria-expanded', 'true');
        }
      });
      document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        const open = document.querySelector('.nav-group.open');
        if (!open) return;
        const btn = open.querySelector('.nav-group-btn');
        closeAll(null);
        /* 关掉之后把焦点送回按钮；现在焦点不再能重新打开菜单，所以不会弹回来 */
        if (btn) btn.focus();
      });
    }

    const lt = document.getElementById('lang-toggle');
    if (lt) lt.addEventListener('click', e => { e.preventDefault(); setLang(lang === 'zh' ? 'en' : 'zh'); });

    /* 页脚:导览重建 + 低调「我要上一点」 */
    const fnav = document.querySelector('.footer-grid > div:nth-child(2)');
    if (fnav && fnav.querySelector('h4')) {
      fnav.classList.add('footer-explore');
      fnav.innerHTML = `<h4>${lang === 'en' ? 'Explore' : '导览'}</h4><div class="footer-explore-links">` +
        `<a href="index.html">${t('home')}</a>` +
        secs.map(s => `<a href="${sectionUrl(s)}">${esc(sname(s))}</a>`).join('')+`<a href="council.html">${t('council')}</a></div>`;
    }
    /* 第三列原来写死在每一个页面的 HTML 里,三条还是 href="#" —— 「高端置业」
       「资产出售」「私人顾问」从来没有落地页,点了没反应。而且各页写得还不一样
       (有的标题是「服务」有的是「一点」,链接也各挑一套),改版之后更乱。
       跟上面的导览一样交给这里统一画:只指向真实存在的页面,中英两版一起出。
       以后加页面改这一处就行,不用再去翻十七个 html。 */
    const fdo = document.querySelector('.footer-grid > div:nth-child(3)');
    if (fdo && fdo.querySelector('h4')) {
      const DO = [
        ['properties.html?market=available', '在售房源', 'For sale'],
        ['properties.html?market=sold', '成交往绩', 'Sold record'],
        ['directory.html', '一点名录', 'Directory'],
        ['enquiry.html?topic=study', '留学咨询', 'Study enquiry'],
        ['enquiry.html?topic=immigration', '移民咨询', 'Immigration enquiry']
      ];
      /* 不跟导览共用那套多列网格 —— 那一列有十二条才需要分栏,
         这里只有五条,挤成两列反而会把「在售房源」断成「在售房 / 源」。 */
      fdo.innerHTML = `<h4>${lang === 'en' ? 'Services' : '服务'}</h4><div class="footer-do-links">`
        + DO.map(([href, zh, en]) => `<a href="${href}">${esc(lang === 'en' ? en : zh)}</a>`).join('')
        + '</div>';
    }
    const fb = document.querySelector('.footer-bottom span:last-child');
    if (fb && !fb.querySelector('a[href="join.html"]')) {
      fb.insertAdjacentHTML('afterbegin', `<a href="join.html">${t('join')}</a> · `);
    }

    /* EN 模式:页脚全英文 */
    if (lang === 'en') {
      const H = { '导览': 'Explore', '一点': 'The Point', '联系': 'Contact', '服务': 'Services' };
      document.querySelectorAll('.footer-grid h4').forEach(h => { if (H[h.textContent.trim()]) h.textContent = H[h.textContent.trim()]; });
      const A = {
        'experts.html': 'Experts', 'news.html': 'Journal', 'partners.html': 'Partners',
        'services.html': 'Services', 'join.html': t('join'), 'privacy.html': t('privacy'),
        'disclaimer.html': t('disclaimer'), '/admin/': t('adminEntry'),
        'investors.html': t('investorRegister')
      };
      document.querySelectorAll('.site-footer a').forEach(a => {
        const href = a.getAttribute('href');
        if (A[href]) a.textContent = A[href];
      });
      const fbrand = document.querySelector('.footer-brand p');
      if (fbrand) fbrand.textContent = 'The Point — One Point, All Connected.';
      document.querySelectorAll('.brand img,.footer-brand img').forEach(image=>{image.alt='THE POINT';});
      const cright = document.querySelector('.footer-bottom span:first-child');
      if (cright) cright.textContent = '© 2026 THE POINT. All rights reserved.';
    }
  }

  function setLang(l) {
    localStorage.setItem(LANG_KEY, l === 'en' ? 'en' : 'zh');
    location.reload();
  }

  /* data-i18n 属性替换(新页面静态文案) */
  function applyDataI18n() {
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label',t(el.dataset.i18nAria)); });
    const burger=document.querySelector('.burger');if(burger)burger.setAttribute('aria-label',t('menu'));
    /* 只在某一页出现一次的文案:中文照写在 HTML 里,英文就近搁在 data-en 上。
       这种句子(「成为一点伙伴」之类)不值得各占一个词典键,而且译文挨着原文,
       以后改文案不会只改一半。词典 data-i18n 留给跨页面复用的词。 */
    if (lang === 'en') {
      document.querySelectorAll('[data-en]').forEach(el => { el.textContent = el.dataset.en; });
      document.querySelectorAll('[data-en-ph]').forEach(el => { el.placeholder = el.dataset.enPh; });
    }
  }

  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';

  window.TP = { get lang() { return lang; }, t, L, sections, user, esc, setLang, sectionUrl, sname, clearNavCache };

  /* 全站二维码(订阅杂志 / 公众号):后台「站点与邮件通知」里传,每一页的页脚都显示。
     没配就什么都不画,所以空着也不会多出一块空白。 */
  async function footerQr() {
    const footer = document.querySelector('.site-footer .footer-brand');
    if (!footer || footer.querySelector('.footer-qr')) return;
    let site;
    try { site = await (await fetch('/api/site')).json(); } catch (e) { return; }
    if (!site || !site.qrcode) return;
    const caption = (lang === 'en' ? site.qrcode_label_en || site.qrcode_label : site.qrcode_label) || '';
    const box = document.createElement('div');
    box.className = 'footer-qr';
    box.innerHTML = `<img src="${esc(site.qrcode)}" alt="${esc(caption)}" loading="lazy">` +
      (caption ? `<span>${esc(caption)}</span>` : '');
    footer.append(box);
  }

  /* 浏览器标签页的标题 —— 切到英文站之后,标签上还是「一点伙伴 · THE POINT」。
     标题写在每个页面的 <title> 里,i18n 的 data-i18n 扫不到它。
     详情页(房源 / 资讯 / 专家 / 咨询……)自己会按内容另设标题,那些在
     app.js 里晚于这里执行,会盖掉下面这一行 —— 本来就该由它们说了算。 */
  const TITLE_EN = {
    'index.html': 'THE POINT · One Point, All Connected',
    'properties.html': 'Property · THE POINT',
    'directory.html': 'Directory · THE POINT',
    'experts.html': 'Experts · THE POINT',
    'news.html': 'Journal · THE POINT',
    'partners.html': 'Partners · THE POINT',
    'services.html': 'Services · THE POINT',
    'enquiry.html': 'Enquiry · THE POINT',
    'council.html': 'Property research · THE POINT',
    'join.html': 'List on The Point · THE POINT',
    'search.html': 'Search · THE POINT',
    'account.html': 'Sign in / Register · THE POINT',
    'me.html': 'My Point · THE POINT',
    'investors.html': 'Investor register · THE POINT',
    'reset.html': 'Reset password · THE POINT',
    'privacy.html': 'Privacy · THE POINT',
    'disclaimer.html': 'Disclaimer · THE POINT',
    'section.html': 'Sections · THE POINT',
    'article.html': 'Journal · THE POINT',
    'post.html': 'Details · THE POINT',
    'property.html': 'Property · THE POINT',
    'expert.html': 'Expert · THE POINT',
    'vendor.html': 'Listing · THE POINT',
    '404.html': 'Page not found · THE POINT'
  };
  function pageTitle() {
    if (lang !== 'en') return;
    const here = location.pathname.split('/').pop() || 'index.html';
    if (TITLE_EN[here]) document.title = TITLE_EN[here];
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyDataI18n();
    pageTitle();
    buildNav();
    footerQr();
  });
})();
