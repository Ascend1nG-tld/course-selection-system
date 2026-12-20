/**
 * Serverless 入口（Vercel）：/api/* 全部交给 Express 处理
 * 数据库通过环境变量 DATABASE_URL 连接 PostgreSQL
 */
module.exports = require('../app');
