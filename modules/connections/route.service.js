const { assertUuid, httpError, requireJsonObject, throwIfDbError } = require('../../lib/helpers');

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

function parseResponseStatus(body) {
  requireJsonObject(body);
  const raw = String(body.status || '').trim().toLowerCase();
  if (raw === 'accepted') return 'Accepted';
  if (raw === 'declined') return 'Declined';
  throw httpError(400, 'status must be "Accepted" or "Declined"');
}

async function createConnection(db, userProfileId, body) {
  requireJsonObject(body);

  const donorId = assertUuid(body.donor_id, 'donor_id');
  if (donorId === userProfileId) {
    throw httpError(400, 'Cannot create a connection request with yourself');
  }

  const { data: donor, error: donorError } = await db
    .from('profiles')
    .select('id, role, is_verified')
    .eq('id', donorId)
    .maybeSingle();

  throwIfDbError(donorError);
  if (!donor) throw httpError(404, 'Donor profile not found');
  if (donor.role !== 'donor' || !donor.is_verified) {
    throw httpError(400, 'Target donor must be a verified donor');
  }

  let bloodRequestId = null;
  if (body.blood_request_id !== undefined && body.blood_request_id !== null && body.blood_request_id !== '') {
    bloodRequestId = assertUuid(body.blood_request_id, 'blood_request_id');
    const { data: reqRow, error: reqError } = await db
      .from('blood_requests')
      .select('id')
      .eq('id', bloodRequestId)
      .maybeSingle();

    throwIfDbError(reqError);
    if (!reqRow) throw httpError(404, 'Blood request not found');
  }

  const message = typeof body.message === 'string' && body.message.trim() ? body.message.trim() : null;
  const expires_at = new Date(Date.now() + FORTY_EIGHT_HOURS_MS).toISOString();

  const { data, error } = await db
    .from('connection_requests')
    .insert({
      user_id: userProfileId,
      donor_id: donorId,
      blood_request_id: bloodRequestId,
      message,
      status: 'Pending',
      expires_at,
    })
    .select('*')
    .single();

  throwIfDbError(error);
  return data;
}

async function listUserConnections(db, actorProfile, targetUserId) {
  const userId = assertUuid(targetUserId, 'userId');
  if (actorProfile.role !== 'admin' && actorProfile.id !== userId) {
    throw httpError(403, 'You can only view your own connection requests');
  }

  const { data, error } = await db
    .from('connection_requests')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  throwIfDbError(error);
  return data || [];
}

async function listDonorConnections(db, actorProfile, targetDonorId) {
  const donorId = assertUuid(targetDonorId, 'donorId');
  if (actorProfile.role !== 'admin' && actorProfile.id !== donorId) {
    throw httpError(403, 'You can only view connection requests sent to you');
  }

  const { data, error } = await db
    .from('connection_requests')
    .select('*')
    .eq('donor_id', donorId)
    .order('created_at', { ascending: false });

  throwIfDbError(error);
  return data || [];
}

async function respondToConnection(db, actorProfile, connectionId, body) {
  const id = assertUuid(connectionId, 'connection id');
  const nextStatus = parseResponseStatus(body);

  const { data: existing, error: fetchError } = await db
    .from('connection_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  throwIfDbError(fetchError);
  if (!existing) throw httpError(404, 'Connection request not found');

  if (actorProfile.role !== 'admin' && existing.donor_id !== actorProfile.id) {
    throw httpError(403, 'Only the target donor or admin can respond to this connection request');
  }

  if (existing.status !== 'Pending') {
    throw httpError(400, `Connection request is already ${existing.status}`);
  }

  if (new Date(existing.expires_at) <= new Date()) {
    await db.from('connection_requests').update({ status: 'Expired' }).eq('id', id);
    throw httpError(400, 'Connection request has expired');
  }

  const { data: updated, error: updateError } = await db
    .from('connection_requests')
    .update({
      status: nextStatus,
      responded_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();

  throwIfDbError(updateError);
  return updated;
}

module.exports = {
  createConnection,
  listUserConnections,
  listDonorConnections,
  respondToConnection,
};
