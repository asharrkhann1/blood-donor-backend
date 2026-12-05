-- ============================================================================
-- ONE BAG OF BLOOD — POSTGRESQL SCHEMA & ROW-LEVEL SECURITY (RLS)
-- ============================================================================

-- 1. ENUMS
CREATE TYPE user_role AS ENUM ('admin', 'user', 'donor');
CREATE TYPE blood_group_type AS ENUM ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-');
CREATE TYPE urgency_level AS ENUM ('Critical', 'Urgent');
CREATE TYPE request_status AS ENUM ('Active', 'Fulfilled', 'Expired');
CREATE TYPE connection_status AS ENUM ('Pending', 'Accepted', 'Declined', 'Expired');

-- 2. USER PROFILES TABLE (Supports Admin, Normal User, and Donor)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE, -- Links to auth.users(id) when using Supabase Auth
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'user',
  blood_group blood_group_type, -- Required for donors; optional for recipients
  karachi_area TEXT NOT NULL, -- e.g., Gulshan-e-Iqbal, Scheme 33, Clifton, DHA, Nazimabad, PECHS, Korangi
  hospital_nearby TEXT,
  bio TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE, -- Donors stay FALSE until Admin approves
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_available_today BOOLEAN NOT NULL DEFAULT TRUE,
  last_donation_date DATE, -- Used to compute 90-day cooldown
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_profiles_role_verified ON public.profiles(role, is_verified);
CREATE INDEX idx_profiles_blood_area ON public.profiles(blood_group, karachi_area);

-- 3. BLOOD REQUESTS TABLE (Auto-expires after 48 hours)
CREATE TABLE public.blood_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  patient_name TEXT NOT NULL,
  blood_group blood_group_type NOT NULL,
  units_needed INTEGER NOT NULL CHECK (units_needed > 0 AND units_needed <= 10),
  hospital TEXT NOT NULL,
  karachi_area TEXT NOT NULL,
  urgency urgency_level NOT NULL DEFAULT 'Urgent',
  contact_phone TEXT NOT NULL,
  notes TEXT,
  status request_status NOT NULL DEFAULT 'Active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours')
);

CREATE INDEX idx_blood_requests_active_expiry ON public.blood_requests(status, expires_at);
CREATE INDEX idx_blood_requests_area_group ON public.blood_requests(karachi_area, blood_group);

-- 4. CONNECTION REQUESTS TABLE (LinkedIn/Upwork style, auto-expires after 48 hours)
CREATE TABLE public.connection_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  donor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blood_request_id UUID REFERENCES public.blood_requests(id) ON DELETE SET NULL,
  message TEXT,
  status connection_status NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
  responded_at TIMESTAMPTZ,
  CONSTRAINT chk_different_user_donor CHECK (user_id <> donor_id)
);

CREATE INDEX idx_connections_donor_status ON public.connection_requests(donor_id, status, expires_at);
CREATE INDEX idx_connections_user_status ON public.connection_requests(user_id, status, expires_at);

-- 5. MESSAGES TABLE (Donors messaging users on open blood requests or connections)
CREATE TABLE public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  blood_request_id UUID REFERENCES public.blood_requests(id) ON DELETE CASCADE,
  connection_request_id UUID REFERENCES public.connection_requests(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (char_length(trim(content)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_message_thread CHECK (
    blood_request_id IS NOT NULL OR connection_request_id IS NOT NULL
  )
);

CREATE INDEX idx_messages_request ON public.messages(blood_request_id, created_at);
CREATE INDEX idx_messages_connection ON public.messages(connection_request_id, created_at);

-- ============================================================================
-- HELPER FUNCTIONS: 90-DAY COOLDOWN, COMPATIBILITY & 48-HOUR AUTO-EXPIRY
-- ============================================================================

-- Current profile helper for RLS policies
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

-- Admin check helper for RLS policies
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE auth_user_id = auth.uid()
      AND role = 'admin'
  );
$$;

-- Verified donor check helper for RLS policies
CREATE OR REPLACE FUNCTION public.is_verified_donor()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE auth_user_id = auth.uid()
      AND role = 'donor'
      AND is_verified = TRUE
  );
$$;

-- Expire past-due 48-hour blood requests and connection requests
CREATE OR REPLACE FUNCTION public.expire_stale_records()
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE public.blood_requests
  SET status = 'Expired'
  WHERE status = 'Active'
    AND expires_at <= NOW();

  UPDATE public.connection_requests
  SET status = 'Expired'
  WHERE status = 'Pending'
    AND expires_at <= NOW();
END;
$$;

-- Keep updated_at fresh on profile edits
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- View for Donor Directory with live 90-day cooldown calculation
CREATE OR REPLACE VIEW public.donor_directory_view AS
SELECT
  p.id,
  p.full_name,
  p.phone,
  p.blood_group,
  p.karachi_area,
  p.hospital_nearby,
  p.bio,
  p.is_verified,
  p.is_available_today,
  p.last_donation_date,
  p.last_active_at,
  CASE
    WHEN p.last_donation_date IS NOT NULL
     AND (CURRENT_DATE - p.last_donation_date) < 90
    THEN TRUE
    ELSE FALSE
  END AS on_cooldown,
  GREATEST(
    0,
    90 - COALESCE((CURRENT_DATE - p.last_donation_date), 90)
  ) AS cooldown_days_remaining,
  (p.last_active_at >= (NOW() - INTERVAL '24 hours')) AS active_today
FROM public.profiles p
WHERE p.role = 'donor'
  AND p.is_verified = TRUE;

-- ============================================================================
-- ROW-LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blood_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connection_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- --- PROFILES POLICIES ---
-- Anyone can view verified donors; users can view their own profile; admins can view all profiles
CREATE POLICY profiles_select_policy ON public.profiles
FOR SELECT
USING (
  public.is_admin()
  OR auth_user_id = auth.uid()
  OR (role = 'donor' AND is_verified = TRUE)
);

-- Users can insert their own profile, but cannot self-approve as a verified donor or admin
CREATE POLICY profiles_insert_policy ON public.profiles
FOR INSERT
WITH CHECK (
  public.is_admin()
  OR (
    auth_user_id = auth.uid()
    AND is_verified = FALSE
    AND role IN ('user', 'donor')
  )
);

-- Users can update their own profile fields (without self-approving donor verification); admins can approve/manage all
CREATE POLICY profiles_update_policy ON public.profiles
FOR UPDATE
USING (
  public.is_admin()
  OR auth_user_id = auth.uid()
)
WITH CHECK (
  public.is_admin()
  OR (
    auth_user_id = auth.uid()
    AND is_verified = FALSE
  )
);

CREATE POLICY profiles_delete_policy ON public.profiles
FOR DELETE
USING (public.is_admin() OR auth_user_id = auth.uid());

-- --- BLOOD REQUESTS POLICIES ---
-- Active non-expired requests are visible to everyone; owners and admins can view all their requests
CREATE POLICY blood_requests_select_policy ON public.blood_requests
FOR SELECT
USING (
  public.is_admin()
  OR user_id = public.current_profile_id()
  OR (status = 'Active' AND expires_at > NOW())
);

CREATE POLICY blood_requests_insert_policy ON public.blood_requests
FOR INSERT
WITH CHECK (
  public.is_admin()
  OR user_id = public.current_profile_id()
);

CREATE POLICY blood_requests_update_policy ON public.blood_requests
FOR UPDATE
USING (
  public.is_admin()
  OR user_id = public.current_profile_id()
)
WITH CHECK (
  public.is_admin()
  OR user_id = public.current_profile_id()
);

CREATE POLICY blood_requests_delete_policy ON public.blood_requests
FOR DELETE
USING (
  public.is_admin()
  OR user_id = public.current_profile_id()
);

-- --- CONNECTION REQUESTS POLICIES ---
-- Only the sending user, target donor, or admin can view a connection request
CREATE POLICY connection_requests_select_policy ON public.connection_requests
FOR SELECT
USING (
  public.is_admin()
  OR user_id = public.current_profile_id()
  OR donor_id = public.current_profile_id()
);

-- Authenticated users can send a connection request to a verified donor within 48 hours
CREATE POLICY connection_requests_insert_policy ON public.connection_requests
FOR INSERT
WITH CHECK (
  public.is_admin()
  OR (
    user_id = public.current_profile_id()
    AND status = 'Pending'
    AND expires_at > NOW()
    AND EXISTS (
      SELECT 1 FROM public.profiles d
      WHERE d.id = donor_id
        AND d.role = 'donor'
        AND d.is_verified = TRUE
    )
  )
);

-- Target donor can accept/decline pending non-expired requests; sender can cancel/update own; admin can manage all
CREATE POLICY connection_requests_update_policy ON public.connection_requests
FOR UPDATE
USING (
  public.is_admin()
  OR donor_id = public.current_profile_id()
  OR user_id = public.current_profile_id()
)
WITH CHECK (
  public.is_admin()
  OR donor_id = public.current_profile_id()
  OR user_id = public.current_profile_id()
);

CREATE POLICY connection_requests_delete_policy ON public.connection_requests
FOR DELETE
USING (
  public.is_admin()
  OR user_id = public.current_profile_id()
  OR donor_id = public.current_profile_id()
);

-- --- MESSAGES POLICIES ---
-- Only sender, receiver, or admin can read messages
CREATE POLICY messages_select_policy ON public.messages
FOR SELECT
USING (
  public.is_admin()
  OR sender_id = public.current_profile_id()
  OR receiver_id = public.current_profile_id()
);

-- Verified donors (or participants/admins) can send messages on open requests/connections
CREATE POLICY messages_insert_policy ON public.messages
FOR INSERT
WITH CHECK (
  public.is_admin()
  OR (
    sender_id = public.current_profile_id()
    AND (
      public.is_verified_donor()
      OR EXISTS (
        SELECT 1 FROM public.connection_requests cr
        WHERE cr.id = connection_request_id
          AND (cr.user_id = public.current_profile_id() OR cr.donor_id = public.current_profile_id())
          AND cr.status <> 'Expired'
          AND cr.expires_at > NOW()
      )
    )
  )
);

-- Enable Supabase Realtime for messages table
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;