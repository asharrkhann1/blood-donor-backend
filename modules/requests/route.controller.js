const express = require('express');
const supabaseModule = require('../../lib/supabase');
const { verifyAuth, requireProfile } = require('../../middleware/auth.middleware');
const requestsService = require('./route.service');

const router = express.Router();

// GET /api/requests
router.get('/', async (req, res, next) => {
  try {
    const db = req.db || supabaseModule.supabase;
    const requests = await requestsService.listRequests(db, req.query);
    return res.json({ ok: true, count: requests.length, data: requests });
  } catch (err) {
    return next(err);
  }
});

// POST /api/requests
router.post('/', verifyAuth, requireProfile, async (req, res, next) => {
  try {
    const created = await requestsService.createRequest(req.db, req.profile.id, req.body);
    return res.status(201).json({ ok: true, data: created });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/requests/:id/fulfill
router.patch('/:id/fulfill', verifyAuth, requireProfile, async (req, res, next) => {
  try {
    const updated = await requestsService.fulfillRequest(req.db, req.profile, req.params.id);
    return res.json({ ok: true, data: updated });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
