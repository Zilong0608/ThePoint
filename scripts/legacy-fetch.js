'use strict';
/* 从老 WordPress 站(thepoint.co.nz)的公开 REST 接口抓取全部内容,存成 JSON。
 *
 *   node scripts/legacy-fetch.js
 *
 * 为什么走公开接口:老站的服务器和数据库在别人的 DigitalOcean 账号里,我们拿不到。
 * 公开接口能拿到标题、正文、配图、分类、日期 —— 内容层基本齐了。
 * 拿不到的是 ACF 自定义字段(价格 / 卧室数 / 土地面积),那些只能等 .sql。
 *
 * 刻意不抓 ms_subscription:那张表里是订阅者的真实邮箱,属于个人信息,
 * 搬站用不上,不该落到我们的硬盘上。
 *
 * 输出:storage/legacy-wp/*.json(storage/ 在 .gitignore 里,不会进仓库)
 */

const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.LEGACY_BASE || 'https://thepoint.co.nz';
const OUT = path.join(__dirname, '..', 'storage', 'legacy-wp');

/* 要抓的内容类型。键是存盘文件名,值是接口路径。 */
const TYPES = {
  properties: 'wp/v2/ms_property',
  agents: 'wp/v2/ms_agent',
  agencies: 'wp/v2/ms_agency',
  schools: 'wp/v2/ms_school',
  videos: 'wp/v2/ms_video',
  advertisements: 'wp/v2/ms_advertisement',
  posts: 'wp/v2/posts',
  pages: 'wp/v2/pages'
};
/* 分类法(房源所在区域等),用来把 ID 翻译成名字 */
const TAXONOMIES = { property_areas: 'wp/v2/ms_propertyarea', service_types: 'wp/v2/ms_servicetype', categories: 'wp/v2/categories', tags: 'wp/v2/tags' };

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'legacy-content-export/1.0' } });
      if (res.status === 400 && i === 1) return { rows: [], total: 0, pages: 0 }; // 翻过头了
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return {
        rows: await res.json(),
        total: Number(res.headers.get('x-wp-total') || 0),
        pages: Number(res.headers.get('x-wp-totalpages') || 0)
      };
    } catch (e) {
      if (i === tries) throw new Error(`${url} 抓取失败:${e.message}`);
      await sleep(1500 * i);
    }
  }
}

/* 逐页抓完一个接口。WordPress 的 per_page 上限是 100。 */
async function fetchAll(route, label) {
  const all = [];
  let page = 1, pages = 1, total = null;
  while (page <= pages) {
    const { rows, total: t, pages: p } = await get(`${BASE}/wp-json/${route}?per_page=100&page=${page}`);
    if (total === null) { total = t; pages = p || 1; }
    if (!Array.isArray(rows) || !rows.length) break;
    all.push(...rows);
    process.stdout.write(`\r  ${label}: ${all.length}/${total || '?'}   `);
    page++;
    await sleep(400); // 别把人家服务器打疼
  }
  process.stdout.write(`\r  ${label}: ${all.length} 条${total && all.length !== total ? `(接口说有 ${total} 条,差 ${total - all.length} 条)` : ''}        \n`);
  return all;
}

/* 正文 HTML 里内嵌的图片地址 */
const imgsIn = html => [...String(html || '').matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map(m => m[1]);

/* 按 ID 批量取媒体记录,换 source_url。一次最多 100 个。 */
async function fetchMedia(ids) {
  const out = [];
  const list = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < list.length; i += 100) {
    const batch = list.slice(i, i + 100);
    const { rows } = await get(`${BASE}/wp-json/wp/v2/media?include=${batch.join(',')}&per_page=100`);
    if (Array.isArray(rows)) out.push(...rows);
    process.stdout.write(`\r  media: ${out.length}/${list.length}   `);
    await sleep(400);
  }
  process.stdout.write(`\r  media: ${out.length} 条                    \n`);
  return out;
}

const save = (name, rows) => fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(rows, null, 1), 'utf8');
const load = name => {
  const f = path.join(OUT, `${name}.json`);
  if (process.env.FORCE === '1' || !fs.existsSync(f)) return null;
  try { const r = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(r) && r.length ? r : null; } catch { return null; }
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`从 ${BASE} 抓取老站内容 → ${OUT}\n`);

  const data = {}, failed = [];
  /* 抓一类存一类:中间哪个接口挂了,前面的成果不会跟着丢。
     已经存过的直接跳过,所以重跑一次很便宜(FORCE=1 可强制重抓)。 */
  for (const [name, route] of Object.entries({ ...TYPES, ...TAXONOMIES })) {
    const cached = load(name);
    if (cached) { data[name] = cached; console.log(`  ${name}: ${cached.length} 条(已存在,跳过)`); continue; }
    try { data[name] = await fetchAll(route, name); save(name, data[name]); }
    catch (e) { data[name] = []; failed.push(`${name}: ${e.message}`); console.log(`  ${name}: 失败 —— ${e.message}`); }
  }

  /* 配图:封面图走 featured_media,正文里的图直接从 HTML 里抠 */
  const featured = [];
  const inline = new Set();
  for (const name of Object.keys(TYPES)) {
    for (const r of data[name]) {
      if (r.featured_media) featured.push(r.featured_media);
      imgsIn(r.content && r.content.rendered).forEach(u => inline.add(u));
    }
  }
  data.inline_images = [...inline];
  save('inline_images', data.inline_images);
  if (!load('media')) {
    try { data.media = await fetchMedia(featured); save('media', data.media); }
    catch (e) { data.media = []; failed.push(`media: ${e.message}`); console.log(`  media: 失败 —— ${e.message}`); }
  } else { data.media = load('media'); console.log(`  media: ${data.media.length} 条(已存在,跳过)`); }

  fs.writeFileSync(path.join(OUT, '_meta.json'), JSON.stringify({
    source: BASE, fetched_at: new Date().toISOString(),
    counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
    failed,
    note: 'ACF 自定义字段(价格/卧室/面积)公开接口不返回,需要老库的 .sql 才能补齐'
  }, null, 1), 'utf8');

  console.log('\n完成。各项条数:');
  for (const [k, v] of Object.entries(data)) console.log(`  ${k.padEnd(16)} ${v.length}`);
  if (failed.length) { console.log('\n没抓到的:'); failed.forEach(f => console.log('  ' + f)); }
})().catch(e => { console.error('\n抓取中断:', e.message); process.exit(1); });
