const express = require('express');
const { verifyAuth, requireProfile } = require('../../middleware/auth.middleware');
const connectionsService = require('./route.service');

const router = express.Router();

router.use(verifyAuth, requireProfile);

// POST /api/connections
router.post('/', async (req, res, next) => {
  try {
    const created = await connectionsService.createConnection(req.db, req.profile.id, req.body);
    return res.status(201).json({ ok: true, data: created });
  } catch (err) {
    return next(err);
  }
});

// GET /api/connections/user/:userId
router.get('/user/:userId', async (req, res, next) => {
  try {
    const items = await connectionsService.listUserConnections(req.db, req.profile, req.params.userId);
    return res.json({ ok: true, count: items.length, data: items });
  } catch (err) {
    return next(err);
  }
});

// GET /api/connections/donor/:donorId
router.get('/donor/:donorId', async (req, res, next) => {
  try {
    const items = await connectionsService.listDonorConnections(req.db, req.profile, req.params.donorId);
    return res.json({ ok: true, count: items.length, data: items });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/connections/:id/respond
router.patch('/:id/respond', async (req, res, next) => {
  try {
    const updated = await connectionsService.respondToConnection(req.db, req.profile, req.params.id, req.body);
    return res.json({ ok: true, data: updated });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
