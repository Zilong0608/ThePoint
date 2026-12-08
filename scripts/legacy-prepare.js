'use strict';
/* 把 storage/legacy-wp/ 里抓下来的老站原始 JSON,整理成「随代码一起发布」的数据集。
 *
 *   node scripts/legacy-prepare.js
 *
 * 为什么要这一步:原始抓取结果 85MB + 237MB 图片,在 .gitignore 里,线上拿不到。
 * 这里把它压成几百 KB 的 JSON + 1024px 的配图,一起提交进仓库,
 * 部署时由 src/database/legacy-import.js 写进数据库 —— 不需要登服务器、不依赖持久磁盘。
 *
 * 输出:
 *   data/legacy/agents.json       经纪人(含从房源正文里抠出的电话 / 邮箱)
 *   data/legacy/properties.json   房源(含在售 / 已售判定)
 *   data/legacy/news.json         最近 20 条资讯
 *   public/media/lg-*.jpg         配图(取 WordPress 的 large 尺寸,约 1024px)
 *   data/legacy/REVIEW.md         需要人工核对的清单(机器抠出来的数据不能当真话用)
 *
 * ACF 字段(卧室 / 浴室 / 车位 / 土地面积 / 价格)公开接口不给,但老站的页面模板把它们渲染出来了。
 * 先跑 scripts/legacy-pages.js 把页面扣下来,这里就能用原始值,不用从标题里猜。
 * 没跑过那一步也能用:自动退回从标题 / 正文里推,规则刻意保守 ——
 * 拿不准就留空,不瞎猜,地产数据写错比留空糟得多。
 */

const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'storage', 'legacy-wp');
const OUT = path.join(__dirname, '..', 'data', 'legacy');
const MEDIA = path.join(__dirname, '..', 'public', 'media');
/* scripts/legacy-gallery.js 下到本地的那份相册原图 —— 有的话就从这里拷,不用再走一遍网络 */
const GALLERY = path.resolve(process.env.TP_GALLERY_DIR || 'D:/thepoint-legacy-media');
const NEWS_LIMIT = Number(process.env.NEWS_LIMIT || 20);

const read = f => JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8'));

/* ---------------- HTML / 实体处理 ---------------- */
const ENT = { '&amp;': '&', '&nbsp;': ' ', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#039;': "'", '&apos;': "'", '&hellip;': '…', '&mdash;': '—', '&ndash;': '–', '&lsquo;': '‘', '&rsquo;': '’', '&ldquo;': '“', '&rdquo;': '”' };
const decode = s => String(s || '')
  .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&[a-z]+;/gi, m => ENT[m.toLowerCase()] ?? m);
/* HTML → 纯文本:段落和 <br> 换行,其余标签丢掉。news.content_format 用 'plain',不吃 HTML。 */
const toText = h => decode(String(h || '')
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
  .replace(/<li[^>]*>/gi, '· ')
  .replace(/<[^>]+>/g, ''))
  .replace(/[ \t ]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .split('\n').map(l => l.trim()).join('\n').trim();
const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

/* ---------------- 已售判定 ---------------- */
/* 老站用标题前缀标记成交:【已售】/【Sold】。没有别的字段可依据。 */
const SOLD_TAG = /^\s*[[【(（]\s*(?:已售|售出|已成交|SOLD)\s*[\]】)）]\s*/i;
const isSold = t => SOLD_TAG.test(t) || /已售出|\bSOLD\b/.test(t);
const stripSoldTag = t => t.replace(SOLD_TAG, '').replace(/^\s*[-–—、,，]\s*/, '').trim();

/* ---------------- 地址 ---------------- */
const SUFFIX = ['Road', 'Rd', 'Street', 'St', 'Avenue', 'Ave', 'Drive', 'Dr', 'Lane', 'Ln', 'Place', 'Pl',
  'Crescent', 'Cres', 'Way', 'Terrace', 'Tce', 'Parade', 'Pde', 'Close', 'Court', 'Ct', 'Highway', 'Hwy',
  'Rise', 'Grove', 'Walk', 'Mews', 'Boulevard', 'Blvd', 'Esplanade', 'Promenade', 'Loop', 'Glade', 'Row', 'Quay'].join('|');
const NUMBER = '(?:(?:Lot\\s*)?\\d+[A-Za-z]?(?:\\s*/\\s*\\d+[A-Za-z]?)?(?:\\s*[-–]\\s*\\d+[A-Za-z]?)?\\s*)';
/* 严格:路名首字母大写(门牌号可缺,有些房源只写了路名) */
const ADDR_STRICT = new RegExp('(' + NUMBER + "?[A-Z][A-Za-z'’.]*(?:[ -][A-Z][A-Za-z'’.]*)*?[ ](?:" + SUFFIX + ')\\b)');
/* 宽松:允许路名小写(老站有「10 Rockpool road」这种),但必须有门牌号兜底 */
const ADDR_LOOSE = new RegExp('(' + NUMBER + "[A-Za-z][A-Za-z'’.]*(?:[ -][A-Za-z][A-Za-z'’.]*)*?[ ](?:" + SUFFIX + ')\\b)', 'i');

function extractAddress(title) {
  const parts = title.split(/[，,|｜]/).map(s => s.trim()).filter(Boolean);
  for (const rx of [ADDR_STRICT, ADDR_LOOSE]) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const m = parts[i].match(rx);
      if (m) return oneLine([m[1], ...parts.slice(i + 1)].join(', ')).replace(/[，,]\s*$/, '');
    }
  }
  return '';
}

/* ---------------- 卧室 / 浴室 / 车位 / 土地 ---------------- */
const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const toNum = s => /^\d+$/.test(s) ? Number(s) : (CN_NUM[s] ?? null);
/* 全文里的说法必须唯一 —— 出现两个不同数字就当没抠到,留空比写错好 */
function unique(src, rx, max) {
  const hits = new Set();
  for (const m of String(src).matchAll(rx)) {
    const n = toNum(m[1]);
    if (n != null && n >= 1 && n <= max) hits.add(n);
  }
  return hits.size === 1 ? [...hits][0] : null;
}
const BEDS_RX = /(\d{1,2}|[一二两三四五六七八九十])\s*(?:房|卧室|卧)(?!\s*车)/g;
const BATHS_RX = /(\d|[一二两三四五六七八九])\s*(?:卫浴|浴室|卫生间|个卫)/g;
const GARAGE_RX = /(\d|[一二三四五])\s*(?:车位|车库)/g;

/* 土地面积:只认标题里、且紧挨着「地」类字眼的数字 —— 正文里的平米常常是建筑面积,混了就错。 */
function extractLand(title) {
  let m = title.match(/约?\s*([\d.]+)\s*(?:公顷|ha\b|hectares?)/i);
  if (m && Number(m[1]) > 0 && Number(m[1]) < 2000) return `${Number(m[1])}ha`;
  m = title.match(/约?\s*([\d.]+)\s*英亩/);
  if (m && Number(m[1]) > 0) return `${Math.round(Number(m[1]) * 0.4047 * 100) / 100}ha`;
  m = title.match(/约?\s*([\d,]{3,9})\s*(?:平方米|平米|平方公尺|㎡|m2|m²|sqm)/i);
  if (m) { const v = Number(m[1].replace(/,/g, '')); if (v >= 60 && v <= 500000) return `${v}m²`; }
  return '';
}

/* ---------------- 页面上的原始字段 ---------------- */
/* notice_area 里是 ACF 原值，比从标题里抠准得多，所以优先用它。
   浴室有 3.5 / 4.5 这种写法(三个卫浴 + 一个客用盥洗)，是真实的，不取整。 */
const specNum = v => { const n = Number(String(v || '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
/* 土地面积：去掉多余空格，Ha 统一写成 ha。数值不动。 */
const specLand = v => oneLine(v).replace(/\s*(Ha|HA)\s*$/, 'ha').replace(/\s*(㎡|m2|M2)\s*$/, '㎡');

/* price_area 里的原文。大多数是空的 —— 老站自己就没公开过价格，
   不是我们读不到。有值的绝大部分写的是「议价」，只有十几套是真数字。 */
function parsePrice(raw) {
  const text = oneLine(raw);
  if (!text) return { label: '', value: null };
  const m = text.match(/\$\s?([\d,]+(?:\.\d+)?)/);
  if (!m) return { label: text.slice(0, 60), value: null };   /* 议价 / 拍卖 / 截标 / 投标 */
  const value = Math.round(Number(m[1].replace(/,/g, '')));
  if (!Number.isFinite(value) || value <= 0) return { label: text.slice(0, 60), value: null };
  /* 「$2700000 以上」这种后缀要留着，它改变了价格的含义 */
  const suffix = oneLine(text.slice(text.indexOf(m[0]) + m[0].length));
  return { label: `NZ$${value.toLocaleString('en-NZ')}${suffix ? ' ' + suffix : ''}`, value };
}

/* ---------------- 房源类型 ---------------- */
function guessType(title) {
  if (/公寓|apartment|unit\b/i.test(title)) return '公寓 / Apartment';
  if (/联排|townhouse|城市屋|排屋/i.test(title)) return '联排 / Townhouse';
  if (/商业|工业|办公|商铺|写字楼|commercial|industrial/i.test(title)) return '商业 / Commercial';
  if (/建地|地块|大地|空地|裸地|土地|section\b|land\b|林地|庄园大地|开发地/i.test(title) && !/房|卧|大宅|别墅|住宅/.test(title)) return '地产 / Land';
  return '别墅 / House';
}

/* ---------------- 城区名归一 ---------------- */
/* 老站分类法里的写法不统一:Albany Height / FAIRVIEW HEIGHTS。
   统一成本站 suburbs 列表里的标准写法,否则筛选器里会出现两个 Albany Heights。 */
const SUBURB_FIX = {
  'albany height': 'Albany Heights', 'albany heights': 'Albany Heights',
  'fairview heights': 'Fairview Heights', 'auckland city': 'Auckland CBD',
  'auckland': 'Auckland CBD', 'cbd': 'Auckland CBD',
  'whangaparaoa': 'Whangaparaoa', 'whangaparaoa peninsula': 'Whangaparaoa',
  'te atatu south': 'Te Atatu South', 'te atatu peninsula': 'Te Atatu Peninsula'
};
const titleCase = s => s.replace(/\S+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
function normalizeSuburb(name) {
  const key = oneLine(name).toLowerCase();
  if (SUBURB_FIX[key]) return SUBURB_FIX[key];
  return /[a-z]/.test(name) && name === name.toUpperCase() ? titleCase(name) : oneLine(name);
}

/* ---------------- 电话归一 ---------------- */
const cleanPhone = s => oneLine(String(s).replace(/[()]/g, ' ')).replace(/\s*-\s*/g, ' ');

/* ================= 开始整理 ================= */
fs.mkdirSync(OUT, { recursive: true });

/* 页面上扣下来的 ACF 字段与相册(scripts/legacy-pages.js 的产物)。没有就空着走。 */
const pageData = (() => {
  const f = path.join(SRC, 'property-pages.json');
  if (!fs.existsSync(f)) {
    console.log('没找到 property-pages.json —— 卧室 / 浴室 / 价格将回退到从标题里推。');
    console.log('先跑 node scripts/legacy-pages.js 可以拿到原始值。\n');
    return {};
  }
  return JSON.parse(fs.readFileSync(f, 'utf8'));
})();

/* 英文译文。单独一个文件,因为这个脚本会重新生成 properties.json / news.json,
   译文混在里面每跑一次就没了。没有这个文件也能跑,只是英文站退回显示城区名。 */
const translations = (() => {
  const f = path.join(__dirname, '..', 'data', 'legacy', 'translations.json');
  if (!fs.existsSync(f)) return { properties: {}, news: {}, partners: {} };
  try {
    const t = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { properties: t.properties || {}, news: t.news || {}, partners: t.partners || {} };
  } catch (e) {
    console.log(`translations.json 读取失败,这次不带英文:${e.message}`);
    return { properties: {}, news: {}, partners: {} };
  }
})();

const rawProps = read('properties.json');
const rawAgents = read('agents.json');
const rawPosts = read('posts.json');
const media = read('media.json');
const areas = read('property_areas.json');

const mediaById = new Map(media.map(m => [m.id, m]));
const areaById = new Map(areas.map(a => [a.id, a.name]));

/* ---------- 配图:挑 large 尺寸(约 1024px),整站够用,体积只有原图的几十分之一 ---------- */
/* 下载后统一转成 JPEG(见 shrink()):老站有 59 张照片存成了 PNG,那 59 个文件就占 45MB,
   转成 JPEG 之后整批配图从 59MB 降到十几 MB —— 要跟代码一起进仓库,这个差别很大。 */
const PLACEHOLDER_RX = /by-?mars/i;          /* 老站没有实拍图时统一贴的 MARS 图 */
const wanted = new Map();                    /* 文件名(不含扩展名) → {url, ext} */
function imageFor(mediaId) {
  const m = mediaById.get(mediaId);
  if (!m || !m.source_url) return '';
  const sizes = (m.media_details || {}).sizes || {};
  const best = sizes.large || sizes.medium_large || sizes.full || { source_url: m.source_url };
  const url = best.source_url || m.source_url;
  const ext = (url.match(/\.(jpe?g|png|webp|gif|avif)(?:$|\?)/i) || [, 'jpg'])[1].toLowerCase().replace('jpeg', 'jpg');
  /* 占位图全站共用一份,不然 117 套房源会存 117 个一样的文件 */
  const name = PLACEHOLDER_RX.test(m.source_url) ? 'lg-mars-placeholder' : `lg-${m.id}`;
  wanted.set(name, { url, ext });
  return `media/${name}.jpg`;
}

/* 老站有 117 套房的封面是那张 MARS 占位图,但它们其实都有真实相册。
   拿相册第一张当封面 —— 列表页上一排公司 logo 实在不像话。
   封面仍然存成本地小图(跟代码一起发布):列表页一屏几十张卡片,
   每张都从 R2 拉 1.4MB 原图会卡。相册本体才走 R2。 */
const relOf = url => {
  try { return decodeURIComponent(new URL(url).pathname).replace(/^\/wp-content\/uploads\//, '').replace(/^\/+/, ''); }
  catch { return ''; }
};
function coverFromGallery(legacyId, gallery) {
  const first = (gallery || [])[0];
  if (!first) return '';
  const rel = relOf(first);
  if (!rel) return '';
  const ext = (rel.match(/\.(jpe?g|png|webp|gif|avif)$/i) || [, 'jpg'])[1].toLowerCase().replace('jpeg', 'jpg');
  const name = `lg-c${legacyId}`;
  /* 本地已经有原图就拷贝,没有再回老站拿 */
  wanted.set(name, { url: first, ext, localFile: path.join(GALLERY, rel) });
  return `media/${name}.jpg`;
}

/* ---------- 经纪人 ---------- */
/* 老站的经纪人页面没有电话和邮箱(在 ACF 里),但房源正文开头都写着
   「MARS地产独家房源代理中介:姓名 / 电话 / 邮箱」—— 从那里反查最靠得住。 */
const agentNames = rawAgents.map(a => oneLine(decode(a.title.rendered)));
const contacts = new Map(agentNames.map(n => [n, { phone: new Map(), email: new Map(), properties: 0 }]));
const propertyAgent = new Map();             /* legacy property id → 经纪人姓名 */

for (const r of rawProps) {
  const body = toText(r.content && r.content.rendered);
  let firstName = '', firstAt = Infinity;
  for (const name of agentNames) {
    const at = body.indexOf(name);
    if (at < 0) continue;
    if (at < firstAt) { firstAt = at; firstName = name; }
    const box = contacts.get(name);
    box.properties++;
    const window_ = body.slice(at, at + 240);
    const email = window_.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    const phone = window_.match(/(?:\+64|\(?0)[\d \-()]{7,16}/);
    if (email) { const v = email[0].toLowerCase(); box.email.set(v, (box.email.get(v) || 0) + 1); }
    if (phone) { const v = cleanPhone(phone[0]); box.phone.set(v, (box.phone.get(v) || 0) + 1); }
  }
  if (firstName) propertyAgent.set(r.id, firstName);
}
const commonest = map => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';

const agents = rawAgents.map((a, i) => {
  const name = agentNames[i];
  const box = contacts.get(name);
  return {
    legacy_id: a.id,
    name,
    category: '地产',
    phone: commonest(box.phone),
    email: commonest(box.email),
    photo: imageFor(a.featured_media),
    bio: toText(a.content && a.content.rendered),
    listings: box.properties,
    sort_order: 0
  };
});
/* 同名重复(老站有两条 Ben Zhao):保留资料最全的那条 */
const score = a => (a.bio ? 4 : 0) + (a.phone ? 2 : 0) + (a.email ? 2 : 0) + (a.photo ? 1 : 0) + Math.min(a.listings, 3);
const byName = new Map();
for (const a of agents) {
  const kept = byName.get(a.name);
  if (!kept || score(a) > score(kept)) byName.set(a.name, a);
}
const agentList = [...byName.values()].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
agentList.forEach((a, i) => { a.sort_order = i + 1; });

/* 老站的房源正文开头跑了一张经纪人名片：姓名 / 电话 / 邮箱，
   有的带「代理中介：」标题，有的直接就是三行。这些在本站有专家模块承载，
   描述里再重复一遍只是噪音，翻成英文更是白费力气。
   做法跟清资讯广告一样：从第一行往下扔，只扔「认得出是名片」的行，
   碰到第一行正文就停 —— 不按字数截，免得把正文切掉。
   顺手把「Open Home 时间」挑出来放进它自己的字段。 */
const AGENT_NAMES = new Set(agentNames.map(n => n.toLowerCase()));
const CARD_LINE = [
  /* 「MARS地产独家房源代理中介：」「获取更多信息，请咨询中介：」之类的引导行。
     写法很多,所以不枚举,只要整行够短、提到代理/中介/联系、且以冒号收尾就算。 */
  /^.{0,24}(?:代理|中介|联系人|联系方式)[^：:]{0,8}[：:]\s*$/,
  /^.{0,20}(?:代理|中介)\s*$/,                     /* 「MARS地产独家房源代理」,后面不带冒号 */
  /^.{0,16}(?:代理|中介)[：:]\s*[A-Za-z][A-Za-z\s.'-]{2,30}$/,   /* 「房源中介：Rod Macfarlane」同一行 */
  /^(?:agent\s*details?|contact|listed by|marketed by)\s*[：:]\s*.{0,40}$/i,  /* 「Agent Details：Evan Cui」 */
  /* 带邮箱的行:整行就是一个邮箱,或者「联系 X,电话…,或发邮件至 y@z」这种一句话的。
     正文里不会出现邮箱,所以只要够短又含邮箱就当联系方式剔掉。 */
  /^(?=.{0,150}$).*(?:mailto:|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}).*$/,
  /^\(?(?:\+?64|0)[\d\s\-()]{6,16}$/,                                            /* 电话 */
  /^Mars Realty Group[\s\S]{0,60}$/i,
  /* 「请致电 Matty Ma，电话：021 287 4278，预约专属看房。」—— 一整句的联系方式,
     判据是同一行里既有经纪人姓名又有电话号码。 */
  /^(?=.{0,80}$)(?=.*(?:\+?64|\b0[2-9])[\d\s\-()]{6,})(?=.*[A-Z][a-z]+\s+[A-Z][a-z]+).*$/,
  /^[\s\S]{0,70}(?:Licensed|REAA)[\s\S]{0,40}$/
];
/* 只挑「整行就是开放时间」的。夹在长句中间的(前面还带着截止日期或地址)不动 ——
   硬抠出来会把句子弄断,留在描述里反而读得通。 */
const OPEN_HOME = /^\s*(?:房源|房屋)?开放(?:参观)?时间[：:]\s*(.+)$|^\s*Open\s*Home[：:]\s*(.+)$/i;
function cleanDescription(text) {
  let openHome = '';
  /* 名片不一定在最顶上 —— 有的房源前面还压着一行「截止日销售：…」。
     所以按整行判断、全文过滤,而不是只剥开头:正文里不会出现
     「整行只是一个邮箱」或「整行只是一位经纪人的名字」这种行。 */
  const kept = String(text || '').split('\n').filter(line => {
    const l = line.trim();
    if (!l) return true;
    const oh = l.match(OPEN_HOME);
    if (oh) { if (!openHome) openHome = oneLine(oh[1] || oh[2]).slice(0, 80); return false; }
    if (AGENT_NAMES.has(l.toLowerCase())) return false;
    return !CARD_LINE.some(rx => rx.test(l));
  });
  const rest = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  /* 全被当成名片剔掉了就当没清,宁可带点噪音也不能把描述弄没 */
  return { description: rest || String(text || '').trim(), openHome };
}

/* ---------- 房源 ---------- */
const properties = rawProps.map(r => {
  const rawTitle = oneLine(decode(r.title.rendered));
  const sold = isSold(rawTitle);
  const title = stripSoldTag(rawTitle);
  const body = toText(r.content && r.content.rendered);
  const { description, openHome } = cleanDescription(body);
  const suburbIds = r.ms_propertyarea || [];
  const suburb = suburbIds.length ? normalizeSuburb(areaById.get(suburbIds[0]) || '') : '';
  const searchable = title + ' ｜ ' + body;
  /* 页面上有原始字段就用原始的，没有才退回去推 */
  const page = pageData[r.id] || {};
  const spec = page.specs || {};
  const price = parsePrice(page.price);
  /* 封面:原来是 MARS 占位图、而相册里有真照片的,换成相册第一张 */
  const featured = imageFor(r.featured_media);
  const useGalleryCover = (!featured || /placeholder/.test(featured)) && (page.gallery || []).length > 0;
  const cover = useGalleryCover ? (coverFromGallery(r.id, page.gallery) || featured) : featured;
  const featuredSrc = useGalleryCover
    ? (page.gallery || [])[0]
    : ((mediaById.get(r.featured_media) || {}).source_url || '');
  return {
    legacy_id: r.id,
    title,
    address: extractAddress(title),
    suburb,
    type: guessType(title),
    status: sold ? '已售' : '在售',
    beds: specNum(spec.bedroom ?? spec.bedrooms) ?? unique(title, BEDS_RX, 12) ?? unique(body, BEDS_RX, 12),
    baths: specNum(spec.bathrooms ?? spec.bathroom) ?? unique(searchable, BATHS_RX, 9),
    garages: specNum(spec['car-parks'] ?? spec.carparks) ?? unique(searchable, GARAGE_RX, 5),
    land_area: (spec['land-area'] ? specLand(spec['land-area']) : '') || extractLand(title),
    open_home: openHome,
    price_label: price.label,
    price_value: price.value,
    description,
    title_en: (translations.properties[r.id] || {}).title_en || '',
    description_en: (translations.properties[r.id] || {}).description_en || '',
    image: cover,
    /* 封面那张在相册里的位置 —— 导入时要把它从相册里去掉,
       否则详情页第一张和缩略图里会出现同一张照片两次。 */
    featured_rel: featuredSrc ? relOf(featuredSrc) : '',
    /* 相册本体走 R2(5.15GB,不进仓库),这里只记张数备查 */
    gallery_count: (page.gallery || []).length,
    agent: propertyAgent.get(r.id) || '',
    published_at: r.date ? r.date.slice(0, 10) : '',
    source_url: r.link || ''
  };
});
/* 新的在前:导入时按这个顺序写,后台列表和前台「最新上架」才合乎直觉 */
properties.sort((a, b) => (a.published_at < b.published_at ? 1 : a.published_at > b.published_at ? -1 : 0));

/* ---------- 合作机构 ----------
   老站的 ms_agency：27 家，每家都带真实简介和分类（ms_servicetype）。
   本站原来的「合作伙伴」只有 12 个名字加 logo，内容层一直是空的。 */
const SERVICE_TYPES = (() => {
  const f = path.join(SRC, 'service_types.json');
  if (!fs.existsSync(f)) return new Map();
  try { return new Map(JSON.parse(fs.readFileSync(f, 'utf8')).map(t => [t.id, oneLine(decode(t.name))])); }
  catch (e) { return new Map(); }
})();
const rawAgencies = (() => {
  const f = path.join(SRC, 'agencies.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
})();
const partners = rawAgencies.map(a => {
  const body = toText(a.content && a.content.rendered);
  const tr = (translations.partners || {})[a.id] || {};
  /* 第一句当一句话介绍；太长就不当，卡片上放不下 */
  const first = (body.split('\n').find(l => l.trim()) || '').trim();
  return {
    legacy_id: a.id,
    name: oneLine(decode(a.title.rendered)),
    category: (a.ms_servicetype || []).map(i => SERVICE_TYPES.get(i)).filter(Boolean)[0] || '',
    tagline: first.length <= 60 ? first : '',
    tagline_en: tr.tagline_en || '',
    description: body,
    description_en: tr.description_en || '',
    logo: imageFor(a.featured_media),
    url: '',
    source_url: a.link || ''
  };
}).filter(p => p.name);

/* ---------- 资讯:只搬最近的 N 条 ---------- */
/* 老站在每篇文章里塞了四样不属于正文的东西：
     行 0        内容来源于网络，一点编辑于…提示：新闻观点不代表本网立场。
     行 1        一条房源广告（就是某套房的标题）
     倒数第 2   又一条房源广告
     倒数第 1   扫码阅览最新 MARS 杂志
   搬过来之后这些只是噪音：广告指向老站的房源页，免责声明前台自己会拼。
   广告行能精确认出来，因为它们就是房源标题，而 237 个标题我们都有。 */
const AD_TITLES = new Set(properties.map(p => p.title.replace(/\s+/g, '')));
const NOISE = [
  /^内容来源于网络[\s\S]*?不代表本网立场[。.]?$/,
  /^扫码阅览最新\s*MARS\s*杂志$/,
  /^一点编辑于/
];
function cleanArticle(text) {
  return String(text || '').split('\n')
    .filter(line => {
      const l = line.trim();
      if (!l) return false;
      if (NOISE.some(rx => rx.test(l))) return false;
      /* 广告行：整行就是一个房源标题（含【已售】前缀的也算） */
      const flat = l.replace(/\s+/g, '');
      if (AD_TITLES.has(flat)) return false;
      return !AD_TITLES.has(flat.replace(/^[\[【(（][^\]】)）]*[\]】)）]/, ''));
    })
    .join('\n\n');
}

const news = rawPosts
  .slice()
  .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  .slice(0, NEWS_LIMIT)
  .map(p => {
    const content = cleanArticle(toText(p.content && p.content.rendered));
    const tr = translations.news[p.id] || {};
    return {
      legacy_id: p.id,
      title: oneLine(decode(p.title.rendered)),
      /* 摘要从清干净的正文重新取，否则列表页上开头两行还是广告 */
      excerpt: oneLine(content).slice(0, 200),
      content,
      title_en: tr.title_en || '',
      /* 英文摘要没单独写就从英文正文取,跟中文那边一个规则 */
      excerpt_en: tr.excerpt_en || (tr.content_en ? oneLine(tr.content_en).slice(0, 220) : ''),
      content_en: tr.content_en || '',
      image: imageFor(p.featured_media),
      published_at: p.date ? p.date.replace('T', ' ').slice(0, 19) : '',
      /* 留空：前台只在 source_note 非空时才拼「… · 新闻观点不代表本网立场」那一行，
         空着就两样都不显示。要加出处说明，姑姑在后台填就行。 */
      source_note: '',
      source_url: p.link || ''
    };
  });

/* ================= 下载配图 ================= */
async function download() {
  fs.mkdirSync(MEDIA, { recursive: true });
  let got = 0, skipped = 0, failed = 0, bytes = 0;
  const fresh = [];   /* 本次新拿到的文件名 —— 只有它们需要压缩 */
  const jobs = [...wanted.entries()];
  const run = async () => {
    while (jobs.length) {
      const [name, { url, ext }] = jobs.shift();
      const dest = path.join(MEDIA, `${name}.${ext}`);
      /* 已经转好的 JPEG 在就跳过 —— 中断之后直接重跑,不会重新下一遍 */
      const done = path.join(MEDIA, `${name}.jpg`);
      if ([dest, done].some(f => fs.existsSync(f) && fs.statSync(f).size > 0)) { skipped++; continue; }
      /* 相册原图已经在本地了,直接拷,不再跑一遍网络 */
      const job = wanted.get(name);
      if (job.localFile && fs.existsSync(job.localFile)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(job.localFile, dest);
        got++; bytes += fs.statSync(dest).size; fresh.push(path.basename(dest));
        continue;
      }
      let ok = false;
      for (let i = 1; i <= 3 && !ok; i++) {
        try {
          const res = await fetch(url, { headers: { 'User-Agent': 'legacy-content-export/1.0' } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          fs.writeFileSync(dest, buf);
          got++; bytes += buf.length; ok = true; fresh.push(path.basename(dest));
        } catch (e) {
          if (i === 3) { failed++; console.log(`  下载失败 ${name}: ${e.message}`); }
          else await new Promise(r => setTimeout(r, 1000 * i));
        }
      }
      process.stdout.write(`\r  配图 新下载 ${got} / 跳过 ${skipped} / 失败 ${failed}   已传 ${(bytes / 1048576).toFixed(1)} MB   `);
    }
  };
  await Promise.all(Array.from({ length: 5 }, run));
  process.stdout.write('\n');
  return { got, skipped, failed, bytes, fresh };
}

/* ---------- 统一转 JPEG 并压到 1200px ----------
   用 Python 的 Pillow 做,因为这是个一次性的本地脚本,给线上服务加一个图像库依赖不值得。
   转不了就直接报错停下:宁可人工处理,也不要悄悄把 59MB 的 PNG 提交进仓库。 */
const PY_SHRINK = `
import sys, os, glob
from PIL import Image
media = sys.argv[1]
# 只处理本次新拿到的文件(调用方传进来),外加任何不是 .jpg 的遗留文件
# —— 后者说明上一次跑到一半断了。
# 为什么不按「体积大于多少就重压」来判断:那样会让压完仍然偏大的几张每次都被
# 再压一遍,画质一轮轮往下掉,git 也每次都显示它们改过。
fresh = set(sys.argv[2:])
changed = total = 0
for f in sorted(glob.glob(os.path.join(media, 'lg-*'))):
    stem, ext = os.path.splitext(f)
    jpg = stem + '.jpg'
    name = os.path.basename(f)
    need = name in fresh or ext.lower() not in ('.jpg', '.jpeg')
    if not need:
        total += os.path.getsize(f); continue
    try:
        im = Image.open(f)
    except Exception as e:
        print('  跳过(打不开) %s: %s' % (name, e)); continue
    before = os.path.getsize(f)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        flat = Image.new('RGB', im.size, (255, 255, 255))
        flat.paste(im, mask=im.split()[-1]); im = flat
    elif im.mode != 'RGB':
        im = im.convert('RGB')
    if im.width > 1200:
        im = im.resize((1200, max(1, round(im.height * 1200 / im.width))), Image.LANCZOS)
    tmp = stem + '.tmp.jpg'
    im.save(tmp, 'JPEG', quality=84, optimize=True, progressive=True)
    im.close()
    after = os.path.getsize(tmp)
    # 原来就是 JPEG 而且已经更小的,留原图
    if ext.lower() in ('.jpg', '.jpeg') and after >= before:
        os.remove(tmp); total += before; continue
    if f != jpg: os.remove(f)
    os.replace(tmp, jpg)
    changed += 1; total += after
print('CONVERTED %d %d' % (changed, total))
`;
function shrink(fresh = []) {
  const { spawnSync } = require('node:child_process');
  for (const exe of ['python', 'python3', 'py']) {
    const r = spawnSync(exe, ['-I', '-c', PY_SHRINK, MEDIA, ...fresh], { encoding: 'utf8' });
    if (r.error || r.status !== 0) continue;
    const out = (r.stdout || '').trim();
    const m = out.match(/CONVERTED (\d+) (\d+)/);
    out.split('\n').filter(l => l.startsWith('  ')).forEach(l => console.log(l));
    if (m) return { converted: Number(m[1]), bytes: Number(m[2]) };
  }
  throw new Error('图片转换需要 Python + Pillow(pip install pillow)。' +
    '不转的话 PNG 原图会有近 60MB,不该提交进仓库。');
}

/* ================= 写盘 ================= */
function reviewList() {
  const live = properties.filter(p => p.status === '在售');
  const lines = [
    '# 老站内容导入 —— 待人工核对',
    '',
    '机器是从标题和正文里推出来的,拿不准的地方一律留空。下面这些需要人眼过一遍。',
    '',
    `## 一、判成「在售」的 ${live.length} 套 —— 哪些其实已经成交了?`,
    '',
    '老站只在标题前面加【已售】/【Sold】来标记成交,没加的就被当成在售。',
    '年份越早的越可能是「卖掉了但忘了改标题」。请逐条确认,在后台「房源管理」里改状态。',
    '',
    '| 上架日期 | 地区 | 标题 | 老站链接 |',
    '| --- | --- | --- | --- |',
    ...live.map(p => `| ${p.published_at} | ${p.suburb || '—'} | ${p.title.slice(0, 50)} | ${p.source_url} |`),
    '',
    '## 二、缺字段的房源',
    '',
    `- 没有地址:${properties.filter(p => !p.address).length} 套(标题里本来就没写街名)`,
    `- 没有卧室数:${properties.filter(p => p.beds == null).length} 套`,
    `- 没有土地面积:${properties.filter(p => !p.land_area).length} 套`,
    `- 用 MARS 占位图(没有实拍):${properties.filter(p => /placeholder/.test(p.image)).length} 套`,
    '',
    '## 三、价格',
    '',
    `老站页面上就有一个价格栏，但 ${properties.filter(p => !p.price_label).length} 套是空的 —— **这不是我们读不到，是老站自己就没填**。`,
    `有内容的 ${properties.filter(p => p.price_label).length} 套里，真正写了金额的只有 ${properties.filter(p => p.price_value != null).length} 套，`,
    '其余写的是「议价」「拍卖」「截标」。拿到老库的 .sql 也改变不了这一点。',
    '',
    '## 四、经纪人联系方式',
    '',
    '电话和邮箱是从房源正文开头的「MARS地产独家房源代理中介」那段里反查出来的。',
    '',
    '| 姓名 | 电话 | 邮箱 | 名下房源 |',
    '| --- | --- | --- | --- |',
    ...agentList.map(a => `| ${a.name} | ${a.phone || '—'} | ${a.email || '—'} | ${a.listings} |`),
    ''
  ];
  return lines.join('\n');
}

(async () => {
  /* 同名合并掉的那位经纪人,他的照片就没人引用了 —— 别下回来占地方 */
  const used = new Set([...agentList.map(a => a.photo), ...properties.map(p => p.image), ...news.map(n => n.image), ...partners.map(p => p.logo)]
    .filter(Boolean).map(p => p.replace(/^media\//, '').replace(/\.[^.]+$/, '')));
  for (const name of [...wanted.keys()]) if (!used.has(name)) wanted.delete(name);

  const img = await download();
  const small = shrink(img.fresh);

  const write = (name, data) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 1), 'utf8');
  write('agents.json', agentList);
  write('properties.json', properties);
  write('news.json', news);
  write('partners.json', partners);
  fs.writeFileSync(path.join(OUT, 'REVIEW.md'), reviewList(), 'utf8');

  const sold = properties.filter(p => p.status === '已售').length;
  console.log('\n整理完成:');
  console.log(`  经纪人      ${agentList.length} 位(原始 ${rawAgents.length} 条,同名合并掉 ${rawAgents.length - agentList.length} 条)`);
  console.log(`              有电话 ${agentList.filter(a => a.phone).length} / 有邮箱 ${agentList.filter(a => a.email).length} / 有简介 ${agentList.filter(a => a.bio).length}`);
  console.log(`  房源        ${properties.length} 套 —— 已售 ${sold},在售 ${properties.length - sold}`);
  console.log(`              有地址 ${properties.filter(p => p.address).length} / 有地区 ${properties.filter(p => p.suburb).length} / 有卧室数 ${properties.filter(p => p.beds != null).length} / 有浴室数 ${properties.filter(p => p.baths != null).length}`);
  console.log(`              有车位 ${properties.filter(p => p.garages != null).length} / 有土地面积 ${properties.filter(p => p.land_area).length} / 有价格标签 ${properties.filter(p => p.price_label).length}(其中真金额 ${properties.filter(p => p.price_value != null).length})`);
  console.log(`              老站相册共 ${properties.reduce((n, p) => n + p.gallery_count, 0)} 张(走 R2,不进仓库)`);
  console.log(`              封面改用相册第一张的 ${properties.filter(p => /lg-c\d/.test(p.image)).length} 套,仍用 MARS 占位图的 ${properties.filter(p => /placeholder/.test(p.image)).length} 套`);
  console.log(`  资讯        ${news.length} 条(最近的),有英文的 ${news.filter(n => n.title_en).length} 条`);
  console.log(`  合作机构    ${partners.length} 家,有分类 ${partners.filter(p => p.category).length} / 有简介 ${partners.filter(p => p.description).length} / 有 logo ${partners.filter(p => p.logo).length}`);
  console.log(`  英文         房源标题 ${properties.filter(p => p.title_en).length}/${properties.length},房源描述 ${properties.filter(p => p.description_en).length}/${properties.length}`);
  console.log(`  配图        ${wanted.size} 个文件 → public/media/,新下载 ${img.got},已存在 ${img.skipped},失败 ${img.failed}`);
  console.log(`              转 JPEG / 压到 1200px:处理 ${small.converted} 张,整批共 ${(small.bytes / 1048576).toFixed(1)} MB`);
  console.log(`\n待人工核对清单:data/legacy/REVIEW.md`);
})().catch(e => { console.error('\n整理中断:', e); process.exit(1); });
