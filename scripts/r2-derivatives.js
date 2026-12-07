'use strict';
/* 为老站相册生成两种缩放版本并传到 R2。原图保持不动,仍是档案副本。
 *
 *   node scripts/r2-derivatives.js
 *   node scripts/r2-derivatives.js --dry      # 只生成到本地,不上传
 *
 * 为什么要这一步:房源详情页的缩略图条一次要显示几十张。
 * 直接拿原图当缩略图,一套 43 张的房子会让浏览器下载约 50MB 才画出
 * 一排 110×76 的小方块 —— 页面就是这么卡住的。
 *
 *   thumb/<原路径>   480px  q72   约 35KB   缩略图条
 *   web/<原路径>     1600px q82   约 250KB  主图与大图浏览
 *   <原路径>         原图不动                 档案副本,不删不改
 *
 * 大图浏览用 web/ 而不是原图:老站有 7.8MB 的 PNG,点一下等好几秒不值当。
 * 1600px/q82 在屏幕上看不出差别,原图想要随时还在。
 *
 * 需要 .env 里的 R2_* 配置,和 scripts/legacy-gallery.js 下到本地的原图。
 * 已传过的跳过(记在本地 .derived.json),中断了直接重跑。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const PROJECT = path.join(__dirname, '..');
const envFile = path.join(PROJECT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const SRC = path.resolve(process.env.TP_GALLERY_DIR || 'D:/thepoint-legacy-media');
const WORK = path.join(SRC, '_derived');
const LEDGER = path.join(SRC, '.derived.json');
const DRY = process.argv.includes('--dry');
const CONCURRENCY = Number(process.env.R2_CONCURRENCY || 8);

const ENV = { account: 'R2_ACCOUNT_ID', key: 'R2_ACCESS_KEY_ID', secret: 'R2_SECRET_ACCESS_KEY', bucket: 'R2_BUCKET' };
const CFG = Object.fromEntries(Object.entries(ENV).map(([k, n]) => [k, (process.env[n] || '').trim()]));

/* ---- R2 (S3 SigV4) ---- */
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, v) => crypto.createHmac('sha256', k).update(v).digest();
function sign({ host, key, payloadHash, contentType }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const headers = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate, 'content-type': contentType };
  const signed = Object.keys(headers).sort().join(';');
  const canonical = ['PUT', '/' + key.split('/').map(encodeURIComponent).join('/'), '',
    Object.keys(headers).sort().map(h => `${h}:${headers[h]}\n`).join(''), signed, payloadHash].join('\n');
  const scope = `${date}/auto/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(Buffer.from(canonical))].join('\n');
  let k = Buffer.from('AWS4' + CFG.secret);
  for (const part of [date, 'auto', 's3', 'aws4_request']) k = hmac(k, part);
  return { ...headers, Authorization: `AWS4-HMAC-SHA256 Credential=${CFG.key}/${scope}, SignedHeaders=${signed}, Signature=${crypto.createHmac('sha256', k).update(toSign).digest('hex')}` };
}
async function put(key, body) {
  const host = `${CFG.account}.r2.cloudflarestorage.com`;
  const full = `${CFG.bucket}/${key}`;
  const res = await fetch(`https://${host}/${full.split('/').map(encodeURIComponent).join('/')}`,
    { method: 'PUT', headers: sign({ host, key: full, payloadHash: sha256(body), contentType: 'image/jpeg' }), body });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
}

/* ---- 生成:交给 Pillow,一次处理一批,省进程启动开销 ---- */
const PY = `
import sys, os, json
from PIL import Image
jobs = json.load(open(sys.argv[1], encoding='utf-8'))
done = []
for src, thumb, web in jobs:
    try:
        im = Image.open(src)
    except Exception as e:
        print('SKIP\\t%s\\t%s' % (src, e)); continue
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        flat = Image.new('RGB', im.size, (255, 255, 255)); flat.paste(im, mask=im.split()[-1]); im = flat
    elif im.mode != 'RGB':
        im = im.convert('RGB')
    for out, width, q in ((thumb, 480, 72), (web, 1600, 82)):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        pic = im if im.width <= width else im.resize((width, max(1, round(im.height * width / im.width))), Image.LANCZOS)
        pic.save(out, 'JPEG', quality=q, optimize=True, progressive=True)
    im.close()
    done.append(src)
print('DONE\\t%d' % len(done))
`;

/* 原路径 2026/11/x.png → thumb/2026/11/x.jpg(统一 .jpg,缩放版一律 JPEG) */
const derivedKey = (prefix, rel) => `${prefix}/${rel.replace(/\.[^./]+$/, '')}.jpg`;

(async () => {
  const missing = Object.entries(CFG).filter(([, v]) => !v).map(([k]) => ENV[k]);
  if (!DRY && missing.length) { console.error(`缺配置:${missing.join(' / ')}`); process.exit(1); }

  const manifestFile = path.join(SRC, 'manifest.json');
  if (!fs.existsSync(manifestFile)) { console.error(`找不到 ${manifestFile}`); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));

  const rels = [...new Set(Object.values(manifest).flatMap(e => e.photos))]
    .filter(rel => fs.existsSync(path.join(SRC, rel)));
  const ledger = new Set(fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : []);
  const todo = rels.filter(rel => !ledger.has(rel));
  console.log(`相册 ${rels.length} 张,已处理 ${rels.length - todo.length},这次要做 ${todo.length}\n`);
  if (!todo.length) { console.log('没有要做的。'); return; }

  /* 1) 生成 */
  const jobsFile = path.join(WORK, 'jobs.json');
  fs.mkdirSync(WORK, { recursive: true });
  fs.writeFileSync(jobsFile, JSON.stringify(todo.map(rel => [
    path.join(SRC, rel),
    path.join(WORK, 'thumb', rel.replace(/\.[^./]+$/, '') + '.jpg'),
    path.join(WORK, 'web', rel.replace(/\.[^./]+$/, '') + '.jpg')
  ])), 'utf8');

  console.log('生成缩放版(Pillow)…');
  let ran = false;
  for (const exe of ['python', 'python3', 'py']) {
    const r = spawnSync(exe, ['-I', '-c', PY, jobsFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.error || r.status !== 0) continue;
    (r.stdout || '').split('\n').filter(l => l.startsWith('SKIP')).forEach(l => console.log('  ' + l));
    ran = true; break;
  }
  if (!ran) throw new Error('需要 Python + Pillow(pip install pillow)');

  const size = dir => { let n = 0; for (const rel of todo) { const f = path.join(WORK, dir, rel.replace(/\.[^./]+$/, '') + '.jpg'); if (fs.existsSync(f)) n += fs.statSync(f).size; } return n; };
  console.log(`  thumb 共 ${(size('thumb') / 1048576).toFixed(0)} MB,web 共 ${(size('web') / 1048576).toFixed(0)} MB`);
  if (DRY) { console.log(`\n只生成了本地文件:${WORK}`); return; }

  /* 2) 上传 */
  const queue = todo.slice();
  let done = 0, failed = 0, bytes = 0;
  const started = Date.now();
  const worker = async () => {
    while (queue.length) {
      const rel = queue.shift();
      let ok = true;
      for (const prefix of ['thumb', 'web']) {
        const file = path.join(WORK, prefix, rel.replace(/\.[^./]+$/, '') + '.jpg');
        if (!fs.existsSync(file)) { ok = false; continue; }
        const body = fs.readFileSync(file);
        let sent = false;
        for (let i = 1; i <= 3 && !sent; i++) {
          try { await put(derivedKey(prefix, rel), body); sent = true; bytes += body.length; }
          catch (e) { if (i === 3) { ok = false; console.log(`\n  失败 ${prefix}/${rel}: ${e.message}`); } else await new Promise(r => setTimeout(r, 1200 * i)); }
        }
      }
      if (ok) { ledger.add(rel); done++; } else failed++;
      if (done % 25 === 0) fs.writeFileSync(LEDGER, JSON.stringify([...ledger]), 'utf8');
      const mins = (Date.now() - started) / 60000;
      process.stdout.write(`\r  已传 ${done} / 失败 ${failed} / 剩 ${queue.length}   ${(bytes / 1048576).toFixed(0)} MB` +
        (done ? ` 约剩 ${Math.ceil(queue.length / (done / Math.max(mins, 0.1)))} 分钟` : '') + '     ');
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  fs.writeFileSync(LEDGER, JSON.stringify([...ledger]), 'utf8');
  console.log(`\n\n完成:${done} 张(每张两个尺寸),失败 ${failed},共上传 ${(bytes / 1048576).toFixed(0)} MB`);
})().catch(e => { console.error('\n中断:', e.message); process.exit(1); });
