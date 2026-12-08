const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const initializeSchema=require('../src/database/schema');
const initializeBaseline=require('../src/database/bootstrap');

const boot=db=>{initializeSchema(db);initializeBaseline(db);};

test('normal startup creates taxonomy and administrator without demo business content',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    // 需要真人真料才有意义的表,启动时一律不造假数据
    for(const table of ['users','vendors','posts','services'])assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n,0,table);
    // 资讯里的内容全部来自老站搬迁(有 legacy_id),没有凭空造的示例文章
    assert.equal(db.prepare('SELECT COUNT(*) n FROM news WHERE legacy_id IS NULL').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM admins').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sections').get().n,11);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sections WHERE slug='trades'").get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sections WHERE slug='gossip'").get().n,1);
    const categories=db.prepare('SELECT COUNT(*) n FROM categories').get().n;
    boot(db);
    // 二次启动必须幂等:板块与分类都不能被重复插入
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sections').get().n,11);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sections WHERE slug='trades'").get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sections WHERE slug='gossip'").get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM categories').get().n,categories);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM admins').get().n,1);
  }finally{db.close();}
});

test('首批真实内容写入一次,配图走随代码发布的 public/media',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    // 这一项管的是种子数据本身；老站搬过来的那批带 legacy_id，在 legacy-import.test.js 里单独管
    const seeded=t=>db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE legacy_id IS NULL`).get().n;
    assert.equal(seeded('agents'),5);
    assert.equal(seeded('partners'),12);
    // 搭站期间那三套示例房源已经删了，现在房源全部来自老站
    assert.equal(seeded('properties'),0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM properties WHERE images LIKE '%prop-albany%' OR images LIKE '%prop-dairyflat%'").get().n,0);
    // 不留没有姓名的占位记录 —— 原来那条「金融顾问(姓名待补充)」已经删掉
    assert.equal(db.prepare("SELECT COUNT(*) c FROM agents WHERE name LIKE '%待补充%'").get().c,0);
    assert.deepEqual(db.prepare('SELECT name FROM agents WHERE visible=0').all().map(r=>r.name),[]);
    // 配图一律指向随代码发布的 public/media,不依赖持久化磁盘上的 uploads
    const paths=[
      ...db.prepare('SELECT photo p FROM agents WHERE legacy_id IS NULL').all().map(r=>r.p),
      ...db.prepare('SELECT logo p FROM partners WHERE legacy_id IS NULL').all().map(r=>r.p)
    ];
    // 数量跟着上面两项走,加减种子数据时不用再回来改这个数字
    assert.equal(paths.length,seeded('agents')+seeded('partners'));
    for(const p of paths)assert.match(p,/^media\/[\w.-]+$/,p);
    // 房源所在地区要进地区列表,否则前台筛选里挑不到
    for(const s of ['Albany','Dairy Flat'])assert.equal(db.prepare('SELECT COUNT(*) n FROM suburbs WHERE name=?').get(s).n,1,s);
  }finally{db.close();}
});

test('搭站期间的展示内容只清一次，且不碰改过的',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    initializeSchema(db);
    // 一条原样的示例资讯（只有标题）和一条被改写过的
    db.prepare("INSERT INTO news (title,content,image) VALUES ('示例','短',    'media/news-1.jpg')").run();
    db.prepare("INSERT INTO news (title,content,image) VALUES ('姑姑写的',?,'media/news-2.jpg')").run('正文'.repeat(120));
    // 一套原样的示例房源和一套换过图的
    db.prepare("INSERT INTO properties (title,images) VALUES ('示例房源','[\"media/prop-albany-1.jpg\"]')").run();
    db.prepare("INSERT INTO properties (title,images) VALUES ('姑姑换过图','[\"uploads/abc.jpg\"]')").run();
    initializeBaseline(db);

    assert.equal(db.prepare("SELECT COUNT(*) n FROM news WHERE title='示例'").get().n,0,'原样的示例资讯没清掉');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM news WHERE title='姑姑写的'").get().n,1,'写过内容的被误删了');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM properties WHERE title='示例房源'").get().n,0,'原样的示例房源没清掉');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM properties WHERE title='姑姑换过图'").get().n,1,'换过图的被误删了');

    // 只跑一次：后台重新建一条同样的，下次部署不应该再把它删掉
    db.prepare("INSERT INTO news (title,content,image) VALUES ('姑姑新建的','短','media/news-1.jpg')").run();
    initializeBaseline(db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM news WHERE title='姑姑新建的'").get().n,1,'清理又跑了一遍');
  }finally{db.close();}
});

test('后台删改过的内容,下次部署不会被塞回来',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    boot(db);
    db.prepare("DELETE FROM agents WHERE name='Nik Butler'").run();
    db.prepare('DELETE FROM partners WHERE id<=3').run();
    const victim=db.prepare('SELECT id FROM properties ORDER BY id LIMIT 1').get().id;
    db.prepare("UPDATE properties SET title='改过的标题' WHERE id=?").run(victim);
    const before=db.prepare('SELECT COUNT(*) n FROM properties').get().n;
    boot(db);
    const seeded=t=>db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE legacy_id IS NULL`).get().n;
    assert.equal(db.prepare("SELECT COUNT(*) n FROM agents WHERE name='Nik Butler'").get().n,0,'删掉的专家复活了');
    assert.equal(seeded('agents'),4);
    assert.equal(seeded('partners'),9);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM properties').get().n,before,'房源被重复写入了');
    assert.equal(db.prepare('SELECT title FROM properties WHERE id=?').get(victim).title,'改过的标题');
  }finally{db.close();}
});

test('库里已有自己的内容时,一条种子都不写',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    initializeSchema(db);
    db.prepare("INSERT INTO agents (name) VALUES ('姑姑自己录的')").run();
    db.prepare("INSERT INTO partners (name) VALUES ('自己录的伙伴')").run();
    db.prepare("INSERT INTO properties (title) VALUES ('自己录的房源')").run();
    initializeBaseline(db);
    // 老站搬迁是另一回事，走自己的开关；这里只看种子数据有没有被塞进来
    const seeded=t=>db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE legacy_id IS NULL`).get().n;
    assert.equal(seeded('agents'),1);
    assert.equal(seeded('partners'),1);
    assert.equal(seeded('properties'),1);
  }finally{db.close();}
});

test('工种服务不占首页宫格,后台打开后下次部署不会关回去', () => {
  const db = new DatabaseSync(':memory:');
  try {
    boot(db);
    assert.equal(db.prepare("SELECT home_visible h FROM sections WHERE slug='trades'").get().h, 0);
    // 工种服务之外的板块都上首页,它自己没有下架
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sections WHERE visible=1 AND home_visible=1').get().n,
      db.prepare('SELECT COUNT(*) n FROM sections WHERE visible=1').get().n - 1);
    assert.equal(db.prepare("SELECT visible v FROM sections WHERE slug='trades'").get().v, 1);
    db.prepare("UPDATE sections SET home_visible=1 WHERE slug='trades'").run();
    boot(db);
    assert.equal(db.prepare("SELECT home_visible h FROM sections WHERE slug='trades'").get().h, 1, '后台打开的开关被部署关回去了');
  } finally { db.close(); }
});

test('老库升级:新增 home_visible 列时,只把工种服务收出首页', () => {
  const db = new DatabaseSync(':memory:');
  try {
    // 线上那张还没有 home_visible 的老表
    db.exec(`CREATE TABLE sections (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL,
      name_zh TEXT NOT NULL, name_en TEXT DEFAULT '', tagline_zh TEXT DEFAULT '', tagline_en TEXT DEFAULT '',
      icon TEXT DEFAULT '', sort_order INTEGER DEFAULT 0, visible INTEGER DEFAULT 1)`);
    db.prepare("INSERT INTO sections (slug,name_zh) VALUES ('trades','工种服务')").run();
    db.prepare("INSERT INTO sections (slug,name_zh) VALUES ('property','置业')").run();
    initializeSchema(db);
    assert.equal(db.prepare("SELECT home_visible h FROM sections WHERE slug='trades'").get().h, 0);
    assert.equal(db.prepare("SELECT home_visible h FROM sections WHERE slug='property'").get().h, 1, '别的板块被误伤');
  } finally { db.close(); }
});

test('老库一次性改名:集市→当市、同城→同城Dating互助,姑姑改过的不动', () => {
  const db = new DatabaseSync(':memory:');
  try {
    boot(db);
    // 刚建好的库:改名已经随种子落地
    const sec = s => db.prepare('SELECT * FROM sections WHERE slug=?').get(s);
    assert.equal(sec('market').name_zh, '当市');
    assert.equal(sec('market').tagline_zh, '高货闲置与车辆,物尽其用');
    assert.equal(sec('local').name_zh, '同城Dating互助');
    assert.equal(sec('career').tagline_zh, '好工作与好人才,伯乐与马');
    assert.equal(sec('culture').tagline_zh, '中英双语,中医内容');
    assert.equal(sec('gossip').name_zh, '八卦');
    // 八卦下面得有分类,不然板块页只有一个「全部」
    assert.ok(db.prepare('SELECT COUNT(*) n FROM categories WHERE section_id=?').get(sec('gossip').id).n >= 3);
    // 同城新开的交友、互助排在活动前面
    const cats = db.prepare('SELECT name_zh FROM categories WHERE section_id=? ORDER BY sort_order').all(sec('local').id).map(c => c.name_zh);
    assert.deepEqual(cats.slice(0, 2), ['交友', '互助']);
  } finally { db.close(); }
});

test('老库一次性改名:后台已经自己改过的文案不覆盖', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeSchema(db);
    // 模拟线上那张还没改名的库
    db.prepare(`INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order)
      VALUES ('market','集市','Market','二手闲置与车辆,物尽其用','Marketplace & motors',5)`).run();
    db.prepare(`INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order)
      VALUES ('local','同城','Local','活动资讯,同城相聚','Events & city news',6)`).run();
    // 这一条姑姑已经在后台自己写过了,一次性改名不该碰
    db.prepare(`INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order)
      VALUES ('culture','文化','Culture','姑姑自己写的副标题','Her own words',9)`).run();
    initializeBaseline(db);
    const sec = s => db.prepare('SELECT * FROM sections WHERE slug=?').get(s);
    assert.equal(sec('market').name_zh, '当市');
    assert.equal(sec('local').name_zh, '同城Dating互助');
    assert.equal(sec('culture').tagline_zh, '姑姑自己写的副标题', '后台写过的文案被部署改掉了');
    // 跑第二遍:标记已经记下,再把名字改回去也不会被重新覆盖
    db.prepare("UPDATE sections SET name_zh='市集' WHERE slug='market'").run();
    initializeBaseline(db);
    assert.equal(sec('market').name_zh, '市集', '一次性改名跑了第二遍');
  } finally { db.close(); }
});
