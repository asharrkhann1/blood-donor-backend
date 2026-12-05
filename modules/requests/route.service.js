const {
  assertUuid,
  httpError,
  normalizeBloodGroup,
  requireJsonObject,
  throwIfDbError,
} = require('../../lib/helpers');

const VALID_URGENCIES = ['Critical', 'Urgent'];
const VALID_STATUSES = ['Active', 'Fulfilled', 'Expired'];
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw httpError(400, `${field} is required`);
  }
  return value.trim();
}

async function listRequests(db, query = {}) {
  if (!db) throw httpError(503, 'Database is not configured');

  const nowIso = new Date().toISOString();
  const status = query.status ? String(query.status).trim() : 'Active';
  if (!VALID_STATUSES.includes(status)) {
    throw httpError(400, `Invalid status. Expected one of: ${VALID_STATUSES.join(', ')}`);
  }

  let reqQuery = db.from('blood_requests').select('*').eq('status', status);

  if (status === 'Active') {
    reqQuery = reqQuery.gt('expires_at', nowIso);
  }

  if (query.blood_group) {
    reqQuery = reqQuery.eq('blood_group', normalizeBloodGroup(query.blood_group));
  }

  if (typeof query.karachi_area === 'string' && query.karachi_area.trim()) {
    const escapedArea = query.karachi_area.trim().replace(/[%_]/g, '\\$&');
    reqQuery = reqQuery.ilike('karachi_area', escapedArea);
  }

  if (query.urgency) {
    const urgency = String(query.urgency).trim();
    if (!VALID_URGENCIES.includes(urgency)) {
      throw httpError(400, `Invalid urgency. Expected one of: ${VALID_URGENCIES.join(', ')}`);
    }
    reqQuery = reqQuery.eq('urgency', urgency);
  }

  const { data, error } = await reqQuery
    .order('urgency', { ascending: true })
    .order('created_at', { ascending: false });

  throwIfDbError(error);
  return data || [];
}

async function createRequest(db, userProfileId, body) {
  requireJsonObject(body);

  const patient_name = requireNonEmptyString(body.patient_name, 'patient_name');
  const blood_group = normalizeBloodGroup(body.blood_group);
  const hospital = requireNonEmptyString(body.hospital, 'hospital');
  const karachi_area = requireNonEmptyString(body.karachi_area, 'karachi_area');
  const contact_phone = requireNonEmptyString(body.contact_phone, 'contact_phone');

  const units_needed = Number(body.units_needed);
  if (!Number.isInteger(units_needed) || units_needed < 1 || units_needed > 10) {
    throw httpError(400, 'units_needed must be an integer between 1 and 10');
  }

  const urgency = body.urgency ? String(body.urgency).trim() : 'Urgent';
  if (!VALID_URGENCIES.includes(urgency)) {
    throw httpError(400, `urgency must be one of: ${VALID_URGENCIES.join(', ')}`);
  }

  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;
  const expires_at = new Date(Date.now() + FORTY_EIGHT_HOURS_MS).toISOString();

  const { data, error } = await db
    .from('blood_requests')
    .insert({
      user_id: userProfileId,
      patient_name,
      blood_group,
      units_needed,
      hospital,
      karachi_area,
      urgency,
      contact_phone,
      notes,
      status: 'Active',
      expires_at,
    })
    .select('*')
    .single();

  throwIfDbError(error);
  return data;
}

async function fulfillRequest(db, actorProfile, requestId) {
  const id = assertUuid(requestId, 'request id');

  const { data: existing, error: fetchError } = await db
    .from('blood_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  throwIfDbError(fetchError);
  if (!existing) throw httpError(404, 'Blood request not found');

  if (actorProfile.role !== 'admin' && existing.user_id !== actorProfile.id) {
    throw httpError(403, 'Only the request owner or admin can fulfill this blood request');
  }

  if (existing.status === 'Fulfilled') {
    return existing;
  }

  if (existing.status === 'Expired' || new Date(existing.expires_at) <= new Date()) {
    throw httpError(400, 'Cannot fulfill an expired blood request');
  }

  const { data: updated, error: updateError } = await db
    .from('blood_requests')
    .update({ status: 'Fulfilled' })
    .eq('id', id)
    .select('*')
    .single();

  throwIfDbError(updateError);
  return updated;
}

module.exports = {
  listRequests,
  createRequest,
  fulfillRequest,
};
