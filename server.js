/**
 * server.js —— 本地 / 传统服务器启动入口
 * 启动：node server.js  然后访问 http://localhost:3000
 */
const app = require('./app');
const { init, USE_PG } = require('./db');

const PORT = process.env.PORT || 3000;

init()
  .then(created => {
    console.log(created
      ? '[db] 已初始化示例数据（11 门课程 / 5 名学生）'
      : '[db] 读取已有数据库');
    console.log('[db] 驱动：' + (USE_PG ? 'PostgreSQL' : 'SQLite (./data/course.db)'));

    app.listen(PORT, () => {
      console.log(`\n  课程选课管理系统已启动`);
      console.log(`  本地访问： http://localhost:${PORT}`);
      console.log(`  演示账号： 学生 2026001/123456   管理员 admin/admin123\n`);
    });
  })
  .catch(err => {
    console.error('[db] 初始化失败：', err.message);
    process.exit(1);
  });
