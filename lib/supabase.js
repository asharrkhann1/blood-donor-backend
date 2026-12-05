const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_ANON_KEY;
const supabaseKey = serviceRoleKey || anonKey;

let supabase = null;

if (supabaseUrl && supabaseKey) {
  supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
} else {
  console.warn('[supabase] SUPABASE_URL or SUPABASE_ANON_KEY is missing; endpoints will return 503.');
}

/**
 * Returns a Supabase client for DB operations.
 * Uses the service-role client when configured, or scopes an anon client with the user's JWT for RLS.
 */
function getDbClient(accessToken) {
  if (!supabase) return null;
  if (serviceRoleKey || !accessToken || !supabaseUrl || !anonKey) {
    return supabase;
  }

  return createClient(supabaseUrl, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

module.exports = {
  get supabase() {
    return supabase;
  },
  set supabase(client) {
    supabase = client;
  },
  getDbClient,
};
