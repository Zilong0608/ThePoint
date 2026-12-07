/* 老站内容是不是「一一对应」地进了库,而不是一堆记录和一堆图各自躺着。
 *
 * 判据不是「导入代码看起来是对的」,而是拿老站页面上的原始事实逐条对:
 * 这套房的封面,是不是老站给这套房配的那张?这套房相册里的每一张,
 * 是不是都出现在老站这套房自己的页面上?挂的经纪人,正文里提到了吗?
 *
 * 这一项要是红了,说明某一步把记录和图片的对应关系搞串了 —— 房产网站上
 * 张冠李戴是会出事的,所以宁可每次改动都跑一遍。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const initializeSchema = require('../src/database/schema');
const initializeBaseline = require('../src/database/bootstrap');

const LEGACY = path.join(__dirname, '..', 'storage', 'legacy-wp');
const readRaw = name => {
  const f = path.join(LEGACY, `${name}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
};

/* 老站的原始抓取结果在 storage/(.gitignore 里),CI 上没有就跳过 ——
   能核对的时候一定核对,核对不了也不能让整套测试挂掉。 */
const rawProps = readRaw('properties');
const rawPosts = readRaw('posts');
const rawAgents = readRaw('agents');
const rawMedia = readRaw('media');
const pageData = readRaw('property-pages');
const available = rawProps && rawPosts && rawAgents && rawMedia && pageData;

const decode = s => String(s || '')
  .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const flat = s => decode(s).replace(/\s+/g, ' ').trim();
const relOf = url => {
  try { return decodeURIComponent(new URL(url).pathname).replace(/^\/wp-content\/uploads\//, '').replace(/^\/+/, ''); }
  catch { return ''; }
};
/* 本地小图 media/lg-123.jpg 和 R2 上的 .../2026/11/x.jpg 统一成一个可比较的键 */
const keyOf = img => img.startsWith('http') ? relOf(img) : img.replace(/^media\//, '');

test('老站内容一一对应:每套房的封面、相册、经纪人都确实属于它自己', { skip: available ? false : '需要 storage/legacy-wp 下的老站原始数据' }, () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeSchema(db); initializeBaseline(db);

    const mediaUrl = new Map(rawMedia.map(m => [m.id, m.source_url]));
    const srcProp = new Map(rawProps.map(r => [r.id, r]));
    const srcPost = new Map(rawPosts.map(r => [r.id, r]));
    const srcAgent = new Map(rawAgents.map(r => [r.id, r]));

    const rows = db.prepare('SELECT legacy_id,title,images FROM properties WHERE legacy_id IS NOT NULL').all();
    assert.ok(rows.length > 200, '老站房源没进来');

    let covers = 0, shots = 0;
    for (const row of rows) {
      const src = srcProp.get(row.legacy_id);
      assert.ok(src, `房源 #${row.legacy_id} 在老站数据里不存在`);
      /* 标题得是这条老记录自己的。导入时只剥掉成交标记(【已售】/【Sold】),
         别的方括号前缀(例如【标价】【议价$2.99m以上】)是标题的一部分,要留着 ——
         所以这里用同一条规则剥,再要求两边互相包含。 */
      const want = flat(src.title.rendered)
        .replace(/^\s*[[【(（]\s*(?:已售|售出|已成交|SOLD)\s*[\]】)）]\s*/i, '')
        .replace(/^\s*[-–—、,，]\s*/, '');
      assert.ok(want.startsWith(row.title.slice(0, 16)) || row.title.startsWith(want.slice(0, 16)),
        `房源 #${row.legacy_id} 标题串了:库里「${row.title.slice(0, 24)}」vs 老站「${want.slice(0, 24)}」`);

      const images = JSON.parse(row.images);
      if (!images.length) continue;

      /* 封面:老站给这套房配的那张,或这套房自己相册的第一张 */
      const ownFeatured = `media/lg-${src.featured_media}.jpg`;
      const ownGalleryCover = `media/lg-c${row.legacy_id}.jpg`;
      assert.ok([ownFeatured, ownGalleryCover, 'media/lg-mars-placeholder.jpg'].includes(images[0]),
        `房源 #${row.legacy_id} 的封面 ${images[0]} 不属于它自己`);
      covers++;

      /* 相册:每一张都必须出现在老站这套房自己的页面上 */
      const own = new Set(((pageData[row.legacy_id] || {}).gallery || []).map(relOf));
      for (const img of images.slice(1)) {
        assert.ok(own.has(keyOf(img)),
          `房源 #${row.legacy_id} 的相册里混进了 ${keyOf(img)},这张不在它自己的页面上`);
        shots++;
      }
      /* 同一张照片不能在一套房里出现两次 */
      assert.equal(new Set(images.map(keyOf)).size, images.length, `房源 #${row.legacy_id} 有重复照片`);
    }
    assert.ok(covers > 200, '封面没核对到');

    /* 挂在房源上的经纪人,老站正文里确实提到了这个人 */
    let linked = 0;
    for (const r of db.prepare(`SELECT p.legacy_id, a.name FROM properties p JOIN agents a ON a.id=p.agent_id
      WHERE p.legacy_id IS NOT NULL`).all()) {
      const body = decode(String((srcProp.get(r.legacy_id).content || {}).rendered || '').replace(/<[^>]+>/g, ' '));
      assert.ok(body.includes(r.name), `房源 #${r.legacy_id} 挂了 ${r.name},但老站正文里没这个人`);
      linked++;
    }
    assert.ok(linked > 50, '房源与经纪人的关联没核对到');

    /* 经纪人的照片是他本人的 */
    for (const a of db.prepare('SELECT legacy_id,name,photo FROM agents WHERE legacy_id IS NOT NULL').all()) {
      assert.equal(a.photo, `media/lg-${srcAgent.get(a.legacy_id).featured_media}.jpg`, `${a.name} 的照片不是他本人的`);
    }

    /* 资讯的标题与封面都是那一篇自己的 */
    for (const n of db.prepare('SELECT legacy_id,title,image FROM news WHERE legacy_id IS NOT NULL').all()) {
      const src = srcPost.get(n.legacy_id);
      assert.ok(src, `资讯 #${n.legacy_id} 在老站数据里不存在`);
      assert.equal(n.title, flat(src.title.rendered), `资讯 #${n.legacy_id} 标题串了`);
      if (n.image) assert.equal(n.image, `media/lg-${src.featured_media}.jpg`, `资讯 #${n.legacy_id} 封面不是它自己的`);
    }

    /* 两套房共用同一张照片,只有在老站本来就这么挂的时候才允许
       (同一个开发项目的几套房共用样板房照片是真实情况,不是串台) */
    const owner = new Map();
    for (const row of rows) {
      for (const img of JSON.parse(row.images)) {
        const key = keyOf(img);
        if (key.includes('placeholder')) continue;
        const first = owner.get(key);
        if (first === undefined) { owner.set(key, row.legacy_id); continue; }
        const a = srcProp.get(first), b = srcProp.get(row.legacy_id);
        const sameFeatured = a.featured_media && a.featured_media === b.featured_media;
        const bothPages = ((pageData[first] || {}).gallery || []).map(relOf)
          .includes(key) && ((pageData[row.legacy_id] || {}).gallery || []).map(relOf).includes(key);
        const alsoFeatured = key === relOf(mediaUrl.get(a.featured_media) || '') || key === relOf(mediaUrl.get(b.featured_media) || '');
        assert.ok(sameFeatured || bothPages || alsoFeatured,
          `照片 ${key} 同时挂在 #${first} 和 #${row.legacy_id},但老站没这么挂`);
      }
    }
  } finally { db.close(); }
});
