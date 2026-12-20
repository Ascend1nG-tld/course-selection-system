# 基于 Web 的课程选课管理系统（全栈版）

软件工程2602班 · 课程设计项目

- 线上地址：https://course-selection-system-a-ca5b.vercel.app
- 代码仓库：https://github.com/Ascend1nG-tld/course-selection-system
- 演示账号：管理员 `admin / admin123`，学生 `2026001 / 123456`
- 运行自检：`GET /api/health` 返回当前数据库驱动与各表记录数

技术栈：**Node.js + Express + SQLite（better-sqlite3）/ PostgreSQL 双驱动 + 原生 HTML/CSS/JavaScript**
前后端分离：前端静态页通过 REST API 与后端交互，所有业务校验和落库都在服务端完成。

数据库驱动按环境自动切换：本地默认 SQLite（零配置，数据文件 `data/course.db`）；设置环境变量 `DATABASE_URL` 后自动改用 PostgreSQL，用于部署到 Vercel 这类没有持久磁盘的 Serverless 平台。

---

## 一、快速运行

环境要求：**Node.js 16 及以上**（推荐 18/20/22），无需安装 MySQL。

> ⚠️ **不要双击 `public/index.html` 打开！** 那是前后端分离的前端页面，直接双击（`file:///` 开头）
> 没有后端可调，会提示"无法连接后端服务"。必须先启动服务，再用 `http://localhost:3000` 访问。

### 方式一：双击启动（Windows 推荐）

双击项目根目录的 **`启动.bat`** —— 会自动装依赖、启动服务并打开浏览器。关闭黑窗口即停止服务。

### 方式二：命令行启动（Windows / macOS / Linux 通用）

```bash
cd 课程选课系统-全栈版
npm install        # 首次运行，安装依赖（express、better-sqlite3）
npm start          # 启动服务
```

浏览器打开：<http://localhost:3000>（macOS/Linux 也可以直接 `./start.sh`）

首次启动会自动创建 `data/course.db` 并写入示例数据（11 门课程 / 5 名学生 / 21 条选课记录）。
想恢复出厂数据：停服务后删除 `data/course.db`（或执行 `npm run reset`）再启动即可。

### 演示账号

| 角色 | 账号 | 密码 | 说明 |
| --- | --- | --- | --- |
| 学生 | 2026001 | 123456 | 张明，软件工程2602班 |
| 学生 | 2026002 ~ 2026005 | 123456 | 李思 / 王雪 / 陈晨 / 赵一鸣 |
| 管理员 | admin | admin123 | 王教务 |

> 密码以 SHA-256 摘要入库，不存明文。

---

## 二、目录结构

```
课程选课系统-全栈版/
├── server.js            # 本地启动入口（监听端口）
├── app.js               # Express 应用：路由、鉴权、业务校验
├── db.js                # 数据访问层：建表、示例数据、事务（SQLite / PostgreSQL 双驱动）
├── api/[...all].js      # Serverless 入口（Vercel 的 /api/* 指向这里）
├── vercel.json          # Vercel 部署配置
├── package.json
├── data/course.db       # SQLite 数据文件（首次启动自动生成）
├── README.md
└── public/              # 前端
    ├── index.html
    ├── style.css
    └── app.js
```

---

## 三、数据库设计

### 1. users 用户表（学生 + 管理员）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | TEXT PK | 学号 / 工号 |
| pwd | TEXT | 密码 SHA-256 |
| name | TEXT | 姓名 |
| role | TEXT | student / admin |
| dept | TEXT | 院系 |
| cls | TEXT | 班级（软件工程2602班） |
| max_credit | REAL | 选课学分上限，默认 24 |

### 2. courses 课程表

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | TEXT PK | 课程号 |
| name / teacher / dept | TEXT | 课程名 / 教师 / 开课院系 |
| type | TEXT | 必修 / 选修 / 公选 |
| credit | REAL | 学分 |
| hours | INTEGER | 学时 |
| capacity | INTEGER | 容量（人数） |
| location | TEXT | 上课地点 |
| intro | TEXT | 课程简介 |

### 3. course_times 上课时间表（一门课可有多个时间段）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK | 自增 |
| course_id | TEXT FK | 课程号 |
| day | INTEGER | 1~7，周一~周日 |
| start / end_ | INTEGER | 开始 / 结束节次（1~11） |

> 拆表而不是在 courses 里存字符串，是为了让"时间冲突"能用结构化数据判断，也符合 1:N 设计范式。

### 4. selections 选课记录表

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER PK | 自增 |
| sid | TEXT FK | 学号 |
| cid | TEXT FK | 课程号 |
| created_at | TEXT | 选课时间 |

`UNIQUE(sid, cid)` 从数据库层面防止重复选课。

### 5. settings 系统设置表

| key | value | 说明 |
| --- | --- | --- |
| open | 1 / 0 | 选课通道开关 |
| term | 文本 | 当前学期名称 |

---

## 四、接口文档（REST）

除登录外，所有接口需带请求头 `Authorization: Bearer <token>`。

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | /api/login | 公开 | 登录，返回 token 和用户信息 |
| POST | /api/logout | 登录 | 注销，销毁 token |
| GET | /api/bootstrap | 登录 | 首屏数据：学生返回课程+我的选课+学分统计；管理员返回课程+学生+统计汇总 |
| POST | /api/selections | 学生 | 选课，body `{courseId}` |
| DELETE | /api/selections/:cid | 学生 | 退课 |
| GET | /api/courses/:id/roster | 管理员 | 某门课的选课名单 |
| POST | /api/courses | 管理员 | 新增课程（含 time 数组） |
| PUT | /api/courses/:id | 管理员 | 修改课程 |
| DELETE | /api/courses/:id | 管理员 | 删除课程（级联删除选课记录） |
| PUT | /api/settings | 管理员 | 修改选课开关 / 学期名称 |
| POST | /api/admin/reset | 管理员 | 重置为初始数据 |

返回格式统一：成功 `{ok:true,...}`，失败 `{ok:false,msg:"原因"}`。

### 示例

```bash
# 登录
curl -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"2026001","password":"123456"}'

# 选课
curl -X POST http://localhost:3000/api/selections \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"courseId":"SE301"}'
```

---

## 五、核心业务规则（服务端事务）

`POST /api/selections` 在 **SQLite 事务**中依次校验，任一条不满足直接抛错、整笔回滚：

1. 课程是否存在；
2. 是否已选过（`UNIQUE(sid,cid)` + 前置查询）；
3. 课程容量是否已满：`COUNT(selections) >= capacity`；
4. **时间冲突**：把本次课程与"我已选课程"的所有时间段做区间重叠判断（同一天且 `start1 <= end2 && start2 <= end1`）；
5. **学分上限**：已选学分 + 本课学分 > `max_credit` 则拒绝；
6. 选课通道是否开放（`settings.open`）。

管理端修改容量时，也会校验"新容量不得小于已选人数"，避免已有学生被挤掉。

---

## 六、功能清单

**学生端**
- 选课中心：搜索（课程名/课程号/教师）、按院系与类型筛选、只看可选
- 课程卡片：时间地点、学分学时、容量进度条、已选/已满/冲突/超学分状态实时提示
- 我的课表：周一至周日 × 第 1~11 节可视化周课表，连堂课程自动合并行
- 我的选课：退选、学分统计（必修/选修/公选）
- 个人中心：学籍信息、学分进度

**管理端**
- 数据概览：课程数、学生数、选课人次、平均选课、容量利用率、热门课程 TOP6、院系分布
- 课程管理：增 / 删 / 改课程（课程号、教师、院系、类型、学分、学时、容量、地点、多个时间段、简介），查看选课名单
- 学生管理：查看每名学生已选门数、学分与明细
- 系统设置：开放/关闭选课、修改学期名称、重置数据

---

## 七、常见问题

1. **端口被占用**：`PORT=8080 npm start`（Windows PowerShell：`$env:PORT=8080; npm start`）。
2. **`npm install` 卡在 better-sqlite3**：它是带预编译包的 SQLite 驱动，国内可先设镜像
   `npm config set registry https://registry.npmmirror.com`，再删掉 `node_modules` 重装。
   若本机没有 VS 编译环境，请使用 Node 18/20/22 的 LTS 版本（有官方预编译二进制）。
3. **忘记管理员密码 / 数据乱了**：删除 `data/course.db` 后重启，自动回到初始数据。
4. **换电脑演示**：整个文件夹拷走，对面 `npm install && npm start` 即可；`data/course.db` 可一起拷，数据一并带过去。

---

## 八、课程设计答辩可讲的设计点

- **分层**：`public/`（表现层）→ `server.js`（控制层/业务层）→ `db.js`（数据访问层），职责清晰，不把 SQL 写进路由；
- **1:N 建模**：一门课多个上课时间段单独建 `course_times`，换来冲突检测可计算；
- **数据一致性**：选课用事务 + 唯一约束，避免"超选/重复选"；
- **鉴权**：登录签发 HMAC 签名令牌（无状态，Serverless 多实例同样可校验），接口用中间件统一校验，学生不能调管理接口（403）；
- **前端**：原生 JS 无框架，状态驱动重渲染，改动后整页 `bootstrap` 刷新，避免前后端数据不一致。

---

## 九、部署到 Vercel

### 为什么不能直接用 SQLite

Vercel 是 Serverless 平台，函数运行环境的文件系统**只读**（只有 `/tmp` 可写且随实例销毁），
而 SQLite 需要往本地磁盘文件持续写入。直接部署会出现：建库失败、选课写不进、数据每次冷启动清零。
因此本项目把数据访问层抽象为双驱动，云端改用托管 PostgreSQL。

### 步骤

1. 把代码推到 GitHub 仓库（`node_modules/`、`node/`、`data/` 已在 `.gitignore` 里排除）。
2. Vercel 控制台 → **Add New → Project** → 导入该仓库，框架选 **Other**，无需修改构建命令。
3. 项目 → **Storage** → 创建 **Postgres**（Neon），创建后会自动注入 `DATABASE_URL`。
   若用外部 Neon / Supabase，手动在 **Settings → Environment Variables** 添加 `DATABASE_URL`。
4. 再添加一个 `SESSION_SECRET`（任意长随机字符串），用于登录令牌签名；不设则使用默认值（仅供演示）。
5. 点击 **Deploy**，完成后访问分配的域名。首次请求会自动建表并写入示例数据。

### 本地连 PostgreSQL 调试（可选）

```bash
DATABASE_URL="postgres://user:pass@host:5432/db" npm start
```

设置后启动日志会显示 `[db] 驱动：PostgreSQL`，其余用法与 SQLite 一致。

> 环境变量优先级：有 `DATABASE_URL` → PostgreSQL；没有 → SQLite 本地文件。

