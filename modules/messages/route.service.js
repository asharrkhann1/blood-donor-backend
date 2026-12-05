const { assertUuid, httpError, requireJsonObject, throwIfDbError } = require('../../lib/helpers');

async function getBloodRequestOrThrow(db, requestId) {
  const id = assertUuid(requestId, 'request id');
  const { data: bloodRequest, error } = await db
    .from('blood_requests')
    .select('id, user_id, status, expires_at')
    .eq('id', id)
    .maybeSingle();

  throwIfDbError(error);
  if (!bloodRequest) throw httpError(404, 'Blood request not found');
  return bloodRequest;
}

async function listRequestMessages(db, actorProfile, requestId) {
  const bloodRequest = await getBloodRequestOrThrow(db, requestId);

  let query = db
    .from('messages')
    .select('*')
    .eq('blood_request_id', bloodRequest.id);

  if (actorProfile.role !== 'admin') {
    query = query.or(`sender_id.eq.${actorProfile.id},receiver_id.eq.${actorProfile.id}`);
  }

  const { data, error } = await query.order('created_at', { ascending: true });
  throwIfDbError(error);
  return data || [];
}

async function sendRequestMessage(db, actorProfile, requestId, body) {
  requireJsonObject(body);
  const bloodRequest = await getBloodRequestOrThrow(db, requestId);

  const isOpen = bloodRequest.status === 'Active' && new Date(bloodRequest.expires_at) > new Date();
  if (!isOpen) {
    throw httpError(400, 'Cannot message on a closed or expired blood request');
  }

  const isVerifiedDonor = actorProfile.role === 'donor' && actorProfile.is_verified === true;
  if (actorProfile.role !== 'admin' && !isVerifiedDonor) {
    throw httpError(403, 'Only verified donors can message a recipient on an open blood request');
  }

  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) {
    throw httpError(400, 'content is required');
  }

  const receiverId = actorProfile.role === 'admin' && body.receiver_id
    ? assertUuid(body.receiver_id, 'receiver_id')
    : bloodRequest.user_id;

  if (receiverId === actorProfile.id) {
    throw httpError(400, 'Cannot send a message to yourself');
  }

  const { data, error } = await db
    .from('messages')
    .insert({
      blood_request_id: bloodRequest.id,
      sender_id: actorProfile.id,
      receiver_id: receiverId,
      content,
    })
    .select('*')
    .single();

  throwIfDbError(error);
  return data;
}

module.exports = {
  listRequestMessages,
  sendRequestMessage,
};
