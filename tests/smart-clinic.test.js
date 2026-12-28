'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const deploy = require('../netlify/lib/deploy-context.cjs');
deploy.context = 'dev';
const {handler, enabled} = require('../netlify/handlers/smart-clinic.cjs');
const {draftChart, medicineSections, historyWithHeadings, historyWithoutEmptyHeadings,
  reportedHistoryDraft, mergeReportedHistory} = require('../public/assets/smart-clinic.js');
const doctor = '11111111-1111-4111-8111-111111111111';
const visit = '22222222-2222-4222-8222-222222222222';
const origin = 'https://phc-preview.example';
const event = (method, query = {}, body, headers = {}) => ({
  httpMethod: method, rawUrl: origin + '/smart-clinic', queryStringParameters: query,
  headers: {origin, cookie: '__Host-phc_access=synthetic', ...headers},
  body: JSON.stringify(body)
});



test('case sheet recognizes explicit headings and preserves unclassified wording', () => {
  assert.equal(draftChart('मुख्य शिकायत: Synthetic sample\nDuration: 2 days\nUnclassified text'),
    'Chief complaint: Synthetic sample\nDuration: 2 days\nUnclassified text');
  assert.equal(draftChart('Follow-up: keep wording unchanged'), 'Follow-up: keep wording unchanged');
});

test('structured excerpts retain explicit speaker, combined symptoms and the direction of a modality', () => {
  const {caseEvidence} = require('../public/assets/smart-clinic.js');
  const before = 'मल त्याग से पहले चिड़चिड़ापन और रोना, उसके बाद शांत हो जाती है';
  const items = caseEvidence([
    'Clinician: दर्द और खाँसी है?',
    'Attendant: ' + before + '।',
    'Patient: दिन और रात दोनों समय खाँसी आती है।',
    'Patient: डरकर नींद से उठता है और मां से चिपक जाता है।',
    'Patient: खाँसी नहीं है।'
  ].join('\n'));
  assert.deepEqual(items.map(({speaker,group,chapter,terms,timing,relief}) => [speaker,group,chapter,terms,timing,relief]),[
    ['Attendant','Mind','Mind','irritability stool before','Before stool','After stool'],
    ['Attendant','Mind','Mind','weeping stool before','Before stool','After stool'],
    ['Patient','Particulars','Cough','cough daytime night','Day and night',undefined],
    ['Patient','Mind','Mind','clinging',undefined,undefined],
    ['Patient','Generals','Sleep','waking fright',undefined,undefined]
  ]);
  assert.equal(items[0].excerpt,before);
  assert.equal(items[1].excerpt,before);
});

test('patient history starts with spaced headings and saves only populated sections', () => {
  const blank = historyWithHeadings('');
  assert.equal(blank.split('\n\n').length, 11);
  assert.match(blank, /^Chief complaint:\n\nDuration:\n\nPatient history:/u);
  assert.match(blank, /Current medicines and allergies:$/u);
  assert.equal(historyWithoutEmptyHeadings(blank), '');

  const existing = 'Prior synthetic notes\n\nsleep, appetite and thirst:\n  Existing observation';
  const filled = historyWithHeadings(existing);
  assert.equal(historyWithHeadings(filled), filled);
  assert.equal(historyWithoutEmptyHeadings(filled), existing);
  const history = mergeReportedHistory(filled, reportedHistoryDraft('Patient: My sleep is interrupted.'), 3000).text;
  assert.match(history, /sleep, appetite and thirst:\n  Existing observation\n  My sleep is interrupted\./u);
  assert.equal((history.match(/sleep, appetite and thirst:/giu) || []).length, 1);
});



test('Smart Clinic restricts deployment, authorizes the doctor, and binds writes to the session', async t => {
  const settings = {PHC_SMART_CLINIC_ENABLED: 'true', PHC_ENVIRONMENT: 'staging', PHC_DASHBOARD_ENABLED: 'true', CONTEXT: 'dev',
    PHC_SUPABASE_AUTH_KEY: 'sb_publishable_synthetic', PHC_SARVAM_API_KEY: 'synthetic-saaras', SUPABASE_URL: 'https://cefhdbqlzuxvnmktyxyk.supabase.co'};
  const old = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  const requests = [];
  let active = true;
  let opdOnly = false;
  let opdRole = 'viewer';
  let stale = false;
  let progress;
  let providerStatus = 200;
  const digest = '1'.repeat(64);
  const recordingId = '33333333-3333-4333-8333-333333333333';
  t.mock.method(globalThis, 'fetch', async (raw, options) => {
    const url = new URL(raw);
    requests.push({url, options});
    if (url.hostname === 'api.sarvam.ai' && url.pathname === '/speech-to-text') {
      assert.equal(options.body.get('model'), 'saaras:v4');
      assert.equal(options.body.get('language_code'), 'unknown');
      assert.equal(options.body.get('mode'), 'translate');
      if (providerStatus === 0) throw new DOMException('Internal timeout detail','TimeoutError');
      return Response.json(providerStatus === 200 ? {transcript:'Synthetic English text'} :
        {error:{code:'insufficient_quota_error',message:'Internal provider detail'}}, {status:providerStatus});
    }
    if (url.pathname === '/auth/v1/user') return Response.json({id: doctor});
    if (url.pathname.endsWith('/phc_admin_accounts')) return Response.json(active ? [{user_id: doctor,opd_only:opdOnly}] : []);
    if (url.pathname.endsWith('/phc_opd_visit_role')) {
      const {p_actor,p_visit} = JSON.parse(options.body);
      assert.equal(p_actor,doctor);
      return Response.json(p_visit === visit ? opdRole : null);
    }
    if (url.pathname.endsWith('/phc_opd_previous_consultation')) return Response.json({visit_id:visit});
    if (url.pathname.endsWith('/phc_kent_account_indexes')) {
      assert.equal(url.searchParams.get('doctor_id'), 'eq.' + doctor);
      return Response.json([{digest, part_count: 1, byte_count: 3}]);
    }
    if (url.pathname.endsWith('/phc_kent_index_parts')) {
      assert.equal(url.searchParams.get('doctor_id'), 'eq.' + doctor);
      assert.equal(url.searchParams.get('digest'), 'eq.' + digest);
      assert.equal(url.searchParams.get('part'), 'eq.0');
      return Response.json([{content: '\\x616263'}]);
    }
    if (url.pathname.endsWith('/phc_reference_progress')) {
      if (options.method === 'PATCH') return Response.json(progress ? [progress] : []);
      if (options.method === 'POST') progress = {...JSON.parse(options.body), last_opened: null};
      return Response.json(progress ? [progress] : []);
    }
    if (url.pathname.endsWith('/phc_medicine_library')) {
      assert.equal(url.searchParams.get('doctor_id'), 'eq.' + doctor);
      return Response.json([{medicines: [{name: 'Synthetic catalog medicine', text: 'Historical text'}]}]);
    }
    if (url.pathname.endsWith('/phc_visits')) return Response.json([{id:visit}]);
    if (url.pathname.endsWith('/phc_consultation_documents')) {
      if (url.searchParams.has('phc_visits.patient_id')) {
        assert.equal(url.searchParams.get('phc_visits.patient_id'),'eq.' + visit);
        assert.match(url.searchParams.get('or'),/session_details->>transcript\.ilike\."\*खाँसी\*"/u);
        return Response.json([{visit_id:visit,reviewed_at:'2026-12-15',phc_visits:{visit_date:'2026-12-15',kind:'followup'}}]);
      }
      return Response.json([{recordings:[recordingId]}]);
    }
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const tokenized = url.pathname.slice('/storage/v1'.length) + '?token=synthetic';
      return Response.json(url.pathname.includes('/upload/sign/') ? {url:tokenized} : {signedURL:tokenized});
    }
    if (/\/phc_save_consultation_(?:document|prescription|session)$/.test(url.pathname)) {
      if (stale) return Response.json({code: '40001', message: 'Internal detail'}, {status: 409});
      return Response.json({visit_id: visit, version: 1});
    }
    throw Error('Unexpected provider request');
  });
  try {
    assert.equal(enabled(), true);
    process.env.CONTEXT = 'production';
    assert.equal((await handler(event('GET', {section: 'library'}))).statusCode, 404);
    process.env.CONTEXT = 'dev';
    process.env.SUPABASE_URL = 'https://production.example';
    assert.equal(enabled(), false);
    process.env.SUPABASE_URL = settings.SUPABASE_URL;
    assert.equal(requests.length, 0);

    assert.equal((await handler(event('GET', {section: 'library'}, undefined, {cookie: ''}))).statusCode, 401);
    active = false;
    assert.equal((await handler(event('GET', {section: 'library'}))).statusCode, 401);
    active = true;
    assert.equal((await handler(event('POST', {}, {}, {origin: 'https://other.example'}))).statusCode, 403);

    const index = await handler(event('GET', {section: 'kent-index', doctorId: visit}));
    assert.equal(index.headers['Cache-Control'], 'no-store');
    assert.deepEqual(JSON.parse(index.body), {index: {digest, part_count: 1, byte_count: 3}});
    for (const query of [{digest, part: '1'}, {digest, part: '0&doctor_id=else'}, {digest: '2'.repeat(64), part: '0'}]) {
      assert.equal((await handler(event('GET', {section: 'kent-index', ...query}))).statusCode, 400);
    }
    const part = await handler(event('GET', {section: 'kent-index', digest, part: '0', doctorId: visit}));
    assert.equal(part.statusCode, 200);
    assert.equal(JSON.parse(part.body).data, 'YWJj');
    assert.equal((await handler(event('GET', {section: 'kent-index'}, undefined, {cookie: ''}))).statusCode, 401);
    assert.equal((await handler(event('POST', {section: 'kent-index'}, {}))).statusCode, 405);

    const audio = {consent:true, audio:'YWJj', mime:'audio/wav', language:'unknown', mode:'translate'};
    const transcription = {section:'transcription'};
    const status = {section:'saaras-status'};
    assert.equal((await handler(event('GET',status,undefined,{cookie:''}))).statusCode,401);
    assert.deepEqual(JSON.parse((await handler(event('GET',status))).body),{configured:true});
    delete process.env.PHC_SARVAM_API_KEY;
    assert.deepEqual(JSON.parse((await handler(event('GET',status))).body),{configured:false});
    process.env.PHC_SARVAM_API_KEY = settings.PHC_SARVAM_API_KEY;
    assert.equal((await handler(event('POST',transcription,{...audio,mode:'invalid'}))).statusCode,400);
    assert.equal((await handler(event('POST',transcription,{...audio,consent:false}))).statusCode,400);
    assert.equal(requests.filter(request => request.url.hostname === 'api.sarvam.ai').length,0);
    assert.deepEqual(JSON.parse((await handler(event('POST',transcription,audio))).body),{text:'Synthetic English text'});
    providerStatus = 429;
    assert.deepEqual(JSON.parse((await handler(event('POST',transcription,audio))).body),
      {error:'The Sarvam account has insufficient credits.'});
    providerStatus = 0;
    assert.deepEqual(JSON.parse((await handler(event('POST',transcription,audio))).body),
      {error:'Saaras took too long to respond.'});

    const consultation = {action: 'consultation', visitId: visit, version: 0, consent: false,
      reviewed: false, history: 'Synthetic only', observations: '', follow_up: '', actor: visit};
    const search = {action:'search_history',patientId:visit,term:'खाँसी'};
    assert.equal((await handler(event('POST',{},search,{cookie:''}))).statusCode,401);
    assert.equal((await handler(event('POST',{},{...search,term:'"),visit_id.eq.1'}))).statusCode,400);
    const historySearch = await handler(event('POST',{},search));
    assert.equal(historySearch.statusCode,200);
    assert.deepEqual(JSON.parse(historySearch.body),{
      items:[{id:visit,visit_date:'2026-12-15',kind:'followup',reviewed:true}],truncated:false
    });
    assert.equal((await handler(event('POST', {}, consultation))).statusCode, 400);
    assert.equal((await handler(event('POST', {}, {...consultation, consent: true}))).statusCode, 200);
    assert.equal(JSON.parse(requests.at(-1).options.body).p_actor, doctor);
    stale = true;
    const conflict = await handler(event('POST', {}, {...consultation, consent: true}));
    assert.equal(conflict.statusCode, 409);
    assert.doesNotMatch(conflict.body, /Internal detail/);
    stale = false;
    const names = JSON.parse((await handler(event('GET', {section:'medicines', names:'1'}))).body);
    assert.ok(names.names.includes('Synthetic catalog medicine'));
    assert.doesNotMatch(JSON.stringify(names), /Historical text/);
    const prescription = [{name:' Synthetic catalog medicine ', potency:'Test potency', days:3, directions:''}];
    const rx = {...consultation, history:'', consent:true, prescription, follow_up_on:'2026-12-18'};
    const reviewedSession = {transcript:'मुझे खाँसी है।',sources:['Kent','Boericke'],rubrics:[{
      label:'Cough → Night',source:'Kent',pageLabel:'PDF page 12',weight:2,pinned:true,
      evidence:{excerpt:'मुझे खाँसी है',speaker:'Patient',group:'Particulars',terms:'cough night'}
    }]};
    assert.equal((await handler(event('POST',{}, {...rx,session:reviewedSession,recordingId:null}))).statusCode,200);
    assert.deepEqual(JSON.parse(requests.at(-1).options.body).p_session,reviewedSession);
    for (const overrides of [{weight:8},{evidence:{excerpt:'x'.repeat(601),group:'Mind'}}]) {
      const invalid = {...reviewedSession,rubrics:[{...reviewedSession.rubrics[0],...overrides}]};
      assert.equal((await handler(event('POST',{}, {...rx,session:invalid,recordingId:null}))).statusCode,400);
    }
    assert.equal((await handler(event('POST', {}, rx))).statusCode, 200);
    assert.match(requests.at(-1).url.pathname, /phc_save_consultation_prescription$/);
    const rpc = JSON.parse(requests.at(-1).options.body);
    assert.equal(rpc.p_actor, doctor);
    assert.equal(rpc.p_follow_up_on, rx.follow_up_on);
    assert.deepEqual(rpc.p_prescription, [{...prescription[0], name:'Synthetic catalog medicine'}]);
    const cosmetic = {name:' Synthetic cosmetic ', category:'cosmetics', potency:'', days:3, directions:''};
    assert.equal((await handler(event('POST', {}, {...rx, prescription:[cosmetic]}))).statusCode, 200);
    assert.deepEqual(JSON.parse(requests.at(-1).options.body).p_prescription, [{...cosmetic, name:'Synthetic cosmetic'}]);
    const tincture = {...cosmetic,name:'Synthetic tincture',category:'mother-tincture',quantity_ml:30};
    assert.equal((await handler(event('POST', {}, {...rx, prescription:[tincture]}))).statusCode, 200);
    assert.deepEqual(JSON.parse(requests.at(-1).options.body).p_prescription, [tincture]);
    const quantified = {...prescription[0],quantity:{amount:2,unit:'dram'}};
    assert.equal((await handler(event('POST', {}, {...rx, prescription:[quantified]}))).statusCode, 200);
    assert.deepEqual(JSON.parse(requests.at(-1).options.body).p_prescription, [{...quantified,name:'Synthetic catalog medicine'}]);
    for (const quantity of [{amount:0,unit:'dram'}, {amount:1,unit:'unknown'}, {amount:1.001,unit:'dram'}, '1 dram']) {
      assert.equal((await handler(event('POST', {}, {...rx, prescription:[{...cosmetic,quantity}]}))).statusCode, 400);
    }
    for (const amount of [undefined, '30', 20, null]) {
      assert.equal((await handler(event('POST', {}, {...rx, prescription:[{...tincture,quantity_ml:amount}]}))).statusCode, 400);
    }
    assert.equal((await handler(event('POST', {}, {...rx, prescription:[{...cosmetic,quantity_ml:30}]}))).statusCode, 400);
    for (const category of ['unknown', 'biochemical-salts', null]) {
      assert.equal((await handler(event('POST', {}, {...rx, prescription:[{...cosmetic, category}]}))).statusCode, 400);
    }
    assert.equal((await handler(event('POST', {}, {...rx, follow_up_on:'2026-02-30'}))).statusCode, 400);
    assert.equal((await handler(event('POST', {}, {...rx, prescription:[{...prescription[0], days:0}]}))).statusCode, 400);
    const recordRoute = {section:'recording',visitId:visit};
    const upload = {visitId:visit,mime:'audio/webm',size:20,storageConsent:true};
    assert.equal((await handler(event('POST', recordRoute, {...upload,storageConsent:false}))).statusCode,400);
    const issued = await handler(event('POST', recordRoute, upload));
    assert.equal(issued.statusCode,200);
    const signed = JSON.parse(issued.body);
    assert.equal(new URL(signed.url).pathname,'/storage/v1/object/upload/sign/phc-consultation-audio/'+visit+'/'+signed.id);
    const large = JSON.parse((await handler(event('POST',recordRoute,{...upload,size:7 * 1024 * 1024}))).body);
    assert.equal(large.resumable.objectName,visit + '/' + large.id);
    assert.equal(large.resumable.token,'synthetic');
    assert.equal(large.resumable.publishableKey,settings.PHC_SUPABASE_AUTH_KEY);
    assert.match(large.resumable.endpoint,/\.storage\.supabase\.co\/storage\/v1\/upload\/resumable\/sign$/u);
    process.env.PHC_SUPABASE_AUTH_KEY = 'sb_secret_synthetic';
    const misconfigured = await handler(event('POST',recordRoute,{...upload,size:7 * 1024 * 1024}));
    assert.equal(misconfigured.statusCode,503);
    assert.doesNotMatch(misconfigured.body,/sb_secret_synthetic/u);
    process.env.PHC_SUPABASE_AUTH_KEY = settings.PHC_SUPABASE_AUTH_KEY;
    assert.equal((await handler(event('GET',{...recordRoute,id:doctor}))).statusCode,404);
    assert.equal((await handler(event('GET',{...recordRoute,id:recordingId}))).statusCode,200);
    const session = {transcript:'Synthetic transcript',rubrics:[{label:'Synthetic rubric',source:'Kent',pageLabel:'Page 1'}]};
    const archive = {...rx,session,recordingId,storageConsent:true};
    assert.equal((await handler(event('POST',{},archive))).statusCode,200);
    assert.match(requests.at(-1).url.pathname,/phc_save_consultation_session$/);
    assert.deepEqual(JSON.parse(requests.at(-1).options.body).p_session,session);
    assert.equal((await handler(event('POST',{}, {...archive,storageConsent:false}))).statusCode,400);

    const save = await handler(event('POST', {}, {action: 'progress', bookId: 'kent-rubric-pressing-cough',
      bookmarked: true, note: 'Private synthetic note', doctorId: visit}));
    assert.equal(save.statusCode, 200);
    assert.equal(progress.doctor_id, doctor);
    assert.equal(save.headers['Cache-Control'], 'no-store');
    const library = await handler(event('GET', {section: 'library', doctorId: visit}));
    const libraryBody = JSON.parse(library.body);
    assert.deepEqual(Object.keys(libraryBody).sort(), ['boericke', 'progress', 'repertory', 'sourceRubrics']);
    assert.equal(libraryBody.sourceRubrics.length, 5);
    assert.equal(requests.at(-1).url.searchParams.get('doctor_id'), 'eq.' + doctor);
    assert.equal((await handler(event('POST', {}, {action: 'progress', bookId: 'kent-rubric-pressing-cough',
      bookmarked: true, note: 'Historical study'}))).statusCode, 200);
    assert.equal((await handler(event('POST', {}, {action: 'progress', bookId: 'unknown-rubric',
      bookmarked: true, note: ''}))).statusCode, 400);

    opdOnly = true;
    const dashboard = require('../netlify/handlers/doctor-dashboard.cjs').handler;
    assert.equal((await dashboard(event('GET',{section:'patients'}))).statusCode,403);
    assert.equal((await handler(event('GET',{section:'consultation',visitId:doctor}))).statusCode,403);
    assert.equal((await handler(event('GET',{section:'consultation',visitId:visit}))).statusCode,200);
    assert.deepEqual(JSON.parse((await handler(event('GET',{section:'previous-consultation',visitId:visit}))).body),
      {previous:{visit_id:visit}});
    assert.equal((await handler(event('POST',{},rx))).statusCode,403);
    assert.equal((await handler(event('POST',recordRoute,upload))).statusCode,403);
    assert.equal((await handler(event('POST',transcription,audio))).statusCode,403);
    assert.equal((await handler(event('POST',{},search))).statusCode,403);
    assert.equal((await handler(event('POST',{section:'speaker-transcription'},
      {action:'prepare',visitId:visit,recordingId,consent:true,language:'mr-IN',mode:'transcribe'}))).statusCode,403);
    opdRole = 'clinician';
    assert.equal((await handler(event('POST',{},rx))).statusCode,200);
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('Saaras chunk boundaries prefer a pause and keep every sample within the request limit', () => {
  const {saarasChunkEnd} = require('../public/assets/smart-clinic.js');
  const samples = new Float32Array(30 * 16000).fill(.2);
  assert.equal(saarasChunkEnd(samples,0),25 * 16000);
  samples.fill(0,24 * 16000,24.2 * 16000);
  const split = saarasChunkEnd(samples,0);
  assert.ok(split > 24 * 16000 && split < 24.2 * 16000);
  assert.equal(saarasChunkEnd(samples,split),samples.length);
  assert.equal(saarasChunkEnd(samples.subarray(0,30),0),30);
});

test('medicine view separates source headings and preserves continuation text', () => {
  assert.deepEqual(medicineSections('Historical introduction\nMind.––First line\nSecond line\nHead.—Another section'), [
    {heading: 'Overview', text: 'Historical introduction'},
    {heading: 'Mind', text: 'First line\nSecond line'},
    {heading: 'Head', text: 'Another section'}
  ]);
});


test('independent transcript complaints search different chapters and linked wording stays together', () => {
  const {transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  const contexts = text => transcriptExcerpts(text).map(rubricSearchContext);
  for (const input of [
    'सिर में दर्द है और खाँसी भी है।',
    'seer mein dard hai or cough bhi hai',
    'sar dard hai aur khansi bhi hai',
    'I have a headache and a cough.',
    'Headache, cough',
    'सर्दी होने पर सिर में बहुत दर्द रहता है और खाँसी चलती है।',
    'abhi kabhi sardhi hoti hain toh sir mein bahut dard rehta hai aur khasi chalti hai',
  ]) {
    assert.deepEqual(contexts(input), [
      {terms: 'head pain', chapter: 'Head'}, {terms: 'cough', chapter: 'Cough'},
    ]);
  }
  assert.deepEqual(contexts('खाँसी के समय सिर में दर्द और दबाव'), [
    {terms:'head pain cough pressing', chapter:'Head'},
  ]);
  assert.deepEqual(contexts('headache when I cough'), [{terms:'head pain cough', chapter:'Head'}]);
  for (const input of ['No headache and cough', 'headache or cough', 'sar dard khansi']) {
    assert.deepEqual(contexts(input), [{terms:'', chapter:''}]);
  }
});


test('Head, Cough and Extremities are separate in a mixed consultation transcript', () => {
  const {transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  const contexts = text => transcriptExcerpts(text).map(rubricSearchContext);
  assert.deepEqual(contexts('माथे में दर्द है, रात में सूखी खाँसी है और दाहिने घुटने में दर्द है।'), [
    {chapter:'Head', terms:'head pain forehead'},
    {chapter:'Cough', terms:'cough dry night', broaderTerms:'cough dry'},
    {chapter:'Extremities', terms:'pain knee right', broaderTerms:'pain knee'}
  ]);
  assert.deepEqual(contexts('sir mein dard hai aur khansi hai aur haath sunn hai'), [
    {chapter:'Head', terms:'head pain'},
    {chapter:'Cough', terms:'cough'},
    {chapter:'Extremities', terms:'numbness hand'}
  ]);
  assert.deepEqual(contexts('Headache, wet cough and swelling in the left ankle'), [
    {chapter:'Head', terms:'head pain'},
    {chapter:'Cough', terms:'cough loose'},
    {chapter:'Extremities', terms:'swelling ankle left', broaderTerms:'swelling ankle'}
  ]);
  assert.deepEqual(contexts('घुटने में दर्द नहीं है।'), [{chapter:'', terms:''}]);
});


test('transcript search separates additional Kent chapters and keeps unclear excerpts reviewable', () => {
  const {transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  const contexts = text => transcriptExcerpts(text).map(rubricSearchContext);
  assert.deepEqual(contexts('मुझे छींक आती है और कमर में दर्द है। गले में खराश है।'), [
    {terms:'sneezing', chapter:'Nose'}, {terms:'pain lumbar', chapter:'Back'},
    {terms:'pain', chapter:'Throat'},
  ]);
  assert.deepEqual(contexts('itchy skin and trouble sleeping'), [
    {terms:'itching', chapter:'Skin'}, {terms:'sleeplessness', chapter:'Sleep'},
  ]);
  assert.deepEqual(contexts('My tongue is cracked.'), [{terms:'tongue cracked',chapter:''}]);
  for (const text of ['Is there sneezing?', 'maybe a cough', 'छींक नहीं आती', 'Duration two days']) {
    assert.deepEqual(contexts(text), [{terms:'', chapter:''}]);
  }
});

test('spoken qualifiers stay attached to the symptom and retain their direction', () => {
  const {transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  for (const input of ['लेटने पर खाँसी बढ़ती है', 'letne par khansi hoti hai', 'My cough gets worse lying down']) {
    assert.deepEqual(rubricSearchContext(input),{chapter:'Cough',terms:'cough lying',broaderTerms:'cough'});
  }
  assert.deepEqual(rubricSearchContext('लेटने पर खाँसी कम हो जाती है'),{chapter:'Cough',terms:'cough'});
  assert.deepEqual(rubricSearchContext('I fear being alone at night'),{
    chapter:'Mind',terms:'fear of being alone night',broaderTerms:'fear'
  });
  assert.deepEqual(transcriptExcerpts('सिर में दर्द है और प्यास भी नहीं लगती।').map(rubricSearchContext),[
    {chapter:'Head',terms:'head pain'}, {chapter:'Stomach',terms:'thirstless'}
  ]);
});

test('unpunctuated Hindi dictation separates abdominal pain, hand pain, bowel changes and headache', () => {
  const {transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  const excerpts = transcriptExcerpts('कभी पेट में तेज दर्द रहता है मेरे को दाहिने हाथ में दर्द है और दस्त लगते हैं ' +
    'कभी कभी मुझे मल बहुत सख्त आता है कई बर मुझे ईकदम से लूज हो जाता है और फिर कंसतीपेशन हो जाता है ' +
    'दो दिन तक फ्रेश नहीं हो पता इसके कारण सर दर्द होता है और मुझे सर्दी रहती है। मैं महीने में मुझे');
  assert.deepEqual(excerpts.map(rubricSearchContext), [
    {terms:'pain', chapter:'Abdomen'},
    {terms:'pain hand right', chapter:'Extremities', broaderTerms:'pain hand'},
    {terms:'diarrh', chapter:'Rectum'},
    {terms:'hard', chapter:'Stool'},
    {terms:'diarrh', chapter:'Rectum'},
    {terms:'constipation', chapter:'Rectum'},
    {terms:'head pain', chapter:'Head'},
    {terms:'', chapter:''},
    {terms:'', chapter:''},
  ]);
  assert.match(excerpts[3], /^कभी कभी मुझे/u);
  assert.match(excerpts[5], /दो दिन तक फ्रेश नहीं हो पता/u);
  assert.equal(excerpts[6], 'इसके कारण सर दर्द होता है');
  assert.deepEqual(rubricSearchContext('सीधे हाथ पे बहुत दर्द रहता है'), {terms:'pain hand', chapter:'Extremities'});
  assert.deepEqual(transcriptExcerpts('पेट में दर्द और खाँसी नहीं है').map(rubricSearchContext), [{terms:'',chapter:''}]);
  assert.deepEqual(transcriptExcerpts('पेट में दर्द है और दो दिनों से शौच नहीं हो पाया').map(rubricSearchContext), [
    {terms:'pain', chapter:'Abdomen'}, {terms:'constipation', chapter:'Rectum'},
  ]);
});

test('Hindi and Hinglish Mind excerpts use English Kent headings independently', () => {
  const {transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  const contexts = text => transcriptExcerpts(text).map(rubricSearchContext);
  const hindi = 'अंधेरे से डर लगता है, जल्दी गुस्सा आता है और ध्यान नहीं लगता। उदासी रहती है और रोना आता है।';
  assert.deepEqual(contexts(hindi), [
    {terms:'fear dark', chapter:'Mind', broaderTerms:'fear'},
    {terms:'anger', chapter:'Mind'},
    {terms:'concentration difficult', chapter:'Mind'},
    {terms:'sadness', chapter:'Mind'},
    {terms:'weeping', chapter:'Mind'}
  ]);
  assert.deepEqual(contexts('raat ko ghabrahat hoti hai aur bechaini rehti hai aur sar mein dard hai'), [
    {terms:'anxiety night', chapter:'Mind', broaderTerms:'anxiety'},
    {terms:'restlessness', chapter:'Mind'},
    {terms:'head pain', chapter:'Head'}
  ]);
  assert.deepEqual(contexts('याद नहीं रहता और उदासीन रहता हूँ।'), [
    {terms:'forgetful', chapter:'Mind'}, {terms:'indifference', chapter:'Mind'}
  ]);
  for (const text of ['डर नहीं लगता', 'शायद गुस्सा आता है', 'Do you feel anxious?', 'गुस्सा डर']) {
    assert.deepEqual(contexts(text), [{terms:'',chapter:''}]);
  }
  assert.deepEqual(contexts('ध्यान नहीं लगता और खाँसी नहीं है'), [
    {terms:'concentration difficult', chapter:'Mind'}, {terms:'', chapter:''}
  ]);
});

test('spoken feelings retain timing and context in Mind search and history', () => {
  const {transcriptExcerpts, rubricSearchContext, reportedHistoryDraft} = require('../public/assets/smart-clinic.js');
  const text = 'शाम को मेरा दिल भारी लगता है और मुझे घर की याद आती है। भविष्‍य की फ़िक्र रहती है।';
  assert.deepEqual(transcriptExcerpts(text).map(rubricSearchContext), [
    {chapter:'Mind',terms:'sadness evening',broaderTerms:'sadness'},
    {chapter:'Mind',terms:'home sickness'},
    {chapter:'Mind',terms:'anxiety future',broaderTerms:'anxiety'}
  ]);
  assert.deepEqual(rubricSearchContext('mera dil bhari hai'),{chapter:'Mind',terms:'sadness'});
  assert.deepEqual(rubricSearchContext('अकेले में रो पड़ती हूँ'),{chapter:'Mind',terms:'weeping alone',broaderTerms:'weeping'});
  assert.deepEqual(rubricSearchContext('सबने मुझे अकेला छोड़ दिया'),{chapter:'Mind',terms:'forsaken feeling'});
  assert.deepEqual(rubricSearchContext('मुझे अब पछतावा नहीं होता'),{chapter:'',terms:''});
  assert.equal(rubricSearchContext('क्या आपको डर और घबराहट होती है').terms,'');
  assert.equal(transcriptExcerpts('क्या आपको डर और घबराहट होती है').length,1);
  assert.deepEqual(reportedHistoryDraft('Doctor: क्या डर लगता है?\nPatient: मेरा दिल भारी लगता है।'), [
    {heading:'Patient-reported mood or stress',values:['मेरा दिल भारी लगता है।']}
  ]);
});

test('similar words for being alone keep distinct Mind searches', () => {
  const {transcriptExcerpts, rubricSearchContext, reportedHistoryDraft} = require('../public/assets/smart-clinic.js');
  const text = 'मुझे अकेले रहने से डर लगता है और मुझे लगता है सबने मेरा साथ छोड़ दिया।';
  assert.deepEqual(transcriptExcerpts(text).map(rubricSearchContext), [
    {terms:'fear of being alone', chapter:'Mind', broaderTerms:'fear'},
    {terms:'forsaken feeling', chapter:'Mind'}
  ]);
  for (const phrase of ['अकेले रहना ही अच्छा लगता है', 'mujhe akele rehna achha lagta hai',
    'मुझे किसी से मिलने का मन नहीं करता', 'kisi se milne ka mann nahi karta']) {
    assert.deepEqual(rubricSearchContext(phrase), {terms:'company aversion', chapter:'Mind'}, phrase);
  }
  assert.deepEqual(rubricSearchContext('मुझे अकेले रहने से डर नहीं लगता'), {terms:'', chapter:''});
  assert.deepEqual(rubricSearchContext('क्या आपको अकेले रहना अच्छा लगता है'), {terms:'', chapter:''});
  assert.deepEqual(reportedHistoryDraft('Patient: मुझे किसी से मिलने का मन नहीं करता।'), [
    {heading:'Patient-reported mood or stress',values:['मुझे किसी से मिलने का मन नहीं करता।']}
  ]);
});

test('Hindi, Hinglish and English equivalents lead to the same historical search', () => {
  const {transcriptExcerpts, rubricSearchContext, repertorySearchQuery} = require('../public/assets/smart-clinic.js');
  for (const [chapter, terms, phrases] of [
    ['Head','head pain',['सिरदर्द','sar ka dard','headache']],
    ['Nose','coryza',['ज़ुकाम','jukam','cold in the head']],
    ['Nose','obstruction',['नाक बन्द है','naak jam hai','stuffy nose']],
    ['Chill','chilliness',['ठंड लगती है','thand lagti hai','feeling cold']],
    ['Stomach','nausea',['उल्टी जैसा लगता है','ji michal raha hai','feel like vomiting']],
    ['Stomach','thirstless',['प्यास नहीं लगती','pyaas nahi lagti','no thirst']],
    ['Stomach','appetite wanting',['भूख नहीं लगती','bhook nahi lagti','loss of appetite']],
    ['Sleep','sleeplessness',['नींद नहीं आती','neend nahi aati','can’t sleep']],
    ['Chest','palpitation',['दिल तेज़ धड़कता है','dil tez dhadakta hai','racing heart']]
  ]) {
    for (const phrase of phrases) {
      assert.deepEqual(rubricSearchContext(phrase), {chapter,terms},phrase);
      assert.equal(repertorySearchQuery(phrase).query,terms,phrase);
      assert.equal(repertorySearchQuery(phrase).chapter,chapter,phrase);
    }
  }
  assert.deepEqual(transcriptExcerpts('नींद नहीं आती, साथ ही नाक बंद है').map(rubricSearchContext), [
    {chapter:'Sleep',terms:'sleeplessness'}, {chapter:'Nose',terms:'obstruction'}
  ]);
  assert.deepEqual(transcriptExcerpts('खाँसी नहीं है लेकिन सिरदर्द है।').map(rubricSearchContext), [
    {chapter:'',terms:''}, {chapter:'Head',terms:'head pain'}
  ]);
  for (const phrase of ['खाँसी नहीं है','सर्दी है','mujhe sardi hai','cold','doesn’t have a cough','शायद चक्कर']) {
    assert.equal(rubricSearchContext(phrase).terms,'',phrase);
    assert.equal(repertorySearchQuery(phrase).needsReview,true,phrase);
  }
  assert.equal(repertorySearchQuery('head pain pressing coughing').query,'head pain pressing coughing');
});

test('translation chunks cover the original text and the sample complaints stay separate', () => {
  const {translationParts, transcriptExcerpts, rubricSearchContext} = require('../public/assets/smart-clinic.js');
  const source = 'सिर में दर्द है और बगल में एक गिठान है। पसीना बहुत कम आता है और मेरी एड़ियाँ फटती हैं और इसके साथ में खून निकलता है एड़ियों से।';
  assert.equal(translationParts(source).join(' '),source);
  const long = 'यह वाक्य '.repeat(100).trim();
  assert.equal(translationParts(long).join(' '), long);
  assert.ok(translationParts(long).every(part => part.length <= 320));
  assert.deepEqual(transcriptExcerpts(source).map(rubricSearchContext), [
    {chapter:'Head',terms:'head pain'}, {chapter:'Chest',terms:'swelling axillary glands',relatedOnly:true},
    {chapter:'Perspiration',terms:'scanty sweat'}, {chapter:'Extremities',terms:'cracks feet heel'},
    {chapter:'Skin',terms:'cracks bloody',relatedOnly:true}
  ]);
});

test('dictionary-checked symptom variants preserve the meaning and anatomical context', () => {
  const {rubricSearchContext, kentPathQuery} = require('../public/assets/smart-clinic.js');
  for (const [phrase, chapter, terms] of [
    ['खाने के बाद डकार आती है', 'Stomach', 'eructations'],
    ['I keep getting hiccups', 'Stomach', 'hiccough'],
    ['आवाज़ भर्रा जाती है', 'Larynx and Trachea', 'hoarseness'],
    ['पैर में सनसनाहट है', 'Extremities', 'tingling leg'],
    ['कनपटी में दर्द है', 'Head', 'head pain temples']
  ]) assert.deepEqual(rubricSearchContext(phrase), {chapter, terms}, phrase);
  assert.equal(rubricSearchContext('डकार नहीं आती').chapter, '');
  assert.deepEqual(rubricSearchContext('रात में हिचकी आती है'),
    {chapter:'Stomach',terms:'hiccough night',broaderTerms:'hiccough'});
  assert.equal(rubricSearchContext('बगल').chapter, '');
  const branch = 'Chest → PAIN → stitching → Clavicle → under → extending deeply → to scapula → sternum';
  assert.equal(kentPathQuery(branch).path.length, 7);
  assert.equal(kentPathQuery('Chest → PAIN →'), null);
});

test('live history captures nine sections and skips questions and clinician turns', () => {
  const {reportedHistoryDraft, mergeReportedHistory} = require('../public/assets/smart-clinic.js');
  const transcript = [
    'Doctor: क्या दवा लेते हैं? You should try this medicine.',
    'Patient: मुझे तीन दिन से सिर में दर्द है। चलने पर दर्द बढ़ता है और आराम करने से कम हो जाता है। साथ में मतली भी होती है।',
    'Doctor: क्या परिवार में कोई बीमारी है?',
    'Patient: मेरी नींद कम है। मुझे तनाव रहता है। मेरे पिता को मधुमेह है। मैं दवा लेता हूँ और मुझे पेनिसिलिन से एलर्जी है।'
  ].join('\n');
  const sections = reportedHistoryDraft(transcript);
  assert.equal(sections.length, 9);
  const draft = mergeReportedHistory('Chief complaint:\nMy note stays', sections,3000);
  assert.match(draft.text,/^Chief complaint: मुझे तीन दिन से सिर में दर्द है।\nMy note stays/);
  assert.match(draft.text,/Onset and duration: मुझे तीन दिन से सिर में दर्द है।/);
  assert.match(draft.text,/Accompanying symptoms: साथ में मतली भी होती है।/);
  assert.match(draft.text,/Current medicines and allergies:.*पेनिसिलिन/);
  assert.doesNotMatch(draft.text,/क्या|should try/);
  assert.deepEqual(mergeReportedHistory(draft.text,sections,3000),draft);
  assert.equal(mergeReportedHistory('My note stays',sections,20).truncated,true);
  assert.deepEqual(reportedHistoryDraft('I recommend this medicine.\nDo you feel thirsty?'),[]);
  assert.deepEqual(reportedHistoryDraft('कब से है?\nतीन दिन से'),[
    {heading:'Onset and duration',values:['तीन दिन से']}
  ]);
  assert.deepEqual(reportedHistoryDraft('मुझे नींद नहीं आती।').map(({heading}) => heading),
    ['Chief complaint', 'Sleep, appetite and thirst']);
  assert.doesNotMatch(mergeReportedHistory('',reportedHistoryDraft('मुझे सिर में दर्द नहीं है।'),3000).text,/Chief complaint/);
});

test('structured case records preserve labelled facts and unlabelled source wording', () => {
  const {caseRecordSections} = require('../public/assets/smart-clinic.js');
  const record = Object.fromEntries(caseRecordSections(
    'Notes in Hinglish\nमुख्य शिकायत: रात में खाँसी\nअवधि: 2 days\n\nChief complaint: डर\nInvestigations or lab results:\n',
    'Clinician entered observation', 'Follow-up date discussed'
  ).map(({label, value}) => [label, value]));
  assert.equal(record['Chief complaint'], 'रात में खाँसी\nडर');
  assert.equal(record.Duration, '2 days');
  assert.equal(record['Unlabelled source notes'], 'Notes in Hinglish');
  assert.equal(record['Investigations or lab results'], '');
  assert.equal(record['Clinician observations'], 'Clinician entered observation');
  assert.equal(record['Clinician follow-up plan'], 'Follow-up date discussed');
});

test('historical totals sort by distinct rubric coverage and verified grades within each edition', () => {
  const {historicalGradeTotals} = require('../public/assets/smart-clinic.js');
  const kent = (id, medicines) => ({id, source: 'Kent', edition: 'Kent scan', medicines});
  const first = kent('a', [{name:'Alpha',grade:3}, {name:'alpha',grade:3},
    {name:'Beta',grade:null}, {name:'Gamma',grade:1}, {name:'Gamma',grade:2}, {name:'Zeta',grade:3}]);
  const second = kent('b', [{name:'Alpha',grade:2}, {name:'Beta',grade:1}]);
  const other = {id:'a',source:'Boericke',edition:'Boericke scan',medicines:[{name:'Alpha',grade:1}]};
  assert.deepEqual(historicalGradeTotals([first, second, first, other]), [
    {source:'Kent',edition:'Kent scan',selected:2,rows:[
      {name:'Alpha',matched:2,graded:2,total:5}, {name:'Beta',matched:2,graded:1,total:1},
      {name:'Zeta',matched:1,graded:1,total:3},
      {name:'Gamma',matched:1,graded:0,total:0}
    ]},
    {source:'Boericke',edition:'Boericke scan',selected:1,rows:[{name:'Alpha',matched:1,graded:1,total:1}]}
  ]);
});

test('medicine results combine selected repertory rubrics and exclude unverified grades from totals', () => {
  const {rankedMedicines} = require('../public/assets/smart-clinic.js');
  const first = {id:'1',edition:'One',medicines:[{name:'Alpha',grade:2},{name:'Beta',grade:4},
    {name:'Gamma',grade:1},{name:'Gamma',grade:2}]};
  const second = {id:'1',edition:'Two',medicines:[{name:'alpha',grade:null},{name:'Beta',grade:3}]};
  const third = {id:'2',edition:'One',medicines:[{name:'Alpha',grade:3}]};
  assert.deepEqual(rankedMedicines([first, second, third, first]), [
    {name:'Alpha',matched:3,graded:2,total:5},
    {name:'Beta',matched:2,graded:2,total:7},
    {name:'Gamma',matched:1,graded:0,total:0}
  ]);
});

test('Hindi repertory terms and spoken variants resolve without guessing negated or uncertain symptoms', () => {
  const {rubricSearchContext, repertorySearchQuery, transcriptExcerpts} = require('../public/assets/smart-clinic.js');
  for (const [text, chapter, terms] of [
    ['मुझे कर्णनाद है', 'Ear', 'noises ringing'],
    ['कानों में घंटी बजती है', 'Ear', 'noises ringing'],
    ['kaan mein seeti bajti hai', 'Ear', 'noises ringing'],
    ['कान में खाज है', 'Ear', 'itching'],
    ['नाक से खून बहता है', 'Nose', 'epistaxis'],
    ['मुझे खट्टी डकार आती है', 'Stomach', 'eructations sour'],
    ['khatti dakaar aati hai', 'Stomach', 'eructations sour'],
    ['मुझे अफारा होता है', 'Abdomen', 'distension'],
    ['मुझे मलावरोध है', 'Rectum', 'constipation'],
    ['खूनी बवासीर है', 'Rectum', 'hemorrhoids bleeding'],
    ['पेशाब रुक जाता है', 'Bladder', 'retention'],
    ['स्वर-भंग', 'Larynx and Trachea', 'hoarseness'],
    ['शीत कम्प', 'Chill', 'shaking'],
    ['भयानक स्वप्न आते हैं', 'Sleep', 'dreams frightful'],
    ['डरावने सपने आते हैं', 'Sleep', 'dreams frightful'],
    ['लगातार बोलता रहता हूँ', 'Mind', 'loquacity']
  ]) assert.deepEqual(rubricSearchContext(text), {terms,chapter}, text);
  assert.deepEqual(repertorySearchQuery('भोजन की गंध से मिचली होती है'),
    {query:'nausea smell food',chapter:'Stomach',broaderTerms:'nausea'});
  assert.deepEqual(transcriptExcerpts('मुझे कर्णनाद और नकसीर है').map(rubricSearchContext), [
    {terms:'noises ringing',chapter:'Ear'}, {terms:'epistaxis',chapter:'Nose'}
  ]);
  for (const text of ['कर्णनाद नहीं है', 'शायद कर्णनाद होता है', 'नकसीर होती है?', 'मुझे मिर्ची अच्छी लगती है']) {
    assert.deepEqual(rubricSearchContext(text), {terms:'',chapter:''}, text);
  }
});

test('one Hindi OCR import indexes all pages and looks up source wording for a spoken symptom', () => {
  const {indexHindiRepertory,findHindiRepertory} = require('../public/assets/hindi-repertory-worker.js');
  const text = '\uFEFF【 PDF पृष्ठ 737 】\nचेतनाहीनता -- मन की सामग्री\n\f\n' +
    '【 PDF पृष्ठ ७३८ 】\r\nखट्टी डकारें -- पेट की सामग्री\n\f\n' +
    '【 PDF पृष्ठ 739 】\nअंतिम परिच्छेद और अंग्रेजी termX\n';
  const index = indexHindiRepertory(text);
  assert.deepEqual([...index.pages.keys()], [737,738,739]);
  assert.match(index.pages.get(739), /termX/u);
  assert.equal(findHindiRepertory(index, 'अंतिम परिच्छेद termx').matches[0].page,739);
  assert.equal(findHindiRepertory(index, 'मुझे खट्टी डकार आती है',true).matches[0].page,738);
  assert.deepEqual(findHindiRepertory(index, 'मुझे बहुत है',true),{matches:[],total:0});
  assert.throws(() => indexHindiRepertory(text.replace('७३८','740')),/skipped, repeated or out-of-order/u);
  assert.throws(() => indexHindiRepertory('【 PDF पृष्ठ 737 】\n\f'),/no OCR text/u);
});

test('OCR lookup exposes English heading terms only for a fully matched symptom heading', () => {
  const {indexHindiRepertory,findHindiRepertory} = require('../public/assets/hindi-repertory-worker.js');
  const index = indexHindiRepertory('【 PDF पृष्ठ 753 】\nनिद्राचार--( Somnambulism )--परीक्षण\n' +
    'धुंधली दृष्टि ( Blurred vision )--परीक्षण\nचेतनाहीनता--परीक्षण ( Unconsciousness )\n');
  assert.equal(findHindiRepertory(index,'मुझे निद्राचार होता है',true).matches[0].english,'Somnambulism');
  assert.equal(findHindiRepertory(index,'धुंधली दृष्टि',true).matches[0].english,'Blurred vision');
  assert.equal(findHindiRepertory(index,'धुंधली दृष्टि दर्द',true).matches[0].english,undefined);
  assert.equal(findHindiRepertory(index,'चेतनाहीनता',true).matches[0].english,undefined);
  assert.equal(findHindiRepertory(index,'निद्राचार').matches[0].english,undefined);
});

test('repertory source text keeps query words together and preserves scan references', () => {
  const {scanTextMatches} = require('../public/assets/smart-clinic.js');
  const pages = [
    [287, 274, 'Pains while coughing. A cough at bedtime.'],
    [288, 275, 'Cough with a sharp pain and a persistent cough.'],
    [289, 276, 'Pain and cough occur in this example.'],
    [290, 277, 'Pain ' + 'unrelated '.repeat(30) + 'cough'],
    [null, null, 'Pain and cough in volume-level OCR.']
  ];
  const matches = scanTextMatches(pages, 'pain and cough', 2);
  assert.deepEqual(matches.map(({leaf, printedPage}) => [leaf, printedPage]), [[289, 276], [null, null]]);
  assert.deepEqual(scanTextMatches(pages, 'unknown phrase'), []);
});

test('reviewed scan rubrics retain the source path and count only explicit grades', () => {
  const {indexedBranch, scanRubricRecord, historicalGradeTotals} = require('../public/assets/smart-clinic.js');
  const book = {name:'Bönninghausen', title:'Therapeutic Pocket-Book', edition:'1847', studyEdition:'Hempel translation, 1847'};
  const volume = {id:'bonninghausen', title:'Whole volume'};
  const url = 'https://wellcomecollection.org/works/x7jfjgek/items?canvas=119';
  const make = (path, page, medicines) => scanRubricRecord(book, volume, 'Volume', url, path, page, medicines);
  const rubric = make('Cough → Expectoration → Bloody → Blood brownish','111','Bryonia alba | 4\nRhus toxicodendron');
  assert.deepEqual(rubric.path, ['Expectoration', 'Bloody', 'Blood brownish']);
  assert.equal(rubric.pageUrl, url);
  assert.equal(rubric.edition, 'Hempel translation, 1847');
  const branch = indexedBranch([rubric], book.name, {chapter:'Cough',path:['Expectoration','Bloody']}, 0);
  assert.deepEqual(branch, {matches:[rubric],total:1});
  assert.equal(indexedBranch([rubric], 'Boger', undefined, 0).total, 0);
  const [edition] = historicalGradeTotals([rubric, rubric]);
  assert.deepEqual(edition.rows, [
    {name:'Bryonia alba',matched:1,graded:1,total:4},
    {name:'Rhus toxicodendron',matched:1,graded:0,total:0}
  ]);
  assert.throws(() => make('Missing chapter', '111', 'Synthetic'), /chapter/);
  assert.throws(() => make('Cough → Expectoration', '111', 'Synthetic | 0'), /grade/);
  assert.throws(() => make('Cough → Expectoration', '111', 'Synthetic | 2\nSynthetic | 3'), /once/);
});

test('specific Hindi and English complaints keep their chapter and spoken evidence', () => {
  const {caseEvidence} = require('../public/assets/smart-clinic.js');
  const hindi = caseEvidence('रात में डर लगता है। खाँसी के साथ घरघराहट है। सीने में बलगम है। टट्टी रोकता है।');
  assert.deepEqual(hindi.map(({chapter,terms}) => [chapter,terms]), [
    ['Mind','fear night'],['Cough','rattling'],['Chest','catarrh'],['Rectum','retention stool']
  ]);
  assert.equal(hindi[2].excerpt,'सीने में बलगम है');
  assert.deepEqual(caseEvidence('Patient: Rattling cough day and night.').map(({terms}) => terms),['rattling','cough daytime night']);
  assert.deepEqual(caseEvidence('Clinician: Is there a rattling cough?\nPatient: खाँसी के साथ घरघराहट नहीं है।'),[]);
});
