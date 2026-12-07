'use strict';
/* 抓老站房源页面本身(不是 REST 接口),取 ACF 字段和相册。
 *
 *   node scripts/legacy-pages.js
 *
 * 为什么还要这一步:公开的 /wp-json 接口不返回 ACF 自定义字段(acf 永远是 []),
 * 一度以为价格、卧室数、相册只能等老库的 .sql。
 * 但页面模板把这些字段**渲染出来了** —— HTML 里就能读到,结构还很规整:
 *
 *   <div class="price_area …">议价</div>
 *   <div class="notice_area">
 *     <span class="bedroom">5</span>
 *     <span class="bathrooms">4</span>
 *     <span class="car-parks">2</span>
 *     <span class="land-area">566㎡</span>
 *   </div>
 *   <div class="swiper-slide bg-img" style="background-image:url('…')">  ← 相册,一套房几十张
 *
 * 所以卧室 / 浴室 / 车位 / 土地面积不用再从标题里猜,相册也能整套拿下来。
 * 价格那一栏大多是空的 —— 那是老站自己就没填,不是我们读不到。
 *
 * 输出:storage/legacy-wp/property-pages.json(storage/ 在 .gitignore 里)
 * 已抓过的跳过,中断了直接重跑。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'storage', 'legacy-wp');
const OUT = path.join(ROOT, 'property-pages.json');
const CONCURRENCY = 4;
const DELAY = 250;                       /* 别把人家服务器打疼 */

const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
  .replace(/\s+/g, ' ').trim();

/* notice_area 里的规格字段,class 名就是字段名 */
const SPEC_CLASSES = ['bedroom', 'bedrooms', 'bathrooms', 'bathroom', 'car-parks', 'carparks',
  'land-area', 'floor-area', 'floorarea'];

function parse(html) {
  const out = { price: '', specs: {}, gallery: [], extra: {} };

  const price = html.match(/<div[^>]*class="[^"]*price_area[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  out.price = price ? strip(price[1]) : '';

  const notice = html.match(/<div[^>]*class="[^"]*notice_area[^"]*"[^>]*>([\s\S]*?)<div class="content/i);
  const block = notice ? notice[1] : '';
  for (const m of block.matchAll(/<span[^>]*class="([a-z-]+)"[^>]*>([\s\S]*?)<\/span>/gi)) {
    const key = m[1].toLowerCase(), value = strip(m[2]);
    if (!value) continue;
    if (SPEC_CLASSES.includes(key)) out.specs[key] = value;
    else out.extra[key] = value;          /* 模板以后加了字段,这里也能看见 */
  }

  const seen = new Set();
  for (const m of html.matchAll(/swiper-slide[^"]*bg-img"\s*style="background-image:url\('([^']+)'\)/gi)) {
    if (!seen.has(m[1])) { seen.add(m[1]); out.gallery.push(m[1]); }
  }
  return out;
}

async function fetchPage(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'legacy-content-export/1.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (i === tries) throw e;
      await sleep(1200 * i);
    }
  }
}

(async () => {
  const props = JSON.parse(fs.readFileSync(path.join(ROOT, 'properties.json'), 'utf8'));
  const saved = fs.existsSync(OUT) && process.env.FORCE !== '1'
    ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};

  const jobs = props.filter(p => p.link && !saved[p.id]);
  console.log(`房源页面 ${props.length} 个,已抓 ${props.length - jobs.length},这次要抓 ${jobs.length}\n`);

  let done = 0, failed = 0;
  const queue = jobs.slice();
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      try {
        saved[p.id] = { slug: p.slug, ...parse(await fetchPage(p.link)) };
        done++;
      } catch (e) {
        failed++;
        console.log(`\n  失败 ${p.slug}: ${e.message}`);
      }
      process.stdout.write(`\r  已抓 ${done} / 失败 ${failed} / 剩 ${queue.length}   `);
      /* 每抓 20 个存一次盘:中途断了不用从头来 */
      if (done % 20 === 0) fs.writeFileSync(OUT, JSON.stringify(saved, null, 1), 'utf8');
      await sleep(DELAY);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  fs.writeFileSync(OUT, JSON.stringify(saved, null, 1), 'utf8');

  const rows = Object.values(saved);
  const has = k => rows.filter(r => r.specs[k]).length;
  const prices = rows.map(r => r.price).filter(Boolean);
  const tally = {};
  prices.forEach(v => { tally[v] = (tally[v] || 0) + 1; });

  console.log(`\n\n抓到 ${rows.length} 个页面(失败 ${failed})`);
  console.log(`  卧室     ${has('bedroom') + has('bedrooms')}`);
  console.log(`  浴室     ${has('bathrooms') + has('bathroom')}`);
  console.log(`  车位     ${has('car-parks') + has('carparks')}`);
  console.log(`  土地面积 ${has('land-area')}`);
  console.log(`  建筑面积 ${has('floor-area') + has('floorarea')}`);
  console.log(`  相册     ${rows.filter(r => r.gallery.length).length} 套有,共 ${rows.reduce((s, r) => s + r.gallery.length, 0)} 张`);
  console.log(`\n价格栏有内容的 ${prices.length} / ${rows.length}:`);
  Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 15)
    .forEach(([v, n]) => console.log(`  ${String(n).padStart(4)}  ${v.slice(0, 60)}`));
  const other = new Set(rows.flatMap(r => Object.keys(r.extra)));
  if (other.size) console.log(`\n模板里还有这些字段(暂未使用):${[...other].join(', ')}`);
})().catch(e => { console.error('\n抓取中断:', e); process.exit(1); });
