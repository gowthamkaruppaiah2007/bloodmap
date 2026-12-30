-- Stores direct donor notification requests from the Home / Donor Profile pages.
-- A donor's WhatsApp number is revealed to the requester ONLY after status = 'accepted'.
CREATE TABLE IF NOT EXISTS public.donor_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requester_name text,
  donor_id uuid NOT NULL REFERENCES public.donors(id) ON DELETE CASCADE,
  donor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  blood_group text NOT NULL,
  message text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT donor_alerts_requester_donor_key UNIQUE (requester_id, donor_id)
);

CREATE INDEX IF NOT EXISTS idx_donor_alerts_donor_user ON public.donor_alerts(donor_user_id, status);
CREATE INDEX IF NOT EXISTS idx_donor_alerts_requester ON public.donor_alerts(requester_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.donor_alerts TO authenticated;
GRANT ALL ON public.donor_alerts TO service_role;

ALTER TABLE public.donor_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own sent or received donor alerts" ON public.donor_alerts;
CREATE POLICY "Users view own sent or received donor alerts"
  ON public.donor_alerts FOR SELECT TO authenticated
  USING (auth.uid() = requester_id OR auth.uid() = donor_user_id);

DROP POLICY IF EXISTS "Requesters insert own donor alerts" ON public.donor_alerts;
CREATE POLICY "Requesters insert own donor alerts"
  ON public.donor_alerts FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = requester_id);

DROP POLICY IF EXISTS "Parties update donor alerts" ON public.donor_alerts;
CREATE POLICY "Parties update donor alerts"
  ON public.donor_alerts FOR UPDATE TO authenticated
  USING (auth.uid() = donor_user_id OR auth.uid() = requester_id)
  WITH CHECK (auth.uid() = donor_user_id OR auth.uid() = requester_id);

DROP POLICY IF EXISTS "Requesters delete own donor alerts" ON public.donor_alerts;
CREATE POLICY "Requesters delete own donor alerts"
  ON public.donor_alerts FOR DELETE TO authenticated
  USING (auth.uid() = requester_id);

DROP TRIGGER IF EXISTS trg_donor_alerts_updated_at ON public.donor_alerts;
CREATE TRIGGER trg_donor_alerts_updated_at
  BEFORE UPDATE ON public.donor_alerts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'donor_alerts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.donor_alerts;
  END IF;
END $$;
