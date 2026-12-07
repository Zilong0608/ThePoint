'use strict';
/* 把老站所有房源的整套相册原图下载到本地(不压缩、不改尺寸)。
 *
 *   node scripts/legacy-gallery.js                  # 下到默认目录
 *   TP_GALLERY_DIR=D:/thepoint-legacy-media node scripts/legacy-gallery.js
 *   node scripts/legacy-gallery.js --dry            # 只统计不下载
 *
 * 为什么默认不往项目里放:237 套房共 4015 张原图,约 6GB。
 * 项目在 OneDrive 下面,放进去会被同步到云端;而且 6GB 也不该进 Git 仓库
 * (GitHub 建议单仓库 1GB 以内,Render 每次部署都要 clone 一遍)。
 * 这批图的去处是对象存储(R2),这里只负责先把原件抓到自己硬盘上 ——
 * 对方的服务器哪天关掉,这就是唯一的高清副本。
 *
 * 需要先跑 scripts/legacy-pages.js 拿到 property-pages.json。
 *
 * 输出:
 *   <目录>/wp-content 原样的 年/月/文件名 结构
 *   <目录>/manifest.json   房源 legacy_id → 这套房的照片清单(保持页面上的顺序)
 *   <目录>/failed.log      下载失败的地址
 * 已下载的跳过,中断了直接重跑。
 */

const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'storage', 'legacy-wp');
const OUT = path.resolve(process.env.TP_GALLERY_DIR || path.join(SRC, 'gallery'));
const CONCURRENCY = Number(process.env.TP_GALLERY_CONCURRENCY || 6);
const DRY = process.argv.includes('--dry');

/* https://thepoint.co.nz/wp-content/uploads/2026/11/Kitchen.png → 2026/11/Kitchen.png */
function relPath(url) {
  let p;
  try { p = decodeURIComponent(new URL(url).pathname); } catch { return null; }
  p = p.replace(/^\/wp-content\/uploads\//, '').replace(/^\/+/, '');
  if (!p || p.endsWith('/')) return null;
  /* Windows 文件名里不能有这些字符 */
  return p.split('/').map(s => s.replace(/[<>:"\\|?*\u0000-\u001f]/g, '_')).join('/');
}

const pagesFile = path.join(SRC, 'property-pages.json');
if (!fs.existsSync(pagesFile)) {
  console.error('缺 storage/legacy-wp/property-pages.json —— 先跑 node scripts/legacy-pages.js');
  process.exit(1);
}
const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));

/* 清单:每套房的照片按页面上的顺序排好,后面传 R2 和写库都按这个来 */
const manifest = {};
const urls = new Map();                     /* 相对路径 → 原始 URL(去重) */
for (const [legacyId, page] of Object.entries(pages)) {
  const list = [];
  for (const url of page.gallery || []) {
    const rel = relPath(url);
    if (!rel) continue;
    urls.set(rel, url);
    list.push(rel);
  }
  manifest[legacyId] = { slug: page.slug, photos: list };
}

const total = urls.size;
const shots = Object.values(manifest).reduce((n, m) => n + m.photos.length, 0);
console.log(`房源 ${Object.keys(manifest).length} 套,相册位 ${shots} 个,去重后 ${total} 个文件`);
console.log(`目标目录:${OUT}\n`);
if (DRY) process.exit(0);

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1), 'utf8');

let got = 0, skipped = 0, failed = 0, bytes = 0;
const started = Date.now();

async function grab(rel, url) {
  const dest = path.join(OUT, rel);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { skipped++; return; }
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'legacy-content-export/1.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      got++; bytes += buf.length;
      return;
    } catch (e) {
      if (i < 3) { await new Promise(r => setTimeout(r, 1500 * i)); continue; }
      failed++;
      fs.appendFileSync(path.join(OUT, 'failed.log'), `${url}\t${e.message}\n`);
    }
  }
}

(async () => {
  const queue = [...urls.entries()];
  const worker = async () => { while (queue.length) { const [rel, url] = queue.shift(); await grab(rel, url); } };
  const tick = setInterval(() => {
    const mb = bytes / 1048576, mins = (Date.now() - started) / 60000;
    const left = total - got - skipped - failed;
    const eta = got > 0 ? ` 约剩 ${Math.ceil(left / (got / Math.max(mins, 0.1)))} 分钟` : '';
    process.stdout.write(`\r  下载 ${got} / 跳过 ${skipped} / 失败 ${failed} / 共 ${total}   ${mb.toFixed(0)} MB${eta}      `);
  }, 1000);

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  clearInterval(tick);

  console.log(`\r  下载 ${got} / 跳过 ${skipped} / 失败 ${failed} / 共 ${total}   ${(bytes / 1048576).toFixed(0)} MB                 \n`);
  let onDisk = 0;
  for (const rel of urls.keys()) {
    const f = path.join(OUT, rel);
    if (fs.existsSync(f)) onDisk += fs.statSync(f).size;
  }
  console.log(`本地共 ${(onDisk / 1073741824).toFixed(2)} GB,${OUT}`);
  if (failed) console.log(`失败清单:${path.join(OUT, 'failed.log')}`);
})().catch(e => { console.error('\n下载中断:', e.message); process.exit(1); });
