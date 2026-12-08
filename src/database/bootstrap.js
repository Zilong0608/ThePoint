'use strict';
const {hashPassword}=require('../security/passwords');
const importLegacyContent=require('./legacy-import');

module.exports=function initializeBaseline(db){
function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM admins').get().c === 0) {
    const initialPassword=process.env.ADMIN_INITIAL_PASSWORD||'thepoint2026';
    if(process.env.NODE_ENV==='production'&&(!process.env.ADMIN_INITIAL_PASSWORD||initialPassword.length<12))throw new Error('生产环境首次启动必须配置至少 12 位 ADMIN_INITIAL_PASSWORD');
    const { salt, hash } = hashPassword(initialPassword);
    db.prepare('INSERT INTO admins (username,password_hash,salt) VALUES (?,?,?)').run('admin', hash, salt);
    console.log('已创建管理员 admin，请使用配置的初始密码登录并及时修改');
  }
  if (db.prepare('SELECT COUNT(*) c FROM sections').get().c === 0) {
    const insSec = db.prepare('INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order) VALUES (?,?,?,?,?,?)');
    const insCat = db.prepare('INSERT INTO categories (section_id,name_zh,name_en,sort_order) VALUES (?,?,?,?)');
    const SECS = [
      ['property', '置业', 'Property', '自营房源,买卖租赁一站式', 'Homes, done properly',
        ['买房|Buy', '卖房|Sell', '租赁|Rent', '新盘|New Builds', '置业专家|Experts']],
      ['advisory', '顾问', 'Advisory', '税务移民法律,专家把关', 'Trusted professional advice',
        ['税务|Tax', '会计|Accounting', '律师|Legal', '移民|Immigration', '贷款|Mortgage', '保险|Insurance', '规划师|Planner', '测量师|Surveyor']],
      ['education', '教育', 'Education', '留学到才艺,一路同行', 'From study to talents',
        ['留学|Study Abroad', '私校咨询|Private Schools', '学科私教|Tutoring', '语言|Language', '才艺|Arts', '体育教练|Sports Coaching']],
      ['living', '生活', 'Living', '安家日常,精选服务', 'Everyday services, curated',
        ['家政|Housekeeping', '除草园艺|Gardening', '维修装修|Repair & Reno', '搬家|Moving', '餐饮|Dining', '健康|Health', '美容|Beauty', '宠物|Pets']],
      ['market', '当市', 'Market', '高货闲置与车辆,物尽其用', 'Marketplace & motors',
        ['家具|Furniture', '电器|Appliances', '母婴|Baby & Kids', '二手车买卖|Used Cars', '租车|Car Rental', '维修保养|Service & Repair', '其他|Others']],
      ['local', '同城Dating互助', 'Dating & Support', '交友互助与活动资讯,同城相聚', 'Meet, date and help each other',
        ['交友|Dating', '互助|Mutual Help', '活动|Events', '城中资讯|City News']],
      ['news', '资讯', 'Journal', '市场洞察与城中生活', 'Insights & city stories', []],
      ['career', '招聘', 'Jobs', '好工作与好人才,伯乐与马', 'Where jobs meet talent',
        ['企业招聘|Hiring', '个人求职|Seeking']],
      ['culture', '文化', 'Culture', '中英双语,中医内容', 'Bilingual stories & Chinese medicine',
        ['文章|Articles', '视频|Videos']],
      ['gossip', '八卦', 'Buzz', '明星杂事与城中趣闻,以图为主', 'Celebrity buzz & short videos',
        ['明星杂事|Celebrity', '短视频|Vlogs', '城中趣闻|City Buzz']]
    ];
    SECS.forEach((s, i) => {
      const info = insSec.run(s[0], s[1], s[2], s[3], s[4], i + 1);
      s[5].forEach((c, j) => {
        const [zh, en] = c.split('|');
        insCat.run(info.lastInsertRowid, zh, en, j + 1);
      });
    });
    console.log(`已创建 ${SECS.length} 大板块及初始分类`);
  }
}
seed();
if (db.prepare('SELECT COUNT(*) c FROM suburbs').get().c === 0) {
  const AKL_SUBURBS = [
    /* 北岸 North Shore */
    'Albany', 'Albany Heights', 'Browns Bay', 'Rothesay Bay', 'Murrays Bay', 'Mairangi Bay', 'Campbells Bay',
    'Castor Bay', 'Milford', 'Takapuna', 'Devonport', 'Belmont', 'Hauraki', 'Northcote', 'Birkenhead', 'Beach Haven',
    'Glenfield', 'Hillcrest', 'Sunnynook', 'Forrest Hill', 'Rosedale', 'Pinehill', 'Unsworth Heights', 'Torbay',
    'Long Bay', 'Okura', 'Greenhithe', 'Schnapper Rock', 'Oteha',
    /* Hibiscus Coast / 北部乡区 */
    'Orewa', 'Silverdale', 'Millwater', 'Red Beach', 'Whangaparaoa', 'Gulf Harbour', 'Dairy Flat', 'Coatesville',
    'Riverhead', 'Kumeu', 'Huapai', 'Warkworth', 'Wainui',
    /* 西区 West */
    'Hobsonville', 'Whenuapai', 'Westgate', 'Massey', 'West Harbour', 'Henderson', 'Te Atatu Peninsula',
    'Te Atatu South', 'New Lynn', 'Titirangi', 'Glen Eden', 'Avondale', 'Blockhouse Bay', 'Green Bay',
    /* 中区 Central */
    'Auckland CBD', 'Ponsonby', 'Herne Bay', 'Grey Lynn', 'Westmere', 'Point Chevalier', 'Freemans Bay',
    'Parnell', 'Newmarket', 'Remuera', 'Epsom', 'Mt Eden', 'Mt Albert', 'Mt Roskill', 'Sandringham',
    'Kingsland', 'Greenlane', 'Ellerslie', 'One Tree Hill', 'Royal Oak', 'Onehunga', 'Hillsborough', 'Lynfield',
    'Three Kings', 'Balmoral', 'St Lukes', 'Waterview', 'Penrose', 'Mt Wellington', 'Stonefields', 'Meadowbank',
    'St Johns', 'Glen Innes', 'Orakei', 'Mission Bay', 'Kohimarama', 'St Heliers', 'Glendowie', 'Panmure',
    /* 东区 East */
    'Howick', 'Pakuranga', 'Half Moon Bay', 'Bucklands Beach', 'Eastern Beach', 'Mellons Bay', 'Cockle Bay',
    'Botany Downs', 'Dannemora', 'East Tamaki', 'Flat Bush', 'Shamrock Park', 'Somerville', 'Whitford', 'Beachlands',
    /* 南区 South */
    'Otahuhu', 'Mangere', 'Mangere Bridge', 'Papatoetoe', 'Manukau', 'Manurewa', 'Takanini', 'Papakura',
    'Drury', 'Pukekohe', 'Karaka', 'Clevedon'
  ];
  const insSub = db.prepare('INSERT OR IGNORE INTO suburbs (name,sort_order) VALUES (?,?)');
  AKL_SUBURBS.forEach((n, i) => insSub.run(n, i + 1));
  console.log(`已写入奥克兰城区列表 ${AKL_SUBURBS.length} 个(后台「地区管理」可增删)`);
}
/* 老库补录:把房源里已有但列表缺失的地区自动补入 */
db.prepare(`INSERT OR IGNORE INTO suburbs (name, sort_order)
  SELECT DISTINCT suburb, 999 FROM properties WHERE suburb != ''`).run();

{
  const auto = db.prepare("SELECT id FROM sections WHERE slug='auto'").get();
  const market = db.prepare("SELECT id FROM sections WHERE slug='market'").get();
  if (auto && market) {
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM categories WHERE section_id=?').get(market.id).m;
    db.prepare('UPDATE categories SET section_id=?, sort_order=sort_order+? WHERE section_id=?').run(market.id, maxSort, auto.id);
    db.prepare('UPDATE posts SET section_id=? WHERE section_id=?').run(market.id, auto.id);
    db.prepare('UPDATE vendors SET section_id=? WHERE section_id=?').run(market.id, auto.id);
    db.prepare('DELETE FROM sections WHERE id=?').run(auto.id);
    db.prepare("UPDATE sections SET tagline_zh='二手闲置与车辆,物尽其用', tagline_en='Marketplace & motors' WHERE id=?").run(market.id);
    console.log('板块调整:「车辆」已并入「集市」');
  }
  /* 「机遇」更名为「招聘」(老库一次性) */
  const career = db.prepare("SELECT id FROM sections WHERE slug='career' AND name_zh='机遇'").get();
  if (career) {
    db.prepare("UPDATE sections SET name_zh='招聘', name_en='Jobs', tagline_zh='好工作与好人才,在此相逢', tagline_en='Where jobs meet talent' WHERE id=?").run(career.id);
    db.prepare("UPDATE categories SET name_zh='企业招聘', name_en='Hiring' WHERE section_id=? AND name_zh='招聘'").run(career.id);
    db.prepare("UPDATE categories SET name_zh='个人求职', name_en='Seeking' WHERE section_id=? AND name_zh='求职'").run(career.id);
    console.log('板块更名:「机遇」→「招聘」');
  }
  /* 「资讯」升为第九板块(老库一次性补入) */
  if (!db.prepare("SELECT id FROM sections WHERE slug='news'").get()) {
    db.prepare(`INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order)
      VALUES ('news','资讯','Journal','市场洞察与城中生活','Insights & city stories',
      (SELECT COALESCE(MAX(sort_order),0)+1 FROM sections))`).run();
    console.log('板块新增:「资讯」升为第九域');
  }
  /* 「工种服务」第十板块(姑姑要的洗窗 / water blasting / builder,老库一次性补入) */
  if (!db.prepare("SELECT id FROM sections WHERE slug='trades'").get()) {
    /* home_visible=0:首页「九域」保持九格,工种服务从导航和板块页进。后台可改。 */
    const info = db.prepare(`INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order,home_visible)
      VALUES ('trades','工种服务','Trades','洗窗、清洗、建筑装修,找靠谱师傅','Window cleaning, water blasting, builders',
      (SELECT COALESCE(MAX(sort_order),0)+1 FROM sections),0)`).run();
    const insCat = db.prepare('INSERT INTO categories (section_id,name_zh,name_en,sort_order) VALUES (?,?,?,?)');
    [['洗窗', 'Window Cleaning'], ['高压清洗', 'Water Blasting'], ['建筑施工', 'Builders'],
     ['水电', 'Plumbing & Electrical'], ['屋顶', 'Roofing'], ['油漆', 'Painting'], ['园艺绿化', 'Landscaping']]
      .forEach((c, i) => insCat.run(info.lastInsertRowid, c[0], c[1], i + 1));
    console.log('板块新增:「工种服务」及 7 个分类');
  }
  /* 「八卦」第十一板块(以图为主的明星杂事与短视频,老库一次性补入) */
  if (!db.prepare("SELECT id FROM sections WHERE slug='gossip'").get()) {
    const info = db.prepare(`INSERT INTO sections (slug,name_zh,name_en,tagline_zh,tagline_en,sort_order)
      VALUES ('gossip','八卦','Buzz','明星杂事与城中趣闻,以图为主','Celebrity buzz & short videos',
      (SELECT COALESCE(MAX(sort_order),0)+1 FROM sections))`).run();
    const insCat = db.prepare('INSERT INTO categories (section_id,name_zh,name_en,sort_order) VALUES (?,?,?,?)');
    [['明星杂事', 'Celebrity'], ['短视频', 'Vlogs'], ['城中趣闻', 'City Buzz']]
      .forEach((c, i) => insCat.run(info.lastInsertRowid, c[0], c[1], i + 1));
    console.log('板块新增:「八卦」及 3 个分类');
  }
  /* 板块排序:资讯与当市/同城同组(幂等) */
  const ORDER = { property: 1, advisory: 2, education: 3, living: 4, market: 5, local: 6, news: 7, career: 8, culture: 9, gossip: 10, trades: 11 };
  Object.entries(ORDER).forEach(([slug, n]) =>
    db.prepare('UPDATE sections SET sort_order=? WHERE slug=?').run(n, slug));
}

/* ---------- 一次性改名:姑姑 2026-12 这一轮板块文案 ----------
   集市→当市、二手闲置→高货闲置、同城→同城Dating互助、招聘与文化的副标题。

   只跑一次(settings 记标记),而且每条都带「还是原样」的条件 ——
   姑姑后台已经自己改过的,那是她的东西,一律不碰。 */
{
  const MARK = 'section_copy_2026_12';
  if (!db.prepare('SELECT value FROM settings WHERE key=?').get(MARK)) {
    const done = [];
    const run = (label, sql, ...p) => { if (db.prepare(sql).run(...p).changes) done.push(label); };
    run('集市→当市', `UPDATE sections SET name_zh='当市' WHERE slug='market' AND name_zh='集市'`);
    run('当市副标题', `UPDATE sections SET tagline_zh='高货闲置与车辆,物尽其用'
      WHERE slug='market' AND tagline_zh='二手闲置与车辆,物尽其用'`);
    run('同城→同城Dating互助', `UPDATE sections SET name_zh='同城Dating互助', name_en='Dating & Support',
        tagline_zh='交友互助与活动资讯,同城相聚', tagline_en='Meet, date and help each other'
      WHERE slug='local' AND name_zh='同城'`);
    run('招聘副标题', `UPDATE sections SET tagline_zh='好工作与好人才,伯乐与马'
      WHERE slug='career' AND tagline_zh='好工作与好人才,在此相逢'`);
    run('文化副标题', `UPDATE sections SET tagline_zh='中英双语,中医内容', tagline_en='Bilingual stories & Chinese medicine'
      WHERE slug='culture' AND tagline_zh='中英双语,深度内容'`);
    /* 同城新开「交友」「互助」两个分类 —— 板块叫 Dating 互助,下面却只有
       活动和城中资讯,发的人没处可投。已经有同名分类就不重复加。 */
    const local = db.prepare("SELECT id FROM sections WHERE slug='local'").get();
    if (local) {
      const insCat = db.prepare('INSERT INTO categories (section_id,name_zh,name_en,sort_order) VALUES (?,?,?,?)');
      const fresh = [['交友', 'Dating'], ['互助', 'Mutual Help']]
        .filter(([zh]) => !db.prepare('SELECT id FROM categories WHERE section_id=? AND name_zh=?').get(local.id, zh));
      if (fresh.length) {
        /* 新分类排在前面 —— 板块现在叫 Dating 互助,进去先看到的该是这两个。
           原有的活动、城中资讯整体往后挪,序号不会撞上。 */
        db.prepare('UPDATE categories SET sort_order=sort_order+? WHERE section_id=?').run(fresh.length, local.id);
        fresh.forEach(([zh, en], i) => { insCat.run(local.id, zh, en, i + 1); done.push('同城·' + zh); });
      }
    }
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(MARK, new Date().toISOString());
    if (done.length) console.log(`板块文案调整:${done.join('、')}`);
  }
}

/* ---------- 首批真实内容:MARS 专家、在售房源、合作伙伴 ----------
   配图都在 public/media/ 里随代码一起发布,不依赖持久化磁盘,所以这里只补数据库记录。

   每张表「只在为空时」写入。这一点是刻意的:后台把某条删掉或改过之后,
   下次部署不会再把它塞回来 —— 按条去「有则跳过」会让删除永远删不干净。 */
{
  if (db.prepare('SELECT COUNT(*) c FROM agents').get().c === 0) {
    const AGENTS = [
      /* name, category, email, phone, photo, bio, visible */
      ['Celia Wang', '地产', 'celia.wang@marsrealty.co.nz', '027 363 9990', 'media/agent-celia.jpg', '深耕奥克兰高端住宅市场多年,以专业与审慎陪伴每一位客户。', 1],
      ['Rod Macfarlane', '地产', 'rodmac006@gmail.com', '021 755 588', 'media/agent-rod.jpg', '', 1],
      ['Asli Can', '地产', 'asli@marsrealty.co.nz', '027 366 7776', 'media/agent-asli.jpg', '', 1],
      ['Nik Butler', '地产', '', '022 460 5080', 'media/agent-nik.jpg', '', 1],
      ['Ben Zhao', '租务', '', '027 466 2399', 'media/agent-ben.jpg', '', 1]
    ];
    const insA = db.prepare('INSERT INTO agents (name,category,email,phone,photo,bio,visible,sort_order) VALUES (?,?,?,?,?,?,?,?)');
    AGENTS.forEach((a, i) => insA.run(a[0], a[1], a[2], a[3], a[4], a[5], a[6], i + 1));
    console.log(`已写入 ${AGENTS.length} 位专家`);
  }

  if (db.prepare('SELECT COUNT(*) c FROM partners').get().c === 0) {
    const PARTNERS = [
      ['Crimson', ''], ['Portal Studio', ''], ['K3 Consulting Accounting Legal', ''],
      ['Hilton Queenstown Resort & Spa', ''], ['Cato Bolam', ''], ['open2view.com', ''],
      ['Archiland 奥克兰建筑设计院', ''], ['AEQ Furniture 美惠优家俱城', ''], ['Whitlock Williams', ''],
      ['Pinehill Homes Ltd', ''], ['NZ International Trust & Investment Co. Ltd', ''],
      ['Mars Realty', 'https://www.marsrealty.co.nz/rent']
    ];
    const insP = db.prepare('INSERT INTO partners (name,logo,url,sort_order,visible) VALUES (?,?,?,?,1)');
    PARTNERS.forEach((p, i) => insP.run(p[0], `media/partner-${i + 1}.jpg`, p[1], i + 1));
    console.log(`已写入 ${PARTNERS.length} 家合作伙伴`);
  }

  /* 这里原来有三套手填的示例房源(Albany 精品公寓 / Albany 双拼地块 /
     Dairy Flat 庄园别墅)。老站 237 套真房源进来之后它们就是占位了，
     已删。对已经写过这三条的库，下面的一次性清理负责收走。 */
}

/* ---------- 一次性清理:搭站期间的展示用内容 ----------
   三套手填的示例房源和三条只有标题的示例资讯,是老站内容进来之前用来看效果的。
   真内容到位之后它们只会混淆视听,所以收掉。

   只跑一次(settings 记标记),而且只删「还是原样」的那几条:
   房源按配图比对、资讯要求仍是示例图且正文极短 —— 姑姑要是已经改过、
   写过内容,那就是她的东西了,一律不碰。 */
{
  const MARK = 'demo_cleanup_v1';
  if (!db.prepare('SELECT value FROM settings WHERE key=?').get(MARK)) {
    const gone = [];
    const props = db.prepare(`DELETE FROM properties WHERE legacy_id IS NULL AND images IN (?,?,?)`)
      .run('["media/prop-albany-1.jpg"]', '["media/prop-albany-2.jpg"]', '["media/prop-dairyflat.jpg"]');
    if (props.changes) gone.push(`示例房源 ${props.changes} 套`);
    /* length(content) < 200:这三条只有标题,正文 19~87 字。
       真写过内容的不会这么短,也就碰不到。 */
    const news = db.prepare(`DELETE FROM news WHERE legacy_id IS NULL
      AND image IN ('media/news-1.jpg','media/news-2.jpg','media/news-3.jpg')
      AND length(COALESCE(content,'')) < 200`).run();
    if (news.changes) gone.push(`示例资讯 ${news.changes} 条`);
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(MARK, new Date().toISOString());
    if (gone.length) console.log(`已清理搭站期间的展示内容:${gone.join('、')}`);
  }
}

/* ---------- 老站内容(房源 / 经纪人 / 近期资讯) ----------
   放在最后:前面的专家、合作伙伴种子数据先落地,这里才好按姓名合并。 */
importLegacyContent(db);

};
