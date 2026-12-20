/**
 * db.js —— 数据库连接、建表与初始数据
 * 使用 better-sqlite3（同步 API，零配置，数据文件放在 ./data/course.db）
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'course.db'));
db.pragma('journal_mode = WAL');

function hash(pwd) {
  return crypto.createHash('sha256').update(String(pwd)).digest('hex');
}

function createTables() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id          TEXT PRIMARY KEY,           -- 学号 / 工号
    pwd         TEXT NOT NULL,              -- sha256 摘要
    name        TEXT NOT NULL,
    role        TEXT NOT NULL,              -- student | admin
    dept        TEXT,
    cls         TEXT,                       -- 班级
    max_credit  REAL DEFAULT 24
  );

  CREATE TABLE IF NOT EXISTS courses (
    id        TEXT PRIMARY KEY,             -- 课程号
    name      TEXT NOT NULL,
    teacher   TEXT NOT NULL,
    dept      TEXT,
    type      TEXT,                         -- 必修 / 选修 / 公选
    credit    REAL NOT NULL,
    hours     INTEGER,
    capacity  INTEGER NOT NULL,
    location  TEXT,
    intro     TEXT
  );

  CREATE TABLE IF NOT EXISTS course_times (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL,
    day       INTEGER NOT NULL,             -- 1~7 周一~周日
    start     INTEGER NOT NULL,             -- 开始节次
    end_      INTEGER NOT NULL,             -- 结束节次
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
  );
  `);
}

const SEED_USERS = [
  { id: 'admin',   pwd: 'admin123', name: '王教务', role: 'admin',   dept: '教务处',     cls: '',                 max: 0 },
  { id: '2026001', pwd: '123456',   name: '张明',   role: 'student', dept: '计算机学院', cls: '软件工程2602班',   max: 24 },
  { id: '2026002', pwd: '123456',   name: '李思',   role: 'student', dept: '计算机学院', cls: '软件工程2602班',   max: 24 },
  { id: '2026003', pwd: '123456',   name: '王雪',   role: 'student', dept: '计算机学院', cls: '软件工程2602班',   max: 24 },
  { id: '2026004', pwd: '123456',   name: '陈晨',   role: 'student', dept: '计算机学院', cls: '软件工程2602班',   max: 24 },
  { id: '2026005', pwd: '123456',   name: '赵一鸣', role: 'student', dept: '计算机学院', cls: '软件工程2602班',   max: 24 }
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

function seed() {
  const hasUser = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (hasUser > 0) return false;

  const insUser = db.prepare(
    'INSERT INTO users (id,pwd,name,role,dept,cls,max_credit) VALUES (@id,@pwd,@name,@role,@dept,@cls,@max)'
  );
  const insCourse = db.prepare(
    'INSERT INTO courses (id,name,teacher,dept,type,credit,hours,capacity,location,intro) VALUES (@id,@name,@teacher,@dept,@type,@credit,@hours,@capacity,@location,@intro)'
  );
  const insTime = db.prepare('INSERT INTO course_times (course_id,day,start,end_) VALUES (?,?,?,?)');
  const insSel = db.prepare('INSERT OR IGNORE INTO selections (sid,cid,created_at) VALUES (?,?,?)');

  const tx = db.transaction(() => {
    SEED_USERS.forEach(u => insUser.run({ ...u, pwd: hash(u.pwd) }));
    SEED_COURSES.forEach(c => {
      insCourse.run(c);
      c.time.forEach(t => insTime.run(c.id, t[0], t[1], t[2]));
    });
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
    SEED_SELECTIONS.forEach(([sid, cid]) => insSel.run(sid, cid, now));
    db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('open','1')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('term','2026-2027学年 第一学期')").run();
  });
  tx();
  return true;
}

function resetDatabase() {
  db.exec('DELETE FROM selections; DELETE FROM course_times; DELETE FROM courses; DELETE FROM users; DELETE FROM settings;');
  seed();
}

function init() {
  createTables();
  const created = seed();
  return created;
}

module.exports = { db, init, resetDatabase, hash };
