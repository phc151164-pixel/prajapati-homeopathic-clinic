'use strict';

const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {gzipSync} = require('node:zlib');
const root = path.resolve(__dirname, '..');
const kentFile = process.env.PHC_TEST_KENT_FILE;
const accountBlob = kentFile ? fs.readFileSync(kentFile) : gzipSync([
  {type:'metadata', nameReconciliation:true},
  {type:'rubricCandidate', id:'kent-p42-r1', pdfPage:42, chapterHint:'Mind',
    pathCandidate:['FEAR','Darkness','Entering','Alone','After waking'], hierarchyNeedsReview:false,
    entries:[{sourceName:'Synthetic indexed medicine',abbreviation:'Synth.',grade:3}], sourceLines:[]},
  {type:'rubricCandidate', id:'kent-p43-r1', pdfPage:43, chapterHint:'Ear',
    pathCandidate:['NOISES in','ringing'], hierarchyNeedsReview:false,
    entries:[{sourceName:'Synthetic ear entry',abbreviation:'Synth.',grade:2}], sourceLines:[]},
  {type:'summary', candidates:2}
].map(row => JSON.stringify(row)).join('\n'));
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
repertory.rubrics.push({id:'synthetic-ocr-sleep',chapter:'Sleep',path:['Somnambulism'],page:42,
  historicalMedicines:[{name:'Synthetic OCR-linked medicine',grade:2}]});
repertory.rubrics.push(
  {id:'synthetic-lying-cough',chapter:'Cough',path:['Lying'],page:44,historicalMedicines:[]},
  {id:'synthetic-dry-cough',chapter:'Cough',path:['Dry'],page:45,historicalMedicines:[]}
);
const patientId = '11111111-1111-4111-8111-111111111111';
const visitId = '22222222-2222-4222-8222-222222222222';
const newPatientId = '33333333-3333-4333-8333-333333333333';
const newVisitId = '44444444-4444-4444-8444-444444444444';
const followUpVisitId = '66666666-6666-4666-8666-666666666666';
const unitId = '88888888-8888-4888-8888-888888888888';
let newPatient, newVisit, followUpVisit, followUpDocument;
const csp = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1];
let progress, document, signedIn = true, saarasRequests = 0;
let saarasConfigured = false;
let speakerRequests = 0;
const recordingId = '55555555-5555-4555-8555-555555555555';
const followUpRecordingId = '77777777-7777-4777-8777-777777777777';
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
      return signedIn ? json({user:{email:'synthetic@example.test',opdOnly:req.headers['x-synthetic-opd']==='viewer'},smartClinic:true})
        : json({error:'Sign in'},401);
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
        if (body.data.patient_id === patientId) {
          assert.equal(body.data.kind, 'followup');
          assert.equal(body.data.id, undefined);
          assert.equal(body.data.notes, '');
          followUpVisit = {id:followUpVisitId,visit_date:body.data.date,visit_time:body.data.time,
            kind:body.data.kind,mode:body.data.mode,state:'planned'};
          return json({result:{id:followUpVisitId}});
        }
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
        const earlier = {id:visitId,visit_date:'2026-11-25',visit_time:'11:00',kind:'followup',mode:'walkin',state:'planned'};
        return json({patient,summary,visits:followUpVisit ? [followUpVisit,earlier] : [earlier]});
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
    if (section === 'medicines' && url.searchParams.get('names') === '1') {
      return json({names:['Synthetic catalog medicine','Synthetic second catalogue medicine','synthetic catalog medicine']});
    }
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
      document:(url.searchParams.get('visitId')===followUpVisitId ? followUpDocument :
        url.searchParams.get('visitId')===visitId ? document : null) || null
    });
    if (section === 'clinic-units') {
      if (!url.searchParams.has('unitId')) return json({units:[{id:unitId,clinic_name:'Synthetic clinic',opd_name:'General'}]});
      assert.equal(url.searchParams.get('unitId'),unitId);
      return json({role:'viewer',visits:[{id:visitId,visit_date:'2026-11-25',visit_time:'11:00',
        kind:'followup',mode:'walkin',patientName:'Synthetic patient',patientCode:'PHC-000001'}]});
    }
    if (section === 'previous-consultation') return json({previous: document && {...document, visit_date:'2026-11-25'}});
    if (section === 'speaker-transcription') {
      speakerRequests++;
      assert.equal(body.consent,true);
      assert.equal(body.visitId,visitId);
      assert.equal(body.recordingId,recordingId);
      if (body.action === 'prepare') {
        assert.equal(body.language,'mr-IN');
        assert.equal(body.mode,'transcribe');
        return json({ticket:'synthetic-ticket'});
      }
      assert.equal(body.action,'start');
      assert.equal(body.ticket,'synthetic-ticket');
      return json({state:'ready',segments:[
        {speaker:1,text:'मला खोकला आहे',start:0,end:0.02},
        {speaker:2,text:'कधीपासून?',start:0.02,end:0.04}
      ]});
    }
    if (body.action === 'search_history') {
      assert.equal(body.patientId,patientId);
      assert.equal(body.term,'ghutne mein dard');
      return json({items:[{id:visitId,visit_date:'2026-11-25',visit_time:'11:00',kind:'followup',mode:'walkin',reviewed:true}]});
    }
    if (section === 'recording') {
      if (req.method === 'POST') {
        assert.ok([visitId,followUpVisitId].includes(body.visitId));
        assert.equal(body.storageConsent,true);
        assert.ok(body.size > 0);
        assert.match(body.mime,/^audio\//);
        return json({id:body.visitId===followUpVisitId?followUpRecordingId:recordingId,url:'/synthetic-recording'});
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
      assert.ok([visitId,followUpVisitId].includes(body.visitId));
      assert.equal(body.consent,true);
      if (body.recordingId) assert.ok(uploadedRecording?.length > 20);
      const followUp = body.visitId === followUpVisitId;
      const prior = followUp ? followUpDocument : document;
      const recordings = [...(prior?.recordings || []), ...(body.recordingId ? [body.recordingId] : [])];
      const saved = {...body,visit_id:body.visitId,recordings,session_details:body.session,
        version:body.version+1,reviewed_at:body.reviewed?new Date().toISOString():null};
      if (followUp) followUpDocument = saved;
      else document = saved;
      return json({document:body.reviewed ? [saved] : saved});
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
      window.SpeechRecognitionPhrase = class {
        constructor(phrase, boost) { this.phrase = phrase; this.boost = boost; }
      };
      window.SpeechRecognition = class {
        phrases = [];
        get processLocally() { return this.local; }
        set processLocally(value) { this.local = value; }
        static async available({processLocally}) { return processLocally ? 'available' : 'unavailable'; }
        start(track) {
          if (!this.processLocally || track?.kind !== 'audio') throw new Error('Expected a local audio track');
          window.phcTestSpeechHints = this.phrases.map(({phrase}) => phrase);
          const result = Object.assign([{transcript: window.phcNextTranscript || 'Chief complaint sar dard hai aur khansi bhi hai aur ghutne mein dard hai. Duration two days'}], {isFinal: true});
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
    assert.equal(await page.getByText('Repertory sources',{exact:true}).count(),0);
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
    await page.getByRole('button',{name:/Write case notes/}).click();
    await page.getByRole('button',{name:'Open patient',exact:true}).click();
    await page.getByRole('button',{name:'Continue with this visit',exact:true}).click();
    await page.getByRole('heading',{name:'Case notes',exact:true}).waitFor();
    assert.deepEqual(await editor.boundingBox(), {x:0,y:0,width:1280,height:900});
    const [recording, caseNotes] = await Promise.all([0,1].map(index => panels.nth(index).boundingBox()));
    assert.equal(caseNotes.y, recording.y);
    assert.ok(recording.x < caseNotes.x);
    const inputs = page.getByRole('group',{name:'Audio transcription input'});
    assert.deepEqual(await inputs.getByRole('button').allTextContents(), ['Record audio','Upload audio','Notes']);
    assert.equal(await inputs.getByRole('button',{name:'Notes',exact:true}).getAttribute('aria-pressed'),'true');
    const previewButton = page.getByRole('button',{name:'Preview',exact:true});
    await previewButton.click();
    const selectSymptoms = page.getByRole('button',{name:'Select symptoms',exact:true});
    assert.equal(await selectSymptoms.isEnabled(), false);
    const findMatches = page.getByRole('button',{name:'Find matching rubrics',exact:true});
    assert.equal(await findMatches.isVisible(), false);
    await page.getByLabel('Patient-reported history').fill('I have headache and cough.');
    await selectSymptoms.click();
    const checklist = page.locator('.phc-symptom-list');
    assert.equal(await checklist.getByRole('checkbox').count(),2);
    await checklist.getByRole('checkbox',{name:/headache/}).check();
    await findMatches.click();
    await page.getByRole('heading',{name:'Matching rubrics',exact:true}).waitFor();
    assert.equal(await page.getByRole('heading',{name:'cough',exact:true}).count(),0);
    assert.equal(await page.getByRole('table',{name:'Medicine results'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Show result',exact:true}).isEnabled(),false);
    await page.getByText('Find rubric in repertory',{exact:true}).click();
    const rubricSource = page.getByLabel('Repertory',{exact:true});
    const chapter = page.getByLabel('Chapter',{exact:true});
    const rubricSearch = page.getByLabel('Search rubrics',{exact:true});
    assert.equal(await chapter.isEnabled(),false);
    await rubricSource.selectOption('Knerr');
    await chapter.selectOption('Mind and Disposition');
    await rubricSearch.fill('Mind and Disposition → Anger');
    await page.getByRole('button',{name:'Add Mind and Disposition → Anger → With red face',exact:true}).click();
    const showResult = page.getByRole('button',{name:'Show result',exact:true});
    await showResult.click();
    const result = page.getByRole('table',{name:'Medicine results'});
    const bryonia = result.getByRole('row').filter({hasText:'Bryonia alba'});
    assert.deepEqual(await bryonia.getByRole('cell').allTextContents(),['1','4']);
    await rubricSource.selectOption('Bönninghausen');
    await chapter.selectOption('Cough');
    await rubricSearch.fill('Cough → Expectoration → Bloody');
    await page.getByRole('button',{name:'Add Cough → Expectoration → Bloody → Blood brownish',exact:true}).click();
    await bryonia.getByRole('cell',{name:'8',exact:true}).waitFor();
    assert.deepEqual(await bryonia.getByRole('cell').allTextContents(),['2','8']);
    assert.equal(await page.getByRole('table',{name:'Medicine results'}).count(),1);
    assert.equal(await editor.getByText(/Historical medicine grade|Open source page|PDF page \d|Private Kent index/).count(),0);
    await page.getByRole('button',{name:'Remove Mind and Disposition → Anger → With red face',exact:true}).click();
    assert.deepEqual(await bryonia.getByRole('cell').allTextContents(),['1','4']);
    await page.locator('#closeEditor').click();
    await nav('Overview');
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
          window.phcFinishSyntheticUpload = () => this.onmessage({data:{text:'सिर में दर्द और खाँसी और कर्णनाद है'}});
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
    await page.getByText('Confirm patient consent before transcribing uploaded audio.',{exact:true}).waitFor();
    const combinedConsent = page.getByRole('checkbox',{name:'Case notes + recording or audio upload + on-device transcription + private visit storage',exact:true});
    assert.equal(await page.locator('.phc-consultation-consent label input').count(),1);
    await combinedConsent.check();
    await transcribeUpload.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await page.evaluate(() => typeof window.phcFinishSyntheticUpload === 'function')) break;
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.equal(await page.evaluate(() => typeof window.phcFinishSyntheticUpload),'function');
    await page.getByRole('button',{name:'Save reviewed consultation',exact:true}).click();
    await page.getByText('Wait for transcription to finish before saving this visit.',{exact:true}).waitFor();
    assert.equal(document,undefined);
    await page.evaluate(() => window.phcFinishSyntheticUpload());
    await page.getByText('Transcript ready. Review it before saving.',{exact:true}).waitFor();
    await previewButton.click();
    await page.evaluate(() => {
      window.Translator = {
        async availability({sourceLanguage,targetLanguage}) {
          if (sourceLanguage !== 'hi' || targetLanguage !== 'en') throw Error('Expected Hindi to English');
          return 'available';
        },
        async create() {
          return {async translate(text) {
            if (text !== 'सिर में दर्द और खाँसी और कर्णनाद है') throw Error('Unexpected transcript');
            return 'Headache, cough and ringing in the ears';
          }, destroy() {}};
        }
      };
    });
    await page.getByRole('button',{name:'English transcription',exact:true}).click();
    const english = page.getByRole('dialog',{name:'English transcription',exact:true});
    await english.getByText(/English draft ready/).waitFor();
    assert.equal(await english.getByRole('textbox',{name:'English transcript'}).inputValue(),'Headache, cough and ringing in the ears');
    assert.equal(await page.getByRole('heading',{name:'Matching rubrics',exact:true}).count(),0);
    await english.getByRole('button',{name:'Close English transcription'}).click();
    await english.waitFor({state:'hidden'});
    await selectSymptoms.click();
    assert.equal(await checklist.getByRole('checkbox').count(),3);
    await checklist.getByRole('checkbox',{name:/कर्णनाद.*noises ringing/}).waitFor();
    await page.locator('#closeEditor').click();
    await page.evaluate(() => window.dispatchEvent(new Event('phc:restore-worker')));

    assert.equal(await page.locator('#nav').getByRole('button', {name: 'Repertory', exact: true, includeHidden: true}).count(), 0);
    await nav('Repertorisation');
    await rubricSource.selectOption('Kent');
    await chapter.selectOption('Head');
    const pressingRubric = 'Head → Pain → Pressing → Coughing, while';
    await rubricSearch.fill(pressingRubric);
    await page.getByRole('button',{name:'Add ' + pressingRubric,exact:true}).click();
    await showResult.click();
    assert.deepEqual(await result.getByRole('row').filter({hasText:'Bryonia alba'}).getByRole('cell').allTextContents(),['1','3']);
    await page.getByRole('button', {name: 'Save study list'}).click();
    await page.getByText('Study list saved.').waitFor();
    const hindiOcr = page.locator('.phc-hindi-ocr');
    await hindiOcr.getByText('Hindi repertory OCR',{exact:true}).click();
    const ocrFile = process.env.PHC_TEST_HINDI_OCR_FILE || {
      name:'synthetic-hindi-repertory.txt', mimeType:'text/plain',
      buffer:Buffer.from(Array.from({length:440}, (_,i) => '【 PDF पृष्ठ ' + (i + 737) + ' 】\n' +
        (i === 0 ? 'चेतनाहीनता -- परीक्षण संदर्भ\nनिद्राचार--( Somnambulism )--परीक्षण' : 'परीक्षण पृष्ठ ' + (i + 737))).join('\n\f\n'))
    };
    await hindiOcr.getByLabel('Choose complete Hindi OCR TXT',{exact:true}).setInputFiles(ocrFile);
    const allPages = hindiOcr.getByText('440 pages indexed on this device · PDF pages 737–1176',{exact:true});
    await allPages.waitFor();
    await hindiOcr.getByLabel('Search Hindi OCR',{exact:true}).fill('चेतनाहीनता');
    await hindiOcr.getByRole('button',{name:'Search Hindi OCR',exact:true}).click();
    await hindiOcr.getByRole('button',{name:'Read PDF page 737',exact:true}).first().click();
    await hindiOcr.getByLabel('Hindi OCR page text',{exact:true}).getByText(/चेतनाहीनता/).waitFor();
    await page.reload();
    await page.locator('#appView').waitFor();
    await nav('Repertorisation');
    await hindiOcr.getByText('Hindi repertory OCR',{exact:true}).click();
    await allPages.waitFor();
    await nav('Patient records');
    await page.getByRole('button',{name:'Open profile',exact:true}).click();
    await page.getByRole('button',{name:'Consultation document'}).click();
    const historyField = page.getByLabel('Patient-reported history');
    const formatted = await historyField.inputValue();
    assert.match(formatted, /^Chief complaint:\n\nDuration:\n\nPatient history:/);
    assert.match(formatted, /Aggravating and relieving factors:/);
    assert.equal(formatted.match(/Current medicines and allergies:/g).length, 1);
    await historyField.fill('मुझे चेतनाहीनता है।');
    await previewButton.click();
    await selectSymptoms.click();
    await checklist.getByRole('checkbox',{name:/चेतनाहीनता/}).check();
    await findMatches.click();
    await page.getByText('Hindi OCR matches',{exact:true}).click();
    await page.getByText(/PDF 737 · चेतनाहीनता/).waitFor();
    assert.equal(await result.count(),0);
    await historyField.fill(formatted.replace('Chief complaint:', 'Chief complaint: Synthetic note'));
    for (const label of ['Insert case-sheet headings', 'Insert classical case-taking headings', 'Format labelled transcript',
      'PHC case-review prompt', 'Clinician follow-up plan', 'Review status']) {
      assert.equal(await page.locator('#editor').getByText(label,{exact:true}).count(),0);
    }
    assert.deepEqual(await page.locator('.phc-consultation-shortcuts > details > summary').allTextContents(),
      ['Case record and PDF', 'Previous consultation for comparison']);
    assert.equal(await page.getByText('Previous consultation for comparison',{exact:true}).locator('..').getAttribute('open'),null);

    assert.equal(await rubricSearch.isVisible(),false);
    await inputs.getByRole('button',{name:'Record audio',exact:true}).click();
    const streamsBeforeConsent = await page.evaluate(() => phcTestMicrophoneStreams.length);
    await page.getByRole('button', {name: 'Start recording'}).click();
    await page.getByText('Confirm patient consent before recording.').waitFor();
    assert.equal(await page.evaluate(() => phcTestMicrophoneStreams.length), streamsBeforeConsent);
    await combinedConsent.check();
    await page.getByLabel('On-device transcription language').selectOption('hi-IN');
    await page.getByRole('button', {name: 'Start recording'}).click();
    await page.getByText('Recording on this device.', {exact: false}).waitFor();
    await previewButton.click();
    await page.getByLabel('Editable transcript preview').waitFor();
    assert.ok(await page.evaluate(() => window.phcTestSpeechHints.includes('कर्णनाद')));
    await selectSymptoms.click();
    await page.getByText('Finish transcribing or enter notes before selecting symptoms.',{exact:true}).waitFor();
    assert.equal(await checklist.isVisible(),false);
    await inputs.getByRole('button',{name:'Notes',exact:true}).click();
    await page.getByText(/History draft updated from the transcript/).waitFor();
    assert.match(await historyField.inputValue(), /Onset and duration: two days/);
    assert.match(await historyField.inputValue(), /Synthetic note/);
    await page.evaluate(() => window.phcTestAddTranscript('My sleep is poor.'));
    assert.match(await historyField.inputValue(), /Sleep, appetite and thirst: My sleep is poor/);
    await historyField.fill((await historyField.inputValue()).replace('My sleep is poor','My sleep is interrupted'));
    await page.evaluate(() => window.phcTestAddTranscript('My appetite is low.'));
    assert.match(await historyField.inputValue(), /My sleep is interrupted/);
    assert.match(await historyField.inputValue(), /My appetite is low/);
    assert.doesNotMatch(await historyField.inputValue(), /My sleep is poor/);
    await page.evaluate(() => window.phcTestAddTranscript('मुझे निद्राचार होता है।'));
    await page.evaluate(() => window.phcTestAddTranscript('लेटने पर खाँसी बढ़ती है। रात में सूखी खाँसी आती है।'));
    await inputs.getByRole('button',{name:'Record audio',exact:true}).click();
    await page.waitForTimeout(1300);
    await page.getByRole('button',{name:'Stop recording',exact:true}).click();
    await page.locator('audio[src^="blob:"]').waitFor();
    const transcript = page.getByLabel('Editable transcript preview');
    assert.match(await transcript.inputValue(), /sar dard hai aur khansi bhi hai/);
    await page.getByRole('button',{name:'Find rubrics from this case',exact:true}).click();
    await page.getByRole('heading',{name:'Matching rubrics',exact:true}).waitFor();
    await page.getByRole('heading',{name:/लेटने पर खाँसी/}).waitFor();
    await selectSymptoms.click();
    for (const label of [/sar dard hai/, /khansi bhi hai/, /ghutne mein dard hai/, /निद्राचार/, /लेटने पर खाँसी/, /रात में सूखी खाँसी/]) {
      await checklist.getByRole('checkbox',{name:label}).check();
    }
    await findMatches.click();
    await page.getByRole('heading',{name:/ghutne mein dard hai/}).waitFor();
    const generated = page.getByRole('heading',{name:'Matching rubrics',exact:true}).locator('..');
    await generated.getByRole('button',{name:/^Add Head →/}).first().waitFor();
    await generated.getByText('Chapter · Head',{exact:true}).first().waitFor();
    await generated.getByText(/Hindi OCR terminology matched an indexed rubric/).waitFor();
    await generated.getByText('Chapter · Sleep',{exact:true}).waitFor();
    const lyingCough = generated.getByRole('heading',{name:/लेटने पर खाँसी/}).locator('..');
    await lyingCough.getByRole('button',{name:'Add Cough → Lying',exact:true}).waitFor();
    assert.equal(await lyingCough.getByRole('button',{name:'Add Cough → Dry',exact:true}).count(),0);
    await lyingCough.getByRole('button',{name:'Add Cough → Lying',exact:true}).click();
    const traced = page.getByRole('button',{name:'Remove Cough → Lying',exact:true}).locator('../..');
    await traced.getByText('Why this rubric was suggested',{exact:true}).click();
    await traced.getByText('लेटने पर खाँसी बढ़ती है',{exact:true}).waitFor();
    await traced.getByRole('button',{name:'Open source wording',exact:true}).click();
    assert.match(await transcript.evaluate(input => input.value.slice(input.selectionStart,input.selectionEnd)),/लेटने पर खाँसी/);
    const nightCough = generated.getByRole('heading',{name:/रात में सूखी खाँसी/}).locator('..');
    await nightCough.getByText('Review these broader matches against the symptom.',{exact:true}).waitFor();
    await nightCough.getByRole('button',{name:'Add Cough → Dry',exact:true}).waitFor();
    await generated.getByRole('button',{name:'Add Sleep → Somnambulism',exact:true}).click();
    await page.getByText('Find rubric in repertory',{exact:true}).click();
    await rubricSource.selectOption('Kent');
    await chapter.selectOption('Head');
    await rubricSearch.fill(pressingRubric);
    const direct = page.getByRole('button',{name:'Add ' + pressingRubric,exact:true}).last();
    await direct.click();
    await showResult.click();
    await page.getByText('Compare rubric grades',{exact:true}).click();
    const comparison = page.getByRole('table',{name:'Repertory grade comparison',exact:true});
    await comparison.getByRole('row',{name:/Head → Pain → Pressing → Coughing/}).waitFor();
    await page.getByLabel('Weight for ' + pressingRubric,{exact:true}).selectOption('2');
    await comparison.getByText(/Weight ×2/).waitFor();
    await page.getByLabel('Weight for ' + pressingRubric,{exact:true}).selectOption('1');
    await page.getByText('Compare rubric grades',{exact:true}).click();
    await result.getByRole('row',{name:/Synthetic OCR-linked medicine 1 2/}).waitFor();
    await page.getByRole('button',{name:'Remove Sleep → Somnambulism',exact:true}).click();
    const medicinePicker = page.getByLabel('Select medicine',{exact:true});
    assert.deepEqual((await medicinePicker.locator('option').allTextContents()).slice(0,3),
      ['Select medicine','Bryonia alba','Arnica montana']);
    assert.equal(await medicinePicker.inputValue(), '');
    await medicinePicker.selectOption({label:'Arnica montana'});
    await page.getByRole('button',{name:'Add selected medicine',exact:true}).click();
    assert.equal(await page.getByLabel('Medicine name',{exact:true}).inputValue(),'Arnica montana');
    assert.equal(await page.getByLabel('Potency',{exact:true}).inputValue(),'');
    await page.getByRole('button',{name:'Remove medicine',exact:true}).click();
    await result.getByRole('cell',{name:'3',exact:true}).waitFor();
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
    await page.getByRole('button', {name: 'Delete recording'}).click();
    assert.equal(saarasRequests,0);
    const saarasStart = page.getByRole('button', {name: 'Start Saaras test recording', exact:true});
    const cancelSaaras = page.getByRole('button', {name: 'Cancel Saaras transcription', exact:true});
    await page.getByText('Saaras v4 test',{exact:true}).click();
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
    // Use a fixed decoded clip to exercise the two-part retry independently of microphone timing.
    await page.evaluate(() => {
      const decode = AudioContext.prototype.decodeAudioData;
      AudioContext.prototype.decodeAudioData = async function () {
        AudioContext.prototype.decodeAudioData = decode;
        return this.createBuffer(1, 27 * 16000, 16000);
      };
    });
    await page.waitForTimeout(1400);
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
    await transcript.fill('Chief complaint sar dard hai aur khansi bhi hai aur ghutne mein dard hai. Duration two days');
    assert.ok(await combinedConsent.isChecked());
    assert.equal(await page.getByLabel('Patient consents to storing this audio in the private visit record').count(),0);
    assert.equal(await medicinePicker.locator('option').last().textContent(),'Other medicine');
    await medicinePicker.selectOption({label:'Other medicine'});
    const otherList = page.getByLabel('Other medicine list',{exact:true});
    await page.getByLabel('Search other medicines',{exact:true}).fill('catalog medicine');
    await otherList.selectOption({label:'Synthetic catalog medicine'});
    assert.deepEqual(await otherList.locator('option').allTextContents(), ['Select another medicine','Synthetic catalog medicine']);
    await page.getByRole('button',{name:'Add selected medicine',exact:true}).click();
    assert.equal(await page.getByLabel('Medicine name',{exact:true}).inputValue(),'Synthetic catalog medicine');
    await page.getByLabel('Potency',{exact:true}).fill('Test potency');
    await page.getByLabel('Duration (days)',{exact:true}).fill('3');
    await page.getByLabel('Directions (optional)').fill('Synthetic directions');
    await page.getByLabel('Quantity',{exact:true}).selectOption({label:'1 dram'});
    await page.getByRole('group',{name:'Medicine',exact:true}).getByRole('checkbox',{name:'Morning',exact:true}).check();
    await page.getByRole('button',{name:'Enter medicine name manually',exact:true}).click();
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
    const automaticPdf = page.waitForEvent('download');
    await page.getByRole('button',{name:'Save reviewed consultation',exact:true}).click();
    const downloadedPdf = await automaticPdf;
    assert.equal(downloadedPdf.suggestedFilename(),'PHC-prescription-PHC-000001-2026-11-25.pdf');
    const pdfContents = fs.readFileSync(await downloadedPdf.path());
    assert.equal(pdfContents.subarray(0,8).toString(),'%PDF-1.4');
    assert.match(pdfContents.subarray(-100).toString(),/startxref\n[0-9]+\n%%EOF/u);
    if (process.env.PHC_TEST_PDF_FILE) fs.writeFileSync(process.env.PHC_TEST_PDF_FILE,pdfContents);
    await page.locator('#editor').waitFor({state:'hidden'});
    assert.ok(document.reviewed_at);
    assert.match(document.history, /Onset and duration: two days/);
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
    assert.equal(await combinedConsent.isChecked(),false);
    await previewButton.click();
    assert.equal(await transcript.inputValue(),document.session_details.transcript);
    await showResult.click();
    await result.getByRole('cell',{name:'3',exact:true}).waitFor();
    assert.ok(document.session_details.rubrics.some(rubric => rubric.label === pressingRubric && rubric.source === 'Kent'));
    assert.equal(document.session_details.rubrics.find(rubric => rubric.label === 'Cough → Lying').evidence.excerpt,
      'लेटने पर खाँसी बढ़ती है');
    assert.deepEqual(document.session_details.sources,['Kent','Boericke']);
    await page.getByText('Case record and PDF',{exact:true}).click();
    for (const [name, filename] of [
      ['Download full case PDF','PHC-case-report-PHC-000001-2026-11-25.pdf'],
      ['Download repertory comparison PDF','PHC-repertory-comparison-PHC-000001-2026-11-25.pdf']
    ]) {
      const started = page.waitForEvent('download');
      await page.getByRole('button',{name,exact:true}).click();
      const download = await started;
      assert.equal(download.suggestedFilename(),filename);
      assert.equal(fs.readFileSync(await download.path()).subarray(0,8).toString(),'%PDF-1.4');
    }

    const audioResponse = page.waitForResponse(response => response.url().endsWith('/synthetic-recording') && response.ok());
    await page.getByRole('button',{name:'Play saved recording 1',exact:true}).click();
    await audioResponse;
    const speakerBox = page.getByText('Speaker transcription',{exact:true}).locator('..');
    await speakerBox.locator('summary').click();
    await speakerBox.getByRole('button',{name:'Generate speaker transcript'}).click();
    assert.equal(speakerRequests,0);
    await speakerBox.getByRole('checkbox').check();
    await speakerBox.getByLabel('Spoken language').selectOption('mr-IN');
    await speakerBox.getByRole('button',{name:'Generate speaker transcript'}).click();
    await speakerBox.getByText('Speaker 1 · मला खोकला आहे',{exact:true}).waitFor();
    await speakerBox.getByLabel('Speaker 1',{exact:true}).selectOption('Patient');
    await speakerBox.getByLabel('Speaker 2',{exact:true}).selectOption('Clinician');
    await speakerBox.getByRole('button',{name:'Append speaker transcript to visit'}).click();
    await speakerBox.getByText('Transcript added. Review the visit before saving.',{exact:true}).waitFor();
    assert.equal(speakerRequests,2);
    assert.match(await transcript.inputValue(),/Patient: मला खोकला आहे\nClinician: कधीपासून\?/u);
    await transcript.fill(document.session_details.transcript);
    await page.getByText('Previous consultation for comparison',{exact:true}).click();
    await page.getByText('Previous transcript',{exact:true}).click();
    const prior = page.getByText('Previous consultation for comparison',{exact:true}).locator('..');
    await prior.getByText(/ghutne mein dard/).first().waitFor();
    const oldPrescription = page.getByText('Old prescription',{exact:true});
    await oldPrescription.click();
    await oldPrescription.locator('..').getByText(/Synthetic catalog medicine · Test potency · 1 dram · 3 days/).waitFor();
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
    await page.setViewportSize({width:390,height:844});
    const mobilePdf = page.waitForEvent('download');
    await page.getByRole('button',{name:'Download saved prescription PDF',exact:true}).click();
    assert.equal((await mobilePdf).suggestedFilename(),downloadedPdf.suggestedFilename());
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
    await page.locator('#editorMessage').getByText(/Confirm the patient’s consent/).waitFor();
    assert.equal(await page.locator('#phc-case-print').count(),0);
    assert.equal(document.version,reviewedVersion);
    await combinedConsent.check();
    await printRx.click();
    await page.locator('#editor').waitFor({state:'hidden'});
    assert.equal(document.version,reviewedVersion+1);
    assert.ok(document.reviewed_at);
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
    const previousConsultation = document;
    await page.getByText('Search this patient’s case history',{exact:true}).click();
    await page.getByLabel('Search notes and transcripts',{exact:true}).fill('ghutne mein dard');
    await page.getByRole('button',{name:'Search case history',exact:true}).click();
    await page.getByRole('button',{name:'Open matching visit',exact:true}).click();
    await page.getByRole('heading',{name:'Follow-up case',exact:true}).waitFor();
    await page.locator('#closeEditor').click();
    await page.getByRole('button',{name:'Start new follow-up',exact:true}).click();
    await page.getByRole('heading',{name:'New follow-up visit',exact:true}).waitFor();
    await page.getByLabel('Visit / follow-up date',{exact:true}).fill('2026-12-18');
    await page.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.getByRole('heading',{name:'Follow-up case',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:/Play saved recording/}).count(),0);
    assert.equal(await page.getByLabel('Medicine name',{exact:true}).count(),0);
    assert.equal(await page.getByLabel('Follow-up date',{exact:true}).inputValue(),'');
    await previewButton.click();
    assert.equal(await transcript.inputValue(),'');
    await page.getByText('Previous consultation for comparison',{exact:true}).click();
    await page.getByText('Previous transcript',{exact:true}).click();
    await prior.getByText(/ghutne mein dard/).first().waitFor();
    await page.evaluate(() => { window.phcNextTranscript = 'Follow-up only. मुझे अब खाँसी है।'; });
    await combinedConsent.check();
    await page.getByRole('button',{name:'Start recording',exact:true}).click();
    for (let attempt = 0; attempt < 100 && !(await transcript.inputValue()).includes('Follow-up only'); attempt++) {
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.match(await transcript.inputValue(),/Follow-up only/u);
    await page.waitForTimeout(1300);
    await page.getByRole('button',{name:'Stop recording',exact:true}).click();
    await page.locator('audio[src^="blob:"]').waitFor();
    await page.getByRole('button',{name:'Save reviewed consultation',exact:true}).click();
    await page.locator('#editor').waitFor({state:'hidden'});
    assert.equal(document,previousConsultation);
    assert.equal(followUpDocument.visit_id,followUpVisitId);
    assert.deepEqual(followUpDocument.prescription,[]);
    assert.deepEqual(followUpDocument.recordings,[followUpRecordingId]);
    assert.equal(followUpDocument.session_details.transcript,'Follow-up only. मुझे अब खाँसी है।');
    await page.setViewportSize({width:1440,height:1000});
    await page.evaluate(()=>navigator.serviceWorker.ready);
    assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
    accountIndexEnabled = true;
    const fresh = await browser.newContext({viewport:{width:390,height:844}});
    try {
      const mobile = await fresh.newPage();
      await mobile.goto('http://127.0.0.1:' + srv.address().port + '/admin');
      await mobile.locator('#dashboardMenu > summary').click();
      await mobile.locator('#nav').getByRole('button',{name:'Repertorisation',exact:true}).click();
      await mobile.getByLabel('Repertory',{exact:true}).selectOption('Kent');
      const mobileChapter = mobile.getByLabel('Chapter',{exact:true});
      await mobileChapter.selectOption(kentFile ? 'Chest' : 'Mind');
      assert.equal(partRequests, Math.ceil(accountBlob.length / partSize));
      const path = kentFile
        ? 'Chest → PAIN → stitching → Clavicle → under → extending deeply → to scapula → sternum'
        : 'Mind → FEAR → Darkness → Entering → Alone → After waking';
      await mobile.getByLabel('Search rubrics',{exact:true}).fill(path);
      await mobile.getByRole('button',{name:'Add ' + path,exact:true}).click();
      await mobile.getByRole('button',{name:'Show result',exact:true}).click();
      if (!kentFile) {
        await mobile.getByRole('row',{name:/Synthetic indexed medicine 1 3/}).waitFor();
        await mobileChapter.selectOption('Ear');
        await mobile.getByLabel('Search rubrics',{exact:true}).fill('कर्णनाद');
        await mobile.getByRole('button',{name:'Add Ear → NOISES in → ringing',exact:true}).click();
        await mobile.getByRole('row',{name:/Synthetic ear entry 1 2/}).waitFor();
      }
      assert.equal(await mobile.getByText(/Private Kent index/).count(),0);
      await mobile.locator('.phc-review-rubric').getByText(/Kent · PDF page \d/).first().waitFor();
      assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth),390);
      await mobile.reload();
      await mobile.locator('#dashboardMenu > summary').click();
      await mobile.locator('#nav').getByRole('button',{name:'Repertorisation',exact:true}).click();
      await mobile.getByLabel('Repertory',{exact:true}).selectOption('Kent');
      await mobileChapter.selectOption(kentFile ? 'Chest' : 'Mind');
      assert.equal(partRequests, Math.ceil(accountBlob.length / partSize));
    } finally {
      await fresh.close();
    }
    const scope = await browser.newPage({viewport:{width:1280,height:900},extraHTTPHeaders:{'x-synthetic-opd':'viewer'}});
    try {
      await scope.goto('http://127.0.0.1:' + srv.address().port + '/admin');
      await scope.getByRole('heading',{name:'Assigned visits',exact:true}).waitFor();
      assert.equal(await scope.locator('#nav').getByRole('button',{name:'Patients',exact:true}).count(),0);
      assert.equal(await scope.getByRole('button',{name:'Grant OPD access',exact:true}).count(),0);
      await scope.getByRole('button',{name:'Open assigned visit',exact:true}).click();
      await scope.getByRole('heading',{name:'Follow-up case',exact:true}).waitFor();
      assert.equal(await scope.getByRole('button',{name:'Save reviewed consultation',exact:true}).count(),0);
    } finally {
      await scope.close();
    }
    const logout=page.locator('#logout');
    if (!(await logout.isVisible())) await page.locator('#dashboardMenu > summary').click();
    await logout.click();
    await page.locator('#loginView').waitFor();
    assert.equal(await page.locator('#smartLibraryNav').isVisible(),false);
    assert.equal((await page.request.get(new URL('/.netlify/functions/smart-clinic?section=library', page.url()).href)).status(), 401);
    assert.deepEqual(errors,[]);
    process.stdout.write('Chromium desktop + 390px smoke passed: input modes, speaker review, chapter-first rubrics, private index, fresh follow-up, reviewed save, PDF download, print, OPD viewer and logout.\n');
  } finally {await browser.close();srv.close();}
})().catch(error=>{console.error(error);srv.close();process.exitCode=1;});
