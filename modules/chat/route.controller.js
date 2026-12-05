const express = require('express');
const supabaseModule = require('../../lib/supabase');
const { verifyAuth, requireProfile } = require('../../middleware/auth.middleware');
const chatService = require('./route.service');

const router = express.Router();

router.use(verifyAuth, requireProfile);

// GET /api/chat/contacts
router.get('/contacts', async (req, res, next) => {
  try {
    const db = req.db || supabaseModule.supabase;
    const contacts = await chatService.listContacts(db, req.profile);
    return res.json({ ok: true, count: contacts.length, data: contacts });
  } catch (err) {
    return next(err);
  }
});

// GET /api/chat/conversations
router.get('/conversations', async (req, res, next) => {
  try {
    const db = req.db || supabaseModule.supabase;
    const conversations = await chatService.listConversations(db, req.profile);
    return res.json({ ok: true, count: conversations.length, data: conversations });
  } catch (err) {
    return next(err);
  }
});

// GET /api/chat/messages/:peerId
router.get('/messages/:peerId', async (req, res, next) => {
  try {
    const db = req.db || supabaseModule.supabase;
    const thread = await chatService.listThreadMessages(db, req.profile, req.params.peerId);
    return res.json({ ok: true, peer: thread.peer, count: thread.messages.length, data: thread.messages });
  } catch (err) {
    return next(err);
  }
});

// POST /api/chat/messages
router.post('/messages', async (req, res, next) => {
  try {
    const db = req.db || supabaseModule.supabase;
    const created = await chatService.sendDirectMessage(db, req.profile, req.body);
    return res.status(201).json({ ok: true, data: created });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
