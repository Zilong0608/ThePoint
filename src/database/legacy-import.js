'use strict';
/* 把老站(thepoint.co.nz)的内容随部署写进数据库。
 *
 * 数据来自 data/legacy/*.json —— 由 scripts/legacy-prepare.js 从老站公开接口整理而来,
 * 配图在 public/media/lg-*.jpg,都跟代码一起提交,所以不需要登服务器、也不依赖持久化磁盘。
 *
 * 只跑一次:跑完在 settings 里记一个标记。
 * 这一点是刻意的 —— 姑姑在后台删掉或改过某一条之后,下次部署不能再把它塞回来。
 * 要重新导一次,把 settings 里的 legacy_import 删掉即可。
 */

const fs = require('node:fs');
const path = require('node:path');

const DATA = path.join(__dirname, '..', '..', 'data', 'legacy');
const MARK = 'legacy_import';

const load = name => {
  const f = path.join(DATA, `${name}.json`);
  if (!fs.existsSync(f)) return null;
  try {
    const rows = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(rows) ? rows : null;
  } catch (e) {
    console.warn(`老站数据 ${name}.json 读取失败,跳过导入:${e.message}`);
    return null;
  }
};

/* 房源相册:legacy_id → 图片公开地址(R2),由 scripts/r2-upload.js 生成。
   相册总共 5GB,不进仓库;没传过 R2 就没有这个文件,那时每套只有封面一张。 */
const loadGalleries = () => {
  const f = path.join(DATA, 'galleries.json');
  if (!fs.existsSync(f)) return {};
  try {
    const map = JSON.parse(fs.readFileSync(f, 'utf8'));
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch (e) {
    console.warn(`老站相册 galleries.json 读取失败,本次只写封面:${e.message}`);
    return {};
  }
};

/* 地址去重用的归一化:大小写、标点、空格都不算 */
const addrKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* 图片地址末段(年/月/文件名),用来认出「相册里的这张就是封面那张」 */
const tailOf = url => {
  try { return decodeURIComponent(new URL(url).pathname).replace(/^\/+/, ''); }
  catch { return ''; }
};

module.exports = function importLegacyContent(db) {
  if (db.prepare('SELECT value FROM settings WHERE key=?').get(MARK)) return;

  const agents = load('agents') || [];
  const properties = load('properties') || [];
  const news = load('news') || [];
  const partners = load('partners') || [];
  if (!agents.length && !properties.length && !news.length && !partners.length) return;   /* 数据文件不在,什么也不做 */

  const done = [];

  /* ---------- 经纪人:按姓名合并 ----------
     后台原来已经手工录了几位(Celia、Rod、Nik、Ben),他们的照片和电话是姑姑自己填的,
     不能被老站数据覆盖。所以同名的只补空字段,不同名的才新增。 */
  {
    const existing = new Map(db.prepare('SELECT id,name,phone,email,bio,photo FROM agents').all()
      .map(a => [a.name.trim().toLowerCase(), a]));
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM agents').get().m;
    const insert = db.prepare(`INSERT INTO agents (name,category,email,phone,photo,bio,legacy_id,sort_order,visible)
      VALUES (?,?,?,?,?,?,?,?,1)`);
    let added = 0, filled = 0;
    for (const a of agents) {
      const hit = existing.get(a.name.trim().toLowerCase());
      if (hit) {
        /* 只填空白,不动已有内容 */
        const patch = {};
        for (const k of ['phone', 'email', 'bio', 'photo']) if (!hit[k] && a[k]) patch[k] = a[k];
        if (!Object.keys(patch).length) continue;
        /* 只补字段,不打 legacy_id —— 这一行是后台原来就有的,不是老站搬来的,
           legacy_id 留给「整条都来自老站」的记录,这样两边随时分得清。 */
        const keys = Object.keys(patch);
        db.prepare(`UPDATE agents SET ${keys.map(k => `${k}=?`).join(',')} WHERE id=?`)
          .run(...keys.map(k => patch[k]), hit.id);
        filled++;
      } else {
        insert.run(a.name, a.category || '地产', a.email, a.phone, a.photo, a.bio, a.legacy_id, maxSort + a.sort_order);
        added++;
      }
    }
    if (added || filled) done.push(`经纪人 新增 ${added} 位、补全 ${filled} 位`);
  }

  /* ---------- 房源 ---------- */
  {
    const taken = new Set(db.prepare("SELECT address FROM properties WHERE address != ''").all()
      .map(r => addrKey(r.address)).filter(Boolean));
    const agentId = name => name
      ? (db.prepare('SELECT id FROM agents WHERE name=? ORDER BY id LIMIT 1').get(name) || {}).id || null
      : null;
    const insert = db.prepare(`INSERT INTO properties
      (title,title_en,address,suburb,city,type,status,listing_kind,rent_period,price_label,price_value,
       beds,baths,garages,land_area,open_home,description,description_en,images,floorplans,agent_id,featured,
       legacy_id,created_at,updated_at)
      VALUES (?,?,?,?,'Auckland',?,?,'sale','week',?,?,
       ?,?,?,?,?,?,?,?,'[]',?,0,?,?,?)`);
    const galleries = loadGalleries();
    /* 封面 + 相册。封面是随代码发布的小图(列表页一屏几十张,要快),
       相册是 R2 上的原图。相册里那张跟封面同源的要去掉,否则详情页会出现两张一样的。
       前台 images 上限 100 张(src/domain/property.js),这里一起守住,
       免得姑姑以后在后台一编辑这条就被拒。 */
    const imagesFor = p => {
      const gallery = galleries[String(p.legacy_id)] || [];
      const coverTail = p.featured_rel ? `/${p.featured_rel}`.replace(/\/+/g, '/') : '';
      const rest = coverTail ? gallery.filter(u => !tailOf(u).endsWith(coverTail.slice(1))) : gallery;
      return [...(p.image ? [p.image] : []), ...rest].slice(0, 100);
    };

    /* 老的先写:这样「最新上架」按 id 倒排时,最近的房源在最前面 */
    const ordered = properties.slice().reverse();
    let added = 0, skipped = 0, sold = 0, shots = 0;
    for (const p of ordered) {
      const key = addrKey(p.address);
      /* 地址重复的跳过 —— 后台里手工录过的三套就是这么躲开重复的 */
      if (key && taken.has(key)) { skipped++; continue; }
      if (key) taken.add(key);
      const stamp = p.published_at ? `${p.published_at} 00:00:00` : null;
      /* 老站大多没填价格,那一栏空着 —— 前台会显示「价格待询」。
         写了的基本是「议价」「拍卖」,只有十几套是真金额。 */
      const images = imagesFor(p);
      insert.run(p.title, p.title_en || '', p.address, p.suburb, p.type, p.status,
        p.price_label || '价格待询', p.price_value ?? null,
        p.beds, p.baths, p.garages, p.land_area, p.open_home || '', p.description, p.description_en || '',
        JSON.stringify(images), agentId(p.agent),
        p.legacy_id, stamp, stamp);
      added++;
      shots += images.length;
      if (p.status === '已售' || p.status === '已租') sold++;
    }
    /* 首页「臻选房源」三格:换成老站最近上架的三套在售。
       原来那三套是搭页面时手填的占位内容,现在有真房源了就让位。
       只在 legacy_id 里挑 —— 手填那三套的 created_at 是部署时间,
       按时间排会一直压在真房源前面。 */
    if (added) {
      db.prepare('UPDATE properties SET featured=0').run();
      db.prepare(`UPDATE properties SET featured=1 WHERE id IN (
        SELECT id FROM properties WHERE status='在售' AND legacy_id IS NOT NULL
          AND images != '[]' AND images NOT LIKE '%placeholder%'
        ORDER BY created_at DESC, id DESC LIMIT 3)`).run();
      /* 房源带进来的地区要补进地区列表,否则筛选框里挑不到 */
      db.prepare(`INSERT OR IGNORE INTO suburbs (name, sort_order)
        SELECT DISTINCT suburb, 999 FROM properties WHERE suburb != ''`).run();
      done.push(`房源 新增 ${added} 套(其中已成交 ${sold} 套,配图共 ${shots} 张)${skipped ? `、跳过重复 ${skipped} 套` : ''}`);
    }
  }

  /* ---------- 合作机构 ----------
     后台种子里那 12 家跟老站的 27 家大部分是同一批，只是名字写法不一样
     （「Crimson」 vs 「Crimson Education NZ」）。按归一化后的名字对，对上的只补空字段，
     不动姑姑已经填过的 logo 和网址；对不上的才新增。 */
  {
    /* 同一家机构两边写法差很远：
         Crimson            / Crimson Education NZ
         Archiland 奥克兰建筑设计院 / 奥克兰建筑设计院
         AEQ Furniture 美惠优家俱城 / AEQ Furniture美惠优家具
       所以不能只比前缀：去掉空格标点后互相包含也算，拉丁字母部分相同也算。
       实在对不上的就在下面列出来 —— 比让重复条目滑进去强。 */
    const ALIASES = {
      '新西兰专业领航标杆：K3律师、会计事务所及商业咨询公司': 'K3 Consulting Accounting Legal'
    };
    const key = n => String(n || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
    const latin = n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const existing = db.prepare('SELECT id,name,category,tagline,description,logo,url FROM partners').all();
    const findMatch = rawName => {
      const name = ALIASES[rawName] || rawName;
      const k = key(name), kl = latin(name);
      if (!k) return null;
      return existing.find(e => {
        const ek = key(e.name), el = latin(e.name);
        if (!ek) return false;
        if (ek === k) return true;
        if (k.length > 3 && ek.length > 3 && (ek.includes(k) || k.includes(ek))) return true;
        return kl.length > 3 && kl === el;
      }) || null;
    };
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM partners').get().m;
    const insert = db.prepare(`INSERT INTO partners
      (name,category,tagline,tagline_en,description,description_en,logo,url,legacy_id,sort_order,visible)
      VALUES (?,?,?,?,?,?,?,?,?,?,1)`);
    let added = 0, filled = 0;
    partners.forEach((p, i) => {
      const hit = findMatch(p.name);
      if (hit) {
        const patch = {};
        for (const k of ['category', 'tagline', 'description', 'logo']) if (!hit[k] && p[k]) patch[k] = p[k];
        if (!Object.keys(patch).length) return;
        const keys = Object.keys(patch);
        db.prepare(`UPDATE partners SET ${keys.map(k => `${k}=?`).join(',')} WHERE id=?`)
          .run(...keys.map(k => patch[k]), hit.id);
        filled++;
      } else {
        insert.run(p.name, p.category, p.tagline, p.tagline_en || '', p.description, p.description_en || '',
          p.logo, p.url || '', p.legacy_id, maxSort + i + 1);
        added++;
      }
    });
    if (added || filled) done.push(`合作机构 新增 ${added} 家、补全 ${filled} 家`);
  }

  /* ---------- 资讯:只搬最近的 20 条 ---------- */
  {
    const insert = db.prepare(`INSERT INTO news
      (title,title_en,source_note,excerpt,excerpt_en,content,content_en,content_format,image,published_at,legacy_id,visible)
      VALUES (?,?,?,?,?,?,?,'plain',?,?,?,1)`);
    let added = 0;
    for (const n of news.slice().reverse()) {
      if (db.prepare('SELECT id FROM news WHERE title=? LIMIT 1').get(n.title)) continue;
      insert.run(n.title, n.title_en || '', n.source_note, n.excerpt, n.excerpt_en || '',
        n.content, n.content_en || '', n.image, n.published_at || null, n.legacy_id);
      added++;
    }
    if (added) done.push(`资讯 新增 ${added} 条`);
  }

  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(MARK, new Date().toISOString());
  if (done.length) console.log(`老站内容已导入:${done.join(';')}`);
};
