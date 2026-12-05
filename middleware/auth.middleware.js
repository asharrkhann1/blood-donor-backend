const supabaseModule = require('../lib/supabase');

async function verifyAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid Authorization header' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Missing access token' });
    }

    const baseClient = supabaseModule.supabase;
    if (!baseClient) {
      return res.status(503).json({ error: 'Auth service is not configured' });
    }

    const { data, error } = await baseClient.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const db = supabaseModule.getDbClient(token);
    const { data: profile, error: profileError } = await db
      .from('profiles')
      .select('id, auth_user_id, full_name, role, blood_group, karachi_area, is_verified')
      .eq('auth_user_id', data.user.id)
      .maybeSingle();

    if (profileError) {
      console.error('[auth] Profile lookup failed:', profileError);
      return res.status(500).json({ error: 'Failed to load user profile' });
    }

    req.user = data.user;
    req.accessToken = token;
    req.db = db;
    req.profile = profile || null;
    return next();
  } catch (err) {
    console.error('[auth] Token verification failed:', err);
    return res.status(503).json({ error: 'Unable to verify authentication' });
  }
}

function requireProfile(req, res, next) {
  if (!req.profile) {
    return res.status(403).json({ error: 'User profile is required' });
  }
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.profile || req.profile.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  return next();
}

module.exports = {
  verifyAuth,
  requireProfile,
  requireAdmin,
};
