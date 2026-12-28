ALTER TABLE public.phc_admin_accounts ADD COLUMN opd_only boolean NOT NULL DEFAULT false;

CREATE TABLE public.phc_clinic_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_name text NOT NULL CHECK (length(btrim(clinic_name)) BETWEEN 2 AND 100),
  opd_name text NOT NULL CHECK (length(btrim(opd_name)) BETWEEN 2 AND 100),
  UNIQUE (clinic_name, opd_name)
);

CREATE TABLE public.phc_opd_members (
  user_id uuid NOT NULL REFERENCES public.phc_admin_accounts(user_id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.phc_clinic_units(id),
  role text NOT NULL CHECK (role IN ('clinician','viewer')),
  PRIMARY KEY (user_id,unit_id)
);

CREATE TABLE public.phc_opd_visits (
  visit_id uuid PRIMARY KEY REFERENCES public.phc_visits(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.phc_clinic_units(id)
);

CREATE INDEX phc_opd_members_by_unit ON public.phc_opd_members(unit_id,user_id);
CREATE INDEX phc_opd_visits_by_unit ON public.phc_opd_visits(unit_id,visit_id);

ALTER TABLE public.phc_clinic_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phc_opd_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phc_opd_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.phc_clinic_units,public.phc_opd_members,public.phc_opd_visits FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.phc_clinic_units,public.phc_opd_members,public.phc_opd_visits TO service_role;
GRANT DELETE ON public.phc_opd_members TO service_role;

CREATE FUNCTION public.phc_opd_visit_role(p_actor uuid,p_visit uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT membership.role
  FROM public.phc_admin_accounts account
  JOIN public.phc_opd_members membership ON membership.user_id = account.user_id
  JOIN public.phc_opd_visits assigned ON assigned.unit_id = membership.unit_id
  WHERE account.user_id = p_actor AND account.active AND account.opd_only AND assigned.visit_id = p_visit;
$$;

CREATE FUNCTION public.phc_opd_previous_consultation(p_actor uuid,p_visit uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT to_jsonb(document) || jsonb_build_object('visit_date',previous.visit_date)
  FROM public.phc_opd_visits current_assignment
  JOIN public.phc_visits current_visit ON current_visit.id = current_assignment.visit_id
  JOIN public.phc_visits previous ON previous.patient_id = current_visit.patient_id
    AND (previous.visit_date,previous.visit_time,previous.id) < (current_visit.visit_date,current_visit.visit_time,current_visit.id)
  JOIN public.phc_opd_visits prior_assignment ON prior_assignment.visit_id = previous.id
    AND prior_assignment.unit_id = current_assignment.unit_id
  JOIN public.phc_consultation_documents document ON document.visit_id = previous.id
  WHERE current_visit.id = p_visit AND public.phc_opd_visit_role(p_actor,p_visit) IS NOT NULL
  ORDER BY previous.visit_date DESC,previous.visit_time DESC,previous.id DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.phc_opd_visit_role(uuid,uuid), public.phc_opd_previous_consultation(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.phc_opd_visit_role(uuid,uuid), public.phc_opd_previous_consultation(uuid,uuid)
  TO service_role;
