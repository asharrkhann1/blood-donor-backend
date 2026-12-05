const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { assertUuid, httpError, requireJsonObject, throwIfDbError } = require('../../lib/helpers');

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
const FALLBACK_STORE_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), 'bloodbridge-direct-messages.json')
  : path.join(__dirname, '..', '..', 'data', 'direct-messages.json');

function readFallbackMessages() {
  try {
    const raw = fs.readFileSync(FALLBACK_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    return [];
  }
}

function appendFallbackMessage(record) {
  const dir = path.dirname(FALLBACK_STORE_PATH);
  fs.mkdirSync(dir, { recursive: true });
  const existing = readFallbackMessages();
  existing.push(record);
  fs.writeFileSync(FALLBACK_STORE_PATH, JSON.stringify(existing, null, 2), 'utf8');
  return record;
}

function mergeAndSortMessages(dbMessages, fallbackMessages) {
  const seen = new Set();
  const merged = [];
  for (const msg of [...(dbMessages || []), ...(fallbackMessages || [])]) {
    if (!msg || !msg.id || seen.has(msg.id)) continue;
    seen.add(msg.id);
    merged.push(msg);
  }
  merged.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  return merged;
}

async function buildPeerDirectory(db, actorProfile) {
  const peersById = new Map();

  const upsertPeer = (candidate) => {
    if (!candidate || !candidate.id || candidate.id === actorProfile.id) return;
    const prev = peersById.get(candidate.id) || {};
    peersById.set(candidate.id, {
      id: candidate.id,
      full_name: candidate.full_name || prev.full_name || `Member ${candidate.id.slice(0, 6)}`,
      role: candidate.role || prev.role || 'user',
      blood_group: candidate.blood_group || prev.blood_group || null,
      karachi_area: candidate.karachi_area || prev.karachi_area || null,
      hospital_nearby: candidate.hospital_nearby || prev.hospital_nearby || null,
      is_verified:
        typeof candidate.is_verified === 'boolean' ? candidate.is_verified : Boolean(prev.is_verified),
      phone: candidate.phone || prev.phone || null,
    });
  };

  const [donorsRes, profilesRes, requestsRes] = await Promise.all([
    db.from('donor_directory_view').select('id, full_name, blood_group, karachi_area, hospital_nearby, is_verified, phone'),
    db.from('profiles').select('id, full_name, role, blood_group, karachi_area, hospital_nearby, is_verified, phone'),
    db
      .from('blood_requests')
      .select('id, user_id, patient_name, blood_group, karachi_area, hospital, status')
      .eq('status', 'Active'),
  ]);

  if (!donorsRes.error && Array.isArray(donorsRes.data)) {
    for (const d of donorsRes.data) {
      upsertPeer({ ...d, role: 'donor', is_verified: true });
    }
  }

  if (!profilesRes.error && Array.isArray(profilesRes.data)) {
    for (const p of profilesRes.data) {
      upsertPeer(p);
    }
  }

  if (!requestsRes.error && Array.isArray(requestsRes.data)) {
    for (const r of requestsRes.data) {
      if (!r.user_id || r.user_id === actorProfile.id) continue;
      if (!peersById.has(r.user_id)) {
        upsertPeer({
          id: r.user_id,
          full_name: `${r.patient_name} (Requester)`,
          role: 'user',
          blood_group: r.blood_group,
          karachi_area: r.karachi_area,
          hospital_nearby: r.hospital,
          is_verified: false,
        });
      }
    }
  }

  return peersById;
}

async function resolvePeerSummary(db, actorProfile, peerId) {
  const peers = await buildPeerDirectory(db, actorProfile);
  if (peers.has(peerId)) return peers.get(peerId);

  const { data: profileRow } = await db
    .from('profiles')
    .select('id, full_name, role, blood_group, karachi_area, hospital_nearby, is_verified, phone')
    .eq('id', peerId)
    .maybeSingle();

  if (profileRow) return profileRow;

  return {
    id: peerId,
    full_name: 'BloodBridge Member',
    role: 'user',
    blood_group: null,
    karachi_area: null,
    hospital_nearby: null,
    is_verified: false,
  };
}

async function listContacts(db, actorProfile) {
  if (!db) throw httpError(503, 'Database is not configured');
  const peers = await buildPeerDirectory(db, actorProfile);

  return Array.from(peers.values()).sort((a, b) => {
    if (a.is_verified !== b.is_verified) return a.is_verified ? -1 : 1;
    return String(a.full_name || '').localeCompare(String(b.full_name || ''));
  });
}

async function listConversations(db, actorProfile) {
  if (!db) throw httpError(503, 'Database is not configured');

  const { data: dbMessages, error } = await db
    .from('messages')
    .select('*')
    .or(`sender_id.eq.${actorProfile.id},receiver_id.eq.${actorProfile.id}`)
    .order('created_at', { ascending: true });

  throwIfDbError(error);

  const fallbackForMe = readFallbackMessages().filter(
    (m) => m.sender_id === actorProfile.id || m.receiver_id === actorProfile.id
  );
  const allMessages = mergeAndSortMessages(dbMessages, fallbackForMe);
  const peers = await buildPeerDirectory(db, actorProfile);

  const grouped = new Map();
  for (const msg of allMessages) {
    const peerId = msg.sender_id === actorProfile.id ? msg.receiver_id : msg.sender_id;
    if (!peerId || peerId === actorProfile.id) continue;

    if (!grouped.has(peerId)) {
      grouped.set(peerId, {
        peerId,
        lastMessage: msg,
        messageCount: 1,
      });
    } else {
      const entry = grouped.get(peerId);
      entry.lastMessage = msg;
      entry.messageCount += 1;
    }
  }

  const result = [];
  for (const [peerId, entry] of grouped.entries()) {
    const peerBase = peers.get(peerId) || {
      id: peerId,
      full_name:
        entry.lastMessage.sender_id === peerId && entry.lastMessage.sender_name
          ? entry.lastMessage.sender_name
          : entry.lastMessage.receiver_id === peerId && entry.lastMessage.receiver_name
            ? entry.lastMessage.receiver_name
            : 'BloodBridge Member',
      role: 'user',
      blood_group: null,
      karachi_area: null,
      hospital_nearby: null,
      is_verified: false,
    };

    result.push({
      peer: peerBase,
      lastMessage: entry.lastMessage,
      messageCount: entry.messageCount,
    });
  }

  result.sort((a, b) => new Date(b.lastMessage.created_at) - new Date(a.lastMessage.created_at));
  return result;
}

async function listThreadMessages(db, actorProfile, targetPeerId) {
  if (!db) throw httpError(503, 'Database is not configured');

  const peerId = assertUuid(targetPeerId, 'peer id');
  if (peerId === actorProfile.id) {
    throw httpError(400, 'Cannot open a chat thread with yourself');
  }

  const { data: dbMessages, error } = await db
    .from('messages')
    .select('*')
    .or(
      `and(sender_id.eq.${actorProfile.id},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${actorProfile.id})`
    )
    .order('created_at', { ascending: true });

  throwIfDbError(error);

  const fallbackThread = readFallbackMessages().filter(
    (m) =>
      (m.sender_id === actorProfile.id && m.receiver_id === peerId) ||
      (m.sender_id === peerId && m.receiver_id === actorProfile.id)
  );

  const messages = mergeAndSortMessages(dbMessages, fallbackThread);
  const peer = await resolvePeerSummary(db, actorProfile, peerId);

  return { peer, messages };
}

async function findOrCreateConnectionForChat(db, actorId, peerId, bloodRequestId) {
  const nowIso = new Date().toISOString();

  const { data: existingConns } = await db
    .from('connection_requests')
    .select('*')
    .or(
      `and(user_id.eq.${actorId},donor_id.eq.${peerId}),and(user_id.eq.${peerId},donor_id.eq.${actorId})`
    )
    .neq('status', 'Expired')
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false });

  if (existingConns && existingConns.length > 0) {
    return existingConns[0].id;
  }

  const { data: donorPeer } = await db
    .from('donor_directory_view')
    .select('id')
    .eq('id', peerId)
    .maybeSingle();

  if (!donorPeer) {
    return null;
  }

  const { data: createdConn, error: connErr } = await db
    .from('connection_requests')
    .insert({
      user_id: actorId,
      donor_id: peerId,
      blood_request_id: bloodRequestId || null,
      message: 'Started direct chat',
      status: 'Pending',
      expires_at: new Date(Date.now() + FORTY_EIGHT_HOURS_MS).toISOString(),
    })
    .select('*')
    .single();

  if (connErr || !createdConn) {
    return null;
  }

  return createdConn.id;
}

async function sendDirectMessage(db, actorProfile, body) {
  if (!db) throw httpError(503, 'Database is not configured');
  requireJsonObject(body);

  const receiverId = assertUuid(body.receiver_id, 'receiver_id');
  if (receiverId === actorProfile.id) {
    throw httpError(400, 'Cannot send a message to yourself');
  }

  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) {
    throw httpError(400, 'content is required');
  }

  let bloodRequestId = null;
  if (body.blood_request_id) {
    bloodRequestId = assertUuid(body.blood_request_id, 'blood_request_id');
  }

  let connectionRequestId = null;
  if (body.connection_request_id) {
    connectionRequestId = assertUuid(body.connection_request_id, 'connection_request_id');
  }

  if (!connectionRequestId) {
    connectionRequestId = await findOrCreateConnectionForChat(
      db,
      actorProfile.id,
      receiverId,
      bloodRequestId
    );
  }

  if (!connectionRequestId && !bloodRequestId && actorProfile.role === 'donor' && actorProfile.is_verified) {
    const { data: activeReq } = await db
      .from('blood_requests')
      .select('id')
      .eq('user_id', receiverId)
      .eq('status', 'Active')
      .order('created_at', { ascending: false });

    if (activeReq && activeReq.length > 0) {
      bloodRequestId = activeReq[0].id;
    }
  }

  const peer = await resolvePeerSummary(db, actorProfile, receiverId);

  if (connectionRequestId || bloodRequestId) {
    const { data, error } = await db
      .from('messages')
      .insert({
        blood_request_id: bloodRequestId,
        connection_request_id: connectionRequestId,
        sender_id: actorProfile.id,
        receiver_id: receiverId,
        content,
      })
      .select('*')
      .single();

    if (!error && data) {
      return {
        ...data,
        sender_name: actorProfile.full_name,
        receiver_name: peer.full_name,
      };
    }

    if (error && error.code !== '42501' && error.code !== '23514') {
      throwIfDbError(error);
    }
  }

  return appendFallbackMessage({
    id: crypto.randomUUID(),
    blood_request_id: bloodRequestId,
    connection_request_id: connectionRequestId,
    sender_id: actorProfile.id,
    receiver_id: receiverId,
    sender_name: actorProfile.full_name,
    receiver_name: peer.full_name,
    content,
    created_at: new Date().toISOString(),
  });
}

module.exports = {
  listContacts,
  listConversations,
  listThreadMessages,
  sendDirectMessage,
};
