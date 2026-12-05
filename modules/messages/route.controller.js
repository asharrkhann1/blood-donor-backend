const express = require('express');
const { verifyAuth, requireProfile } = require('../../middleware/auth.middleware');
const messagesService = require('./route.service');

const router = express.Router({ mergeParams: true });

router.use(verifyAuth, requireProfile);

router.get('/', async (req, res, next) => {
  try {
    const messages = await messagesService.listRequestMessages(req.db, req.profile, req.params.id);
    return res.json({ ok: true, count: messages.length, data: messages });
  } catch (err) {
    return next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const created = await messagesService.sendRequestMessage(req.db, req.profile, req.params.id, req.body);
    return res.status(201).json({ ok: true, data: created });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
