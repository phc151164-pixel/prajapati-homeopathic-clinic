INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('phc-consultation-audio', 'phc-consultation-audio', false, 52428800,
  ARRAY['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg','audio/aac','audio/x-m4a','audio/x-wav']);

ALTER TABLE public.phc_consultation_documents
  ADD COLUMN session_details jsonb NOT NULL DEFAULT '{"transcript":"","rubrics":[]}'::jsonb,
  ADD COLUMN recordings uuid[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(recordings) <= 30);

CREATE FUNCTION public.phc_save_consultation_session(
  p_actor uuid, p_visit uuid, p_version integer, p_history text, p_observations text,
  p_follow_up text, p_consent boolean, p_reviewed boolean, p_prescription jsonb,
  p_follow_up_on date, p_session jsonb, p_recording uuid
) RETURNS public.phc_consultation_documents
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.phc_consultation_documents;
BEGIN
  IF jsonb_typeof(p_session->'transcript') IS DISTINCT FROM 'string' OR
     char_length(p_session->>'transcript') > 75000 OR
     jsonb_typeof(p_session->'rubrics') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid consultation session' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_session->'rubrics') > 100 THEN
    RAISE EXCEPTION 'Too many rubric references' USING ERRCODE = '22023';
  END IF;
  PERFORM public.phc_save_consultation_prescription(p_actor, p_visit, p_version, p_history,
    p_observations, p_follow_up, p_consent, p_reviewed, p_prescription, p_follow_up_on);
  IF p_recording IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id = 'phc-consultation-audio' AND name = p_visit::text || '/' || p_recording::text
      AND metadata->>'size' ~ '^[1-9][0-9]*$'
  ) THEN
    RAISE EXCEPTION 'Audio upload incomplete' USING ERRCODE = '22023';
  END IF;
  UPDATE public.phc_consultation_documents
    SET session_details = p_session,
        recordings = CASE WHEN p_recording IS NULL OR p_recording = ANY(recordings)
          THEN recordings ELSE array_append(recordings, p_recording) END
    WHERE visit_id = p_visit RETURNING * INTO saved;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.phc_save_consultation_session(uuid,uuid,integer,text,text,text,boolean,boolean,jsonb,date,jsonb,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phc_save_consultation_session(uuid,uuid,integer,text,text,text,boolean,boolean,jsonb,date,jsonb,uuid)
  TO service_role;

CREATE FUNCTION public.phc_previous_consultation(p_visit uuid)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT to_jsonb(d) || jsonb_build_object('visit_date', previous.visit_date)
  FROM public.phc_visits current_visit
  JOIN public.phc_visits previous ON previous.patient_id = current_visit.patient_id
    AND (previous.visit_date, previous.visit_time, previous.id) <
        (current_visit.visit_date, current_visit.visit_time, current_visit.id)
  JOIN public.phc_consultation_documents d ON d.visit_id = previous.id
  WHERE current_visit.id = p_visit
  ORDER BY previous.visit_date DESC, previous.visit_time DESC, previous.id DESC
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.phc_previous_consultation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phc_previous_consultation(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
