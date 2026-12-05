const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COMPATIBLE_DONORS = Object.freeze({
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
});

const VALID_BLOOD_GROUPS = Object.keys(COMPATIBLE_DONORS);

function httpError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function assertUuid(value, label = 'id') {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw httpError(400, `Invalid ${label}`);
  }
  return value.trim();
}

function normalizeBloodGroup(value) {
  if (typeof value !== 'string') {
    throw httpError(400, 'Invalid blood_group');
  }
  const normalized = value.trim().toUpperCase().replace(/ /g, '+');
  if (!COMPATIBLE_DONORS[normalized]) {
    throw httpError(400, `Invalid blood_group. Expected one of: ${VALID_BLOOD_GROUPS.join(', ')}`);
  }
  return normalized;
}

function requireJsonObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw httpError(400, 'JSON object body is required');
  }
  return body;
}

function throwIfDbError(error) {
  if (!error) return;
  const err = new Error(error.message || 'Database error');
  if (error.code === '23505') err.statusCode = 409;
  else if (error.code === '23503' || error.code === '23514' || error.code === '22P02') err.statusCode = 400;
  else if (error.code === '42501') err.statusCode = 403;
  else err.statusCode = 500;
  throw err;
}

module.exports = {
  COMPATIBLE_DONORS,
  VALID_BLOOD_GROUPS,
  httpError,
  assertUuid,
  normalizeBloodGroup,
  requireJsonObject,
  throwIfDbError,
};
