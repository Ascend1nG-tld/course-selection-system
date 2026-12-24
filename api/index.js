/**
 * Serverless 入口（Vercel）：所有 /api/* 请求交给 Express 处理
 * vercel.json 里用 rewrite 把 /api/(.*) 转到 /api（即本文件），
 * 这样 /api/courses/CN201/roster、/api/selections/AD301 这类多级路径也能命中。
 * 数据库通过环境变量 DATABASE_URL 连接 PostgreSQL
 */
module.exports = require('../app');
