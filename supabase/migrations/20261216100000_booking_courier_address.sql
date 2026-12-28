ALTER TABLE public.online_bookings ADD COLUMN courier_address text CHECK (char_length(btrim(courier_address)) BETWEEN 10 AND 500);
ALTER TABLE public.phc_clinic_requests ADD COLUMN courier_address text CHECK (char_length(btrim(courier_address)) BETWEEN 10 AND 500);

CREATE FUNCTION public.phc_request_clinic_booking_with_address(p_key uuid,p_date date,p_time text,p_mode text,p_name text,p_mobile text,p_kind text,p_whatsapp boolean,p_address text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
 IF p_address IS NULL OR char_length(btrim(p_address)) NOT BETWEEN 10 AND 500 THEN
   RAISE EXCEPTION 'Invalid courier address' USING ERRCODE='22023';
 END IF;
 result := public.phc_request_clinic_booking_v2(p_key,p_date,p_time,p_mode,p_name,p_mobile,p_kind,p_whatsapp);
 UPDATE public.phc_clinic_requests SET courier_address=btrim(p_address)
 WHERE id=(result->>'requestId')::uuid AND courier_address IS NULL;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.phc_request_clinic_booking_with_address(uuid,date,text,text,text,text,text,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.phc_request_clinic_booking_with_address(uuid,date,text,text,text,text,text,boolean,text) TO service_role;
