const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {DatabaseSync}=require('node:sqlite');
const initializeSchema=require('../src/database/schema');
const initializeBaseline=require('../src/database/bootstrap');
const registerPropertyRoutes=require('../src/routes/properties');

const boot=db=>{initializeSchema(db);initializeBaseline(db);};

/* 把房源路由挂到一个最小的 express 上,不用起整个 server */
function mount(db){
  const app=express();
  const parseProp=row=>{
    let images=[];try{images=JSON.parse(row.images||'[]');}catch(_){}
    return {...row,images,cover:images[0]||''};
  };
  registerPropertyRoutes({app,db,requireAuth:(q,s,n)=>n(),requireUser:(q,s,n)=>n(),geocode:async()=>[],parseProp});
  return app;
}
async function listen(app){
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  return {base:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(r=>server.close(r))};
}
const get=async(base,route)=>{const res=await fetch(base+route);return {status:res.status,data:await res.json()};};

test('老站内容随部署写入:房源分成在售与成交往绩,经纪人按姓名合并',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    const n=s=>db.prepare(s).get().n;
    /* 房源:绝大多数是老站搬来的成交记录,不能跟在售混为一谈 */
    assert.ok(n("SELECT COUNT(*) n FROM properties WHERE legacy_id IS NOT NULL")>200);
    assert.ok(n("SELECT COUNT(*) n FROM properties WHERE status='已售'")>150);
    assert.ok(n("SELECT COUNT(*) n FROM properties WHERE status='在售'")>=50);
    /* 状态只能落在前台认得的那几个值上 */
    assert.deepEqual(db.prepare('SELECT DISTINCT status s FROM properties ORDER BY s').all().map(r=>r.s),['在售','已售']);
    /* 成交记录的标题不该还留着【已售】前缀 —— 状态已经由徽章显示了 */
    assert.equal(n("SELECT COUNT(*) n FROM properties WHERE title LIKE '【已售】%' OR title LIKE '【Sold】%'"),0);
    /* 上架时间要按老站的原始日期,否则「最新上架」全是部署那一天 */
    assert.ok(n("SELECT COUNT(*) n FROM properties WHERE legacy_id IS NOT NULL AND created_at < '2026-01-01'")>100);

    /* 封面走随代码发布的 public/media(列表页一屏几十张,要快),
       相册走对象存储。两者都不能再外链老站的服务器 —— 那台机器不在我们手里。 */
    const sets=db.prepare("SELECT images FROM properties WHERE legacy_id IS NOT NULL").all()
      .map(r=>JSON.parse(r.images)).filter(a=>a.length);
    assert.ok(sets.length>150);
    for(const images of sets){
      assert.match(images[0],/^media\/[\w.-]+$/,images[0]);
      for(const url of images.slice(1)){
        assert.match(url,/^https:\/\//,url);
        assert.doesNotMatch(url,/thepoint\.co\.nz/,`还在外链老站:${url}`);
      }
    }

    /* 经纪人:老站那批进来了,后台原有的那几位按姓名合并,不重复 */
    assert.ok(n('SELECT COUNT(*) n FROM agents')>=15);
    for(const name of ['Matty Ma','Judy Cao','Shawn Ma','Celia Wang','Nik Butler'])
      assert.equal(n(`SELECT COUNT(*) n FROM agents WHERE name='${name}'`),1,name);
    const matty=db.prepare("SELECT phone,email,photo FROM agents WHERE name='Matty Ma'").get();
    assert.match(matty.phone,/\d/);assert.match(matty.email,/@/);assert.match(matty.photo,/^media\//);
    /* 姑姑自己填过的内容不能被老站数据覆盖 */
    assert.equal(db.prepare("SELECT phone FROM agents WHERE name='Nik Butler'").get().phone,'022 460 5080');

    /* 资讯只搬最近的 20 条 */
    assert.equal(n('SELECT COUNT(*) n FROM news WHERE legacy_id IS NOT NULL'),20);
    assert.equal(n("SELECT COUNT(*) n FROM news WHERE content_format!='plain'"),0);

    /* 首页三格换成老站最近上架的在售房源,不再是搭页面时的占位内容 */
    const featured=db.prepare("SELECT legacy_id,status FROM properties WHERE featured=1").all();
    assert.equal(featured.length,3);
    for(const f of featured){assert.ok(f.legacy_id);assert.equal(f.status,'在售');}
  }finally{db.close();}
});

test('老站内容只导一次:后台删掉的不会被下次部署塞回来',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    const before=db.prepare('SELECT COUNT(*) n FROM properties').get().n;
    const victim=db.prepare('SELECT id FROM properties WHERE legacy_id IS NOT NULL LIMIT 1').get().id;
    db.prepare('DELETE FROM properties WHERE id=?').run(victim);
    db.prepare("UPDATE properties SET status='下架' WHERE legacy_id IS NOT NULL AND id!=?").run(victim);
    db.prepare('DELETE FROM news').run();
    initializeBaseline(db);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM properties').get().n,before-1,'删掉的房源复活了');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM news').get().n,0,'删掉的资讯复活了');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM properties WHERE legacy_id IS NOT NULL AND status!='下架'").get().n,0,'改过的状态被改回去了');
  }finally{db.close();}
});

test('房源接口按在售 / 成交往绩分栏,并给出两栏各自的数量',async()=>{
  const db=new DatabaseSync(':memory:');
  let server;
  try{
    boot(db);
    server=await listen(mount(db));
    const {base}=server;

    const all=await get(base,'/api/properties?limit=1');
    assert.equal(all.status,200);
    assert.ok(all.data.groups.available>0&&all.data.groups.sold>0);
    assert.equal(all.data.total,all.data.groups.available+all.data.groups.sold);

    const live=await get(base,'/api/properties?market=available&limit=48');
    assert.equal(live.data.total,all.data.groups.available);
    for(const p of live.data.items)assert.equal(p.status,'在售');

    const sold=await get(base,'/api/properties?market=sold&limit=48');
    assert.equal(sold.data.total,all.data.groups.sold);
    for(const p of sold.data.items)assert.equal(p.status,'已售');

    /* 标签上的数量要跟着其他筛选条件走,不能一直显示全站总数 */
    const albany=await get(base,'/api/properties?market=sold&suburb=Albany&limit=1');
    assert.ok(albany.data.groups.sold<all.data.groups.sold);
    assert.equal(albany.data.total,albany.data.groups.sold);
    assert.ok(albany.data.groups.available<=all.data.groups.available);

    /* 地图视图同样分栏 */
    const map=await get(base,'/api/properties?market=sold&view=map');
    assert.equal(map.status,200);assert.ok(map.data.groups);

    /* 乱传的分类直接拒掉,不要静默当成全部 */
    assert.equal((await get(base,'/api/properties?market=whatever')).status,400);
  }finally{if(server)await server.close();db.close();}
});

test('专家主页把在售与成交往绩分开给前端',async()=>{
  const db=new DatabaseSync(':memory:');
  let server;
  try{
    boot(db);
    const agent=db.prepare(`SELECT agent_id id FROM properties WHERE agent_id IS NOT NULL AND status='已售'
      GROUP BY agent_id ORDER BY COUNT(*) DESC LIMIT 1`).get();
    server=await listen(mount(db));
    const {data}=await get(server.base,'/api/agents/'+agent.id);
    assert.ok(data.sold.length>0,'没有成交往绩');
    for(const p of data.sold)assert.equal(p.status,'已售');
    for(const p of data.properties)assert.equal(p.status,'在售');
    /* 卖掉的房子不能混进在售列表,客户会以为还能买 */
    const live=new Set(data.properties.map(p=>p.id));
    for(const p of data.sold)assert.ok(!live.has(p.id));
  }finally{if(server)await server.close();db.close();}
});

test('老站相册:封面走本地小图,相册走 R2,同一张照片不会出现两次',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const props=JSON.parse(fs.readFileSync(path.join(__dirname,'..','data','legacy','properties.json'),'utf8'));
  const galleryFile=path.join(__dirname,'..','data','legacy','galleries.json');

  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    const rows=db.prepare("SELECT legacy_id,images FROM properties WHERE legacy_id IS NOT NULL").all();
    const byLegacy=new Map(props.map(p=>[p.legacy_id,p]));
    const hasGalleries=fs.existsSync(galleryFile);

    for(const row of rows){
      const images=JSON.parse(row.images);
      const source=byLegacy.get(row.legacy_id);
      /* 第一张永远是随代码发布的本地封面 —— 列表页一屏几十张卡片,
         每张都去 R2 拉 1.4MB 原图会卡 */
      if(images.length)assert.match(images[0],/^media\/[\w.-]+$/,String(row.legacy_id));
      /* 前台 images 上限 100 张,超了姑姑以后在后台一编辑就被拒 */
      assert.ok(images.length<=100,`${row.legacy_id} 有 ${images.length} 张`);
      assert.equal(new Set(images).size,images.length,`${row.legacy_id} 有重复地址`);
      /* 封面那一张不能又以 R2 地址的形式混在相册里 */
      if(source&&source.featured_rel){
        const again=images.filter(u=>u.startsWith('http')&&decodeURIComponent(new URL(u).pathname).endsWith('/'+source.featured_rel));
        assert.equal(again.length,0,`${row.legacy_id} 封面照片出现了两次`);
      }
      if(!hasGalleries)assert.equal(images.length,source&&source.image?1:0,'没有 galleries.json 时应该只有封面');
    }
    /* MARS 那张占位图不该再当封面 —— 有相册的都换成了相册第一张 */
    assert.equal(db.prepare("SELECT COUNT(*) n FROM properties WHERE images LIKE '%placeholder%'").get().n,0);
  }finally{db.close();}
});

test('资讯搬过来要去掉老站塞的广告与样板话',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    const rows=db.prepare("SELECT title,source_note,excerpt,content FROM news WHERE legacy_id IS NOT NULL").all();
    assert.ok(rows.length>10,'资讯没进来');
    /* 老站给每篇都塞了:开头的免责样板、首尾各一条房源广告、文末的杂志二维码。
       前台会自己拼「新闻观点不代表本网立场」,source_note 留空这一行就不出现。 */
    const titles=new Set(db.prepare("SELECT title FROM properties WHERE legacy_id IS NOT NULL").all()
      .map(r=>r.title.replace(/\s+/g,'')));
    for(const r of rows){
      assert.equal(r.source_note,'',`${r.title.slice(0,16)} 还带着出处说明`);
      for(const field of ['excerpt','content']){
        assert.doesNotMatch(r[field],/内容来源于网络|不代表本网立场|扫码阅览/,`${r.title.slice(0,16)} 的 ${field} 还有样板话`);
      }
      for(const line of r.content.split('\n')){
        const flat=line.trim().replace(/\s+/g,'');
        if(flat)assert.ok(!titles.has(flat),`${r.title.slice(0,16)} 正文里还有房源广告:${line.slice(0,24)}`);
      }
      /* 清完不能把文章清空。阈值定在 30 字:【一点文化】那几首古诗本来就只有
         五六十字,不是被清过头 —— 门槛抬高只会误报。 */
      assert.ok(r.content.length>30,`${r.title.slice(0,16)} 正文被清光了`);
      assert.ok(r.excerpt.length>20,`${r.title.slice(0,16)} 摘要被清光了`);
    }
  }finally{db.close();}
});

test('二维码:专家、商家、工种服务、合作伙伴都能挂一个,接口也会带出来',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    /* 跟 logo / 照片分开一列:那些是形象图,这个是要被扫的,前台展示方式不一样 */
    for(const table of ['agents','vendors','services','partners']){
      const cols=db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name);
      assert.ok(cols.includes('qrcode'),`${table} 少了 qrcode 列`);
      assert.ok(cols.includes('logo')||cols.includes('photo'),`${table} 的形象图字段不见了`);
    }
    /* 新建的一条默认是空字符串,不是 null —— 前台用 `!url` 判断要不要画 */
    db.prepare("INSERT INTO agents (name) VALUES ('二维码测试')").run();
    assert.equal(db.prepare("SELECT qrcode FROM agents WHERE name='二维码测试'").get().qrcode,'');
  }finally{db.close();}
});

test('房源描述里不留经纪人名片,Open Home 时间进自己的字段',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    const rows=db.prepare("SELECT title,description,open_home FROM properties WHERE legacy_id IS NOT NULL").all();
    for(const r of rows){
      /* 老站把经纪人名片写进了正文开头(有时夹在中间)。本站有专家模块承载,
         描述里再重复一遍只是噪音,翻成英文更是白费力气。 */
      for(const line of r.description.split('\n')){
        const l=line.trim();
        assert.doesNotMatch(l,/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/,`${r.title.slice(0,16)} 正文里还有邮箱`);
        assert.doesNotMatch(l,/^\(?(?:\+?64|0)[\d\s\-()]{6,16}$/,`${r.title.slice(0,16)} 正文里还有电话`);
      }
      assert.ok(r.description.length>20,`${r.title.slice(0,16)} 描述被清光了`);
      /* 整行就是开放时间的,要挑进 open_home 字段,前台单独展示。
         夹在长句中间的(前面还带着截止日期或地址)留在描述里 —— 硬抠会把句子弄断。 */
      for(const line of r.description.split('\n')){
        assert.doesNotMatch(line.trim(),/^(?:房源|房屋)?开放(?:参观)?时间[：:]/,`${r.title.slice(0,16)} 的 Open Home 没挑出来`);
      }
    }
    assert.ok(db.prepare("SELECT COUNT(*) n FROM properties WHERE open_home!=''").get().n>0,'一条 Open Home 都没挑到');
  }finally{db.close();}
});

test('在售房源的英文描述齐了',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    const live=db.prepare("SELECT title,title_en,description_en FROM properties WHERE legacy_id IS NOT NULL AND status='在售'").all();
    assert.ok(live.length>50);
    for(const r of live){
      assert.ok(r.title_en,`${r.title.slice(0,16)} 缺英文标题`);
      assert.ok(r.description_en.length>40,`${r.title.slice(0,16)} 缺英文描述`);
      /* 译文里不该混中文 —— 混了说明某一段漏翻了 */
      assert.doesNotMatch(r.description_en,/[\u4e00-\u9fa5]/,`${r.title.slice(0,16)} 的英文描述里混着中文`);
      assert.doesNotMatch(r.title_en,/[\u4e00-\u9fa5]/,`${r.title.slice(0,16)} 的英文标题里混着中文`);
    }
  }finally{db.close();}
});

test('静态页面里不再写死整套旧导航',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const dir=path.join(__dirname,'..','public');
  /* buildNav 会把 .nav 和 .mobile-nav 整个重写。HTML 里留一套旧导航,
     只会在脚本跑起来之前闪一下错的东西出来 —— 英文站闪的还是中文。
     所以静态骨架里只允许留「首页」这一条。 */
  for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.html'))){
    const html=fs.readFileSync(path.join(dir,file),'utf8');
    const nav=html.match(/<nav class="nav">([\s\S]*?)<\/nav>/);
    if(!nav)continue;
    const links=(nav[1].match(/<a\b/g)||[]).length;
    assert.ok(links<=1,`${file} 的静态导航里有 ${links} 个链接,应该只留「首页」`);
    assert.doesNotMatch(nav[1],/一点专家|一点房产|一点资讯|一点伙伴|一点服务/,`${file} 还写死着旧导航`);
  }
});

test('页脚不留死链,英文站的标签页标题也不是中文',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const root=path.join(__dirname,'..');
  const pub=path.join(root,'public');
  const i18n=fs.readFileSync(path.join(pub,'assets','js','i18n.js'),'utf8');

  /* 第三列(服务 / 一点)原来写死在每个页面里,其中三条是 href="#" ——
     「高端置业」「资产出售」「私人顾问」从来没有落地页,点了没反应;
     而且各页写的还不一样。现在跟导览一样由 i18n.js 统一画,
     静态 HTML 里那套只是脚本跑起来之前的骨架,不许再出现死链。 */
  for(const file of fs.readdirSync(pub).filter(f=>f.endsWith('.html'))){
    const html=fs.readFileSync(path.join(pub,file),'utf8');
    const footer=html.match(/<footer[\s\S]*?<\/footer>/);
    if(!footer)continue;
    assert.doesNotMatch(footer[0],/href="#"/,`${file} 页脚里还有 href="#" 死链`);
    assert.doesNotMatch(footer[0],/高端置业|资产出售|私人顾问/,`${file} 页脚还写死着没有落地页的旧服务入口`);
  }

  /* 页脚第三列指向的页面得真的存在 */
  const col3=i18n.match(/const DO = \[([\s\S]*?)\];/);
  assert.ok(col3,'i18n.js 里找不到页脚第三列的链接表');
  const hrefs=[...col3[1].matchAll(/'([^']+\.html)[^']*'/g)].map(m=>m[1]);
  assert.ok(hrefs.length>=4,'页脚第三列链接太少,可能被改坏了');
  for(const h of hrefs) assert.ok(fs.existsSync(path.join(pub,h)),`页脚指向了不存在的页面 ${h}`);

  /* 英文站的 <title> —— 标题写在每页的 <title> 里,data-i18n 扫不到,
     切成英文之后标签页上还是「一点伙伴 · THE POINT」。 */
  const map=i18n.match(/const TITLE_EN = \{([\s\S]*?)\};/);
  assert.ok(map,'i18n.js 里找不到英文标题表');
  const named=new Set([...map[1].matchAll(/'([^']+\.html)'\s*:/g)].map(m=>m[1]));
  for(const file of fs.readdirSync(pub).filter(f=>f.endsWith('.html'))){
    assert.ok(named.has(file),`${file} 没有英文标题,英文站的标签页会留中文`);
  }
  assert.doesNotMatch(map[1],/[一-龥]/,'英文标题表里混进了中文');
});

test('首页板块数量不写死 —— 后台加一个板块,文案不能还写着「九」',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const app=fs.readFileSync(path.join(__dirname,'..','public','assets','js','app.js'),'utf8');
  /* 板块是后台能加的。原来首页三处文案都写着「九大板块」「九域」「Nine worlds」,
     姑姑哪天加了个板块,首页就会一边写九一边摆十个格子。 */
  const code=app.replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
  assert.doesNotMatch(code,/九大板块|九域/,'app.js 里还写死着「九」');
  assert.doesNotMatch(code,/Nine worlds|nine sections/i,'app.js 里还写死着 Nine');
  assert.match(code,/d\.sections \|\| \[\]\)\.length/,'首页板块数量应该按 /api/home 的真实返回来算');
});

test('页面自己的文案要带 data-en,英文站上不能留中文',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const pub=path.join(__dirname,'..','public');
  /* 页面里一次性的标题和导语(「成为一点伙伴」之类)不走词典,
     英文就近写在 data-en 上。漏掉的话英文站会在中间突然冒出一段中文 ——
     姑姑的客户里真有只看英文的。 */
  const CHECK=['partners.html','services.html','join.html','investors.html'];
  for(const file of CHECK){
    const html=fs.readFileSync(path.join(pub,file),'utf8');
    const body=html.replace(/<footer[\s\S]*?<\/footer>/g,'')
                   .replace(/<nav[\s\S]*?<\/nav>/g,'')
                   .replace(/<!--[\s\S]*?-->/g,'');
    /* 正文里的 h1/h2/h3 和 cta-band 的段落,都得配上英文 */
    for(const m of body.matchAll(/<(h1|h2|h3)([^>]*)>([\s\S]*?)<\/>/g)){
      const [,tag,attrs,text]=m;
      if(!/[一-龥]/.test(text)) continue;
      assert.match(attrs,/data-en=/,`${file} 的 <${tag}>${text.trim().slice(0,16)}</${tag}> 没有英文`);
    }
    for(const m of body.matchAll(/<(?:input|textarea)[^>]*placeholder="([^"]*[一-龥][^"]*)"[^>]*>/g)){
      assert.match(m[0],/data-en-ph=/,`${file} 里「${m[1].slice(0,14)}」这个输入框没有英文提示`);
    }
  }

  /* data-en 得真的有人认 */
  const i18n=fs.readFileSync(path.join(pub,'assets','js','i18n.js'),'utf8');
  assert.match(i18n,/\[data-en\]/,'i18n.js 不再处理 data-en,页面上的英文文案会全部失效');
  assert.match(i18n,/\[data-en-ph\]/,'i18n.js 不再处理 data-en-ph');
});

test('分类标签在英文站上不留中文',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const app=fs.readFileSync(path.join(__dirname,'..','public','assets','js','app.js'),'utf8');
  /* 专家、合作机构、工种服务的「领域」共用一张译名表。
     谁忘了套 agentCat,英文站的筛选条上就会蹦出中文。 */
  const tbl=app.match(/const AGENT_CATEGORY_EN = \{([\s\S]*?)\};/);
  assert.ok(tbl,'找不到分类译名表');
  const known=new Set([...tbl[1].matchAll(/'([^']+)':/g)].map(m=>m[1]));
  /* 老站搬来的那几个分类必须在表里 */
  for(const c of ['地产','金融','法律','移民','培训','建筑','酒店','媒体','设计','社会','私坊精品'])
    assert.ok(known.has(c),`分类「${c}」没有英文译名`);
  /* 接口直接返回的分类是后台填的中文,画成标签前必须过 agentCat。
     (名录页的 catTabs 是个例外:它的 rows 在上面组装时已经译过了,
      所以那里的 esc(c) 是对的 —— 这里只盯 data.categories 这一种。) */
  for(const m of app.matchAll(/data\.categories\.map\(c =>[\s\S]{0,160}?<\/button>/g))
    assert.match(m[0],/agentCat\(c\)/,'接口返回的分类标签没套 agentCat,英文站上会是中文');
});

test('咨询窗口只在对应分类下出现,别的板块不留空框',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const pub=path.join(__dirname,'..','public');
  const css=fs.readFileSync(path.join(pub,'assets','css','styles.css'),'utf8');
  const app=fs.readFileSync(path.join(pub,'assets','js','app.js'),'utf8');

  /* JS 用 hidden 收起这个窗口,但 .sec-cta 自己写了 display:flex,
     会压过浏览器默认的 [hidden]{display:none} —— 结果集市、招聘这些
     没有咨询窗口的板块上,照样画出一个 86px 高、里面全空的框。 */
  assert.match(css,/\.sec-cta\[hidden\]\s*\{[^}]*display:\s*none/,
    '.sec-cta[hidden] 没有 display:none,没有咨询窗口的板块会留一个空框');

  /* 窗口挂在分类上,不是挂在板块上:
     顾问板块的「全部」「会计」「税务」都不该出现移民咨询。 */
  const fn=app.match(/function paintEnquiry\(\)[\s\S]*?\n    \}/);
  assert.ok(fn,'找不到 paintEnquiry');
  assert.match(fn[0],/const show = !!eqCatId && cat === eqCatId;/,
    '咨询窗口的显示条件被改了 —— 它只应该在对应分类下出现');
  assert.doesNotMatch(fn[0],/!cat \|\|/,'「全部」下又把咨询窗口放出来了');
});
