/**
 * db.js —— 数据访问层（双驱动）
 *  · 本地开发 / 传统服务器：未设置 DATABASE_URL 时使用 better-sqlite3，数据文件 ./data/course.db
 *  · Serverless（Vercel 等）：设置 DATABASE_URL 时使用 PostgreSQL（Neon / Vercel Postgres）
 * 对外统一为异步接口：all / get / run / exec / tx
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

/* 兼容 Vercel/Neon 可能注入的多种连接串变量名 */
const DATABASE_URL =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_PRISMA_URL ||
  '';
const USE_PG = /^postgres(ql)?:\/\//i.test(DATABASE_URL);

let sqlite = null;
let pool = null;

function hash(pwd) {
  return crypto.createHash('sha256').update(String(pwd)).digest('hex');
}

/* ? → $1,$2... 让同一套 SQL 在两种数据库上通用 */
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}

async function ensureDriver() {
  if (USE_PG) {
    if (!pool) {
      const { Pool } = require('pg');
      pool = new Pool({
        connectionString: DATABASE_URL,
        max: 3,
        ssl: /localhost|127\.0\.0\.1/.test(DATABASE_URL) ? false : { rejectUnauthorized: false }
      });
    }
    return;
  }
  if (!sqlite) {
    const Database = require('better-sqlite3');
    const dir = path.join(__dirname, 'data');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    sqlite = new Database(path.join(dir, 'course.db'));
    sqlite.pragma('journal_mode = WAL');
  }
}

async function exec(sqlText) {
  await ensureDriver();
  if (USE_PG) return pool.query(sqlText);
  return sqlite.exec(sqlText);
}

async function all(sql, params = []) {
  await ensureDriver();
  if (USE_PG) return (await pool.query(toPg(sql), params)).rows;
  return sqlite.prepare(sql).all(...params);
}

async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows[0] || null;
}

async function run(sql, params = []) {
  await ensureDriver();
  if (USE_PG) return { changes: (await pool.query(toPg(sql), params)).rowCount };
  return { changes: sqlite.prepare(sql).run(...params).changes };
}

/** 事务：fn 收到一个绑定在事务连接上的 { all, get, run } */
async function tx(fn) {
  await ensureDriver();
  if (USE_PG) {
    const client = await pool.connect();
    const q = {
      all: async (s, p = []) => (await client.query(toPg(s), p)).rows,
      get: async (s, p = []) => (await client.query(toPg(s), p)).rows[0] || null,
      run: async (s, p = []) => ({ changes: (await client.query(toPg(s), p)).rowCount })
    };
    try {
      await client.query('BEGIN');
      const out = await fn(q);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw e;
    } finally {
      client.release();
    }
  }

  sqlite.exec('BEGIN IMMEDIATE');
  const q = {
    all: async (s, p = []) => sqlite.prepare(s).all(...p),
    get: async (s, p = []) => sqlite.prepare(s).get(...p) || null,
    run: async (s, p = []) => ({ changes: sqlite.prepare(s).run(...p).changes })
  };
  try {
    const out = await fn(q);
    sqlite.exec('COMMIT');
    return out;
  } catch (e) {
    try { sqlite.exec('ROLLBACK'); } catch (_) {}
    throw e;
  }
}

/* ================= 建表 ================= */
const DDL_SQLITE = `
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  pwd         TEXT NOT NULL,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL,
  dept        TEXT,
  cls         TEXT,
  max_credit  REAL DEFAULT 24
);
CREATE TABLE IF NOT EXISTS courses (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  teacher   TEXT NOT NULL,
  dept      TEXT,
  type      TEXT,
  credit    REAL NOT NULL,
  hours     INTEGER,
  capacity  INTEGER NOT NULL,
  location  TEXT,
  intro     TEXT
);
CREATE TABLE IF NOT EXISTS course_times (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL,
  day       INTEGER NOT NULL,
  start     INTEGER NOT NULL,
  end_      INTEGER NOT NULL,
  FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS selections (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sid        TEXT NOT NULL,
  cid        TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (sid, cid),
  FOREIGN KEY (sid) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (cid) REFERENCES courses(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);`;

const DDL_PG = `
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  pwd         TEXT NOT NULL,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL,
  dept        TEXT,
  cls         TEXT,
  max_credit  REAL DEFAULT 24
);
CREATE TABLE IF NOT EXISTS courses (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  teacher   TEXT NOT NULL,
  dept      TEXT,
  type      TEXT,
  credit    REAL NOT NULL,
  hours     INTEGER,
  capacity  INTEGER NOT NULL,
  location  TEXT,
  intro     TEXT
);
CREATE TABLE IF NOT EXISTS course_times (
  id        BIGSERIAL PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  day       INTEGER NOT NULL,
  start     INTEGER NOT NULL,
  end_      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS selections (
  id         BIGSERIAL PRIMARY KEY,
  sid        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cid        TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (sid, cid)
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);`;

const SEED_USERS = [
  { id: 'admin',   pwd: 'admin123', name: '王教务', role: 'admin',   dept: '教务处',     cls: '',               max: 0 },
  { id: '2026001', pwd: '123456',   name: '张明',   role: 'student', dept: '计算机学院', cls: '软件工程2602班', max: 24 },
  { id: '2026002', pwd: '123456',   name: '李思',   role: 'student', dept: '计算机学院', cls: '软件工程2602班', max: 24 },
  { id: '2026003', pwd: '123456',   name: '王雪',   role: 'student', dept: '计算机学院', cls: '软件工程2602班', max: 24 },
  { id: '2026004', pwd: '123456',   name: '陈晨',   role: 'student', dept: '计算机学院', cls: '软件工程2602班', max: 24 },
  { id: '2026005', pwd: '123456',   name: '赵一鸣', role: 'student', dept: '计算机学院', cls: '软件工程2602班', max: 24 }
];

const SEED_COURSES = [
  { id: 'CN201', name: '计算机网络原理', teacher: '陈刚', dept: '计算机学院', type: '必修', credit: 3, hours: 48, capacity: 60, location: '教B-102', intro: '网络体系结构、TCP/IP 协议栈、路由交换与网络安全基础。', time: [[1,1,2],[3,3,4]] },
  { id: 'DS201', name: '数据结构与算法', teacher: '李伟', dept: '计算机学院', type: '必修', credit: 4, hours: 64, capacity: 60, location: '教A-201', intro: '线性表、栈与队列、树与图、查找排序及算法复杂度分析。', time: [[2,1,2],[4,3,4]] },
  { id: 'SE101', name: '软件工程', teacher: '孙倩', dept: '计算机学院', type: '必修', credit: 3, hours: 48, capacity: 70, location: '教A-401', intro: '软件过程模型、需求分析、UML 建模、项目计划与质量管理。', time: [[3,5,6],[5,1,2]] },
  { id: 'SE302', name: '软件设计与体系结构', teacher: '赵敏', dept: '计算机学院', type: '必修', credit: 3, hours: 48, capacity: 60, location: '教A-305', intro: '设计模式、分层架构、微服务与架构质量属性权衡。', time: [[2,3,4],[4,5,6]] },
  { id: 'SE301', name: '低代码开发实践', teacher: '郭佳', dept: '计算机学院', type: '选修', credit: 2, hours: 32, capacity: 40, location: '机房A-1', intro: '基于低代码平台快速搭建业务应用，表单、流程与数据建模。', time: [[1,5,6]] },
  { id: 'HM301', name: '鸿蒙应用开发', teacher: '林浩', dept: '计算机学院', type: '选修', credit: 2.5, hours: 40, capacity: 40, location: '机房A-2', intro: 'ArkTS 语言、声明式 UI、Stage 模型与 HarmonyOS 应用实战。', time: [[2,7,8],[4,7,8]] },
  { id: 'WD201', name: 'Web开发', teacher: '郭佳', dept: '计算机学院', type: '选修', credit: 2.5, hours: 40, capacity: 45, location: '机房A-1', intro: 'HTML/CSS/JavaScript、前后端交互与响应式页面开发。', time: [[1,7,8],[3,7,8]] },
  { id: 'SE303', name: '软件测试技术', teacher: '陈刚', dept: '计算机学院', type: '选修', credit: 2, hours: 32, capacity: 35, location: '教A-210', intro: '黑盒白盒测试方法、测试用例设计、自动化测试与缺陷管理。', time: [[5,5,6]] },
  { id: 'AI302', name: '智能体开发', teacher: '林浩', dept: '计算机学院', type: '选修', credit: 2, hours: 32, capacity: 40, location: '教A-502', intro: '大模型应用、提示词工程、工具调用与智能体编排实战。', time: [[3,9,10]] },
  { id: 'AD301', name: 'AIGC数字创意与交互设计开发', teacher: '苏晴', dept: '艺术学院', type: '选修', credit: 2, hours: 32, capacity: 40, location: '教A-512', intro: 'AIGC 工具链、创意生产流程与交互体验设计实践。', time: [[5,7,8]] },
  { id: 'PH101', name: '哲学通论', teacher: '张文', dept: '马克思主义学院', type: '公选', credit: 2, hours: 32, capacity: 120, location: '教E-101', intro: '哲学基本问题、中西哲学传统与辩证思维方法。', time: [[4,9,10]] }
];

const SEED_SELECTIONS = [
  ['2026001', 'DS201'], ['2026001', 'SE101'], ['2026001', 'CN201'], ['2026001', 'PH101'], ['2026001', 'SE303'],
  ['2026002', 'DS201'], ['2026002', 'SE302'], ['2026002', 'SE101'], ['2026002', 'AD301'],
  ['2026003', 'CN201'], ['2026003', 'WD201'], ['2026003', 'AI302'], ['2026003', 'PH101'],
  ['2026004', 'DS201'], ['2026004', 'HM301'], ['2026004', 'SE303'], ['2026004', 'SE301'],
  ['2026005', 'SE101'], ['2026005', 'SE302'], ['2026005', 'PH101'], ['2026005', 'AI302']
];

async function seed(q) {
  const row = await q.get('SELECT COUNT(*) AS n FROM users');
  if (Number(row.n) > 0) return false;

  for (const u of SEED_USERS) {
    await q.run(
      'INSERT INTO users (id,pwd,name,role,dept,cls,max_credit) VALUES (?,?,?,?,?,?,?)',
      [u.id, hash(u.pwd), u.name, u.role, u.dept, u.cls, u.max]
    );
  }
  for (const c of SEED_COURSES) {
    await q.run(
      'INSERT INTO courses (id,name,teacher,dept,type,credit,hours,capacity,location,intro) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [c.id, c.name, c.teacher, c.dept, c.type, c.credit, c.hours, c.capacity, c.location, c.intro]
    );
    for (const t of c.time) {
      await q.run('INSERT INTO course_times (course_id,day,start,end_) VALUES (?,?,?,?)', [c.id, t[0], t[1], t[2]]);
    }
  }
  const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
  for (const [sid, cid] of SEED_SELECTIONS) {
    await q.run('INSERT INTO selections (sid,cid,created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', [sid, cid, now]);
  }
  await q.run("INSERT INTO settings (key,value) VALUES ('open','1') ON CONFLICT (key) DO UPDATE SET value=excluded.value", []);
  await q.run("INSERT INTO settings (key,value) VALUES ('term','2026-2027学年 第一学期') ON CONFLICT (key) DO UPDATE SET value=excluded.value", []);
  return true;
}

let initPromise = null;

async function init() {
  if (!initPromise) {
    initPromise = (async () => {
      await exec(USE_PG ? DDL_PG : DDL_SQLITE);
      return tx(q => seed(q));
    })().catch(e => { initPromise = null; throw e; });
  }
  return initPromise;
}

async function resetDatabase() {
  await tx(async q => {
    await q.run('DELETE FROM selections');
    await q.run('DELETE FROM course_times');
    await q.run('DELETE FROM courses');
    await q.run('DELETE FROM users');
    await q.run('DELETE FROM settings');
    await seed(q);
  });
}

module.exports = { init, resetDatabase, hash, all, get, run, exec, tx, USE_PG };
