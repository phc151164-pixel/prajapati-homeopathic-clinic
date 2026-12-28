CREATE OR REPLACE FUNCTION public.phc_save_consultation_prescription(
  p_actor uuid, p_visit uuid, p_version integer, p_history text, p_observations text,
  p_follow_up text, p_consent boolean, p_reviewed boolean, p_prescription jsonb, p_follow_up_on date
) RETURNS public.phc_consultation_documents
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item jsonb;
  category text;
  quantity jsonb;
  quantity_amount numeric;
  saved public.phc_consultation_documents;
BEGIN
  IF jsonb_typeof(p_prescription) IS DISTINCT FROM 'array' OR p_reviewed IS NULL THEN
    RAISE EXCEPTION 'Invalid prescription' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_prescription) > 12 OR
      p_follow_up_on NOT BETWEEN DATE '2000-01-01' AND DATE '2100-12-31' THEN
    RAISE EXCEPTION 'Invalid prescription or follow-up date' USING ERRCODE = '22023';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_prescription) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR
        jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR
        jsonb_typeof(item->'potency') IS DISTINCT FROM 'string' OR
        jsonb_typeof(item->'days') IS DISTINCT FROM 'number' OR
        jsonb_typeof(item->'directions') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid prescription item' USING ERRCODE = '22023';
    END IF;
    category := coalesce(item->>'category', 'medicine');
    IF item - ARRAY['name','potency','days','directions','category','quantity_ml','quantity'] <> '{}'::jsonb OR
        (item ? 'category' AND jsonb_typeof(item->'category') IS DISTINCT FROM 'string') OR
        category NOT IN ('medicine','biochemical-salts','cosmetics','herbal-products','mother-tincture') OR
        char_length(btrim(item->>'name')) NOT BETWEEN 1 AND 150 OR
        char_length(item->>'potency') > 32 OR
        (category IN ('medicine','biochemical-salts') AND btrim(item->>'potency') = '') OR
        char_length(item->>'directions') > 180 OR
        item->>'name' ~ '[[:cntrl:]]' OR item->>'potency' ~ '[[:cntrl:]]' OR
        item->>'directions' ~ '[[:cntrl:]]' OR item->>'days' !~ '^[1-9][0-9]{0,3}$' THEN
      RAISE EXCEPTION 'Invalid prescription item' USING ERRCODE = '22023';
    END IF;
    IF item ? 'quantity' THEN
      quantity := item->'quantity';
      IF item ? 'quantity_ml' OR jsonb_typeof(quantity) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid prescription quantity' USING ERRCODE = '22023';
      END IF;
      IF jsonb_typeof(quantity->'amount') IS DISTINCT FROM 'number' OR
          jsonb_typeof(quantity->'unit') IS DISTINCT FROM 'string' OR
          quantity - ARRAY['amount','unit'] <> '{}'::jsonb OR
          quantity->>'unit' NOT IN ('count','dram','mL','g','tablets','capsules','packs') THEN
        RAISE EXCEPTION 'Invalid prescription quantity' USING ERRCODE = '22023';
      END IF;
      quantity_amount := (quantity->>'amount')::numeric;
      IF quantity_amount NOT BETWEEN 0.01 AND 999999 OR round(quantity_amount, 2) <> quantity_amount THEN
        RAISE EXCEPTION 'Invalid prescription quantity amount' USING ERRCODE = '22023';
      END IF;
    ELSIF category = 'mother-tincture' THEN
      IF jsonb_typeof(item->'quantity_ml') IS DISTINCT FROM 'number' OR
          item->>'quantity_ml' NOT IN ('10','15','30','50','100') THEN
        RAISE EXCEPTION 'Invalid Mother Tincture quantity' USING ERRCODE = '22023';
      END IF;
    ELSIF item ? 'quantity_ml' THEN
      RAISE EXCEPTION 'Quantity is only supported for Mother Tincture' USING ERRCODE = '22023';
    END IF;
    IF (item->>'days')::integer > 3650 THEN
      RAISE EXCEPTION 'Invalid duration' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Keep the existing consent, active doctor, visit lock, version check, and audit transaction.
  PERFORM public.phc_save_consultation_document(
    p_actor, p_visit, p_version, p_history, p_observations, p_follow_up, p_consent, p_reviewed
  );
  UPDATE public.phc_consultation_documents
    SET prescription = p_prescription, follow_up_on = p_follow_up_on
    WHERE visit_id = p_visit RETURNING * INTO saved;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.phc_save_consultation_prescription(uuid,uuid,integer,text,text,text,boolean,boolean,jsonb,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phc_save_consultation_prescription(uuid,uuid,integer,text,text,text,boolean,boolean,jsonb,date)
  TO service_role;

NOTIFY pgrst, 'reload schema';
