'use strict';
/* 把老站的配图镜像到本地。
 *
 *   node scripts/legacy-images.js            # 核心内容的封面图(房源/经纪人/中介/视频)
 *   node scripts/legacy-images.js posts      # 再加上 6500 条资讯的封面图(约 2GB)
 *   node scripts/legacy-images.js inline     # 再加上正文内嵌图(约 4GB)
 *
 * 为什么非做不可:现在所有图片地址都指向 thepoint.co.nz —— 那台服务器在别人账号里。
 * 哪天它停机 / 欠费 / 被删,我们这边所有图就同时变成裂图。
 * 图必须先落到自己硬盘上,搬站才算真的搬成了。
 *
 * 输出:storage/legacy-wp/media-files/<原路径>,保持 wp-content/uploads 的年月目录结构。
 * 已下载的跳过,所以中断了直接重跑。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'storage', 'legacy-wp');
const OUT = path.join(ROOT, 'media-files');
const CONCURRENCY = 5;

const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const want = new Set(process.argv.slice(2));

/* 要下载哪些图 */
function collect() {
  const media = read('media.json');
  const byId = new Map(media.map(m => [m.id, m.source_url]));
  const urls = new Set();

  const core = ['properties.json', 'agents.json', 'agencies.json', 'schools.json', 'videos.json', 'advertisements.json'];
  const files = want.has('posts') || want.has('inline') ? [...core, 'posts.json'] : core;
  for (const f of files) {
    for (const r of read(f)) {
      const u = byId.get(r.featured_media);
      if (u) urls.add(u);
    }
  }
  if (want.has('inline')) for (const u of read('inline_images.json')) urls.add(u);
  return [...urls].filter(u => /^https?:\/\//.test(u));
}

/* 把 https://thepoint.co.nz/wp-content/uploads/2020/08/x.jpg 存成 media-files/2020/08/x.jpg */
function localPath(url) {
  let p;
  try { p = decodeURIComponent(new URL(url).pathname); } catch { return null; }
  p = p.replace(/^\/wp-content\/uploads\//, '').replace(/^\/+/, '');
  if (!p || p.endsWith('/')) return null;
  /* Windows 下这些字符不能出现在文件名里 */
  p = p.split('/').map(seg => seg.replace(/[<>:"\\|?*\u0000-\u001f]/g, '_')).join('/');
  return path.join(OUT, p);
}

let done = 0, skipped = 0, failed = 0, bytes = 0, total = 0;

async function grab(url) {
  const dest = localPath(url);
  if (!dest) { failed++; return; }
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { skipped++; return; }
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'legacy-content-export/1.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      done++; bytes += buf.length;
      return;
    } catch (e) {
      if (i === 3) { failed++; fs.appendFileSync(path.join(ROOT, 'images-failed.log'), `${url}\t${e.message}\n`); return; }
      await new Promise(r => setTimeout(r, 1200 * i));
    }
  }
}

(async () => {
  const urls = collect();
  total = urls.length;
  console.log(`准备下载 ${total} 张图 → ${OUT}\n(已存在的会跳过;中断了直接重跑)\n`);

  let idx = 0;
  const worker = async () => { while (idx < urls.length) await grab(urls[idx++]); };
  const tick = setInterval(() => {
    process.stdout.write(`\r  新下载 ${done}  跳过 ${skipped}  失败 ${failed}  /  共 ${total}   已传 ${(bytes / 1048576).toFixed(0)} MB   `);
  }, 500);

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  clearInterval(tick);
  console.log(`\r  新下载 ${done}  跳过 ${skipped}  失败 ${failed}  /  共 ${total}   已传 ${(bytes / 1048576).toFixed(1)} MB        \n`);
  if (failed) console.log(`失败清单见 storage/legacy-wp/images-failed.log`);
})();
