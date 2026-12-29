-- Exclude blood requests whose needed_by date/time has already passed
CREATE OR REPLACE FUNCTION public.get_open_blood_requests()
RETURNS TABLE (
  id uuid, blood_group text, units_needed integer, urgency text,
  latitude double precision, longitude double precision,
  needed_by timestamptz, status text, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.id, r.blood_group, r.units_needed, r.urgency,
         r.latitude, r.longitude, r.needed_by, r.status, r.created_at
  FROM public.blood_requests r
  WHERE r.status = 'open'
    AND (r.needed_by IS NULL OR r.needed_by >= now())
    AND auth.uid() IS NOT NULL;
$$;

GRANT EXECUTE ON FUNCTION public.get_open_blood_requests() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_blood_request_detail(_request_id uuid)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  patient_name text,
  blood_group text,
  units_needed integer,
  urgency text,
  status text,
  latitude double precision,
  longitude double precision,
  needed_by timestamptz,
  reason text,
  notes text,
  created_at timestamptz,
  requester_name text,
  requester_phone text,
  requester_address text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id,
         r.user_id,
         r.patient_name,
         r.blood_group,
         r.units_needed,
         r.urgency,
         r.status,
         r.latitude,
         r.longitude,
         r.needed_by,
         r.reason,
         r.notes,
         r.created_at,
         COALESCE(p.full_name, r.patient_name, 'Blood Requester') AS requester_name,
         NULLIF(TRIM(p.phone), '') AS requester_phone,
         p.address AS requester_address
  FROM public.blood_requests r
  LEFT JOIN public.profiles p ON p.id = r.user_id
  WHERE r.id = _request_id
    AND (r.status = 'open' OR r.user_id = auth.uid())
    AND r.status <> 'expired'
    AND (r.needed_by IS NULL OR r.needed_by >= now())
    AND auth.uid() IS NOT NULL;
$$;

GRANT EXECUTE ON FUNCTION public.get_blood_request_detail(uuid) TO authenticated, service_role;
