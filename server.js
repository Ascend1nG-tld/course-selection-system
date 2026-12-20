/**
 * server.js —— 课程选课管理系统后端（Express + SQLite）
 * 启动：node server.js  然后访问 http://localhost:3000
 */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { db, init, resetDatabase, hash } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/* ============ 启动时初始化数据库 ============ */
const created = init();
console.log(created ? '[db] 已初始化示例数据（11 门课程 / 5 名学生）' : '[db] 读取已有数据库');

/* ============ 工具函数 ============ */
const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function nowStr() {
  const d = new Date();
  const p = n => (n < 10 ? '0' + n : '' + n);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function getSetting(key, def) {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return row ? row.value : def;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
function isOpen() {
  return getSetting('open', '1') === '1';
}
function timesOf(cid) {
  return db.prepare('SELECT day,start,end_ FROM course_times WHERE course_id=? ORDER BY day,start').all(cid)
    .map(t => ({ day: t.day, start: t.start, end: t.end_ }));
}
function courseRow(c) {
  return {
    id: c.id, name: c.name, teacher: c.teacher, dept: c.dept, type: c.type,
    credit: Number(c.credit), hours: c.hours, capacity: c.capacity,
    location: c.location, intro: c.intro || '', time: timesOf(c.id)
  };
}
function allCourses() {
  return db.prepare('SELECT * FROM courses ORDER BY rowid').all().map(courseRow);
}
function enrolledCount(cid) {
  return db.prepare('SELECT COUNT(*) AS n FROM selections WHERE cid=?').get(cid).n;
}
function myCourses(sid) {
  return db.prepare(`SELECT c.* FROM selections s JOIN courses c ON c.id=s.cid WHERE s.sid=? ORDER BY s.id`).all(sid).map(courseRow);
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

/* ============ 会话（内存 token） ============ */
const sessions = new Map(); // token -> user id

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const uid = token && sessions.get(token);
  if (!uid) return res.status(401).json({ ok: false, msg: '登录已失效，请重新登录' });
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!user) return res.status(401).json({ ok: false, msg: '用户不存在' });
  req.user = user;
  req.token = token;
  next();
}
function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ ok: false, msg: '无权限，仅教务管理员可操作' });
  next();
}

/* ============ 登录 / 登出 ============ */
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ ok: false, msg: '请输入账号和密码' });
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(String(username).trim());
  if (!user || user.pwd !== hash(password)) return res.status(400).json({ ok: false, msg: '账号或密码错误' });

  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, user.id);
  res.json({ ok: true, token, user: publicUser(user) });
});

app.post('/api/logout', auth, (req, res) => {
  sessions.delete(req.token);
  res.json({ ok: true });
});

function publicUser(u) {
  return {
    id: u.id, name: u.name, role: u.role, dept: u.dept,
    cls: u.cls, maxCredit: Number(u.max_credit || 0)
  };
}

/* ============ 首屏数据（学生 / 管理员两套） ============ */
app.get('/api/bootstrap', auth, (req, res) => {
  const u = req.user;
  const term = getSetting('term', '2026-2027学年 第一学期');
  const open = isOpen();
  const courses = allCourses().map(c => ({ ...c, enrolled: enrolledCount(c.id) }));
  const timeText = {};
  courses.forEach(c => { timeText[c.id] = fmtTime(c); });

  if (u.role === 'admin') {
    const students = db.prepare("SELECT * FROM users WHERE role='student' ORDER BY id").all().map(s => {
      const list = myCourses(s.id);
      return {
        id: s.id, name: s.name, cls: s.cls, dept: s.dept,
        maxCredit: Number(s.max_credit), count: list.length, credits: creditsOf(list),
        courses: list.map(c => ({ id: c.id, name: c.name, type: c.type, credit: c.credit, timeText: fmtTime(c), location: c.location }))
      };
    });
    const totalSelections = db.prepare('SELECT COUNT(*) AS n FROM selections').get().n;
    const totalCap = courses.reduce((s, c) => s + c.capacity, 0);
    const hot = courses.slice().sort((a, b) => b.enrolled - a.enrolled).slice(0, 6)
      .map(c => ({ name: c.name, n: c.enrolled }));
    const deptMap = {};
    db.prepare('SELECT c.dept AS dept, COUNT(*) AS n FROM selections s JOIN courses c ON c.id=s.cid GROUP BY c.dept').all()
      .forEach(r => { deptMap[r.dept] = r.n; });
    const deptDist = Object.keys(deptMap).map(k => ({ dept: k, n: deptMap[k] })).sort((a, b) => b.n - a.n);
    const full = courses.filter(c => c.enrolled >= c.capacity).map(c => c.name);

    return res.json({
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
    });
  }

  // 学生
  const mine = myCourses(u.id);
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

  res.json({
    ok: true,
    user: publicUser(u), term, open,
    courses: list, timeText,
    stats: {
      count: mine.length, credits, maxCredit, byType,
      required: mine.filter(c => c.type === '必修').reduce((s, c) => s + Number(c.credit), 0)
    }
  });
});

/* ============ 学生：选课 / 退课 ============ */
const selectTx = db.transaction((sid, cid) => {
  const course = db.prepare('SELECT * FROM courses WHERE id=?').get(cid);
  if (!course) throw new Error('课程不存在');

  if (db.prepare('SELECT 1 FROM selections WHERE sid=? AND cid=?').get(sid, cid)) throw new Error('你已经选过这门课了');
  if (enrolledCount(cid) >= course.capacity) throw new Error(`《${course.name}》名额已满`);

  const mine = myCourses(sid);
  const cf = findConflict(courseRow(course), mine);
  if (cf) throw new Error(`与《${cf.name}》时间冲突，无法选课`);

  const student = db.prepare('SELECT * FROM users WHERE id=?').get(sid);
  const maxCredit = Number(student.max_credit || 24);
  if (creditsOf(mine) + Number(course.credit) > maxCredit) {
    throw new Error(`超出学分上限（${maxCredit} 学分），无法选课`);
  }

  db.prepare('INSERT INTO selections (sid,cid,created_at) VALUES (?,?,?)').run(sid, cid, nowStr());
  return course;
});

app.post('/api/selections', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ ok: false, msg: '仅学生可选课' });
  if (!isOpen()) return res.status(400).json({ ok: false, msg: '选课通道已关闭' });
  const cid = (req.body || {}).courseId;
  try {
    const course = selectTx(req.user.id, cid);
    res.json({ ok: true, msg: `选课成功：${course.name}` });
  } catch (e) {
    res.status(400).json({ ok: false, msg: e.message });
  }
});

app.delete('/api/selections/:cid', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ ok: false, msg: '仅学生可退课' });
  if (!isOpen()) return res.status(400).json({ ok: false, msg: '选课通道已关闭，无法退选' });
  const info = db.prepare('DELETE FROM selections WHERE sid=? AND cid=?').run(req.user.id, req.params.cid);
  if (!info.changes) return res.status(400).json({ ok: false, msg: '你没有选这门课' });
  res.json({ ok: true, msg: '已退选' });
});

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

app.post('/api/courses', auth, adminOnly, (req, res) => {
  try {
    const b = validateCourse(req.body, true);
    if (db.prepare('SELECT 1 FROM courses WHERE id=?').get(b.id)) throw new Error(`课程号 ${b.id} 已存在`);
    db.prepare(`INSERT INTO courses (id,name,teacher,dept,type,credit,hours,capacity,location,intro)
                VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      b.id, b.name, b.teacher, b.dept || '', b.type || '选修',
      Number(b.credit), Number(b.hours) || 0, Number(b.capacity),
      b.location || '', b.intro || ''
    );
    b.time.forEach(t => db.prepare('INSERT INTO course_times (course_id,day,start,end_) VALUES (?,?,?,?)').run(b.id, t.day, t.start, t.end));
    res.json({ ok: true, msg: '课程已新增' });
  } catch (e) {
    res.status(400).json({ ok: false, msg: e.message });
  }
});

app.put('/api/courses/:id', auth, adminOnly, (req, res) => {
  const id = req.params.id;
  try {
    const exist = db.prepare('SELECT * FROM courses WHERE id=?').get(id);
    if (!exist) throw new Error('课程不存在');
    const b = validateCourse({ ...req.body, id }, false);
    const n = enrolledCount(id);
    if (Number(b.capacity) < n) throw new Error(`容量不能小于已选人数（${n} 人）`);

    db.prepare(`UPDATE courses SET name=?,teacher=?,dept=?,type=?,credit=?,hours=?,capacity=?,location=?,intro=? WHERE id=?`).run(
      b.name, b.teacher, b.dept || '', b.type || '选修', Number(b.credit),
      Number(b.hours) || 0, Number(b.capacity), b.location || '', b.intro || '', id
    );
    db.prepare('DELETE FROM course_times WHERE course_id=?').run(id);
    b.time.forEach(t => db.prepare('INSERT INTO course_times (course_id,day,start,end_) VALUES (?,?,?,?)').run(id, t.day, t.start, t.end));
    res.json({ ok: true, msg: '课程已更新' });
  } catch (e) {
    res.status(400).json({ ok: false, msg: e.message });
  }
});

app.delete('/api/courses/:id', auth, adminOnly, (req, res) => {
  const id = req.params.id;
  const c = db.prepare('SELECT * FROM courses WHERE id=?').get(id);
  if (!c) return res.status(400).json({ ok: false, msg: '课程不存在' });
  db.prepare('DELETE FROM selections WHERE cid=?').run(id);
  db.prepare('DELETE FROM course_times WHERE course_id=?').run(id);
  db.prepare('DELETE FROM courses WHERE id=?').run(id);
  res.json({ ok: true, msg: `已删除课程：${c.name}` });
});

app.get('/api/courses/:id/roster', auth, adminOnly, (req, res) => {
  const c = db.prepare('SELECT * FROM courses WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ ok: false, msg: '课程不存在' });
  const rows = db.prepare(`SELECT s.sid, s.created_at, u.name, u.cls
                           FROM selections s JOIN users u ON u.id=s.sid
                           WHERE s.cid=? ORDER BY s.created_at`).all(c.id);
  res.json({
    ok: true,
    course: { ...courseRow(c), timeText: fmtTime(courseRow(c)) },
    roster: rows.map(r => ({ sid: r.sid, name: r.name, cls: r.cls, at: r.created_at }))
  });
});

/* ============ 管理端：系统设置 ============ */
app.put('/api/settings', auth, adminOnly, (req, res) => {
  const { open, term } = req.body || {};
  if (typeof open === 'boolean') setSetting('open', open ? '1' : '0');
  if (typeof term === 'string' && term.trim()) setSetting('term', term.trim());
  res.json({ ok: true, msg: '设置已保存' });
});

app.post('/api/admin/reset', auth, adminOnly, (req, res) => {
  resetDatabase();
  sessions.clear();
  res.json({ ok: true, msg: '已重置为初始数据，请重新登录' });
});

/* ============ 兜底 ============ */
app.use('/api', (req, res) => res.status(404).json({ ok: false, msg: '接口不存在' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`\n  课程选课管理系统已启动`);
  console.log(`  本地访问： http://localhost:${PORT}`);
  console.log(`  演示账号： 学生 2026001/123456   管理员 admin/admin123\n`);
});
