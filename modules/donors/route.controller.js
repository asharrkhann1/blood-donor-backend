const express = require('express');
const supabaseModule = require('../../lib/supabase');
const { verifyAuth, requireProfile } = require('../../middleware/auth.middleware');
const donorsService = require('./route.service');

const router = express.Router();

// GET /api/donors
router.get('/', async (req, res, next) => {
  try {
    const db = req.db || supabaseModule.supabase;
    const donors = await donorsService.listVerifiedDonors(db, req.query);
    return res.json({ ok: true, count: donors.length, data: donors });
  } catch (err) {
    return next(err);
  }
});

// POST /api/donors/:id/complete-donation
router.post('/:id/complete-donation', verifyAuth, requireProfile, async (req, res, next) => {
  try {
    const donor = await donorsService.completeDonation(req.db, req.profile, req.params.id);
    return res.json({ ok: true, data: donor });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
