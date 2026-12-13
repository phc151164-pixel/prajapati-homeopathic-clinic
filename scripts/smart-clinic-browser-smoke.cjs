'use strict';

const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const kentFile = process.env.PHC_TEST_KENT_FILE;
const accountBlob = kentFile && fs.readFileSync(kentFile);
const partSize = 768 * 1024;
const digest = accountBlob && createHash('sha256').update(accountBlob).digest('hex');
let accountIndexEnabled = false;
let partRequests = 0;
const publicRoot = path.join(root, 'public');
const sourceRubrics = require('../docs/source-verified-rubrics.json');
const catalog = require(path.join(root,'docs/reference-library-catalog.json'));
const boericke = require(path.join(root,'docs/boericke-repertory-index.json'));
const keynotes = require(path.join(root,'docs/allen-keynotes-index.json'));
const repertory = require(path.join(root,'docs/kent-repertory-index.json'));
const patientId = '11111111-1111-4111-8111-111111111111';
const visitId = '22222222-2222-4222-8222-222222222222';
const newPatientId = '33333333-3333-4333-8333-333333333333';
const newVisitId = '44444444-4444-4444-8444-444444444444';
let newPatient, newVisit;
const csp = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1];
let progress, document, signedIn = true, saarasRequests = 0;
let saarasConfigured = false;
const recordingId = '55555555-5555-4555-8555-555555555555';
let uploadedRecording;
const srv = http.createServer(async (req,res) => {
  const url = new URL(req.url,'http://localhost');
  const section = url.searchParams.get('section');
  if (url.pathname === '/synthetic-recording' && req.method === 'PUT') {
    const blocks = [];
    for await (const data of req) blocks.push(data);
    uploadedRecording = Buffer.concat(blocks);
    res.writeHead(200).end();
    return;
  }
  if (url.pathname === '/synthetic-recording' && uploadedRecording) {
    const audio = Buffer.alloc(2044);
    audio.write('RIFF',0); audio.writeUInt32LE(2036,4); audio.write('WAVEfmt ',8); audio.writeUInt32LE(16,16);
    audio.writeUInt16LE(1,20); audio.writeUInt16LE(1,22); audio.writeUInt32LE(16000,24);
    audio.writeUInt32LE(32000,28); audio.writeUInt16LE(2,32); audio.writeUInt16LE(16,34);
    audio.write('data',36); audio.writeUInt32LE(2000,40);
    res.writeHead(200,{'content-type':'audio/wav'}).end(audio);
    return;
  }
  if (url.pathname.startsWith('/.netlify/functions/')) {
    let raw = '';
    for await (const data of req) raw += data;
    const body = raw ? JSON.parse(raw) : {};
    const json = (data,status=200) => {res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
    if (url.pathname.endsWith('/doctor-auth')) {
      if (body.action === 'logout') {signedIn=false;return json({ok:true});}
      return signedIn ? json({user:{email:'synthetic@example.test'},smartClinic:true}) : json({error:'Sign in'},401);
    }
    if (!signedIn) return json({error:'Sign in'},401);
    if (url.pathname.endsWith('/doctor-dashboard')) {
      const patient={id:patientId,full_name:'Synthetic patient',patient_id:'PHC-000001',mobile:'0000000000',registered_at:'2026-01-01'};
      if (body.action === 'patient_save') {
        assert.equal(body.data.name, 'Synthetic new patient');
        assert.equal(body.data.mobile, '9999900000');
        assert.equal(body.data.id, undefined);
        newPatient = {id:newPatientId, full_name:body.data.name, patient_id:'PHC-000002',
          mobile:body.data.mobile, registered_at:'2026-01-01'};
        return json({result:{id:newPatientId}});
      }
      if (body.action === 'visit_save') {
        assert.equal(body.data.patient_id, newPatientId);
        assert.equal(body.data.kind, 'new');
        assert.equal(body.data.id, undefined);
        newVisit = {id:newVisitId, visit_date:body.data.date, visit_time:body.data.time,
          kind:body.data.kind, mode:body.data.mode, state:'planned'};
        return json({result:{id:newVisitId}});
      }
      if (section==='patients') return json({items:[patient],has_more:false});
      if (section==='patient') {
        const summary = {completed:0,upcoming:1};
        if (url.searchParams.get('patientId')===newPatientId) {
          return json({patient:newPatient,summary,visits:newVisit?[newVisit]:[]});
        }
        return json({patient,summary,visits:[{id:visitId,visit_date:'2026-11-25',visit_time:'11:00',kind:'followup',mode:'walkin',state:'planned'}]});
      }
      return json({items:[],bookings:[],counts:{},stats:{},has_more:false});
    }
    if (section === 'kent-index') {
      if (!accountIndexEnabled || !accountBlob) return json({index: null});
      const part = url.searchParams.get('part');
      if (part === null) return json({index: {digest, byte_count: accountBlob.length,
        part_count: Math.ceil(accountBlob.length / partSize)}});
      assert.equal(url.searchParams.get('digest'), digest);
      assert.match(part, /^\d+$/);
      partRequests++;
      const start = Number(part) * partSize;
      return json({data: accountBlob.subarray(start, start + partSize).toString('base64')});
    }
    if (section === 'library') return json({catalog,repertory,boericke,sourceRubrics,keynotes,progress:progress?[progress]:[]});
    if (section === 'saaras-status') return json({configured:saarasConfigured});
    if (section === 'transcription') {
      saarasRequests++;
      assert.equal(body.consent, true);
      if (saarasRequests === 4) {
        assert.match(body.mime, /^audio\/(webm|mp4|ogg)$/);
        assert.ok(Buffer.from(body.audio,'base64').length > 20);
        return json({text:'Native audio test'});
      }
      assert.equal(body.mime, 'audio/wav');
      assert.equal(body.language, 'unknown');
      assert.equal(body.mode, 'translate');
      const wav = Buffer.from(body.audio, 'base64');
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      assert.ok(wav.readUInt32LE(40) <= 800000);
      if (saarasRequests === 2) return json({error:'Saaras took too long to respond.'},502);
      return json({text: saarasRequests === 1 ? 'First part' : 'Second part'});
    }
    if (section === 'consultation') return json({
      document:url.searchParams.get('visitId')===newVisitId?null:document||null
    });
    if (section === 'previous-consultation') return json({previous: document && {...document, visit_date:'2026-11-25'}});
    if (section === 'recording') {
      if (req.method === 'POST') {
        assert.equal(body.visitId,visitId);
        assert.equal(body.storageConsent,true);
        assert.ok(body.size > 0);
        assert.match(body.mime,/^audio\//);
        return json({id:recordingId,url:'/synthetic-recording'});
      }
      assert.equal(url.searchParams.get('id'),recordingId);
      assert.ok(document.recordings.includes(recordingId));
      return json({url:'/synthetic-recording'});
    }
    if (body.action === 'reference_opened') {
      progress = {...progress, book_id: body.bookId, last_opened: new Date().toISOString()};
      return json({progress});
    }
    if (body.action === 'progress') {
      progress={book_id:body.bookId,bookmarked:body.bookmarked,note:body.note,last_opened:progress?.last_opened};
      return json({progress});
    }
    if (body.action === 'consultation') {
      assert.equal(body.visitId,visitId);
      assert.equal(body.consent,true);
      if (body.recordingId) assert.ok(uploadedRecording?.length > 20);
      const recordings = [...(document?.recordings || []), ...(body.recordingId ? [body.recordingId] : [])];
      document={...body,visit_id:visitId,recordings,session_details:body.session,
        version:body.version+1,reviewed_at:body.reviewed?new Date().toISOString():null};
      return json({document:body.reviewed ? [document] : document});
    }
    return json({error:'Unknown fixture endpoint'},404);
  }
  const requestPath = url.pathname === '/admin' ? '/admin.html' : url.pathname;
  const file = path.resolve(publicRoot, '.' + requestPath);
  const type = {'.pdf':'application/pdf','.json':'application/json','.gz':'application/gzip','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.webp':'image/webp','.png':'image/png'}[path.extname(file)];
  if (file.startsWith(publicRoot + path.sep) && type && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200,{'content-type':type,...(file.endsWith('admin.html')?{'content-security-policy':csp}:{})});
    return res.end(fs.readFileSync(file));
  }
  res.writeHead(404);res.end();
});
(async () => {
  await new Promise(resolve => srv.listen(0,'127.0.0.1',resolve));
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PHC_TEST_CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    page.on('dialog',dialog=>dialog.accept());
    const sample=await browser.newPage();
    await sample.setContent('<p>Historical fixture first page</p><p style="break-before:page">Independent second page</p>');
    const pdf=await sample.pdf(); await sample.close();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = descriptor => descriptor.name === 'microphone'
        ? Promise.resolve({state: localStorage.getItem('fixture-mic-granted') ? 'granted' : 'prompt'})
        : query(descriptor);
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.phcTestMicrophoneStreams = [];
      navigator.mediaDevices.getUserMedia = async constraints => {
        const stream = await capture(constraints);
        localStorage.setItem('fixture-mic-granted', 'yes');
        window.phcTestMicrophoneStreams.push(stream);
        return stream;
      };
      window.SpeechRecognition = class {
        get processLocally() { return this.local; }
        set processLocally(value) { this.local = value; }
        static async available({processLocally}) { return processLocally ? 'available' : 'unavailable'; }
        start(track) {
          if (!this.processLocally || track?.kind !== 'audio') throw new Error('Expected a local audio track');
          const result = Object.assign([{transcript: 'Chief complaint sar dard hai aur khansi bhi hai aur ghutne mein dard hai. Duration two days'}], {isFinal: true});
          this.onresult({resultIndex: 0, results: [result]});
          window.phcTestAddTranscript = text => {
            const result = Object.assign([{transcript:text}], {isFinal:true});
            this.onresult({resultIndex:0,results:[result]});
          };
        }
        stop() { this.onend(); }
        abort() { this.onend(); }
      };
    });
    await page.goto('http://127.0.0.1:'+srv.address().port+'/admin');
    const nav=async name=>{
      const target=page.locator('#nav').getByRole('button',{name,exact:true});
      if (!(await target.isVisible())) await page.locator('#dashboardMenu > summary').click();
      await target.click();
    };
    await page.locator('#appView').waitFor();
    await page.getByRole('heading',{name:'Consultation workspace'}).waitFor();
    await page.getByRole('button',{name:'Set up microphone',exact:true}).click();
    await page.getByText('Microphone is ready.',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => phcTestMicrophoneStreams
      .flatMap(stream => stream.getTracks().map(track => track.readyState))), ['ended']);
    const workspace = page.locator('.phc-case-workspace');
    const today = page.locator('.phc-overview-appointments');
    const desktopWorkspace = await workspace.boundingBox();
    const desktopToday = await today.boundingBox();
    assert.equal(desktopToday.y, desktopWorkspace.y);
    assert.ok(desktopToday.x > desktopWorkspace.x);
    const primary = page.getByLabel('Primary repertory');
    const secondary = page.getByLabel('Secondary repertory');
    assert.equal(await primary.inputValue(),'Kent');
    await page.setViewportSize({width:390,height:844});
    assert.ok((await today.boundingBox()).y > (await workspace.boundingBox()).y);
    await page.getByRole('button',{name:/Record consultation/}).click();
    await page.getByRole('button',{name:'+ Add new patient',exact:true}).click();
    await page.getByRole('heading',{name:'Register patient',exact:true}).waitFor();
    assert.equal(await page.locator('#editor.phc-consultation-editor').count(),0);
    await page.getByLabel('Full name').fill('Synthetic new patient');
    await page.getByLabel('10-digit mobile').fill('9999900000');
    await page.locator('#editorSave').click();
    await page.getByRole('heading',{name:'Add manual visit',exact:true}).waitFor();
    assert.equal(await page.getByLabel('Consultation type').inputValue(),'new');
    await page.locator('#editorSave').click();
    await page.getByRole('heading',{name:'Consultation document',exact:true}).waitFor();
    await page.getByRole('button',{name:'Start recording',exact:true}).waitFor();
    const editor = page.locator('#editor');
    assert.deepEqual(await editor.boundingBox(), {x:0,y:0,width:390,height:844});
    assert.equal(await editor.locator('input[name="consent"]:checked').count(),0);
    const panels = editor.locator('.phc-consultation-panel');
    const audio = await panels.nth(0).boundingBox();
    const notes = await panels.nth(1).boundingBox();
    assert.equal(audio.x,notes.x);
    assert.ok(notes.y > audio.y);
    await editor.locator('#editorFields').evaluate(element => {element.scrollTop=element.scrollHeight;});
    assert.ok((await editor.locator('#closeEditor').boundingBox()).y < 60);
    assert.ok((await editor.locator('#editorSave').boundingBox()).y < 844);
    await page.locator('#closeEditor').click();
    await page.getByRole('heading',{name:'Synthetic new patient',exact:true}).waitFor();
    assert.equal(newPatient.id,newPatientId);
    assert.equal(newVisit.id,newVisitId);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.setViewportSize({width:1280,height:900});
    await nav('Overview');
    await page.getByText('Microphone is ready.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Set up microphone',exact:true}).isVisible(),false);
    await primary.selectOption('Boericke');
    assert.equal(await secondary.inputValue(),'');
    await secondary.selectOption('Kent');
    await page.getByRole('button',{name:/Write case notes/}).click();
    await page.getByRole('button',{name:'Open patient',exact:true}).click();
    await page.getByRole('button',{name:'Continue with this visit',exact:true}).click();
    await page.getByRole('heading',{name:'Case notes',exact:true}).waitFor();
    assert.deepEqual(await editor.boundingBox(), {x:0,y:0,width:1280,height:900});
    const [caseNotes, recording, rubricReview] = await Promise.all(
      [0,1,2].map(index => panels.nth(index).boundingBox())
    );
    assert.equal(caseNotes.y, rubricReview.y);
    assert.ok(caseNotes.x < recording.x && recording.x < rubricReview.x);
    await page.getByRole('button',{name:'Search repertory',exact:true}).click();
    await page.getByLabel('Search historical rubrics').waitFor();
    if (fs.existsSync(path.join(publicRoot, 'assets/repertory-text/gentry-1.json.gz'))) {
      await page.getByText('Search six historical repertories', {exact:true}).click();
      await page.getByLabel('Historical repertory').locator('option').last().waitFor({state:'attached'});
      assert.equal(await page.getByLabel('Historical repertory').locator('option').count(), 7);
      await page.getByLabel('Historical repertory').selectOption({label:'Gentry · The Concordance Repertory (1890–1892, Wellcome catalogue)'});
      assert.equal(await page.getByRole('list', {name:/Gentry.*volumes/}).getByRole('link', {name:'PDF',exact:true}).count(), 6);
      const sourceQuery = page.getByLabel('Search repertory source text');
      await sourceQuery.fill('fear');
      await sourceQuery.press('Enter');
      await page.getByRole('link', {name:'Open source volume',exact:true}).first().waitFor();
      await page.getByText('Add rubric after reviewing scan', {exact:true}).first().click();
      const reviewed = page.locator('details[open]').filter({has:page.getByText('Add rubric after reviewing scan', {exact:true})}).last();
      await reviewed.getByLabel('Rubric path using → between chapter, rubric and sub-rubric').fill('Mind → Synthetic source test');
      await reviewed.getByLabel('Printed page from the scan').fill('29');
      await reviewed.getByLabel(/One historical medicine per line/).fill('Synthetic source medicine | 2');
      await reviewed.getByRole('checkbox',{name:/I checked the rubric/}).check();
      await reviewed.getByRole('button',{name:'Add reviewed rubric to chart'}).click();
      await page.getByRole('table',{name:'Historical source grade entries'}).getByText('Synthetic source medicine',{exact:true}).waitFor();
      await page.getByText('Search six historical repertories', {exact:true}).click();
    }
    await page.getByLabel('Patient-reported history').fill('Headache and cough.');
    await page.getByRole('button',{name:'Analyze case notes and transcript',exact:true}).click();
    await page.getByLabel('Live historical study chart').getByText('head pain',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Editable transcript preview').inputValue(),'');
    const matchingHead = page.getByLabel('Live historical study chart')
      .getByRole('row').filter({hasText:'head pain'}).getByRole('button').first();
    assert.match(await matchingHead.innerText(), /Boericke/);
    await page.getByLabel('Patient-reported history').fill(
      'पेट में तेज दर्द रहता है मेरे को हाथ में दर्द है और दस्त लगते हैं कई बार मुझे स्टूल टाइट आता है ' +
      'कई बार मुझे लूज हो जाता है और कंसतीपेशन हो जाता है दो दिन तक फ्रेश नहीं हो पाता इसके कारण सर दर्द होता है और मुझे सर्दी रहती है'
    );
    await page.getByRole('button',{name:'Analyze case notes and transcript',exact:true}).click();
    const study = page.getByLabel('Live historical study chart');
    await study.getByText('Clarify whether this means nasal cold symptoms or feeling cold.',{exact:true}).waitFor();
    const symptoms = study.locator('tbody tr > td:nth-child(2)');
    assert.deepEqual(await symptoms.locator('span').allTextContents(),
      ['pain','pain hand','diarrhoea','hard','diarrhoea','constipation','head pain','English terms need review']);
    assert.deepEqual(await symptoms.locator('small').allTextContents(),
      ['Abdomen','Extremities','Rectum','Stool','Rectum','Rectum','Head']);
    assert.match(await study.locator('tbody tr').nth(6).getByRole('button').first().innerText(), /Boericke/);
    assert.equal(await study.getByRole('button',{name:'Search source scans',exact:true}).count(), 7);
    const rubricSource = page.getByLabel('Rubric source');
    const historicalSearch = page.getByLabel('Search historical rubrics');
    await rubricSource.selectOption('Knerr');
    await historicalSearch.fill('Mind and Disposition → Anger');
    await page.getByRole('button',{name:'Add Mind and Disposition → Anger → With red face (Knerr)',exact:true}).click();
    await rubricSource.selectOption('Bönninghausen');
    await historicalSearch.fill('Cough → Expectoration → Bloody');
    await page.getByRole('button',{name:'Add Cough → Expectoration → Bloody → Blood brownish (Bönninghausen)',exact:true}).click();
    const editions = page.getByRole('table',{name:'Historical medicines by repertory'});
    const bryonia = editions.getByRole('row').filter({hasText:'Bryonia alba'});
    assert.equal(await bryonia.getByText('1 / 1 · grade total 4',{exact:true}).count(), 2);
    await page.locator('#closeEditor').click();
    await nav('Overview');
    assert.equal(await primary.inputValue(),'Boericke');
    await primary.selectOption('Kent');
    await secondary.selectOption('Boericke');
    await page.getByRole('button',{name:/Record consultation/}).click();
    await page.getByRole('button',{name:'Open patient',exact:true}).click();
    await page.getByRole('button',{name:'Continue with this visit',exact:true}).click();
    await page.getByRole('button',{name:'Start recording',exact:true}).waitFor();
    await page.locator('#closeEditor').click();
    await nav('Overview');
    await page.getByRole('button',{name:/Upload recording/}).click();
    await page.getByRole('button',{name:'Open patient',exact:true}).click();
    await page.getByRole('button',{name:'Continue with this visit',exact:true}).click();
    await page.evaluate(() => {
      const NativeWorker = window.Worker;
      window.Worker = class {
        constructor(url, options) {
          if (!url.startsWith('/assets/phc-transcription-worker-local.js?')) return new NativeWorker(url, options);
        }
        postMessage({samples, language}) {
          if (samples.length !== 16000 || language !== 'hindi') throw Error('Expected decoded Hindi upload');
          queueMicrotask(() => this.onmessage({data:{text:'सिर में दर्द और खाँसी'}}));
        }
        terminate() {}
      };
      window.addEventListener('phc:restore-worker', () => {window.Worker = NativeWorker;}, {once:true});
    });
    const wave = Buffer.alloc(32044);
    wave.write('RIFF',0); wave.writeUInt32LE(wave.length-8,4);
    wave.write('WAVEfmt ',8); wave.writeUInt32LE(16,16);
    wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
    wave.writeUInt32LE(16000,24); wave.writeUInt32LE(32000,28);
    wave.writeUInt16LE(2,32); wave.writeUInt16LE(16,34);
    wave.write('data',36); wave.writeUInt32LE(32000,40);
    await page.getByLabel('Choose consultation audio').setInputFiles({name:'synthetic.wav',mimeType:'audio/wav',buffer:wave});
    const transcribeUpload = page.getByRole('button',{name:'Transcribe uploaded audio',exact:true});
    await transcribeUpload.click();
    await page.getByText('Choose the patient consent option for uploaded audio.',{exact:true}).waitFor();
    const combinedConsent = page.getByRole('radio',{name:'Case notes + recording or audio upload + on-device transcription + private visit storage',exact:true});
    await combinedConsent.check();
    await transcribeUpload.click();
    await page.getByText('Transcript ready. Review it before saving.',{exact:true}).waitFor();
    await page.getByLabel('Live historical study chart').getByText('head pain',{exact:true}).waitFor();
    await page.locator('#closeEditor').click();
    await page.evaluate(() => window.dispatchEvent(new Event('phc:restore-worker')));

    assert.equal(await page.locator('#nav').getByRole('button', {name: 'Repertory', exact: true, includeHidden: true}).count(), 0);
    await nav('Repertorisation');
    await page.getByLabel('Search historical rubrics').fill('head pain pressing coughing');
    await page.getByRole('button', {name: /Add Head → Pain → Pressing → Coughing/}).click();
    await page.getByRole('cell', {name: 'Kent', exact: true}).waitFor();
    await page.getByRole('button', {name: 'Save study list'}).click();
    await page.getByText('Study list saved.').waitFor();
    await nav('Patient records');
    await page.getByRole('button',{name:'Open profile',exact:true}).click();
    await page.getByRole('button',{name:'Consultation document'}).click();
    await page.getByRole('button', {name: 'Insert case-sheet headings'}).click();
    const historyField = page.getByLabel('Patient-reported history');
    assert.match(await historyField.inputValue(), /Chief complaint:/);
    await historyField.fill('Chief complaint: Synthetic note');
    const insertClassical = page.getByRole('button', {name: 'Insert classical case-taking headings'});
    await insertClassical.click();
    await insertClassical.click();
    const formatted = await historyField.inputValue();
    assert.match(formatted, /^Chief complaint: Synthetic note/);
    assert.match(formatted, /Aggravating and relieving factors:/);
    assert.equal(formatted.match(/Current medicines and allergies:/g).length, 1);

    assert.equal(await page.getByText('Search historical rubrics', {exact: true}).count(), 0);
    await page.getByText('Record audio for this session', {exact: true}).click();
    await page.getByRole('button', {name: 'Start recording'}).click();
    await page.getByText('Choose a patient consent option that includes recording.').waitFor();
    assert.equal(await page.evaluate(() => phcTestMicrophoneStreams.length), 1);
    const recordAndTranscribe = combinedConsent;
    const recordOnly = page.getByRole('radio',{name:'Case notes + recording only',exact:true});
    await recordOnly.check();
    await page.getByRole('button', {name: 'Start recording'}).click();
    await page.getByText(/Maximum 15 minutes per recording/).waitFor();
    await recordAndTranscribe.check();
    await page.getByRole('button', {name: 'Stop recording'}).click();
    await page.locator('audio[src^="blob:"]').waitFor();
    assert.equal(await page.getByLabel('Editable transcript preview').inputValue(), '');
    await page.getByRole('button', {name: 'Delete recording'}).click();
    await page.getByLabel('On-device transcription language').selectOption('en-IN');
    await page.getByRole('button', {name: 'Start recording'}).click();
    await page.getByText('Recording on this device.', {exact: false}).waitFor();
    await page.getByText(/History draft updated from the transcript/).waitFor();
    assert.match(await historyField.inputValue(), /Onset and duration: two days/);
    assert.match(await historyField.inputValue(), /Synthetic note/);
    await page.evaluate(() => window.phcTestAddTranscript('My sleep is poor.'));
    assert.match(await historyField.inputValue(), /Sleep, appetite and thirst: My sleep is poor/);
    await historyField.fill((await historyField.inputValue()).replace('My sleep is poor','My sleep is interrupted'));
    await page.evaluate(() => window.phcTestAddTranscript('My appetite is low.'));
    await page.getByText(/Your edits are kept/).waitFor();
    assert.match(await historyField.inputValue(), /My sleep is interrupted/);
    assert.doesNotMatch(await historyField.inputValue(), /My appetite is low/);
    const liveStudy = page.getByLabel('Live historical study chart');
    await liveStudy.getByRole('row').filter({hasText:'Chief complaint sar dard hai'}).getByText('head pain', {exact:true}).waitFor();
    await liveStudy.getByRole('row').filter({hasText:'khansi bhi hai'}).getByText('cough', {exact:true}).waitFor();
    const kneeRow = liveStudy.getByRole('row').filter({hasText:'ghutne mein dard hai'});
    await kneeRow.getByText('pain knee', {exact:true}).waitFor();
    await kneeRow.getByText('Import the full Private Kent index on this browser to search Extremities.').waitFor();
    await page.waitForTimeout(1300);
    await page.getByRole('button', {name: 'Stop recording'}).click();
    await page.locator('audio[src^="blob:"]').waitFor();
    assert.match(await page.getByLabel('Editable transcript preview').inputValue(), /sar dard hai aur khansi bhi hai/);
    await page.getByLabel('Search historical rubrics').waitFor();
    assert.equal(await page.getByRole('heading', {name:'Historical medicine grade chart'}).count(),0);
    const direct = liveStudy.getByRole('button',{name:/^Use rubric: Head → Pain → Pressing → Coughing.*\(Kent\)$/});
    await direct.click();
    await page.getByRole('heading',{name:'Historical medicine grade chart'}).waitFor();
    await page.getByText('Historical grade totals',{exact:true}).waitFor();
    await page.getByRole('columnheader',{name:'Verified grade sum'}).waitFor();
    const medicinePicker = page.getByLabel('Select medicine',{exact:true});
    assert.deepEqual(await medicinePicker.locator('option').allTextContents(), ['Select medicine','Bryonia alba','Other medicine']);
    assert.equal(await medicinePicker.inputValue(), '');
    await medicinePicker.selectOption({label:'Bryonia alba'});
    await page.getByRole('button',{name:'Add selected medicine',exact:true}).click();
    assert.equal(await page.getByLabel('Medicine name',{exact:true}).inputValue(),'Bryonia alba');
    assert.equal(await page.getByLabel('Potency',{exact:true}).inputValue(),'');
    await page.getByRole('button',{name:'Remove medicine',exact:true}).click();
    assert.equal(await page.getByText('Historical grade totals',{exact:true}).locator('..').locator('tbody tr')
      .first().locator('td').last().innerText(), '3');
    await page.getByText('Compare historical grades',{exact:true}).click();
    await page.getByLabel('First medicine',{exact:true}).selectOption({label:'Bryonia alba'});
    const comparison = page.getByRole('table',{name:'Historical grade comparison',exact:true});
    await comparison.getByRole('row').filter({hasText:'Pressing'}).getByRole('cell',{name:'3',exact:true}).waitFor();
    await page.getByText('PHC case-review prompt',{exact:true}).click();
    await page.getByText(/Organize explicitly labelled facts/).waitFor();
    await page.getByText('Case record and PDF',{exact:true}).click();
    await page.getByRole('heading',{name:'PHC consultation record'}).waitFor();
    const caseRecord = page.getByText('Case record and PDF',{exact:true}).locator('..');
    await caseRecord.getByText(/Synthetic note/).waitFor();
    await caseRecord.getByText('Not recorded',{exact:true}).first().waitFor();
    await caseRecord.getByText(/Head → Pain → Pressing → Coughing/).waitFor();
    await page.evaluate(() => { window.print = () => {}; });
    await page.getByRole('button',{name:'Print or save PDF',exact:true}).click();
    await page.emulateMedia({media:'print'});
    assert.ok(await page.locator('#phc-case-print').isVisible());
    assert.equal(await page.locator('#appView').isVisible(),false);
    assert.equal(await page.locator('#editor').isVisible(),false);
    const casePdf = await page.pdf();
    assert.equal(casePdf.subarray(0,5).toString(),'%PDF-');
    assert.ok(casePdf.length > 10000);
    await page.emulateMedia({media:'screen'});
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.locator('#phc-case-print').count(),0);
    assert.equal(await direct.isEnabled(),false);
    await page.getByRole('button',{name:/^Remove Head → Pain → Pressing → Coughing.*\(Kent\)$/}).click();
    assert.equal(await direct.isEnabled(),true);
    assert.equal(await page.getByRole('heading',{name:'Historical medicine grade chart'}).count(),0);
    if (kentFile) {
      await page.getByText('Private Kent index', {exact: true}).click();
      const picker = page.getByLabel('Choose reconciled Kent JSONL.GZ');
      await picker.setInputFiles(kentFile);
      await page.getByText('64,273 Kent rubrics available on this browser.').waitFor();
      const coughRow = liveStudy.getByRole('row').filter({hasText:'khansi bhi hai'});
      await coughRow.getByRole('button', {name:/^Cough →/}).first().waitFor();
      assert.equal(await coughRow.getByRole('button', {name:/^Head →/}).count(), 0);
      const headRow = liveStudy.getByRole('row').filter({hasText:'Chief complaint sar dard hai'});
      await headRow.getByRole('button', {name:/^Head →/}).first().waitFor();
      assert.equal(await headRow.getByRole('button', {name:/^Cough →/}).count(), 0);
      await page.getByRole('button', {name:'khansi bhi hai', exact:true}).click();
      assert.equal(await page.getByLabel('English rubric search terms').inputValue(), 'cough');
      const coughRubric = page.getByRole('button', {name:/^Add Cough →/}).first();
      await coughRubric.click();
      await page.getByRole('row').filter({hasText:/Cough →.*PDF page/}).getByRole('cell', {name:/^[123]$/}).first().waitFor();
      const knee = kneeRow.getByRole('button', {name:/^Extremities → PAIN → Knee ·/i});
      await knee.waitFor();
      await knee.click();
      assert.equal(await page.getByLabel('English rubric search terms').inputValue(), 'pain knee');
      await page.getByRole('button', {name:/^Add Extremities → PAIN → Knee \(Kent\)$/i}).click();
      await page.getByRole('row').filter({hasText:/Extremities → PAIN → Knee · Kent · PDF page 3058/i})
        .getByRole('cell', {name:/^[123]$/}).first().waitFor();
      const search = page.getByLabel('Search historical rubrics');
      await search.fill('head pain pressing coughing while');
      await page.getByRole('button', {name: /Add Head → PAIN, headache in general → Pressing .* → coughing, while/}).click();
      const grade = page.getByRole('table',{name:'Historical source grade entries'})
        .getByRole('row').filter({hasText: /Pressing.*Bryonia Alba/});
      await grade.getByRole('cell', {name: '3', exact: true}).waitFor();
      const pressing = page.getByRole('button', {name:/^Remove Head → .*Pressing .*coughing, while/}).locator('..');
      await pressing.getByText('Show PDF source excerpt', {exact:true}).click();
      const excerpt = pressing.locator('.kent-source-excerpt').filter({hasText: 'Bry.'});
      await excerpt.locator('strong').filter({hasText: 'Bry.'}).waitFor();
      const originalColour = await excerpt.locator('strong').filter({hasText: 'Bry.'}).evaluate(el => getComputedStyle(el).color);
      assert.equal(originalColour, 'rgb(255, 0, 0)');
      await search.fill('head boiling bubbling');
      await page.getByRole('button', {name: /Add Head → BOILING sensation/}).first().click();
      const ungraded = page.getByRole('row').filter({hasText: /PDF page 280.*Aconitum Napellus/i});
      await ungraded.getByRole('cell', {name: '—', exact: true}).waitFor();
      const boiling = page.getByRole('button', {name:/^Remove Head → BOILING sensation/}).locator('..');
      await boiling.getByText('Show PDF source excerpt', {exact:true}).click();
      const black = boiling.locator('.kent-source-excerpt strong').filter({hasText:'Acon.'});
      await black.waitFor();
      assert.equal(await black.evaluate(el => getComputedStyle(el).color), 'rgb(0, 0, 0)');
    }
    await page.evaluate(() => {
      // Hindi uses the app model independently of Chrome pack availability.
      window.SpeechRecognition.available = async () => 'unavailable';
      const OriginalWorker = window.Worker;
      window.Worker = class {
        constructor(url, options) {
          if (!url.startsWith('/assets/phc-transcription-worker-local.js?')) return new OriginalWorker(url, options);
        }
        postMessage({samples, language}) {
          if (!(samples instanceof Float32Array) || !samples.length || language !== 'hindi') {
            throw new Error('Expected decoded Hindi recording');
          }
          queueMicrotask(() => this.onmessage({data: {text: 'खाँसी के समय सिर में दर्द और दबाव'}}));
        }
        terminate() {}
      };
    });
    await page.getByRole('button', {name: 'Delete recording'}).click();
    await page.getByLabel('On-device transcription language').selectOption('hi-IN');
    assert.equal(await page.getByLabel('On-device transcription language').locator('option:checked').textContent(), 'Hindi (देवनागरी)');
    await page.getByRole('button', {name: 'Start recording'}).click();
    
    await page.getByText('PHC transcription will run on this device', {exact: false}).waitFor();
    await page.waitForTimeout(1300);
    await page.getByRole('button', {name: 'Stop recording'}).click();
    await page.getByText('Transcript ready. Review it before saving.').waitFor();
    assert.match(await page.getByLabel('Editable transcript preview').inputValue(), /सिर में दर्द/);
    await page.getByLabel('Live historical study chart').getByText(kentFile
      ? /PDF page/ : /Pressing → Coughing, while/).first().waitFor();
    if (kentFile) {
      await page.getByRole('button', {name: /Remove Head → BOILING sensation/}).waitFor();
      await page.getByRole('button', {name: 'खाँसी के समय सिर में दर्द और दबाव', exact: true}).click();
      assert.equal(await page.getByLabel('English rubric search terms').inputValue(), 'head pain cough pressing');
    }
    await page.getByRole('button', {name: 'Delete recording'}).click();
    assert.equal(saarasRequests,0);
    const saarasStart = page.getByRole('button', {name: 'Start Saaras test recording', exact:true});
    const cancelSaaras = page.getByRole('button', {name: 'Cancel Saaras transcription', exact:true});
    await page.getByText(/Synthetic test audio only.*Sarvam/).waitFor();
    await saarasStart.click();
    await page.getByText('Saaras v4 is missing its server API key on this preview.',{exact:true}).waitFor();
    assert.equal(saarasRequests,0);
    saarasConfigured = true;
    await saarasStart.click();
    await page.getByText(/Maximum 40 minutes per recording/).waitFor();
    await cancelSaaras.click();
    await page.getByText('Saaras transcription cancelled.',{exact:true}).waitFor();
    await page.getByRole('button', {name: 'Stop recording'}).click();
    await page.locator('audio[src^="blob:"]').waitFor();
    assert.equal(saarasRequests,0);
    await page.getByRole('button', {name: 'Delete recording'}).click();
    const transcript = page.getByLabel('Editable transcript preview');
    await transcript.fill('Existing draft');
    await page.getByText('Saaras test settings',{exact:true}).click();
    assert.equal(await page.getByLabel('Saaras transcript output').inputValue(), 'transcribe');
    await page.getByLabel('Saaras spoken language').selectOption('unknown');
    await page.getByLabel('Saaras transcript output').selectOption('translate');
    await saarasStart.click();
    await page.getByText(/Maximum 40 minutes per recording/).waitFor();
    assert.equal(saarasRequests,0);
    await page.getByRole('button', {name: 'Pause recording'}).click();
    await page.getByText('Recording paused.', {exact:true}).waitFor();
    await page.getByRole('button', {name: 'Resume recording'}).click();
    await page.waitForTimeout(27000);
    await page.getByRole('button', {name: 'Stop recording'}).click();
    await page.getByText('Part 2 of 2: Saaras took too long to respond. Earlier text is still in the transcript.').waitFor();
    assert.equal(await transcript.inputValue(), 'Existing draft\nFirst part');
    assert.ok(await cancelSaaras.isVisible());
    await page.getByRole('button',{name:'Retry Saaras transcription',exact:true}).click();
    await page.getByText('Saaras transcript ready for review.').waitFor();
    await cancelSaaras.waitFor({state:'hidden'});
    assert.equal(saarasRequests,3);
    assert.equal(await transcript.inputValue(), 'Existing draft\nFirst part\nSecond part');
    const playback = page.locator('audio[src^="blob:"]');
    const playbackUrl = await playback.getAttribute('src');
    await page.getByRole('button', {name: 'Start recording'}).click();
    assert.equal(await playback.getAttribute('src'), playbackUrl);
    await page.getByRole('button',{name:'Delete recording',exact:true}).click();
    await page.evaluate(() => {
      const decode = AudioContext.prototype.decodeAudioData;
      AudioContext.prototype.decodeAudioData = () => Promise.reject(new Error('Synthetic decoding failure'));
      window.addEventListener('phc:restore-decode', () => { AudioContext.prototype.decodeAudioData = decode; }, {once:true});
    });
    await saarasStart.click();
    await page.getByText(/Recording for Saaras v4/).waitFor();
    await page.waitForTimeout(1200);
    await page.getByRole('button',{name:'Stop recording',exact:true}).click();
    await page.getByText('Saaras transcript ready for review.',{exact:true}).waitFor();
    assert.equal(saarasRequests,4);
    assert.match(await transcript.inputValue(), /Native audio test$/);
    await page.evaluate(() => window.dispatchEvent(new Event('phc:restore-decode')));
    await page.getByLabel('Editable transcript preview').fill('Chief complaint sar dard hai aur khansi bhi hai aur ghutne mein dard hai. Duration two days');
    await historyField.fill('');
    await page.getByRole('button', {name: 'Create draft from transcript'}).click();
    assert.match(await historyField.inputValue(), /Chief complaint: sar dard hai aur khansi bhi hai/);
    assert.match(await historyField.inputValue(), /Onset and duration: two days/);
    assert.ok(await combinedConsent.isChecked());
    assert.equal(await page.getByLabel('Patient consents to storing this audio in the private visit record').count(),0);
    assert.equal(await medicinePicker.locator('option').last().textContent(),'Other medicine');
    await medicinePicker.selectOption({label:'Other medicine'});
    await page.getByRole('button',{name:'Add selected medicine',exact:true}).click();
    await page.getByLabel('Medicine name',{exact:true}).fill('Synthetic catalog medicine');
    await page.getByLabel('Potency',{exact:true}).fill('Test potency');
    await page.getByLabel('Duration (days)',{exact:true}).fill('3');
    await page.getByLabel('Directions (optional)').fill('Synthetic directions');
    await page.getByLabel('Quantity',{exact:true}).selectOption({label:'1 dram'});
    await page.getByRole('group',{name:'Medicine',exact:true}).getByRole('checkbox',{name:'Morning',exact:true}).check();
    await page.getByRole('button',{name:'Add selected medicine',exact:true}).click();
    await page.getByLabel('Medicine name',{exact:true}).last().fill('Manual test');
    await page.getByRole('button',{name:'Remove medicine',exact:true}).last().click();
    const productCategory = page.getByLabel('Product category',{exact:true});
    assert.deepEqual(await productCategory.locator('option').allTextContents(),
      ['Medicine','Biochemical Salts','Cosmetics','Herbal Products','Mother Tincture']);
    const products = [
      {category:'biochemical-salts',label:'Biochemical Salts',name:'Calcarea Fluorica',potency:'3X',days:2,
        times:['Morning','Night'],note:'Synthetic note — preserved',directions:'Morning, Night — Synthetic note — preserved'},
      {category:'biochemical-salts',label:'Biochemical Salts',name:'BC 28',potency:'24X',days:2,
        times:['Afternoon','Evening'],directions:'Afternoon, Evening'},
      {category:'cosmetics',label:'Cosmetics',name:'Synthetic cosmetic',potency:'',days:2,
        directions:'Evening',quantity:{amount:7,unit:'count'}},
      {category:'herbal-products',label:'Herbal Products',name:'Synthetic herbal product',potency:'',days:2,
        directions:'Evening',quantity:{amount:2.5,unit:'g'}},
      {category:'mother-tincture',label:'Mother Tincture',name:'Abies Canadensis',potency:'',days:2,directions:'',quantity_ml:30}
    ];
    const biochemicalPicker = page.getByLabel('Select biochemical salt or Bio-Combination',{exact:true});
    for (const {category,label,name,potency,days,times,note,quantity_ml,quantity} of products) {
      await productCategory.selectOption(category);
      assert.equal(await medicinePicker.isVisible(),false);
      if (times) {
        assert.equal(await biochemicalPicker.locator('optgroup[label="Tissue Salts"] option').count(),12);
        assert.deepEqual(await biochemicalPicker.locator('optgroup[label="Bio-Combinations"] option').allTextContents(),
          Array.from({length:28}, (_,index) => 'BC ' + (index + 1)));
        assert.equal(await biochemicalPicker.locator('option').last().textContent(),'Other product');
        await biochemicalPicker.selectOption(name);
      }
      if (quantity_ml) {
        const tincturePicker = page.getByLabel('Select Mother Tincture',{exact:true});
        await tincturePicker.locator('option',{hasText:'Zingiber Officinale'}).waitFor({state:'attached'});
        assert.equal(await tincturePicker.locator('option').count(),368);
        await page.getByLabel('Search Mother Tinctures',{exact:true}).fill('abies cana');
        assert.deepEqual(await tincturePicker.locator('option').allTextContents(),
          ['Choose a Mother Tincture','Abies Canadensis','Other product']);
        await tincturePicker.selectOption(name);
      }
      await page.getByRole('button',{name:'Add product',exact:true}).click();
      const row = page.getByRole('group',{name:label,exact:true}).last();
      if (times) {
        assert.equal(await row.getByLabel('Product name',{exact:true}).inputValue(),name);
        const strength = row.getByLabel('Potency',{exact:true});
        assert.equal(await strength.inputValue(),'');
        const presets = await strength.evaluate(input => Array.from(input.list.options, option => option.value));
        assert.deepEqual(presets,['1X','3X','6X','12X','24X']);
        await strength.fill(potency);
        assert.equal(await row.getByRole('checkbox',{checked:true}).count(),0);
        for (const time of times) await row.getByRole('checkbox',{name:time,exact:true}).check();
        if (note) await row.getByLabel('Directions (optional)').fill(note);
      } else if (quantity_ml) {
        assert.equal(await row.getByLabel('Product name',{exact:true}).inputValue(),name);
        const quantityPicker = row.getByLabel('Quantity',{exact:true});
        assert.deepEqual(await quantityPicker.locator('option').allTextContents(),
          ['Select quantity','1 dram','2 dram','4 dram','10 mL','15 mL','30 mL','50 mL','100 mL','Other quantity']);
        assert.equal(await quantityPicker.inputValue(),'');
        await quantityPicker.selectOption({label:quantity_ml + ' mL'});
      } else {
        await row.getByLabel('Product name',{exact:true}).fill(name);
      }
      const quantityPicker = row.getByLabel('Quantity',{exact:true});
      for (const label of ['1 dram','2 dram','4 dram']) {
        assert.equal(await quantityPicker.locator('option').filter({hasText:new RegExp('^' + label + '$')}).count(),1);
      }
      assert.equal(await row.getByRole('checkbox',{name:'Morning',exact:true}).count(),1);
      if (quantity) {
        await quantityPicker.selectOption({label:'Other quantity'});
        await row.getByLabel('Quantity amount').fill(String(quantity.amount));
        await row.getByLabel('Quantity unit').selectOption(quantity.unit);
        await row.getByRole('checkbox',{name:'Evening',exact:true}).check();
      }
      if (!potency && !quantity_ml) assert.equal(await row.getByLabel('Strength (optional)',{exact:true}).getAttribute('required'),null);
      await row.getByLabel('Duration (days)',{exact:true}).fill(String(days));
    }
    await page.getByLabel('Follow-up date',{exact:true}).fill('2026-12-18');
    await page.getByLabel('Clinician follow-up plan').fill('Synthetic follow-up note');
    await page.locator('#editorSave').click();
    await page.locator('#editor').waitFor({state:'hidden'});
    assert.equal(document.reviewed_at,null);
    assert.deepEqual(document.prescription,[
      {name:'Synthetic catalog medicine',potency:'Test potency',days:3,directions:'Morning — Synthetic directions',
        quantity:{amount:1,unit:'dram'}},
      ...products.map(({category,name,potency,days,directions,quantity_ml,quantity}) =>
        ({category,name,potency,days,directions,...(quantity_ml ? {quantity_ml} : {}),...(quantity ? {quantity} : {})}))
    ]);
    assert.equal(document.follow_up_on,'2026-12-18');
    assert.deepEqual(document.recordings,[recordingId]);
    assert.match(document.session_details.transcript,/ghutne mein dard/);
    await page.getByRole('button',{name:'Consultation document'}).click();
    assert.equal(await page.getByRole('radio',{name:'Case notes only',exact:true}).isChecked(),true);
    assert.equal(await recordAndTranscribe.isChecked(),false);
    assert.equal(await transcript.inputValue(),document.session_details.transcript);
    const audioResponse = page.waitForResponse(response => response.url().endsWith('/synthetic-recording') && response.ok());
    await page.getByRole('button',{name:'Play saved recording 1',exact:true}).click();
    await audioResponse;
    await page.getByText('Previous consultation for comparison',{exact:true}).click();
    await page.getByRole('heading',{name:'Previous prescription',exact:true}).waitFor();
    await page.getByText('Previous transcript',{exact:true}).click();
    const prior = page.getByText('Previous consultation for comparison',{exact:true}).locator('..');
    await prior.getByText(/ghutne mein dard/).first().waitFor();
    await prior.getByText(/Synthetic catalog medicine · Test potency · 1 dram · 3 days/).waitFor();
    assert.equal(await page.getByLabel('Medicine name',{exact:true}).inputValue(),'Synthetic catalog medicine');
    const medicineRow = page.getByRole('group',{name:'Medicine',exact:true});
    assert.equal(await medicineRow.getByLabel('Potency',{exact:true}).inputValue(),'Test potency');
    assert.equal(await medicineRow.getByLabel('Duration (days)',{exact:true}).inputValue(),'3');
    for (const [index,{label,name,times,note,quantity_ml,quantity}] of products.entries()) {
      const row = page.getByRole('group',{name:label,exact:true}).nth(times ? index : 0);
      assert.equal(await row.getByLabel('Product name').inputValue(),name);
      if (quantity_ml) assert.equal(await row.getByLabel('Quantity',{exact:true}).inputValue(),quantity_ml + ':mL');
      if (quantity) {
        assert.equal(await row.getByLabel('Quantity amount').inputValue(),String(quantity.amount));
        assert.equal(await row.getByLabel('Quantity unit').inputValue(),quantity.unit);
        assert.equal(await row.getByRole('checkbox',{name:'Evening',exact:true}).isChecked(),true);
      }
      if (times) {
        assert.equal(await row.getByRole('checkbox',{checked:true}).count(),times.length);
        for (const time of times) assert.equal(await row.getByRole('checkbox',{name:time,exact:true}).isChecked(),true);
        assert.equal(await row.getByLabel('Directions (optional)').inputValue(),note || '');
      }
    }
    assert.equal(await page.getByLabel('Follow-up date',{exact:true}).inputValue(),'2026-12-18');
    const printRx = page.getByRole('button',{name:'Print prescription',exact:true});
    await printRx.click();
    await page.locator('#editorMessage').getByText(/Select the reviewed option/).waitFor();
    assert.equal(await page.locator('#phc-case-print').count(),0);
    assert.equal(document.reviewed_at,null);
    await page.getByLabel('Review status').selectOption('yes');
    await page.locator('#editorSave').click();
    await page.locator('#editor').waitFor({state:'hidden'});
    assert.ok(document.reviewed_at);
    assert.match(document.history, /Onset and duration: two days/);
    await page.getByRole('button',{name:'Consultation document'}).click();
    await page.setViewportSize({width:390,height:844});
    await page.getByLabel('Follow-up date',{exact:true}).scrollIntoViewIfNeeded();
    assert.equal(await page.locator('#editorFields').evaluate(element => element.scrollWidth <= element.clientWidth),true);
    const reviewedVersion = document.version;
    await printRx.click();
    await page.locator('#phc-case-print').waitFor({state:'attached'});
    assert.equal(document.version,reviewedVersion);
    assert.equal(await page.locator('#editor').isVisible(),true);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await productCategory.selectOption('cosmetics');
    await page.getByRole('button',{name:'Add product',exact:true}).click();
    const newRow = page.getByRole('group',{name:'Cosmetics',exact:true}).last();
    await newRow.getByLabel('Product name').fill('Synthetic product added after review');
    await newRow.getByLabel('Duration (days)').fill('2');
    await newRow.getByLabel('Quantity',{exact:true}).selectOption({label:'4 dram'});
    await printRx.click();
    await page.locator('#editorMessage').getByText(/Select the reviewed option/).waitFor();
    assert.equal(await page.locator('#phc-case-print').count(),0);
    assert.equal(document.version,reviewedVersion);
    await page.getByLabel('Review status').selectOption('yes');
    await printRx.click();
    await page.locator('#editor').waitFor({state:'hidden'});
    assert.equal(document.version,reviewedVersion+1);
    assert.equal(document.prescription.at(-1).name,'Synthetic product added after review');
    await page.emulateMedia({media:'print'});
    const rxPrint = page.locator('#phc-case-print');
    await rxPrint.getByText('Synthetic catalog medicine',{exact:true}).waitFor();
    await rxPrint.getByText('Synthetic product added after review',{exact:true}).waitFor();
    await rxPrint.getByRole('cell',{name:'1 dram',exact:true}).waitFor();
    await rxPrint.getByRole('cell',{name:'4 dram',exact:true}).waitFor();
    for (const {label,name,directions,quantity_ml,quantity} of products) {
      const row = rxPrint.getByRole('row').filter({hasText:name});
      await row.getByText(label,{exact:true}).waitFor();
      if (directions) await row.getByText(directions,{exact:true}).waitFor();
      if (quantity_ml) await row.getByRole('cell',{name:quantity_ml + ' mL',exact:true}).waitFor();
      if (quantity) {
        const formatted = quantity.unit === 'count' ? String(quantity.amount) : quantity.amount + ' ' + quantity.unit;
        await row.getByRole('cell',{name:formatted,exact:true}).waitFor();
      }
    }
    const letterhead = rxPrint.locator('.phc-prescription-letterhead');
    await letterhead.getByText('Dr. Umesh Prajapati',{exact:true}).waitFor();
    await letterhead.getByRole('heading',{name:'Prajapati Homeopathic Clinic',exact:true}).waitFor();
    assert.ok(await letterhead.getByRole('img',{name:'Prajapati Homeopathic Clinic logo'}).evaluate(img => img.complete && img.naturalWidth > 0));
    assert.deepEqual(await letterhead.evaluate(el => {
      const {display,textAlign} = getComputedStyle(el);
      return {display,textAlign};
    }),{display:'block',textAlign:'center'});
    const visitDetails = rxPrint.locator('.phc-prescription-visit');
    await visitDetails.getByText('Registration No.: PHC-000001',{exact:true}).waitFor();
    await visitDetails.getByText('Visit Date: 2026-11-25',{exact:true}).waitFor();
    assert.ok(await visitDetails.evaluate(row => {
      const [registration,date] = row.querySelectorAll('strong');
      return getComputedStyle(row).display === 'flex' &&
        registration.getBoundingClientRect().left < date.getBoundingClientRect().left &&
        getComputedStyle(date).textAlign === 'right';
    }));
    assert.equal(await rxPrint.getByText('Follow-up Date: 2026-12-18',{exact:true})
      .evaluate(el => getComputedStyle(el).fontWeight),'700');
    await rxPrint.getByRole('columnheader',{name:'Quantity',exact:true}).waitFor();
    assert.deepEqual(await rxPrint.getByRole('columnheader').evaluateAll(headers =>
      headers.map(header => getComputedStyle(header).fontWeight)), ['700','700','700','700','700']);
    await rxPrint.getByText('Pt. Name: Synthetic patient',{exact:true}).waitFor();
    await rxPrint.getByText('Doctor’s Signature',{exact:true}).waitFor();
    assert.equal(await page.title(),'PHC Prescription');
    assert.equal((await page.pdf({preferCSSPageSize:true,displayHeaderFooter:true})).subarray(0,5).toString(),'%PDF-');
    await page.emulateMedia({media:'screen'});
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.title(),'Doctor Dashboard · PHC');
    await page.setViewportSize({width:1440,height:1000});
    await page.evaluate(()=>navigator.serviceWorker.ready);
    assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
    if (kentFile) {
      await page.reload();
      await nav('Repertorisation');
      await page.getByText('Private Kent index', {exact: true}).click();
      await page.getByText('64,273 Kent rubrics available on this browser.').waitFor();
      await page.setViewportSize({width:390,height:844});
      await page.getByLabel('Search historical rubrics').fill('head boiling bubbling');
      await page.getByRole('button', {name: /Add Head → BOILING sensation/}).first().click();
      await page.getByRole('heading', {name: 'Historical medicine grade chart'}).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    }
    if (kentFile) {
      accountIndexEnabled = true;
      const fresh = await browser.newContext({viewport:{width:390,height:844}});
      try {
        const mobile = await fresh.newPage();
        await mobile.goto('http://127.0.0.1:' + srv.address().port + '/admin');
        await mobile.locator('#dashboardMenu > summary').click();
        await mobile.locator('#nav').getByRole('button',{name:'Repertorisation',exact:true}).click();
        await mobile.getByText('Private Kent index',{exact:true}).click();
        await mobile.getByText('64,273 Kent rubrics available from your PHC account.').waitFor();
        assert.equal(partRequests, Math.ceil(accountBlob.length / partSize));
        assert.equal(await mobile.getByLabel('Choose reconciled Kent JSONL.GZ').isVisible(), false);
        await mobile.getByText('37 Kent chapters · 64,273 rubrics', {exact:true}).waitFor();
        const chapters = mobile.getByLabel('Kent chapter');
        assert.equal(await chapters.locator('option').count(), 38);
        await chapters.selectOption('Nose');
        await mobile.getByText('Nose · rubrics 1–40 of 1375',{exact:true}).waitFor();
        await mobile.getByRole('button',{name:'Read rubric',exact:true}).first().click();
        await mobile.locator('details[open] .kent-source-excerpt').first().waitFor();
        await mobile.getByRole('button',{name:'Next rubrics',exact:true}).click();
        await mobile.getByText('Nose · rubrics 41–80 of 1375',{exact:true}).waitFor();
        await chapters.selectOption('');
        await mobile.getByLabel('Search historical rubrics').fill('डकार आती है');
        await mobile.getByText('English lookup: Stomach → eructations',{exact:true}).waitFor();
        await mobile.getByRole('button',{name:/^Add Stomach → ERUCTATIONS \(Kent\)$/i}).waitFor();
        const deepBranch = 'Chest → PAIN → stitching → Clavicle → under → extending deeply → to scapula';
        const leaf = deepBranch + ' → sternum';
        await mobile.getByLabel('Search historical rubrics').fill(deepBranch);
        const deepResult = mobile.getByRole('button',{name:'Add ' + leaf + ' (Kent)',exact:true});
        await deepResult.waitFor();
        await deepResult.locator('..').getByRole('button',{name:'Read rubric',exact:true}).click();
        await deepResult.locator('..').getByText('PDF page 2515',{exact:true}).first().waitFor();
        await mobile.getByLabel('Search historical rubrics').fill('नाक बन्द है');
        await mobile.getByText('English lookup: Nose → obstruction',{exact:true}).waitFor();
        await mobile.getByRole('button',{name:/^Add Nose → OBSTRUCTION \(Kent\)$/i}).waitFor();
        await mobile.getByLabel('Search historical rubrics').fill('khansi');
        await mobile.getByText('English lookup: Cough → cough',{exact:true}).waitFor();
        await mobile.getByLabel('Search historical rubrics').fill('pain knee');
        await mobile.getByRole('button',{name:/^Add Extremities → PAIN → Knee \(Kent\)$/i}).waitFor();
        await mobile.locator('#dashboardMenu > summary').click();
        await mobile.locator('#nav').getByRole('button',{name:'Patient records',exact:true}).click();
        await mobile.getByRole('button',{name:'Open profile',exact:true}).click();
        await mobile.getByRole('button',{name:'Consultation document'}).click();
        await mobile.evaluate(() => {
          window.Translator = {
            async availability({sourceLanguage, targetLanguage}) {
              if (sourceLanguage !== 'hi' || targetLanguage !== 'en') throw Error('Expected Hindi to English');
              return 'available';
            },
            async create() {
              return {
                async translate(source) {
                  if (!source.endsWith('।')) throw Error('Expected original punctuation');
                  return source.startsWith('सिर') ? 'My head hurts and I feel a lump in my armpit.'
                    : 'I sweat very little. My heels crack and bleed.';
                },
                destroy() {}
              };
            }
          };
        });
        const transcript = mobile.getByLabel('Editable transcript preview');
        await transcript.fill('सिर में दर्द है और बगल में एक गिठान है। पसीना बहुत कम आता है और मेरी एड़ियाँ फटती हैं और इसके साथ में खून निकलता है एड़ियों से।');
        await mobile.locator('summary').filter({hasText:/^English translation$/}).click();
        await mobile.getByRole('button',{name:'Translate full transcript to English'}).click();
        await mobile.getByText('English draft ready. Check it against the original wording.').waitFor();
        assert.equal(await mobile.getByLabel('Full English translation').inputValue(),
          'My head hurts and I feel a lump in my armpit.\nI sweat very little. My heels crack and bleed.');
        const example = mobile.getByLabel('Live historical study chart');
        await example.getByRole('button',{name:/^Perspiration → SCANTY sweat · Kent/i}).first().waitFor();
        await example.getByRole('button',{name:/^Extremities → CRACKS.* → Feet → heel · Kent/i}).first().waitFor();
        await example.getByRole('button',{name:/^Chest → SWELLING → Axillary glands · Kent/i}).first().waitFor();
        await example.getByRole('button',{name:/^Skin → CRACKS → deep, bloody · Kent/i}).first().waitFor();
        await transcript.fill('मुझे अकेले रहने से डर लगता है। अकेले रहना अच्छा लगता है। सबने मेरा साथ छोड़ दिया।');
        for (const [excerpt, label] of [
          ['मुझे अकेले रहने से डर लगता है', /^Mind → FEAR.* → alone, of being/i],
          ['अकेले रहना अच्छा लगता है', /^Mind → COMPANY aversion to · Kent/i],
          ['सबने मेरा साथ छोड़ दिया', /^Mind → FORSAKEN feeling · Kent/i]
        ]) {
          await example.getByRole('row').filter({hasText:excerpt}).getByRole('button',{name:label}).first().waitFor();
        }
        await mobile.getByLabel('Editable transcript preview').fill(
          'मुझे छींक आती है और कमर में दर्द है। अंधेरे से डर लगता है और ध्यान नहीं लगता। jaldi gussa aata hai. शायद मुझे घबराहट होती है। शाम को मेरा दिल भारी लगता है। मुझे घर की याद आती है।'
        );
        const suggestions = mobile.getByLabel('Live historical study chart');
        await suggestions.getByRole('button',{name:/^Mind → SADNESS.* → evening · Kent/i}).first().waitFor();
        await suggestions.getByRole('button',{name:/^Mind → HOME-SICKNESS · Kent/i}).first().waitFor();
        await suggestions.getByRole('button',{name:/^Nose →/}).first().waitFor();
        await suggestions.getByRole('button',{name:/^Back →.*Lumbar/}).first().waitFor();
        const fear = suggestions.getByRole('row').filter({hasText:'अंधेरे से डर लगता है'});
        await fear.getByText('fear dark',{exact:true}).waitFor();
        const fearDraft = fear.getByRole('checkbox',{name:/^Draft match: Mind → FEAR.*→ dark$/i});
        await fearDraft.waitFor();
        assert.equal(await fearDraft.isChecked(),true);
        assert.equal(await mobile.getByRole('heading',{name:'Historical medicine grade chart'}).count(),0);
        await fear.getByRole('button',{name:/^Mind → FEAR.*→ dark/i}).first().click();
        assert.equal(await mobile.getByLabel('English rubric search terms').inputValue(),'fear dark');
        const focus = suggestions.getByRole('row').filter({hasText:'ध्यान नहीं लगता'});
        await focus.getByRole('button',{name:/^Mind → CONCENTRATION.*→ difficult/i}).first().waitFor();
        await fearDraft.uncheck();
        await mobile.getByRole('button',{name:'Confirm checked rubrics',exact:true}).click();
        await mobile.getByRole('heading',{name:'Historical medicine grade chart'}).waitFor();
        assert.equal(await mobile.getByRole('button',{name:/^Remove Mind → FEAR.*→ dark/i}).count(),0);
        await suggestions.getByRole('row').filter({hasText:'jaldi gussa aata hai'})
          .getByRole('button',{name:/^Mind → ANGER/i}).first().waitFor();
        assert.equal(await suggestions.getByRole('row').filter({hasText:'शायद मुझे घबराहट होती है'})
          .getByRole('button',{name:/^Use rubric:/}).count(),0);
        await mobile.getByRole('button',{name:'Review symptoms and find rubrics'}).click();
        await mobile.getByLabel('Kent chapter').waitFor();
        await mobile.reload();
        await mobile.locator('#dashboardMenu > summary').click();
        await mobile.locator('#nav').getByRole('button',{name:'Repertorisation',exact:true}).click();
        await mobile.getByText('Private Kent index',{exact:true}).click();
        await mobile.getByText('64,273 Kent rubrics available from your PHC account.').waitFor();
        assert.equal(partRequests, Math.ceil(accountBlob.length / partSize));
      } finally {
        await fresh.close();
      }
    }
    const logout=page.locator('#logout');
    if (!(await logout.isVisible())) await page.locator('#dashboardMenu > summary').click();
    await logout.click();
    await page.locator('#loginView').waitFor();
    assert.equal(await page.locator('#smartLibraryNav').isVisible(),false);
    assert.equal((await page.request.get(new URL('/.netlify/functions/smart-clinic?section=library', page.url()).href)).status(), 401);
    assert.deepEqual(errors,[]);
    process.stdout.write('Chromium desktop + 390px smoke passed: rubric lookup and study chart, recording, mocked local transcription, case draft, review and logout.\n');
  } finally {await browser.close();srv.close();}
})().catch(error=>{console.error(error);srv.close();process.exitCode=1;});
