/**
 * app.js —— Express 应用（路由与业务逻辑）
 * 同时用于本地服务器（server.js）与 Serverless 部署（api/[...all].js）
 */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./db');

const { all, get, run, tx, hash } = db;
const SECRET = process.env.SESSION_SECRET || 'course-selection-demo-secret';

const app = express();
app.use(express.json());

/* 首页单独处理：给出边缘缓存头，让 CDN 直接回首页，不必每次进函数 */
app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'), {
    headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' }
  });
});

app.use(express.static(path.join(__dirname, 'public')));

/* 首屏请求可能早于数据库初始化完成，这里做一次性等待 */
app.use(async (req, res, next) => {
  try {
    await db.init();
    next();
  } catch (e) {
    res.status(500).json({ ok: false, msg: '数据库初始化失败：' + e.message });
  }
});

/* 写操作成功后让聚合缓存失效（选课/退课/改课/改设置） */
const BOOT_CACHE = new Map();
const BOOT_TTL = 15000;
function bootCacheGet(id) {
  const v = BOOT_CACHE.get(id);
  return v && Date.now() - v.at < BOOT_TTL ? v.body : null;
}
function bootCacheSet(id, body) {
  if (BOOT_CACHE.size > 200) BOOT_CACHE.clear();
  BOOT_CACHE.set(id, { at: Date.now(), body });
}
function bootCacheClear() { BOOT_CACHE.clear(); }

app.use('/api', (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) bootCacheClear(); });
  next();
});

/* 统一包装异步路由，异常转 500 */
const h = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  console.error('[error]', e);
  if (!res.headersSent) res.status(500).json({ ok: false, msg: '服务器错误：' + e.message });
});

/* ============ 工具函数 ============ */
const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function nowStr() {
  const d = new Date();
  const p = n => (n < 10 ? '0' + n : '' + n);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function getSettings(keys) {
  if (!keys.length) return {};
  const rows = await all(`SELECT key,value FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`, keys);
  const map = {};
  rows.forEach(r => { map[r.key] = r.value; });
  return map;
}
async function getSetting(key, def) {
  const map = await getSettings([key]);
  return map[key] !== undefined ? map[key] : def;
}
async function setSetting(key, value) {
  await run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value', [key, String(value)]);
}
async function isOpen() {
  return (await getSetting('open', '1')) === '1';
}
/* 把结果行转成前端用的课程对象（不含时间段） */
function rowToCourse(c, time) {
  return {
    id: c.id, name: c.name, teacher: c.teacher, dept: c.dept, type: c.type,
    credit: Number(c.credit), hours: c.hours, capacity: Number(c.capacity),
    location: c.location, intro: c.intro || '', time: time || []
  };
}
function mapTimes(rows) {
  const map = {};
  rows.forEach(t => {
    const id = t.course_id !== undefined ? t.course_id : t.cid;
    (map[id] = map[id] || []).push({ day: Number(t.day), start: Number(t.start), end: Number(t.end_) });
  });
  return map;
}
/* 一次取全部时间段（1 条 SQL），不再按课程逐条查 */
async function loadCourseTimes() {
  return mapTimes(await all('SELECT course_id,day,start,end_ FROM course_times ORDER BY course_id,day,start'));
}
/* 一次取全部课程的选课人数（1 条 SQL） */
async function loadEnrolledMap() {
  const rows = await all('SELECT cid, COUNT(*) AS n FROM selections GROUP BY cid');
  const map = {};
  rows.forEach(r => { map[r.cid] = Number(r.n); });
  return map;
}
/* 一次取全部选课关系（1 条 SQL），按学号分组 */
async function loadSelectionsByStudent() {
  const rows = await all('SELECT sid,cid FROM selections ORDER BY id');
  const map = {};
  rows.forEach(r => { (map[r.sid] = map[r.sid] || []).push(r.cid); });
  return map;
}
async function timesOf(cid) {
  const rows = await all('SELECT day,start,end_ FROM course_times WHERE course_id=? ORDER BY day,start', [cid]);
  return rows.map(t => ({ day: Number(t.day), start: Number(t.start), end: Number(t.end_) }));
}
async function courseRow(c) {
  return rowToCourse(c, await timesOf(c.id));
}
async function allCourses() {
  const [rows, timeMap] = await Promise.all([
    all('SELECT * FROM courses ORDER BY id'),
    loadCourseTimes()
  ]);
  return rows.map(c => rowToCourse(c, timeMap[c.id] || []));
}
async function enrolledCount(cid) {
  const row = await get('SELECT COUNT(*) AS n FROM selections WHERE cid=?', [cid]);
  return Number(row.n);
}
async function myCourses(sid) {
  const [rows, timeMap] = await Promise.all([
    all('SELECT c.* FROM selections s JOIN courses c ON c.id=s.cid WHERE s.sid=? ORDER BY s.id', [sid]),
    loadCourseTimes()
  ]);
  return rows.map(c => rowToCourse(c, timeMap[c.id] || []));
}
function overlap(a, b) {
  return a.day === b.day && a.start <= b.end && b.start <= a.end;
}
function findConflict(course, list) {
  for (const c of list) {
    if (c.id === course.id) continue;
    for (const t1 of course.time) for (const t2 of c.time) if (overlap(t1, t2)) return c;
  }
  return null;
}
function creditsOf(list) {
  return list.reduce((s, c) => s + Number(c.credit), 0);
}
function fmtTime(course) {
  return course.time.map(t => `${DAY_NAMES[t.day - 1]} 第${t.start}${t.end > t.start ? '-' + t.end : ''}节`).join(' / ');
}

/* ============ 无状态令牌（Serverless 多实例也能校验） ============ */
function sign(raw) {
  return crypto.createHmac('sha256', SECRET).update(raw).digest('hex').slice(0, 32);
}
function makeToken(uid) {
  const raw = `${uid}|${Date.now() + 7 * 24 * 3600 * 1000}`;
  return Buffer.from(raw, 'utf8').toString('base64url') + '.' + sign(raw);
}
function parseToken(token) {
  if (!token || token.indexOf('.') < 0) return null;
  const [b64, sig] = token.split('.');
  let raw;
  try { raw = Buffer.from(b64, 'base64url').toString('utf8'); } catch (_) { return null; }
  if (sign(raw) !== sig) return null;
  const [uid, exp] = raw.split('|');
  if (!uid || Number(exp) < Date.now()) return null;
  return uid;
}

/* 令牌 → 用户 的实例内短缓存：远程数据库一次查询就要几百毫秒，没必要每个请求都查 */
const USER_CACHE = new Map();
const USER_TTL = 20000;

const auth = h(async (req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const uid = parseToken(token);
  if (!uid) return res.status(401).json({ ok: false, msg: '登录已失效，请重新登录' });
  const hit = USER_CACHE.get(token);
  let user = hit && Date.now() - hit.at < USER_TTL ? hit.user : null;
  if (!user) {
    user = await get('SELECT * FROM users WHERE id=?', [uid]);
    if (user) {
      if (USER_CACHE.size > 500) USER_CACHE.clear();
      USER_CACHE.set(token, { at: Date.now(), user });
    }
  }
  if (!user) return res.status(401).json({ ok: false, msg: '用户不存在' });
  req.user = user;
  req.token = token;
  next();
});

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ ok: false, msg: '无权限，仅教务管理员可操作' });
  next();
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, role: u.role, dept: u.dept,
    cls: u.cls, maxCredit: Number(u.max_credit || 0)
  };
}

/* ============ 运行状态自检（无需登录） ============ */
app.get('/api/health', h(async (req, res) => {
  const u = await get('SELECT COUNT(*) AS n FROM users');
  const c = await get('SELECT COUNT(*) AS n FROM courses');
  const s = await get('SELECT COUNT(*) AS n FROM selections');
  res.json({
    ok: true,
    driver: db.USE_PG ? 'postgres' : 'sqlite',
    users: Number(u.n), courses: Number(c.n), selections: Number(s.n)
  });
}));

/* ============ 登录 / 登出 ============ */
app.post('/api/login', h(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ ok: false, msg: '请输入账号和密码' });
  const user = await get('SELECT * FROM users WHERE id=?', [String(username).trim()]);
  if (!user || user.pwd !== hash(password)) return res.status(400).json({ ok: false, msg: '账号或密码错误' });
  res.json({ ok: true, token: makeToken(user.id), user: publicUser(user) });
}));

app.post('/api/logout', auth, (req, res) => res.json({ ok: true }));

/* ============ 首屏数据（学生 / 管理员两套） ============ */
/* 优化点：原来按课程/学生逐条查，20 多条 SQL 串行（远程 PG 每条几百毫秒 → 整体 6 秒）。
   现在合并成 5~6 条批量 SQL 并行执行，并对同一用户在 15 秒内复用结果。 */
app.get('/api/bootstrap', auth, h(async (req, res) => {
  const u = req.user;
  const cached = bootCacheGet(u.id);
  if (cached) { res.set('X-Data-Cache', 'HIT'); return res.json(cached); }

  const [settings, courseRows, timeMap, enrolledMap, selRows] = await Promise.all([
    getSettings(['term', 'open']),
    all('SELECT * FROM courses ORDER BY id'),
    loadCourseTimes(),
    loadEnrolledMap(),
    all('SELECT sid,cid FROM selections ORDER BY id')
  ]);

  const term = settings.term || '2026-2027学年 第一学期';
  const open = (settings.open || '1') === '1';

  const courses = courseRows.map(c => {
    const item = rowToCourse(c, timeMap[c.id] || []);
    item.enrolled = enrolledMap[c.id] || 0;
    return item;
  });
  const byId = {};
  courses.forEach(c => { byId[c.id] = c; });
  const selByStudent = {};
  selRows.forEach(r => { (selByStudent[r.sid] = selByStudent[r.sid] || []).push(r.cid); });

  const timeText = {};
  courses.forEach(c => { timeText[c.id] = fmtTime(c); });

  if (u.role === 'admin') {
    const studentRows = await all("SELECT * FROM users WHERE role='student' ORDER BY id");
    const students = studentRows.map(s => {
      const list = (selByStudent[s.id] || []).map(cid => byId[cid]).filter(Boolean);
      return {
        id: s.id, name: s.name, cls: s.cls, dept: s.dept,
        maxCredit: Number(s.max_credit), count: list.length, credits: creditsOf(list),
        courses: list.map(c => ({ id: c.id, name: c.name, type: c.type, credit: c.credit, timeText: fmtTime(c), location: c.location }))
      };
    });
    const totalSelections = selRows.length;
    const totalCap = courses.reduce((s, c) => s + Number(c.capacity), 0);
    const hot = courses.slice().sort((a, b) => b.enrolled - a.enrolled).slice(0, 6)
      .map(c => ({ name: c.name, n: c.enrolled }));
    const deptMap = {};
    selRows.forEach(r => {
      const c = byId[r.cid];
      if (c) deptMap[c.dept] = (deptMap[c.dept] || 0) + 1;
    });
    const deptDist = Object.keys(deptMap).map(k => ({ dept: k, n: deptMap[k] })).sort((a, b) => b.n - a.n);
    const full = courses.filter(c => c.enrolled >= Number(c.capacity)).map(c => c.name);

    const payload = {
      ok: true,
      user: publicUser(u), term, open, courses, timeText,
      students,
      summary: {
        courseCount: courses.length,
        studentCount: students.length,
        selectionCount: totalSelections,
        avg: courses.length ? (totalSelections / courses.length).toFixed(1) : '0',
        capacityRate: totalCap ? Math.round(totalSelections / totalCap * 100) : 0,
        hot, deptDist, full
      }
    };
    bootCacheSet(u.id, payload);
    res.set('X-Data-Cache', 'MISS');
    return res.json(payload);
  }

  const mine = (selByStudent[u.id] || []).map(cid => byId[cid]).filter(Boolean);
  const maxCredit = Number(u.max_credit || 24);
  const credits = creditsOf(mine);
  const byType = { 必修: 0, 选修: 0, 公选: 0 };
  mine.forEach(c => { byType[c.type] = (byType[c.type] || 0) + Number(c.credit); });
  const selectedIds = new Set(mine.map(c => c.id));

  const list = courses.map(c => {
    const selected = selectedIds.has(c.id);
    const conflict = selected ? null : findConflict(c, mine);
    return {
      ...c,
      selected,
      conflict: conflict ? conflict.name : null,
      overCredit: credits + Number(c.credit) > maxCredit
    };
  });

  const payload = {
    ok: true,
    user: publicUser(u), term, open,
    courses: list, timeText,
    stats: {
      count: mine.length, credits, maxCredit, byType,
      required: mine.filter(c => c.type === '必修').reduce((s, c) => s + Number(c.credit), 0)
    }
  };
  bootCacheSet(u.id, payload);
  res.set('X-Data-Cache', 'MISS');
  res.json(payload);
}));

/* ============ 学生：选课 / 退课 ============ */
async function selectCourse(sid, cid) {
  return tx(async q => {
    // PostgreSQL 下锁住课程行，避免并发超选；SQLite 的写事务本身是串行的
    const course = db.USE_PG
      ? await q.get('SELECT * FROM courses WHERE id=? FOR UPDATE', [cid])
      : await q.get('SELECT * FROM courses WHERE id=?', [cid]);
    if (!course) throw new Error('课程不存在');

    if (await q.get('SELECT 1 AS x FROM selections WHERE sid=? AND cid=?', [sid, cid])) {
      throw new Error('你已经选过这门课了');
    }
    const cnt = Number((await q.get('SELECT COUNT(*) AS n FROM selections WHERE cid=?', [cid])).n);
    if (cnt >= Number(course.capacity)) throw new Error(`《${course.name}》名额已满`);

    const mineRows = await q.all('SELECT c.* FROM selections s JOIN courses c ON c.id=s.cid WHERE s.sid=? ORDER BY s.id', [sid]);
    const timeRows = await q.all(
      'SELECT t.course_id, t.day, t.start, t.end_ FROM course_times t JOIN selections s ON s.cid=t.course_id WHERE s.sid=?',
      [sid]
    );
    const timeMap = mapTimes(timeRows);
    const mine = mineRows.map(r => rowToCourse(r, timeMap[r.id] || []));

    const curTimes = (await q.all('SELECT day,start,end_ FROM course_times WHERE course_id=? ORDER BY day,start', [cid]))
      .map(t => ({ day: Number(t.day), start: Number(t.start), end: Number(t.end_) }));
    const cf = findConflict(rowToCourse(course, curTimes), mine);
    if (cf) throw new Error(`与《${cf.name}》时间冲突，无法选课`);

    const student = await q.get('SELECT * FROM users WHERE id=?', [sid]);
    const maxCredit = Number(student.max_credit || 24);
    if (creditsOf(mine) + Number(course.credit) > maxCredit) {
      throw new Error(`超出学分上限（${maxCredit} 学分），无法选课`);
    }

    await q.run('INSERT INTO selections (sid,cid,created_at) VALUES (?,?,?)', [sid, cid, nowStr()]);
    return course;
  });
}

app.post('/api/selections', auth, h(async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ ok: false, msg: '仅学生可选课' });
  if (!(await isOpen())) return res.status(400).json({ ok: false, msg: '选课通道已关闭' });
  const cid = (req.body || {}).courseId;
  try {
    const course = await selectCourse(req.user.id, cid);
    res.json({ ok: true, msg: `选课成功：${course.name}` });
  } catch (e) {
    res.status(400).json({ ok: false, msg: e.message });
  }
}));

app.delete('/api/selections/:cid', auth, h(async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ ok: false, msg: '仅学生可退课' });
  if (!(await isOpen())) return res.status(400).json({ ok: false, msg: '选课通道已关闭，无法退选' });
  const info = await run('DELETE FROM selections WHERE sid=? AND cid=?', [req.user.id, req.params.cid]);
  if (!info.changes) return res.status(400).json({ ok: false, msg: '你没有选这门课' });
  res.json({ ok: true, msg: '已退选' });
}));

/* ============ 管理端：课程维护 ============ */
function validateCourse(body, isNew) {
  const b = body || {};
  if (!b.name) throw new Error('请填写课程名称');
  if (!b.teacher) throw new Error('请填写任课教师');
  if (!(Number(b.credit) > 0)) throw new Error('学分必须大于 0');
  if (!(Number(b.capacity) > 0)) throw new Error('容量必须大于 0');
  if (!Array.isArray(b.time) || !b.time.length) throw new Error('请至少添加一个上课时间段');
  b.time.forEach(t => {
    if (!(t.start >= 1 && t.end <= 11 && t.end >= t.start)) throw new Error('上课时间段不合法');
  });
  if (isNew && !b.id) throw new Error('请填写课程号');
  return b;
}

app.post('/api/courses', auth, adminOnly, h(async (req, res) => {
  try {
    const b = validateCourse(req.body, true);
    if (await get('SELECT 1 AS x FROM courses WHERE id=?', [b.id])) throw new Error(`课程号 ${b.id} 已存在`);
    await tx(async q => {
      await q.run(`INSERT INTO courses (id,name,teacher,dept,type,credit,hours,capacity,location,intro)
                   VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [b.id, b.name, b.teacher, b.dept || '', b.type || '选修',
         Number(b.credit), Number(b.hours) || 0, Number(b.capacity), b.location || '', b.intro || '']);
      for (const t of b.time) {
        await q.run('INSERT INTO course_times (course_id,day,start,end_) VALUES (?,?,?,?)', [b.id, t.day, t.start, t.end]);
      }
    });
    res.json({ ok: true, msg: '课程已新增' });
  } catch (e) {
    res.status(400).json({ ok: false, msg: e.message });
  }
}));

app.put('/api/courses/:id', auth, adminOnly, h(async (req, res) => {
  const id = req.params.id;
  try {
    if (!(await get('SELECT * FROM courses WHERE id=?', [id]))) throw new Error('课程不存在');
    const b = validateCourse({ ...req.body, id }, false);
    const n = await enrolledCount(id);
    if (Number(b.capacity) < n) throw new Error(`容量不能小于已选人数（${n} 人）`);

    await tx(async q => {
      await q.run(`UPDATE courses SET name=?,teacher=?,dept=?,type=?,credit=?,hours=?,capacity=?,location=?,intro=? WHERE id=?`,
        [b.name, b.teacher, b.dept || '', b.type || '选修', Number(b.credit),
         Number(b.hours) || 0, Number(b.capacity), b.location || '', b.intro || '', id]);
      await q.run('DELETE FROM course_times WHERE course_id=?', [id]);
      for (const t of b.time) {
        await q.run('INSERT INTO course_times (course_id,day,start,end_) VALUES (?,?,?,?)', [id, t.day, t.start, t.end]);
      }
    });
    res.json({ ok: true, msg: '课程已更新' });
  } catch (e) {
    res.status(400).json({ ok: false, msg: e.message });
  }
}));

app.delete('/api/courses/:id', auth, adminOnly, h(async (req, res) => {
  const id = req.params.id;
  const c = await get('SELECT * FROM courses WHERE id=?', [id]);
  if (!c) return res.status(400).json({ ok: false, msg: '课程不存在' });
  await tx(async q => {
    await q.run('DELETE FROM selections WHERE cid=?', [id]);
    await q.run('DELETE FROM course_times WHERE course_id=?', [id]);
    await q.run('DELETE FROM courses WHERE id=?', [id]);
  });
  res.json({ ok: true, msg: `已删除课程：${c.name}` });
}));

app.get('/api/courses/:id/roster', auth, adminOnly, h(async (req, res) => {
  const c = await get('SELECT * FROM courses WHERE id=?', [req.params.id]);
  if (!c) return res.status(404).json({ ok: false, msg: '课程不存在' });
  const rows = await all(`SELECT s.sid, s.created_at, u.name, u.cls
                          FROM selections s JOIN users u ON u.id=s.sid
                          WHERE s.cid=? ORDER BY s.created_at`, [c.id]);
  const detail = await courseRow(c);
  res.json({
    ok: true,
    course: { ...detail, timeText: fmtTime(detail) },
    roster: rows.map(r => ({ sid: r.sid, name: r.name, cls: r.cls, at: r.created_at }))
  });
}));

/* ============ 管理端：系统设置 ============ */
app.put('/api/settings', auth, adminOnly, h(async (req, res) => {
  const { open, term } = req.body || {};
  if (typeof open === 'boolean') await setSetting('open', open ? '1' : '0');
  if (typeof term === 'string' && term.trim()) await setSetting('term', term.trim());
  res.json({ ok: true, msg: '设置已保存' });
}));

app.post('/api/admin/reset', auth, adminOnly, h(async (req, res) => {
  await db.resetDatabase();
  res.json({ ok: true, msg: '已重置为初始数据，请重新登录' });
}));

/* ============ 兜底 ============ */
app.use('/api', (req, res) => res.status(404).json({ ok: false, msg: '接口不存在' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html'), {
  headers: { 'Cache-Control': 'no-store' }
}));

module.exports = app;
