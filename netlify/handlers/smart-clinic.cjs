'use strict';

const {json, supa} = require('../functions/_common');
const {identify, sameOrigin} = require('../lib/doctor-auth.cjs');
const {context} = require('../lib/deploy-context.cjs');
const {randomUUID} = require('node:crypto');
const saarasBatch = require('../lib/saaras-batch.cjs');
const {retrieveAndExplain} = require('../lib/repertory-rag.cjs');
const {visitRole,readUnits,writeUnits} = require('../lib/opd-access.cjs');
const boericke = require('../../docs/boericke-repertory-index.json');
const repertory = require('../../docs/kent-repertory-index.json');
const sourceRubrics = require('../../docs/source-verified-rubrics.json');
const rubricIds = new Set([repertory, boericke, ...sourceRubrics].flatMap(index => index.rubrics.map(rubric => rubric.id)));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const consultationFields = ['history', 'observations', 'follow_up'];
const prescriptionCategories = new Set(['medicine','biochemical-salts','cosmetics','herbal-products','mother-tincture']);
const tinctureQuantities = new Set([10, 15, 30, 50, 100]);
const prescriptionQuantityUnits = new Set(['count','dram','mL','g','tablets','capsules','packs']);
const audioBucket = 'phc-consultation-audio';
const storageRoute = '/storage/v1';
const audioTypes = new Set(['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg','audio/aac','audio/x-m4a','audio/x-wav']);

function publicStorageKey() {
  const key = process.env.PHC_SUPABASE_AUTH_KEY?.trim();
  if (key && key !== process.env.PHC_SUPABASE_SERVER_KEY?.trim()) {
    if (/^sb_publishable_[\w-]+$/u.test(key)) return key;
    if (/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(key)) {
      try {
        const claims = JSON.parse(Buffer.from(key.split('.')[1],'base64url'));
        if (claims.role === 'anon') return key;
      } catch {}
    }
  }
  throw Error('The publishable storage API key is unavailable.');
}

async function signAudio(route, file, upload) {
  const origin = process.env.SUPABASE_URL;
  const key = process.env.PHC_SUPABASE_SERVER_KEY;
  const response = await fetch(origin + storageRoute + route + file, {
    method: 'POST',
    headers: {apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'},
    body: JSON.stringify(upload ? {} : {expiresIn: 300}),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Error('Audio storage request failed.');
  const result = await response.json();
  const relative = upload ? result.url : result.signedURL;
  if (typeof relative !== 'string' || !relative.startsWith(route + file + '?')) throw Error('Invalid audio URL.');
  return origin + storageRoute + relative;
}

function validEvidence(evidence) {
  if (evidence === undefined) return true;
  return evidence && typeof evidence.excerpt === 'string' && evidence.excerpt.trim().length > 0 &&
    ['Mind','Generals','Particulars','Needs review'].includes(evidence.group) &&
    Object.entries({excerpt:600,speaker:50,terms:160,timing:100,relief:100,aggravation:100}).every(([field,limit]) =>
      evidence[field] === undefined || typeof evidence[field] === 'string' &&
      evidence[field].length <= limit && !evidence[field].includes('\u0000'));
}

function validSession(session) {
  return session && typeof session.transcript === 'string' && session.transcript.length <= 75000 &&
    !session.transcript.includes('\u0000') && Array.isArray(session.rubrics) && session.rubrics.length <= 100 &&
    (session.sources === undefined || Array.isArray(session.sources) && session.sources.length >= 1 && session.sources.length <= 2 &&
      new Set(session.sources).size === session.sources.length && session.sources.every(source =>
        ['Kent','Boericke','Bönninghausen','Boger','Gentry','Knerr'].includes(source))) &&
    session.rubrics.every(rubric => [rubric?.label, rubric?.source, rubric?.pageLabel].every((value, index) =>
      typeof value === 'string' && value.length > 0 && value.length <= [600, 80, 80][index] && !value.includes('\u0000')) &&
      (rubric.weight === undefined || [1,2,3].includes(rubric.weight)) &&
      (rubric.pinned === undefined || typeof rubric.pinned === 'boolean') && validEvidence(rubric.evidence));
}
const referenceMedicineNames = [repertory, boericke, ...sourceRubrics].flatMap(index =>
  index.rubrics.flatMap(rubric => (rubric.historicalMedicines || []).map(medicine => medicine.name)));

function validFollowUp(date) {
  if (date === null) return true;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < '2000-01-01' || date > '2100-12-31') return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function validQuantity({category, quantity_ml, quantity}) {
  if (quantity === undefined) {
    return category === 'mother-tincture' ? tinctureQuantities.has(quantity_ml) : quantity_ml === undefined;
  }
  return quantity_ml === undefined && quantity && typeof quantity.amount === 'number' &&
    quantity.amount >= 0.01 && quantity.amount <= 999999 &&
    Number(quantity.amount.toFixed(2)) === quantity.amount && prescriptionQuantityUnits.has(quantity.unit);
}

function validPrescription(rows) {
  return Array.isArray(rows) && rows.length <= 12 && rows.every(row =>
    [row?.name, row?.potency, row?.directions].every(value => typeof value === 'string' && !/[\u0000-\u001f\u007f]/u.test(value)) &&
    (row.category === undefined || prescriptionCategories.has(row.category)) &&
    row.name.trim() && row.name.length <= 150 && row.potency.length <= 32 &&
    (row.category === 'cosmetics' || row.category === 'herbal-products' || row.category === 'mother-tincture' || row.potency.trim()) &&
    validQuantity(row) &&
    row.directions.length <= 180 && Number.isInteger(row.days) && row.days >= 1 && row.days <= 3650);
}

exports.enabled = () => process.env.PHC_SMART_CLINIC_ENABLED === 'true'
  && process.env.PHC_DASHBOARD_ENABLED === 'true'
  && process.env.PHC_ENVIRONMENT === 'staging'
  && ['deploy-preview', 'branch-deploy', 'dev'].includes(context)
  && process.env.CONTEXT !== 'production'
  && process.env.SUPABASE_URL === 'https://cefhdbqlzuxvnmktyxyk.supabase.co';

exports.handler = async event => {
  if (!exports.enabled()) return json(404, {error: 'Smart Clinic is unavailable.'});
  const user = await identify(event);
  if (!user) return json(401, {error: 'Doctor sign-in required.'});
  const q = event.queryStringParameters || {};
  try {
    if (q.section === 'kent-index') {
      if (event.httpMethod !== 'GET') return json(405, {error: 'Method not allowed.'});
      const owner = 'doctor_id=eq.' + user.id;
      const [index] = await supa('phc_kent_account_indexes?' + owner + '&select=digest,part_count,byte_count');
      if (!index || q.part === undefined) return json(200, {index: index || null});
      if (!/^(0|[1-9][0-9]?)$/.test(q.part) || Number(q.part) >= index.part_count ||
          q.digest !== index.digest) return json(400, {error: 'Invalid Kent index part.'});
      const [part] = await supa('phc_kent_index_parts?' + owner + '&digest=eq.' + index.digest +
        '&part=eq.' + q.part + '&select=content');
      if (!part || typeof part.content !== 'string' || !part.content.startsWith('\\x')) {
        return json(503, {error: 'The private Kent index is incomplete.'});
      }
      return json(200, {data: Buffer.from(part.content.slice(2), 'hex').toString('base64')});
    }
    if (event.httpMethod === 'GET') {
      if (q.section === 'clinic-units') return await readUnits(user,q);
      if (q.section === 'saaras-status') {
        return json(200, {configured: Boolean(process.env.PHC_SARVAM_API_KEY?.trim())});
      }
      if (q.section === 'medicines') {
        const rows = await supa('phc_medicine_library?doctor_id=eq.' + user.id + '&select=medicines');
        if (q.names === '1') {
          return json(200, {names: [...(rows[0]?.medicines || []).map(row => row.name), ...referenceMedicineNames]});
        }
        return json(200, {medicines: rows[0]?.medicines || []});
      }
      if (q.section === 'previous-consultation' && uuid.test(q.visitId || '')) {
        if (!await visitRole(user,q.visitId)) return json(403,{error:'You do not have access to this visit.'});
        const previous = user.opdOnly
          ? await supa('rpc/phc_opd_previous_consultation','POST',{p_actor:user.id,p_visit:q.visitId})
          : await supa('rpc/phc_previous_consultation','POST',{p_visit:q.visitId});
        return json(200, {previous: previous || null});
      }
      if (q.section === 'recording' && uuid.test(q.visitId || '') && uuid.test(q.id || '')) {
        if (!await visitRole(user,q.visitId)) return json(403,{error:'You do not have access to this visit.'});
        const [record] = await supa('phc_consultation_documents?visit_id=eq.' + q.visitId + '&select=recordings');
        if (!record?.recordings.includes(q.id)) return json(404, {error:'Saved recording not found.'});
        return json(200, {url: await signAudio('/object/sign/', audioBucket + '/' + q.visitId + '/' + q.id, false)});
      }
      if (q.section === 'consultation' && uuid.test(q.visitId || '')) {
        if (!await visitRole(user,q.visitId)) return json(403,{error:'You do not have access to this visit.'});
        const rows = await supa('phc_consultation_documents?visit_id=eq.' + q.visitId);
        return json(200, {document: rows[0] || null});
      }
      if (q.section === 'library') {
        const progress = await supa('phc_reference_progress?doctor_id=eq.' + user.id + '&select=book_id,bookmarked,note,last_opened');
        return json(200, {progress: progress.filter(row => rubricIds.has(row.book_id)), repertory, boericke, sourceRubrics});
      }
      return json(400, {error: 'Invalid request.'});
    }
    if (event.httpMethod !== 'POST') return json(405, {error: 'Method not allowed.'});
    if (!sameOrigin(event)) return json(403, {error: 'Request origin not allowed.'});
    if (Buffer.byteLength(event.body || '') > (['medicines', 'transcription'].includes(q.section) ? 2000000 : 512000)) return json(413, {error: 'Request too large.'});
    let body;
    try { body = JSON.parse(event.body); } catch { return json(400, {error: 'Invalid request.'}); }
    if (!body || typeof body !== 'object') return json(400, {error: 'Invalid request.'});
    if (q.section === 'repertory-rag') {
      const editions = [{...repertory,source:'Kent'},{...boericke,source:'Boericke'},...sourceRubrics];
      const allowed = new Set(editions.map(edition => edition.source));
      const {consent,visitId,sources,chapter = ''} = body;
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (consent !== true || typeof visitId !== 'string' || !uuid.test(visitId) ||
          query.length < 3 || query.length > 160 || /[\u0000-\u001f\u007f]/u.test(query) ||
          typeof chapter !== 'string' || chapter.length > 80 ||
          !Array.isArray(sources) || !sources.length || sources.length > allowed.size ||
          !sources.every(source => allowed.has(source))) {
        return json(400,{error:'Confirm OpenAI consent and enter brief, non-identifying rubric search terms.'});
      }
      if (await visitRole(user,visitId) !== 'clinician') {
        return json(403,{error:'Clinician access is required for this visit.'});
      }
      const key = process.env.PHC_RAG_OPENAI_API_KEY?.trim();
      if (!key) return json(503,{error:'Cloud repertory search needs PHC_RAG_OPENAI_API_KEY on this deployment.'});
      try {
        return json(200,await retrieveAndExplain({editions,query,sources,chapter,key}));
      } catch {
        return json(502,{error:'Cloud repertory search could not finish. Try again or use the existing rubric search.'});
      }
    }
    if (q.section === 'clinic-units') return await writeUnits(user,body);
    if (q.section === 'speaker-transcription') {
      if (body.consent !== true || !uuid.test(body.visitId || '') || !uuid.test(body.recordingId || '') ||
          !['prepare','start','status'].includes(body.action)) {
        return json(400,{error:'Confirm cloud transcription consent for this saved recording.'});
      }
      if (await visitRole(user,body.visitId) !== 'clinician') return json(403,{error:'Clinician access is required for this visit.'});
      const [record] = await supa('phc_consultation_documents?visit_id=eq.' + body.visitId + '&select=recordings');
      if (!record?.recordings.includes(body.recordingId)) return json(404,{error:'Saved recording not found.'});
      if (!saarasBatch.key()) return json(503,{error:'Saaras cloud transcription needs a configured API key.'});
      if (body.action !== 'prepare') {
        const ticket = saarasBatch.readTicket(body.ticket,user.id);
        if (!ticket || ticket.visit !== body.visitId || ticket.recording !== body.recordingId) {
          return json(400,{error:'The transcription session expired. Start a new session.'});
        }
        return json(200,await saarasBatch.check(ticket,body.action === 'start'));
      }
      if (!saarasBatch.languageCodes.has(body.language) || !['transcribe','translate','codemix'].includes(body.mode)) {
        return json(400,{error:'Choose a supported Saaras language and output mode.'});
      }
      const audio = await signAudio('/object/sign/',audioBucket + '/' + body.visitId + '/' + body.recordingId,false);
      const ticket = await saarasBatch.prepare(audio,body.language,body.mode,
        {actor:user.id,visit:body.visitId,recording:body.recordingId});
      return json(200,{ticket});
    }
    if (q.section === 'recording') {
      if (!uuid.test(body.visitId || '') || body.storageConsent !== true || !audioTypes.has(body.mime) ||
          !Number.isInteger(body.size) || body.size < 1 || body.size > 50 * 1024 * 1024) {
        return json(400, {error:'Confirm audio storage consent and choose a supported recording up to 50 MB.'});
      }
      if (await visitRole(user,body.visitId) !== 'clinician') return json(403,{error:'Clinician access is required for this visit.'});
      const [visit] = await supa('phc_visits?id=eq.' + body.visitId + '&select=id');
      if (!visit) return json(404, {error:'Visit not found.'});
      const id = randomUUID();
      const objectName = visit.id + '/' + id;
      const url = await signAudio('/object/upload/sign/', audioBucket + '/' + objectName, true);
      if (body.size > 6 * 1024 * 1024) {
        const signed = new URL(url);
        const token = signed.searchParams.get('token');
        if (!token) throw Error('Storage did not return an upload token.');
        const endpoint = 'https://cefhdbqlzuxvnmktyxyk.storage.supabase.co/storage/v1/upload/resumable/sign';
        return json(200,{id,resumable:{endpoint,token,publishableKey:publicStorageKey(),bucket:audioBucket,objectName}});
      }
      return json(200, {id, url});
    }
    if (q.section === 'transcription') {
      if (user.opdOnly) return json(403,{error:'Use speaker transcription from an assigned, saved recording.'});
      const formats = {'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg'};
      const {language = 'hi-IN', mode = 'codemix'} = body;
      if (body.consent !== true || !Object.hasOwn(formats, body.mime) ||
          !saarasBatch.languageCodes.has(language) ||
          !['codemix', 'transcribe', 'translate'].includes(mode) ||
          typeof body.audio !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.audio)) {
        return json(400, {error: 'Confirm cloud transcription consent and supply a test recording with valid Saaras settings.'});
      }
      const key = process.env.PHC_SARVAM_API_KEY?.trim();
      if (!key) return json(503, {error: 'Saaras v4 needs a server API key before it can transcribe.'});
      const form = new FormData();
      form.append('file', new Blob([Buffer.from(body.audio, 'base64')], {type: body.mime}), 'recording.' + formats[body.mime]);
      form.append('model', 'saaras:v4');
      form.append('language_code', language);
      form.append('mode', mode);
      let response;
      try {
        response = await fetch('https://api.sarvam.ai/speech-to-text', {
          method: 'POST', headers: {'api-subscription-key': key}, body: form, signal: AbortSignal.timeout(20000)
        });
      } catch (error) {
        return json(502, {error: error.name === 'TimeoutError' ? 'Saaras took too long to respond.'
          : 'Could not reach Saaras.'});
      }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        const messages = {
          400: 'Saaras rejected the audio or its transcription settings.',
          422: 'Saaras rejected the audio or its transcription settings.',
          401: 'Saaras rejected the server API key.',
          403: 'The server API key does not have access to Saaras.',
          429: result?.error?.code === 'insufficient_quota_error' ? 'The Sarvam account has insufficient credits.'
            : 'Saaras is rate limiting requests. Wait before retrying.'
        };
        return json(502, {error: messages[response.status] || 'Saaras could not process the clip.'});
      }
      if (typeof result?.transcript !== 'string') return json(502, {error: 'Saaras returned no transcript.'});
      return json(200, {text: result.transcript});
    }
    if (q.section === 'medicines') {
      const records = body.medicines;
      if (!Array.isArray(records) || !records.length || records.length > 1500 ||
          records.some(row => typeof row?.name !== 'string' || !row.name.trim() || row.name.length > 150 ||
            !Number.isInteger(row.page) || row.page < 1 || row.page > 595 ||
            typeof row.text !== 'string' || row.text.length > 50000)) {
        return json(400, {error: 'Choose the Boericke medicine data file.'});
      }
      const medicines = records.map(({name, page, text}) => ({name, page, text}));
      const key = 'phc_medicine_library?doctor_id=eq.' + user.id;
      const rows = await supa(key, 'PATCH', {medicines});
      if (!rows.length) {
        try {
          await supa('phc_medicine_library', 'POST', {doctor_id: user.id, medicines});
        } catch (error) {
          if (error.code !== '23505') throw error;
          await supa(key, 'PATCH', {medicines});
        }
      }
      return json(200, {count: medicines.length});
    }
    if (body.action === 'search_history') {
      if (user.opdOnly) return json(403,{error:'Open an assigned visit to see its previous OPD consultation.'});
      const term = typeof body.term === 'string' ? body.term.trim() : '';
      if (!uuid.test(body.patientId || '') || !/^[\p{L}\p{M}\p{N} .’'-]{2,80}$/u.test(term)) {
        return json(400,{error:'Enter a search phrase of 2–80 letters or numbers.'});
      }
      const filter = new URLSearchParams({
        select:'visit_id,reviewed_at,phc_visits!inner(visit_date,visit_time,kind,mode)',
        'phc_visits.patient_id':'eq.' + body.patientId,
        or:'(history.ilike."*' + term + '*",observations.ilike."*' + term + '*",session_details->>transcript.ilike."*' + term + '*")',
        order:'phc_visits(visit_date).desc,phc_visits(visit_time).desc,visit_id.desc',limit:'31'
      });
      const rows = await supa('phc_consultation_documents?' + filter);
      return json(200,{items:rows.slice(0,30).map(row => ({id:row.visit_id,...row.phc_visits,reviewed:!!row.reviewed_at})),
        truncated:rows.length > 30});
    }
    if (body.action === 'consultation' && typeof body.visitId === 'string' && uuid.test(body.visitId)
      && Number.isInteger(body.version) && body.version >= 0 && body.version < 2147483647
      && body.consent === true && typeof body.reviewed === 'boolean'
      && consultationFields.every(field => typeof body[field] === 'string' && body[field].length <= 3000)) {
      if (await visitRole(user,body.visitId) !== 'clinician') return json(403,{error:'Clinician access is required for this visit.'});
      const structured = Object.hasOwn(body, 'prescription') || Object.hasOwn(body, 'follow_up_on');
      const full = Object.hasOwn(body, 'session') || Object.hasOwn(body, 'recordingId');
      const details = {};
      if (full) {
        if (!structured || !validSession(body.session) ||
            (body.recordingId !== null && (typeof body.recordingId !== 'string' ||
              !uuid.test(body.recordingId) || body.storageConsent !== true))) {
          return json(400, {error:'Check the transcript, confirmed rubrics and audio storage consent.'});
        }
        const {transcript, sources, rubrics} = body.session;
        details.p_session = {transcript:transcript.trim(), ...(sources ? {sources} : {}), rubrics:rubrics.map(
          ({label, source, pageLabel, weight, pinned, evidence}) => ({label,source,pageLabel,
            ...(weight > 1 ? {weight} : {}), ...(pinned ? {pinned} : {}),
            ...(evidence ? {evidence:Object.fromEntries(['excerpt','speaker','group','terms','timing','relief','aggravation']
              .filter(field => typeof evidence[field] === 'string').map(field => [field,evidence[field]]))} : {})
          }))};
        details.p_recording = body.recordingId;
      }
      if (structured) {
        if (!validPrescription(body.prescription) || !validFollowUp(body.follow_up_on)) {
          return json(400, {error: 'Check the follow-up date and each item. Enter potency for medicines and biochemical salts, and select a quantity for Mother Tincture.'});
        }
        details.p_prescription = body.prescription.map(({name, potency, days, directions, category, quantity_ml, quantity}) =>
          ({name: name.trim(), potency: potency.trim(), days, directions: directions.trim(), ...(category ? {category} : {}),
            ...(quantity_ml === undefined ? {} : {quantity_ml}),
            ...(quantity ? {quantity:{amount:quantity.amount,unit:quantity.unit}} : {})}));
        details.p_follow_up_on = body.follow_up_on;
      }
      if (!consultationFields.some(field => body[field].trim()) && !details.p_session?.transcript &&
          !details.p_session?.rubrics.length && !details.p_recording &&
          !details.p_prescription?.length && !details.p_follow_up_on && (!structured || body.version === 0)) {
        return json(400, {error: 'Enter case notes, a medicine or a follow-up date.'});
      }
      const fn = full ? 'phc_save_consultation_session' :
        structured ? 'phc_save_consultation_prescription' : 'phc_save_consultation_document';
      const document = await supa('rpc/' + fn, 'POST', {
        p_actor: user.id, p_visit: body.visitId, p_version: body.version,
        p_history: body.history, p_observations: body.observations,
        p_follow_up: body.follow_up, p_consent: body.consent, p_reviewed: body.reviewed, ...details
      });
      return json(200, {document});
    }
    const saving = body.action === 'progress' && typeof body.bookmarked === 'boolean'
      && typeof body.note === 'string' && body.note.length <= 4000;
    if (saving && rubricIds.has(body.bookId)) {
      const key = 'doctor_id=eq.' + user.id + '&book_id=eq.' + body.bookId;
      const changes = {bookmarked: body.bookmarked, note: body.note};
      let rows = await supa('phc_reference_progress?' + key, 'PATCH', changes);
      if (!rows.length) {
        try {
          rows = await supa('phc_reference_progress', 'POST', {doctor_id: user.id, book_id: body.bookId, bookmarked: false, note: '', ...changes});
        } catch (error) {
          if (error.code !== '23505') throw error;
          rows = await supa('phc_reference_progress?' + key, 'PATCH', changes);
        }
      }
      const {book_id, bookmarked, note, last_opened} = rows[0];
      return json(200, {progress: {book_id, bookmarked, note, last_opened}});
    }
    return json(400, {error: 'Check the entered values and confirm consent if required.'});
  } catch (error) {
    if (error.code === '40001') return json(409, {error: 'Another edit was saved. Reopen this visit before saving again.'});
    if (error.code === '22023') return json(400, {error: 'Check the consultation fields or recording, then save again.'});
    return json(503, {error: 'Smart Clinic data is temporarily unavailable.'});
  }
};
