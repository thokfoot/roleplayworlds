import express from 'express';
import { buildStatsWorkbook, collectAdminStats } from '../adminStats.js';

/**
 * Owner statistics: a JSON snapshot for the console and a multi-sheet Excel
 * workbook for offline analysis. Both read the same collector.
 */
export function createAdminStatsRoutes(db, { requireAuth, requireRole }) {
  const router = express.Router();
  router.use(requireAuth, requireRole('admin'));

  router.get('/stats', (req, res) => {
    const stats = collectAdminStats(db, { days: Number(req.query.days) || 30 });
    const { _raw, ...payload } = stats;
    return res.json(payload);
  });

  router.get('/stats/export.xlsx', (req, res) => {
    const stats = collectAdminStats(db, { days: Number(req.query.days) || 30 });
    const workbook = buildStatsWorkbook(stats);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="connecting-rooms-stats-${stamp}.xlsx"`);
    res.setHeader('Content-Length', String(workbook.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.end(workbook);
  });

  return router;
}
