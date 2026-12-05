const { assertUuid, httpError, requireJsonObject, throwIfDbError } = require('../../lib/helpers');

function parseVerificationDecision(body) {
  requireJsonObject(body);

  if (typeof body.approved === 'boolean') {
    return body.approved;
  }

  const raw = String(body.action || body.status || '').trim().toLowerCase();
  if (raw === 'approve' || raw === 'approved') return true;
  if (raw === 'reject' || raw === 'rejected') return false;

  throw httpError(400, 'Specify approved (boolean) or action ("approve" | "reject")');
}

async function listPendingDonors(db) {
  const { data, error } = await db
    .from('profiles')
    .select('id, auth_user_id, full_name, phone, role, blood_group, karachi_area, hospital_nearby, bio, is_verified, created_at')
    .eq('role', 'donor')
    .eq('is_verified', false)
    .order('created_at', { ascending: true });

  throwIfDbError(error);
  return data || [];
}

async function verifyDonor(db, adminProfileId, donorId, body) {
  const id = assertUuid(donorId, 'donor id');
  const approve = parseVerificationDecision(body);

  const { data: existing, error: fetchError } = await db
    .from('profiles')
    .select('id, role, is_verified')
    .eq('id', id)
    .maybeSingle();

  throwIfDbError(fetchError);
  if (!existing) throw httpError(404, 'Donor profile not found');
  if (existing.role !== 'donor') throw httpError(400, 'Profile is not a donor registration');

  const updates = approve
    ? {
      is_verified: true,
      verified_at: new Date().toISOString(),
      verified_by: adminProfileId,
    }
    : {
      role: 'user',
      is_verified: false,
      verified_at: null,
      verified_by: null,
    };

  const { data: updated, error: updateError } = await db
    .from('profiles')
    .update(updates)
    .eq('id', id)
    .select('*')
    .single();

  throwIfDbError(updateError);
  return {
    action: approve ? 'approved' : 'rejected',
    donor: updated,
  };
}

module.exports = {
  listPendingDonors,
  verifyDonor,
};
