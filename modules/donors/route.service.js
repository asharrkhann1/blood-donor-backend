const {
  COMPATIBLE_DONORS,
  assertUuid,
  httpError,
  normalizeBloodGroup,
  throwIfDbError,
} = require('../../lib/helpers');

const COOLDOWN_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

function computeDonorFlags(donor) {
  let onCooldown = typeof donor.on_cooldown === 'boolean' ? donor.on_cooldown : false;
  let cooldownDaysRemaining = typeof donor.cooldown_days_remaining === 'number'
    ? donor.cooldown_days_remaining
    : 0;

  if (typeof donor.on_cooldown !== 'boolean') {
    if (donor.last_donation_date) {
      const daysSince = Math.floor((Date.now() - new Date(donor.last_donation_date).getTime()) / DAY_MS);
      onCooldown = daysSince < COOLDOWN_DAYS;
      cooldownDaysRemaining = Math.max(0, COOLDOWN_DAYS - daysSince);
    } else {
      onCooldown = false;
      cooldownDaysRemaining = 0;
    }
  }

  const activeToday = typeof donor.active_today === 'boolean'
    ? donor.active_today
    : Boolean(donor.last_active_at && (Date.now() - new Date(donor.last_active_at).getTime()) <= DAY_MS);

  return {
    ...donor,
    on_cooldown: onCooldown,
    cooldown_days_remaining: cooldownDaysRemaining,
    active_today: activeToday,
  };
}

async function listVerifiedDonors(db, query = {}) {
  if (!db) throw httpError(503, 'Database is not configured');

  const compatible = String(query.compatible || '').toLowerCase() === 'true';
  if (compatible && !query.blood_group) {
    throw httpError(400, 'blood_group is required when compatible=true');
  }

  let reqQuery = db
    .from('donor_directory_view')
    .select('*')
    .eq('is_verified', true);

  if (query.blood_group) {
    const group = normalizeBloodGroup(query.blood_group);
    if (compatible) {
      reqQuery = reqQuery.in('blood_group', COMPATIBLE_DONORS[group]);
    } else {
      reqQuery = reqQuery.eq('blood_group', group);
    }
  }

  if (typeof query.karachi_area === 'string' && query.karachi_area.trim()) {
    const escapedArea = query.karachi_area.trim().replace(/[%_]/g, '\\$&');
    reqQuery = reqQuery.ilike('karachi_area', escapedArea);
  }

  const { data, error } = await reqQuery
    .order('on_cooldown', { ascending: true })
    .order('is_available_today', { ascending: false })
    .order('last_active_at', { ascending: false });

  throwIfDbError(error);
  return (data || [])
    .filter((d) => d.is_verified === true)
    .map(computeDonorFlags);
}

async function completeDonation(db, actorProfile, donorId) {
  const id = assertUuid(donorId, 'donor id');

  if (actorProfile.role !== 'admin' && actorProfile.id !== id) {
    throw httpError(403, 'You can only complete donations for your own donor profile');
  }

  const { data: donor, error: fetchError } = await db
    .from('profiles')
    .select('id, role, is_verified')
    .eq('id', id)
    .maybeSingle();

  throwIfDbError(fetchError);
  if (!donor) throw httpError(404, 'Donor profile not found');
  if (donor.role !== 'donor') throw httpError(400, 'Profile is not a donor');
  if (!donor.is_verified) throw httpError(400, 'Only verified donors can record a completed donation');

  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  const { data: updated, error: updateError } = await db
    .from('profiles')
    .update({
      last_donation_date: today,
      last_active_at: nowIso,
    })
    .eq('id', id)
    .select('*')
    .single();

  throwIfDbError(updateError);
  return {
    ...updated,
    on_cooldown: true,
    cooldown_days_remaining: COOLDOWN_DAYS,
    active_today: true,
  };
}

module.exports = {
  listVerifiedDonors,
  completeDonation,
};
