/* =====================================================================
 * app.js —— 前端逻辑（原生 JS，调用后端 REST API）
 * ===================================================================== */
(function () {
  'use strict';

  var DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  var SLOTS = [
    { n: 1, t: '08:00' }, { n: 2, t: '08:55' }, { n: 3, t: '10:00' }, { n: 4, t: '10:55' },
    { n: 5, t: '14:00' }, { n: 6, t: '14:55' }, { n: 7, t: '16:00' }, { n: 8, t: '16:55' },
    { n: 9, t: '19:00' }, { n: 10, t: '19:55' }, { n: 11, t: '20:50' }
  ];
  var COLORS = ['#3b5bdb', '#0ca678', '#e8590c', '#7048e8', '#1c7ed6', '#d6336c',
                '#0b7285', '#f08c00', '#1098ad', '#ae3ec9', '#2b8a3e', '#5f3dc4'];
  var TOKEN_KEY = 'course_system_token';
  var IS_FILE = location.protocol === 'file:';   // 直接双击打开的本地文件，没有后端

  var D = null;             // 后端返回的整页数据
  var state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    view: 'courses',
    kw: '', dept: '全部', type: '全部', onlyAvail: false,
    adminKw: '',
    modal: null, form: null, roster: null
  };

  /* ---------------- 基础工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, type) {
    var box = $('toast-box');
    if (!box) { box = document.createElement('div'); box.id = 'toast-box'; document.body.appendChild(box); }
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.innerHTML = (type === 'ok' ? '✓ ' : type === 'err' ? '! ' : '') + esc(msg);
    box.appendChild(el);
    setTimeout(function () { el.classList.add('out'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300); }, 2300);
  }
  function typeClass(t) { return t === '必修' ? 'b1' : (t === '选修' ? 'b2' : 'b3'); }
  function colorOf(cid) {
    var idx = 0;
    if (D) D.courses.forEach(function (c, i) { if (c.id === cid) idx = i; });
    return COLORS[idx % COLORS.length];
  }

  /* ---------------- API ---------------- */
  function api(path, method, body) {
    var opt = { method: method || 'GET', headers: {} };
    if (state.token) opt.headers['Authorization'] = 'Bearer ' + state.token;
    if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch('/api' + path, opt).then(function (r) {
      return r.json().catch(function () { return { ok: false, msg: '服务器返回异常' }; })
        .then(function (data) {
          if (r.status === 401) { logoutLocal(); throw new Error(data.msg || '登录已失效'); }
          if (!r.ok || data.ok === false) throw new Error(data.msg || '请求失败');
          return data;
        });
    }).catch(function (e) {
      if (e && e.name === 'TypeError') {
        throw new Error(IS_FILE
          ? '当前是本地文件，无法连接后端。请先启动服务（npm start），再访问 http://localhost:3000'
          : '无法连接后端服务，请确认服务已启动（npm start），且访问的是 http://localhost:3000');
      }
      throw e;
    });
  }

  function loadBootstrap() {
    return api('/bootstrap').then(function (data) { D = data; });
  }

  function logoutLocal() {
    state.token = ''; D = null; state.modal = null; state.form = null; state.roster = null;
    localStorage.removeItem(TOKEN_KEY);
    render();
  }

  function refresh(opt) {
    var silent = opt && opt.silent;
    return loadBootstrap().then(function () { render(); return true; })
      .catch(function (e) { if (!silent) toast(e.message, 'err'); return false; });
  }

  /* 先本地改数据、立刻重绘，再把后台同步交给 refresh({silent:true})，
     这样选课/退课不用干等一次全量接口 */
  function applyLocalSelect(cid, add) {
    if (!D || D.user.role !== 'student') return;
    var c = null;
    D.courses.forEach(function (x) { if (x.id === cid) c = x; });
    if (!c) return;
    var credit = Number(c.credit) || 0;
    c.selected = !!add;
    c.enrolled = Math.max(0, (Number(c.enrolled) || 0) + (add ? 1 : -1));
    if (D.stats) {
      D.stats.count = Math.max(0, (D.stats.count || 0) + (add ? 1 : -1));
      D.stats.credits = Math.max(0, (D.stats.credits || 0) + (add ? credit : -credit));
      D.stats.byType = D.stats.byType || {};
      D.stats.byType[c.type] = Math.max(0, (D.stats.byType[c.type] || 0) + (add ? credit : -credit));
    }
  }

  function showLoading(text) {
    var el = document.getElementById('boot-mask');
    if (!el) {
      el = document.createElement('div');
      el.id = 'boot-mask';
      el.style.cssText = 'position:fixed;inset:0;z-index:99;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(255,255,255,.86);font-size:14px;color:#5b6478;letter-spacing:.5px';
      document.body.appendChild(el);
    }
    el.textContent = text || '正在载入数据…';
    el.style.display = 'flex';
  }
  function hideLoading() {
    var el = document.getElementById('boot-mask');
    if (el) el.style.display = 'none';
  }

  /* ---------------- 登录页 ---------------- */
  function renderLogin() {
    return '' +
      '<div class="login-wrap">' +
        '<div class="login-left">' +
          '<div class="brand"><div class="brand-mark">🎓</div><span>课程选课管理系统</span></div>' +
          '<div class="login-hero">' +
            '<h1>让每一门课<br>都选得明明白白</h1>' +
            '<p>在线选课、课表生成、容量与时间冲突自动校验，学生与教务共用一套数据库，选课进度实时同步。</p>' +
            '<div class="login-feats">' +
              '<div class="feat"><i>✓</i>冲突检测</div>' +
              '<div class="feat"><i>✓</i>学分统计</div>' +
              '<div class="feat"><i>✓</i>可视课表</div>' +
              '<div class="feat"><i>✓</i>教务管理</div>' +
            '</div>' +
          '</div>' +
          '<div class="login-foot">软件工程2602班 · 课程设计作品 · Node + Express + SQLite</div>' +
        '</div>' +
        '<div class="login-right">' +
          '<div class="login-card">' +
            (IS_FILE
              ? '<div class="file-warn"><b>⚠️ 检测到你是直接双击打开的文件</b><br>' +
                '这种打开方式没有后端服务，登录会失败。请按下面步骤启动：<br>' +
                '1. 在本项目文件夹的地址栏输入 <code>cmd</code> 回车，打开命令提示符<br>' +
                '2. 执行 <code>npm install</code>（首次），再执行 <code>npm start</code><br>' +
                '3. 浏览器访问 <code>http://localhost:3000</code></div>'
              : '') +
            '<h2>账号登录</h2>' +
            '<div class="tip">请使用学号 / 工号登录系统</div>' +
            '<div class="field"><label>学号 / 工号</label><input type="text" id="login-id" placeholder="例如 2026001" autocomplete="off"></div>' +
            '<div class="field"><label>登录密码</label><input type="password" id="login-pwd" placeholder="请输入密码" autocomplete="off"></div>' +
            '<div class="login-err" id="login-err"></div>' +
            '<button class="btn-login" data-act="login">登 录</button>' +
            '<div class="demo-box">' +
              '<div class="dt">一键体验演示账号</div>' +
              '<div class="demo-btns">' +
                '<button class="demo-btn" data-act="demo" data-id="2026001" data-pwd="123456"><b>学生端</b>2026001 / 123456</button>' +
                '<button class="demo-btn" data-act="demo" data-id="admin" data-pwd="admin123"><b>管理端</b>admin / admin123</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function doLogin() {
    var id = (($('login-id') || {}).value || '').trim();
    var pwd = (($('login-pwd') || {}).value || '').trim();
    var err = $('login-err');
    if (!id || !pwd) { if (err) err.textContent = '请输入学号和密码'; return; }
    api('/login', 'POST', { username: id, password: pwd }).then(function (res) {
      state.token = res.token;
      localStorage.setItem(TOKEN_KEY, res.token);
      state.view = res.user.role === 'admin' ? 'dashboard' : 'courses';
      state.kw = ''; state.dept = '全部'; state.type = '全部'; state.onlyAvail = false;
      showLoading('正在载入数据…');
      return loadBootstrap().then(function () {
        hideLoading();
        render();
        toast('欢迎回来，' + res.user.name, 'ok');
      });
    }).catch(function (e) {
      if (err) err.textContent = e.message;
    });
  }

  /* ---------------- 主框架 ---------------- */
  function navItems() {
    if (D.user.role === 'admin') {
      return [{ k: 'dashboard', t: '数据概览' }, { k: 'manage', t: '课程管理' }, { k: 'students', t: '学生管理' }, { k: 'settings', t: '系统设置' }];
    }
    return [{ k: 'courses', t: '选课中心' }, { k: 'timetable', t: '我的课表' }, { k: 'mine', t: '我的选课' }, { k: 'profile', t: '个人中心' }];
  }

  function renderShell() {
    var u = D.user;
    var navs = navItems().map(function (n) {
      return '<button data-act="nav" data-val="' + n.k + '" class="' + (state.view === n.k ? 'on' : '') + '">' + n.t + '</button>';
    }).join('');
    var body = '';
    if (u.role === 'admin') {
      if (state.view === 'dashboard') body = renderDashboard();
      else if (state.view === 'manage') body = renderManage();
      else if (state.view === 'students') body = renderStudents();
      else body = renderSettings();
    } else {
      if (state.view === 'courses') body = renderCourseCenter();
      else if (state.view === 'timetable') body = renderTimetable();
      else if (state.view === 'mine') body = renderMine();
      else body = renderProfile();
    }
    return '' +
      '<header class="app-header"><div class="header-inner">' +
        '<div class="hd-brand"><div class="brand-mark">🎓</div><span class="t">选课系统</span></div>' +
        '<nav class="nav">' + navs + '</nav>' +
        '<div class="hd-user">' +
          '<div class="avatar">' + esc(u.name.charAt(0)) + '</div>' +
          '<div><div class="nm">' + esc(u.name) + '</div><div class="rl">' +
            (u.role === 'admin' ? '教务管理员' : '学生 · ' + esc(u.cls || '')) + '</div></div>' +
          '<button class="btn-ghost" data-act="logout">退出</button>' +
        '</div>' +
      '</div></header>' +
      '<main class="main">' + body + '</main>' +
      (state.modal ? renderModal() : '');
  }

  /* ---------------- 学生：选课中心 ---------------- */
  function renderCourseCenter() {
    var depts = ['全部'];
    D.courses.forEach(function (c) { if (depts.indexOf(c.dept) < 0) depts.push(c.dept); });
    var types = ['全部', '必修', '选修', '公选'];

    var list = D.courses.filter(function (c) {
      if (state.dept !== '全部' && c.dept !== state.dept) return false;
      if (state.type !== '全部' && c.type !== state.type) return false;
      if (state.kw) {
        var k = state.kw.toLowerCase();
        if ((c.name + ' ' + c.id + ' ' + c.teacher + ' ' + c.dept).toLowerCase().indexOf(k) < 0) return false;
      }
      if (state.onlyAvail) {
        if (c.selected) return false;
        if (c.enrolled >= c.capacity) return false;
      }
      return true;
    });

    var cards = list.map(courseCard).join('');
    if (!list.length) {
      cards = '<div class="empty-state" style="grid-column:1/-1"><div class="ei">🔍</div><p>没有符合筛选条件的课程，试试调整搜索或筛选条件</p></div>';
    }

    return '' +
      '<div class="page-head">' +
        '<div><h1>选课中心</h1><div class="sub">' + esc(D.term) + ' · ' + (D.open ? '选课进行中' : '选课已关闭') + '</div></div>' +
        '<div class="stat-chip">已选 ' + D.stats.credits + ' / ' + D.stats.maxCredit + ' 学分 · ' + D.stats.count + ' 门课</div>' +
      '</div>' +
      (D.open ? '' : '<div class="note" style="margin-bottom:18px">⚠️ <b>选课通道已关闭</b>，当前仅可查看课程信息，如需调整请联系教务处。</div>') +
      '<div class="filters">' +
        '<div class="search"><span>🔍</span><input type="text" id="kw-input" placeholder="搜索课程名称、课程号或教师" value="' + esc(state.kw) + '"></div>' +
        '<select id="f-dept">' + depts.map(function (d) {
          return '<option value="' + esc(d) + '"' + (state.dept === d ? ' selected' : '') + '>' + (d === '全部' ? '全部院系' : esc(d)) + '</option>';
        }).join('') + '</select>' +
        '<select id="f-type">' + types.map(function (t) {
          return '<option value="' + t + '"' + (state.type === t ? ' selected' : '') + '>' + (t === '全部' ? '全部类型' : t) + '</option>';
        }).join('') + '</select>' +
        '<label class="switch-lbl"><input type="checkbox" id="f-avail"' + (state.onlyAvail ? ' checked' : '') + '>只看可选</label>' +
      '</div>' +
      '<div class="course-grid">' + cards + '</div>';
  }

  function courseCard(c) {
    var taken = c.enrolled, full = taken >= c.capacity;
    var pct = Math.min(100, Math.round(taken / c.capacity * 100));
    var btn = '';

    if (c.selected && !D.open) btn = '<button class="btn btn-outline" disabled>已选（通道关闭）</button>';
    else if (c.selected) btn = '<button class="btn btn-danger" data-act="drop" data-val="' + c.id + '">退选</button>';
    else if (!D.open) btn = '<button class="btn btn-outline" disabled>选课已关闭</button>';
    else if (full) btn = '<button class="btn btn-outline" disabled>名额已满</button>';
    else if (c.conflict) btn = '<button class="btn btn-outline" disabled title="与《' + esc(c.conflict) + '》时间冲突">时间冲突</button>';
    else if (c.overCredit) btn = '<button class="btn btn-outline" disabled>超出学分上限</button>';
    else btn = '<button class="btn btn-primary" data-act="select" data-val="' + c.id + '">选课</button>';

    var status = c.selected ? '<span class="badge ok cc-status">已选</span>'
      : (full ? '<span class="badge danger cc-status">已满</span>' : '');
    var typeCls = c.type === '必修' ? '' : (c.type === '选修' ? 't2' : 't3');

    return '' +
      '<article class="course-card ' + typeCls + '">' +
        status +
        '<div class="cc-head"><span class="badge ' + typeClass(c.type) + '">' + c.type + '</span><span class="cc-id">' + esc(c.id) + '</span></div>' +
        '<h3>' + esc(c.name) + '</h3>' +
        '<div class="cc-meta">' + esc(c.teacher) + ' · ' + esc(c.dept) + '</div>' +
        '<div class="cc-line"><i>🕐</i><span>' + esc(D.timeText[c.id]) + '</span></div>' +
        '<div class="cc-line"><i>📍</i><span>' + esc(c.location) + '</span></div>' +
        '<div class="cap-wrap">' +
          '<div class="cap-bar"><i style="width:' + pct + '%" class="' + (full ? 'full' : '') + '"></i></div>' +
          '<div class="cap-txt"><span>已选 ' + taken + ' / ' + c.capacity + ' 人</span><span>' + pct + '%</span></div>' +
        '</div>' +
        '<div class="cc-foot"><span class="cc-credit"><b>' + c.credit + '</b> 学分 · ' + c.hours + ' 学时</span></div>' +
        '<div class="cc-actions">' + btn + '</div>' +
      '</article>';
  }

  /* ---------------- 学生：课表 ---------------- */
  function renderTimetable() {
    var mine = D.courses.filter(function (c) { return c.selected; });
    var map = {}, starts = {};
    mine.forEach(function (c) {
      c.time.forEach(function (t) {
        starts[t.day + '-' + t.start] = true;
        for (var s = t.start; s <= t.end; s++) map[t.day + '-' + s] = c;
      });
    });

    var rows = '';
    for (var s = 1; s <= 11; s++) {
      var tds = '';
      for (var d = 1; d <= 7; d++) {
        var key = d + '-' + s;
        if (starts[key]) {
          var c = map[key], block = null;
          c.time.forEach(function (t) { if (t.day === d && t.start === s) block = t; });
          var rs = block.end - block.start + 1;
          tds += '<td rowspan="' + rs + '" style="height:auto"><div class="tt-course" style="background:' + colorOf(c.id) + '"><b>' +
                 esc(c.name) + '</b><span>' + esc(c.teacher) + ' · ' + esc(c.location) + '</span></div></td>';
        } else if (map[key]) {
          /* 被上方 rowspan 覆盖 */
        } else {
          tds += '<td class="empty"></td>';
        }
      }
      rows += '<tr><td><div class="tt-slot"><b>第' + s + '节</b><span>' + SLOTS[s - 1].t + '</span></div></td>' + tds + '</tr>';
    }

    var head = '<tr><th class="slot-col">节次 / 时间</th>' + DAY_NAMES.map(function (d) { return '<th>' + d + '</th>'; }).join('') + '</tr>';
    var legend = mine.map(function (c) {
      return '<span><i style="background:' + colorOf(c.id) + '"></i>' + esc(c.name) + '</span>';
    }).join('');

    return '' +
      '<div class="page-head">' +
        '<div><h1>我的课表</h1><div class="sub">' + esc(D.term) + ' · 共 ' + mine.length + ' 门课程</div></div>' +
        '<div class="stat-chip">总学分 ' + D.stats.credits + '</div>' +
      '</div>' +
      (mine.length
        ? '<div class="tt-wrap"><table class="tt"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>' +
          '<div class="tt-legend">' + legend + '</div>'
        : '<div class="card empty-state"><div class="ei">📅</div><p>还没有选课，去选课中心挑几门课吧</p>' +
          '<div style="margin-top:16px"><button class="btn btn-primary" data-act="nav" data-val="courses">前往选课</button></div></div>');
  }

  /* ---------------- 学生：我的选课 ---------------- */
  function renderMine() {
    var mine = D.courses.filter(function (c) { return c.selected; });
    var st = D.stats;
    var rows = mine.map(function (c) {
      return '<tr>' +
        '<td><div class="td-name">' + esc(c.name) + '</div><div class="td-sub mono">' + esc(c.id) + '</div></td>' +
        '<td><span class="badge ' + typeClass(c.type) + '">' + c.type + '</span></td>' +
        '<td>' + esc(c.teacher) + '</td>' +
        '<td class="td-sub">' + esc(D.timeText[c.id]) + '</td>' +
        '<td>' + esc(c.location) + '</td>' +
        '<td><b>' + c.credit + '</b></td>' +
        '<td><button class="btn btn-sm btn-danger" data-act="drop" data-val="' + c.id + '" data-back="mine">退选</button></td>' +
      '</tr>';
    }).join('');

    return '' +
      '<div class="page-head">' +
        '<div><h1>我的选课</h1><div class="sub">已选 ' + st.count + ' 门 / 共 ' + st.credits + ' 学分（上限 ' + st.maxCredit + ' 学分）</div></div>' +
      '</div>' +
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="ico">📚</div><div class="lab">已选课程</div><div class="num">' + st.count + '<small>门</small></div></div>' +
        '<div class="stat-card"><div class="ico">🎯</div><div class="lab">已修学分</div><div class="num">' + st.credits + '<small>/ ' + st.maxCredit + '</small></div></div>' +
        '<div class="stat-card"><div class="ico">🧩</div><div class="lab">必修学分</div><div class="num">' + st.required + '<small>学分</small></div></div>' +
        '<div class="stat-card"><div class="ico">✨</div><div class="lab">选修 / 公选</div><div class="num">' +
          ((st.byType['选修'] || 0) + (st.byType['公选'] || 0)) + '<small>学分</small></div></div>' +
      '</div>' +
      (mine.length
        ? '<div class="table-wrap"><table class="data"><thead><tr>' +
            '<th>课程</th><th>类型</th><th>任课教师</th><th>上课时间</th><th>上课地点</th><th>学分</th><th>操作</th>' +
          '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<div class="card empty-state"><div class="ei">📝</div><p>你还没有选择任何课程</p>' +
          '<div style="margin-top:16px"><button class="btn btn-primary" data-act="nav" data-val="courses">去选课</button></div></div>');
  }

  /* ---------------- 学生：个人中心 ---------------- */
  function renderProfile() {
    var u = D.user, st = D.stats;
    var pct = st.maxCredit ? Math.round(st.credits / st.maxCredit * 100) : 0;
    return '' +
      '<div class="page-head"><div><h1>个人中心</h1><div class="sub">学籍信息与选课进度</div></div></div>' +
      '<div class="two-col">' +
        '<div class="panel">' +
          '<h3>基本信息</h3><div class="p-sub">信息由教务系统同步，如有错误请联系教务处</div>' +
          '<div class="list-item"><div class="li-av">' + esc(u.name.charAt(0)) + '</div><div>' +
            '<div class="td-name" style="font-size:15px">' + esc(u.name) + '</div><div class="td-sub">' + esc(u.cls) + '</div></div></div>' +
          '<div class="kv"><span>学号</span><b class="mono">' + esc(u.id) + '</b></div>' +
          '<div class="kv"><span>院系</span><b>' + esc(u.dept) + '</b></div>' +
          '<div class="kv"><span>班级</span><b>' + esc(u.cls) + '</b></div>' +
          '<div class="kv"><span>当前学期</span><b>' + esc(D.term) + '</b></div>' +
          '<div class="kv"><span>已选课程</span><b>' + st.count + ' 门</b></div>' +
        '</div>' +
        '<div class="panel">' +
          '<h3>学分进度</h3><div class="p-sub">本学期选课学分 / 学分上限</div>' +
          '<div style="font-size:34px;font-weight:800;letter-spacing:-1px;margin-bottom:4px">' + st.credits +
            '<span style="font-size:15px;color:var(--ink3);font-weight:500"> / ' + st.maxCredit + ' 学分</span></div>' +
          '<div class="cap-bar" style="height:8px;margin:14px 0 10px"><i style="width:' + pct + '%"></i></div>' +
          '<div style="font-size:12.5px;color:var(--ink3);margin-bottom:18px">已使用选课额度 ' + pct + '%，剩余 ' + (st.maxCredit - st.credits) + ' 学分</div>' +
          '<div class="note">选课校验由服务端事务完成：<b>时间冲突</b>、<b>课程容量</b>、<b>学分上限</b>、<b>重复选课</b>，任一不满足都会被拒绝。</div>' +
        '</div>' +
      '</div>';
  }

  /* ---------------- 管理端：概览 ---------------- */
  function renderDashboard() {
    var s = D.summary;
    var maxHot = s.hot.length ? Math.max.apply(null, s.hot.map(function (x) { return x.n; })) : 1;
    var maxDept = s.deptDist.length ? Math.max.apply(null, s.deptDist.map(function (x) { return x.n; })) : 1;

    return '' +
      '<div class="page-head">' +
        '<div><h1>数据概览</h1><div class="sub">' + esc(D.term) + ' · 选课状态 ' +
          (D.open ? '<span style="color:var(--ok)">开放中</span>' : '<span style="color:var(--danger)">已关闭</span>') + '</div></div>' +
        '<div class="stat-chip">容量利用率 ' + s.capacityRate + '%</div>' +
      '</div>' +
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="ico">📘</div><div class="lab">开设课程</div><div class="num">' + s.courseCount + '<small>门</small></div></div>' +
        '<div class="stat-card"><div class="ico">🧑‍🎓</div><div class="lab">在册学生</div><div class="num">' + s.studentCount + '<small>人</small></div></div>' +
        '<div class="stat-card"><div class="ico">✅</div><div class="lab">选课人次</div><div class="num">' + s.selectionCount + '<small>条</small></div></div>' +
        '<div class="stat-card"><div class="ico">📈</div><div class="lab">平均选课</div><div class="num">' + s.avg + '<small>人/门</small></div></div>' +
      '</div>' +
      '<div class="two-col">' +
        '<div class="panel"><h3>热门课程 TOP 6</h3><div class="p-sub">按当前选课人数排序</div>' +
          s.hot.map(function (x) {
            return '<div class="bar-row"><div class="bn" title="' + esc(x.name) + '">' + esc(x.name) + '</div>' +
              '<div class="bar-track"><i style="width:' + Math.max(4, Math.round(x.n / maxHot * 100)) + '%"></i></div>' +
              '<div class="bv">' + x.n + ' 人</div></div>';
          }).join('') +
        '</div>' +
        '<div class="panel"><h3>院系选课分布</h3><div class="p-sub">各院系课程被选人次</div>' +
          s.deptDist.map(function (x) {
            return '<div class="bar-row"><div class="bn" style="width:104px" title="' + esc(x.dept) + '">' + esc(x.dept) + '</div>' +
              '<div class="bar-track"><i style="width:' + Math.max(4, Math.round(x.n / maxDept * 100)) + '%;background:linear-gradient(90deg,#0ca678,#48d5a8)"></i></div>' +
              '<div class="bv">' + x.n + '</div></div>';
          }).join('') +
          '<div class="note" style="margin-top:16px">共 ' + s.full.length + ' 门课程已满员' +
            (s.full.length ? '：' + s.full.map(esc).join('、') : '') + '。</div>' +
        '</div>' +
      '</div>';
  }

  /* ---------------- 管理端：课程管理 ---------------- */
  function renderManage() {
    var kw = state.adminKw.toLowerCase();
    var list = D.courses.filter(function (c) {
      if (!kw) return true;
      return (c.name + ' ' + c.id + ' ' + c.teacher + ' ' + c.dept).toLowerCase().indexOf(kw) >= 0;
    });
    var rows = list.map(function (c) {
      var n = c.enrolled, full = n >= c.capacity;
      return '<tr>' +
        '<td><div class="td-name">' + esc(c.name) + '</div><div class="td-sub mono">' + esc(c.id) + '</div></td>' +
        '<td><span class="badge ' + typeClass(c.type) + '">' + c.type + '</span></td>' +
        '<td>' + esc(c.teacher) + '</td>' +
        '<td class="td-sub">' + esc(c.dept) + '</td>' +
        '<td>' + c.credit + '</td>' +
        '<td class="td-sub">' + esc(D.timeText[c.id]) + '</td>' +
        '<td><span class="badge ' + (full ? 'danger' : 'gray') + '">' + n + '/' + c.capacity + '</span></td>' +
        '<td style="white-space:nowrap">' +
          '<button class="btn btn-sm btn-outline" data-act="roster" data-val="' + c.id + '">名单</button> ' +
          '<button class="btn btn-sm btn-outline" data-act="edit" data-val="' + c.id + '">编辑</button> ' +
          '<button class="btn btn-sm btn-danger" data-act="del" data-val="' + c.id + '">删除</button>' +
        '</td></tr>';
    }).join('');

    return '' +
      '<div class="page-head">' +
        '<div><h1>课程管理</h1><div class="sub">共 ' + D.courses.length + ' 门课程 · 选课人次 ' + D.summary.selectionCount + '</div></div>' +
        '<button class="btn btn-primary" data-act="new">＋ 新增课程</button>' +
      '</div>' +
      '<div class="toolbar">' +
        '<div class="search" style="position:relative;flex:1;min-width:240px;max-width:360px">' +
          '<span style="position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--ink3)">🔍</span>' +
          '<input type="text" id="admin-kw" placeholder="搜索课程 / 教师" value="' + esc(state.adminKw) + '" style="padding-left:36px">' +
        '</div>' +
      '</div>' +
      '<div class="table-wrap"><table class="data"><thead><tr>' +
        '<th>课程</th><th>类型</th><th>教师</th><th>开课院系</th><th>学分</th><th>上课时间</th><th>选课/容量</th><th>操作</th>' +
      '</tr></thead><tbody>' + (rows || '<tr><td colspan="8"><div class="empty-state"><div class="ei">📭</div><p>没有匹配的课程</p></div></td></tr>') + '</tbody></table></div>';
  }

  /* ---------------- 管理端：学生管理 ---------------- */
  function renderStudents() {
    var rows = D.students.map(function (u) {
      return '<tr>' +
        '<td class="mono">' + esc(u.id) + '</td>' +
        '<td><div class="td-name">' + esc(u.name) + '</div></td>' +
        '<td>' + esc(u.cls) + '</td>' +
        '<td class="td-sub">' + esc(u.dept) + '</td>' +
        '<td>' + u.count + ' 门</td>' +
        '<td><b>' + u.credits + '</b> / ' + u.maxCredit + '</td>' +
        '<td><button class="btn btn-sm btn-outline" data-act="stu-courses" data-val="' + u.id + '">查看课表</button></td>' +
      '</tr>';
    }).join('');
    return '' +
      '<div class="page-head"><div><h1>学生管理</h1><div class="sub">共 ' + D.students.length + ' 名在册学生</div></div></div>' +
      '<div class="table-wrap"><table class="data"><thead><tr>' +
        '<th>学号</th><th>姓名</th><th>班级</th><th>院系</th><th>已选课程</th><th>已选学分</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  /* ---------------- 管理端：系统设置 ---------------- */
  function renderSettings() {
    return '' +
      '<div class="page-head"><div><h1>系统设置</h1><div class="sub">选课通道与数据库管理</div></div></div>' +
      '<div class="two-col">' +
        '<div class="panel">' +
          '<h3>选课通道</h3><div class="p-sub">关闭后学生端只能查看课程，无法提交选课与退选</div>' +
          '<div class="list-item" style="border:none;padding-left:0">' +
            '<div style="flex:1"><div class="td-name">允许学生选课</div><div class="td-sub">当前状态：' +
              (D.open ? '<span style="color:var(--ok)">开放中</span>' : '<span style="color:var(--danger)">已关闭</span>') + '</div></div>' +
            '<button class="btn btn-sm ' + (D.open ? 'btn-danger' : 'btn-primary') + '" data-act="toggle-open">' +
              (D.open ? '关闭选课' : '开放选课') + '</button>' +
          '</div>' +
          '<div style="margin-top:18px"><label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:6px;font-weight:500">当前学期名称</label>' +
            '<div style="display:flex;gap:10px"><input type="text" id="term-input" value="' + esc(D.term) + '">' +
            '<button class="btn btn-outline" data-act="save-term" style="white-space:nowrap">保存</button></div></div>' +
        '</div>' +
        '<div class="panel">' +
          '<h3>数据库</h3><div class="p-sub">数据保存在 data/course.db（SQLite），所有操作实时入库</div>' +
          '<div class="note">当前共有 <b>' + D.courses.length + '</b> 门课程、<b>' + D.summary.selectionCount +
            '</b> 条选课记录、<b>' + D.students.length + '</b> 名学生。重置会清空并恢复初始数据。</div>' +
          '<button class="btn btn-danger" style="margin-top:16px;width:100%" data-act="reset">重置为初始数据</button>' +
        '</div>' +
      '</div>';
  }

  /* ---------------- 弹窗 ---------------- */
  function renderModal() {
    var m = state.modal;

    if (m.type === 'course') {
      var f = state.form;
      var depts = ['计算机学院', '数学学院', '外国语学院', '体育学院', '艺术学院', '商学院', '马克思主义学院'];
      var times = f.time.map(function (t, i) {
        return '<div class="time-row" data-idx="' + i + '">' +
          '<select data-t="day">' + DAY_NAMES.map(function (d, di) {
            return '<option value="' + (di + 1) + '"' + (t.day === di + 1 ? ' selected' : '') + '>' + d + '</option>';
          }).join('') + '</select>' +
          '<select data-t="start">' + SLOTS.map(function (s) {
            return '<option value="' + s.n + '"' + (t.start === s.n ? ' selected' : '') + '>第' + s.n + '节</option>';
          }).join('') + '</select>' +
          '<select data-t="end">' + SLOTS.map(function (s) {
            return '<option value="' + s.n + '"' + (t.end === s.n ? ' selected' : '') + '>第' + s.n + '节</option>';
          }).join('') + '</select>' +
          '<button class="rm" data-act="rm-time" data-val="' + i + '" type="button">✕</button>' +
        '</div>';
      }).join('');

      return '' +
        '<div class="overlay" data-act="overlay"><div class="modal">' +
          '<div class="modal-head"><h2>' + (m.isNew ? '新增课程' : '编辑课程') + '</h2>' +
            '<button class="modal-close" data-act="close-modal">✕</button></div>' +
          '<div class="modal-body"><div class="form-grid">' +
            '<div class="fg"><label>课程号</label><input type="text" id="c-id" value="' + esc(f.id) + '" ' +
              (m.isNew ? 'placeholder="如 CS301"' : 'disabled') + '></div>' +
            '<div class="fg"><label>课程名称</label><input type="text" id="c-name" value="' + esc(f.name) + '" placeholder="如 编译原理"></div>' +
            '<div class="fg"><label>任课教师</label><input type="text" id="c-teacher" value="' + esc(f.teacher) + '" placeholder="教师姓名"></div>' +
            '<div class="fg"><label>开课院系</label><select id="c-dept">' +
              depts.map(function (d) { return '<option' + (f.dept === d ? ' selected' : '') + '>' + d + '</option>'; }).join('') +
              (depts.indexOf(f.dept) < 0 ? '<option selected>' + esc(f.dept) + '</option>' : '') + '</select></div>' +
            '<div class="fg"><label>课程类型</label><select id="c-type">' +
              ['必修', '选修', '公选'].map(function (t) { return '<option' + (f.type === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') +
              '</select></div>' +
            '<div class="fg"><label>学分</label><input type="number" id="c-credit" step="0.5" min="0.5" value="' + f.credit + '"></div>' +
            '<div class="fg"><label>学时</label><input type="number" id="c-hours" min="8" step="8" value="' + f.hours + '"></div>' +
            '<div class="fg"><label>容量（人数）</label><input type="number" id="c-capacity" min="1" value="' + f.capacity + '"></div>' +
            '<div class="fg full"><label>上课地点</label><input type="text" id="c-location" value="' + esc(f.location) + '" placeholder="如 教A-201"></div>' +
            '<div class="fg full"><label>上课时间</label>' + times +
              '<button class="btn btn-sm btn-outline" data-act="add-time" type="button" style="margin-top:2px">＋ 添加时间段</button></div>' +
            '<div class="fg full"><label>课程简介</label><textarea id="c-desc" rows="2" placeholder="简要介绍课程内容">' + esc(f.intro || '') + '</textarea></div>' +
          '</div></div>' +
          '<div class="modal-foot"><button class="btn btn-outline" data-act="close-modal">取消</button>' +
            '<button class="btn btn-primary" data-act="save-course">保存</button></div>' +
        '</div></div>';
    }

    if (m.type === 'roster') {
      var r = state.roster;
      if (!r) return '<div class="overlay"><div class="modal"><div class="modal-body">加载中…</div></div></div>';
      var list = r.roster.map(function (x) {
        return '<div class="list-item"><div class="li-av">' + esc(x.name.charAt(0)) + '</div>' +
          '<div style="flex:1"><div class="td-name">' + esc(x.name) + ' <span class="td-sub mono">' + esc(x.sid) + '</span></div>' +
          '<div class="td-sub">' + esc(x.cls) + ' · 选课时间 ' + esc(x.at) + '</div></div></div>';
      }).join('');
      return '' +
        '<div class="overlay" data-act="overlay"><div class="modal">' +
          '<div class="modal-head"><h2>选课名单 · ' + esc(r.course.name) + '</h2>' +
            '<button class="modal-close" data-act="close-modal">✕</button></div>' +
          '<div class="modal-body">' +
            '<div class="note" style="margin-bottom:14px">共 <b>' + r.roster.length + '</b> 人 / 容量 ' +
              r.course.capacity + ' 人 · ' + esc(r.course.timeText) + '</div>' +
            (list || '<div class="empty-state" style="padding:30px"><div class="ei">👥</div><p>暂时还没有学生选这门课</p></div>') +
          '</div>' +
          '<div class="modal-foot"><button class="btn btn-outline" data-act="close-modal">关闭</button></div>' +
        '</div></div>';
    }

    if (m.type === 'stuCourses') {
      var stu = null;
      D.students.forEach(function (s) { if (s.id === m.sid) stu = s; });
      if (!stu) return '';
      var items = stu.courses.map(function (c) {
        return '<div class="list-item"><div class="li-av" style="background:' + colorOf(c.id) + '1a;color:' + colorOf(c.id) + '">' +
          esc(c.name.charAt(0)) + '</div>' +
          '<div style="flex:1"><div class="td-name">' + esc(c.name) + ' <span class="td-sub mono">' + esc(c.id) + '</span></div>' +
          '<div class="td-sub">' + esc(c.timeText) + ' · ' + esc(c.location) + '</div></div>' +
          '<span class="badge ' + typeClass(c.type) + '">' + c.credit + ' 学分</span></div>';
      }).join('');
      return '' +
        '<div class="overlay" data-act="overlay"><div class="modal">' +
          '<div class="modal-head"><h2>' + esc(stu.name) + ' 的选课</h2>' +
            '<button class="modal-close" data-act="close-modal">✕</button></div>' +
          '<div class="modal-body">' +
            '<div class="note" style="margin-bottom:14px">' + esc(stu.cls) + ' · 已选 <b>' + stu.count + '</b> 门 / <b>' +
              stu.credits + '</b> 学分（上限 ' + stu.maxCredit + '）</div>' +
            (items || '<div class="empty-state" style="padding:30px"><div class="ei">📭</div><p>该学生暂未选课</p></div>') +
          '</div>' +
          '<div class="modal-foot"><button class="btn btn-outline" data-act="close-modal">关闭</button></div>' +
        '</div></div>';
    }
    return '';
  }

  /* ---------------- 渲染入口 ---------------- */
  function render() {
    var app = $('app');
    if (!D) { app.innerHTML = renderLogin(); return; }
    app.innerHTML = renderShell();
  }

  /* ================= 业务动作 ================= */
  function selectCourse(cid) {
    api('/selections', 'POST', { courseId: cid })
      .then(function (r) {
        applyLocalSelect(cid, true);
        render();
        toast(r.msg, 'ok');
        refresh({ silent: true });
      })
      .catch(function (e) { toast(e.message, 'err'); });
  }

  function dropCourse(cid, back) {
    api('/selections/' + encodeURIComponent(cid), 'DELETE')
      .then(function (r) {
        applyLocalSelect(cid, false);
        if (back === 'mine') state.view = 'mine';
        render();
        toast(r.msg, 'ok');
        refresh({ silent: true });
      })
      .catch(function (e) { toast(e.message, 'err'); });
  }

  function openCourseForm(cid) {
    if (cid) {
      var c = null;
      D.courses.forEach(function (x) { if (x.id === cid) c = x; });
      if (!c) return;
      state.form = {
        id: c.id, name: c.name, teacher: c.teacher, dept: c.dept, type: c.type,
        credit: c.credit, hours: c.hours, capacity: c.capacity,
        location: c.location, intro: c.intro || '',
        time: c.time.map(function (t) { return { day: t.day, start: t.start, end: t.end }; })
      };
      state.modal = { type: 'course', isNew: false };
    } else {
      state.form = {
        id: '', name: '', teacher: '', dept: '计算机学院', type: '选修',
        credit: 2, hours: 32, capacity: 40, location: '', intro: '',
        time: [{ day: 1, start: 1, end: 2 }]
      };
      state.modal = { type: 'course', isNew: true };
    }
    render();
  }

  function syncForm() {
    var f = state.form;
    if (!f) return;
    var g = function (id) { var el = $(id); return el ? el.value : ''; };
    f.id = g('c-id').trim();
    f.name = g('c-name').trim();
    f.teacher = g('c-teacher').trim();
    f.dept = g('c-dept');
    f.type = g('c-type');
    f.credit = parseFloat(g('c-credit')) || 0;
    f.hours = parseInt(g('c-hours'), 10) || 0;
    f.capacity = parseInt(g('c-capacity'), 10) || 0;
    f.location = g('c-location').trim();
    f.intro = g('c-desc');
    var rows = document.querySelectorAll('.time-row');
    var arr = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      arr.push({
        day: parseInt(r.querySelector('[data-t="day"]').value, 10),
        start: parseInt(r.querySelector('[data-t="start"]').value, 10),
        end: parseInt(r.querySelector('[data-t="end"]').value, 10)
      });
    }
    if (arr.length) f.time = arr;
  }

  function saveCourse() {
    syncForm();
    var f = state.form;
    var isNew = state.modal.isNew;
    var payload = {
      name: f.name, teacher: f.teacher, dept: f.dept, type: f.type,
      credit: f.credit, hours: f.hours, capacity: f.capacity,
      location: f.location, intro: f.intro, time: f.time
    };
    var req;
    if (isNew) { payload.id = f.id; req = api('/courses', 'POST', payload); }
    else { req = api('/courses/' + encodeURIComponent(f.id), 'PUT', payload); }

    req.then(function (r) {
      state.modal = null; state.form = null;
      render();
      toast(r.msg, 'ok');
      refresh({ silent: true });
    }).catch(function (e) { toast(e.message, 'err'); });
  }

  function delCourse(cid) {
    var c = null;
    D.courses.forEach(function (x) { if (x.id === cid) c = x; });
    if (!c) return;
    if (!confirm('确定删除《' + c.name + '》吗？' + (c.enrolled ? '该课程已有 ' + c.enrolled + ' 名学生选课，删除后选课记录一并清除。' : ''))) return;
    api('/courses/' + encodeURIComponent(cid), 'DELETE')
      .then(function (r) { render(); toast(r.msg, 'ok'); refresh({ silent: true }); })
      .catch(function (e) { toast(e.message, 'err'); });
  }

  function openRoster(cid) {
    state.modal = { type: 'roster' };
    state.roster = null;
    render();
    api('/courses/' + encodeURIComponent(cid) + '/roster')
      .then(function (data) { state.roster = data; render(); })
      .catch(function (e) { toast(e.message, 'err'); state.modal = null; render(); });
  }

  /* ================= 事件绑定 ================= */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    var val = t.getAttribute('data-val');

    switch (act) {
      case 'demo':
        if ($('login-id')) $('login-id').value = t.getAttribute('data-id');
        if ($('login-pwd')) $('login-pwd').value = t.getAttribute('data-pwd');
        doLogin();
        break;
      case 'login':
        doLogin();
        break;
      case 'logout':
        api('/logout', 'POST').catch(function () {}).then(logoutLocal);
        break;
      case 'nav':
        state.view = val; state.modal = null; state.roster = null;
        render();
        break;
      case 'select':
        selectCourse(val);
        break;
      case 'drop':
        dropCourse(val, t.getAttribute('data-back'));
        break;
      case 'new':
        openCourseForm(null);
        break;
      case 'edit':
        openCourseForm(val);
        break;
      case 'del':
        delCourse(val);
        break;
      case 'roster':
        openRoster(val);
        break;
      case 'stu-courses':
        state.modal = { type: 'stuCourses', sid: val };
        render();
        break;
      case 'close-modal':
        state.modal = null; state.roster = null;
        render();
        break;
      case 'overlay':
        if (e.target === t) { state.modal = null; state.roster = null; render(); }
        break;
      case 'add-time':
        syncForm();
        state.form.time.push({ day: 1, start: 1, end: 2 });
        render();
        break;
      case 'rm-time':
        syncForm();
        state.form.time.splice(parseInt(val, 10), 1);
        if (!state.form.time.length) state.form.time.push({ day: 1, start: 1, end: 2 });
        render();
        break;
      case 'save-course':
        saveCourse();
        break;
      case 'toggle-open':
        api('/settings', 'PUT', { open: !D.open })
          .then(function (r) { return refresh().then(function () { toast(D.open ? '选课通道已开放' : '选课通道已关闭', 'ok'); }); })
          .catch(function (e) { toast(e.message, 'err'); });
        break;
      case 'save-term':
        var tv = $('term-input') ? ($('term-input').value || '').trim() : '';
        if (!tv) { toast('学期名称不能为空', 'err'); break; }
        api('/settings', 'PUT', { term: tv })
          .then(function (r) { return refresh().then(function () { toast('学期名称已保存', 'ok'); }); })
          .catch(function (e) { toast(e.message, 'err'); });
        break;
      case 'reset':
        if (!confirm('确定要重置为初始数据吗？所有修改将丢失，且需要重新登录。')) break;
        api('/admin/reset', 'POST')
          .then(function () { toast('已重置，请重新登录', 'ok'); setTimeout(logoutLocal, 600); })
          .catch(function (e) { toast(e.message, 'err'); });
        break;
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'kw-input') {
      state.kw = t.value;
      var pos = t.selectionStart;
      render();
      var el = $('kw-input');
      if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    } else if (t.id === 'admin-kw') {
      state.adminKw = t.value;
      var p2 = t.selectionStart;
      render();
      var el2 = $('admin-kw');
      if (el2) { el2.focus(); el2.setSelectionRange(p2, p2); }
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'f-dept') { state.dept = t.value; render(); }
    else if (t.id === 'f-type') { state.type = t.value; render(); }
    else if (t.id === 'f-avail') { state.onlyAvail = t.checked; render(); }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.target.id === 'login-id' || e.target.id === 'login-pwd')) {
      e.preventDefault(); doLogin();
    }
    if (e.key === 'Escape' && state.modal) { state.modal = null; state.roster = null; render(); }
  });

  /* ================= 启动 ================= */
  if (state.token) {
    loadBootstrap().then(render).catch(function () { logoutLocal(); });
  } else {
    render();
  }
})();
