'use strict';
/* 把本地的老站相册原图传到 Cloudflare R2,并生成房源 → 图片地址的对照表。
 *
 *   node scripts/r2-upload.js                  # 传
 *   node scripts/r2-upload.js --check          # 只验证密钥能不能用,不传
 *   node scripts/r2-upload.js --manifest-only  # 不传,只按已传清单重新生成对照表
 *
 * 需要 .env 里这几项(.env 在 .gitignore 里,不会进仓库):
 *   R2_ACCOUNT_ID=        R2_ACCESS_KEY_ID=      R2_SECRET_ACCESS_KEY=
 *   R2_BUCKET=            R2_PUBLIC_URL=https://pub-xxxxxxxx.r2.dev
 *
 * 为什么不用 @aws-sdk/client-s3:这是个一次性的本地脚本,为它给线上服务拖进来
 * 一整套 AWS SDK 不划算。R2 兼容 S3 的 SigV4,自己签 PUT 请求几十行就够。
 *
 * 图从哪来:scripts/legacy-gallery.js 下到本地的那一份(默认 D:/thepoint-legacy-media)。
 * 传完写出 data/legacy/galleries.json —— 房源 legacy_id → 图片公开地址(保持页面上的顺序),
 * 由 src/database/legacy-import.js 写进房源的 images 字段。
 *
 * 已传过的跳过(本地记在 .uploaded.json),中断了直接重跑。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROJECT = path.join(__dirname, '..');
const envFile = path.join(PROJECT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const SRC = path.resolve(process.env.TP_GALLERY_DIR || 'D:/thepoint-legacy-media');
const OUT = path.join(PROJECT, 'data', 'legacy', 'galleries.json');
const LEDGER = path.join(SRC, '.uploaded.json');
const CONCURRENCY = Number(process.env.R2_CONCURRENCY || 8);

const ENV = {
  account: 'R2_ACCOUNT_ID', key: 'R2_ACCESS_KEY_ID', secret: 'R2_SECRET_ACCESS_KEY',
  bucket: 'R2_BUCKET', publicUrl: 'R2_PUBLIC_URL'
};
const CFG = Object.fromEntries(Object.entries(ENV)
  .map(([k, name]) => [k, (process.env[name] || '').trim().replace(/\/+$/, '')]));
const missing = Object.entries(CFG).filter(([, v]) => !v).map(([k]) => ENV[k]);

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, v) => crypto.createHmac('sha256', k).update(v).digest();

/* AWS SigV4,R2 用 region "auto" */
function sign({ method, host, key, payloadHash, contentType }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const canonicalUri = '/' + key.split('/').map(encodeURIComponent).join('/');
  const headers = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(contentType ? { 'content-type': contentType } : {})
  };
  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonicalHeaders = Object.keys(headers).sort().map(h => `${h}:${headers[h]}\n`).join('');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${date}/auto/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(Buffer.from(canonicalRequest))].join('\n');
  let k = Buffer.from('AWS4' + CFG.secret);
  for (const part of [date, 'auto', 's3', 'aws4_request']) k = hmac(k, part);
  const signature = crypto.createHmac('sha256', k).update(toSign).digest('hex');
  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${CFG.key}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  };
}

async function put(key, body, contentType) {
  const host = `${CFG.account}.r2.cloudflarestorage.com`;
  const objectKey = `${CFG.bucket}/${key}`;
  const headers = sign({ method: 'PUT', host, key: objectKey, payloadHash: sha256(body), contentType });
  const res = await fetch(`https://${host}/${objectKey.split('/').map(encodeURIComponent).join('/')}`,
    { method: 'PUT', headers, body });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

(async () => {
  if (missing.length) {
    console.error(`缺这几项配置,请写进 ${envFile}:`);
    missing.forEach(name => console.error('  ' + name + '='));
    process.exit(1);
  }
  const manifestFile = path.join(SRC, 'manifest.json');
  if (!fs.existsSync(manifestFile)) {
    console.error(`找不到 ${manifestFile} —— 先跑 node scripts/legacy-gallery.js`);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));

  if (process.argv.includes('--check')) {
    const probe = Buffer.from('ok');
    await put('_healthcheck.txt', probe, 'text/plain');
    console.log('密钥可用,已写入测试对象 _healthcheck.txt');
    console.log(`公开地址应为:${CFG.publicUrl}/_healthcheck.txt`);
    const res = await fetch(`${CFG.publicUrl}/_healthcheck.txt`);
    console.log(res.ok ? '公开访问正常 ✓' : `公开访问失败 ✗ HTTP ${res.status} —— bucket 的 Public Development URL 可能还没打开`);
    return;
  }

  const uploaded = new Set(fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : []);

  /* 要传哪些:清单里引用到、而且本地确实下载成功的 */
  const wanted = [];
  const seen = new Set();
  for (const entry of Object.values(manifest)) {
    for (const rel of entry.photos) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (fs.existsSync(path.join(SRC, rel))) wanted.push(rel);
    }
  }
  console.log(`本地可传 ${wanted.length} 个文件,其中 ${wanted.filter(r => uploaded.has(r)).length} 个已传过`);

  if (!process.argv.includes('--manifest-only')) {
    const queue = wanted.filter(r => !uploaded.has(r));
    let done = 0, failed = 0, bytes = 0;
    const started = Date.now();
    const worker = async () => {
      while (queue.length) {
        const rel = queue.shift();
        const file = path.join(SRC, rel);
        const ext = (rel.match(/\.(\w+)$/) || [, ''])[1].toLowerCase();
        const body = fs.readFileSync(file);
        let ok = false;
        for (let i = 1; i <= 3 && !ok; i++) {
          try { await put(rel, body, MIME[ext] || 'application/octet-stream'); ok = true; }
          catch (e) {
            if (i === 3) { failed++; console.log(`\n  失败 ${rel}: ${e.message}`); }
            else await new Promise(r => setTimeout(r, 1500 * i));
          }
        }
        if (ok) { uploaded.add(rel); done++; bytes += body.length; }
        if (done % 25 === 0) fs.writeFileSync(LEDGER, JSON.stringify([...uploaded]), 'utf8');
        const mins = (Date.now() - started) / 60000;
        const eta = done ? ` 约剩 ${Math.ceil(queue.length / (done / Math.max(mins, 0.1)))} 分钟` : '';
        process.stdout.write(`\r  已传 ${done} / 失败 ${failed} / 剩 ${queue.length}   ${(bytes / 1048576).toFixed(0)} MB${eta}     `);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    fs.writeFileSync(LEDGER, JSON.stringify([...uploaded]), 'utf8');
    console.log(`\n传完:成功 ${done},失败 ${failed}`);
  }

  /* 对照表:只收已经确实传上去的图,顺序跟老站页面一致 */
  const galleries = {};
  for (const [legacyId, entry] of Object.entries(manifest)) {
    const urls = entry.photos.filter(r => uploaded.has(r))
      .map(r => `${CFG.publicUrl}/${r.split('/').map(encodeURIComponent).join('/')}`);
    if (urls.length) galleries[legacyId] = urls;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(galleries, null, 1), 'utf8');
  const shots = Object.values(galleries).reduce((n, g) => n + g.length, 0);
  console.log(`\n对照表已写出:data/legacy/galleries.json`);
  console.log(`  ${Object.keys(galleries).length} 套房源,共 ${shots} 张图`);
})().catch(e => { console.error('\n中断:', e.message); process.exit(1); });
