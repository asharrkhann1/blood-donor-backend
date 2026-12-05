const express = require('express');
const { verifyAuth, requireAdmin } = require('../../middleware/auth.middleware');
const adminService = require('./route.service');

const router = express.Router();

router.use(verifyAuth, requireAdmin);

router.get('/donors/pending', async (req, res, next) => {
  try {
    const donors = await adminService.listPendingDonors(req.db);
    return res.json({ ok: true, count: donors.length, data: donors });
  } catch (err) {
    return next(err);
  }
});

router.patch('/donors/:id/verify', async (req, res, next) => {
  try {
    const result = await adminService.verifyDonor(req.db, req.profile.id, req.params.id, req.body);
    return res.json({ ok: true, ...result });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
