'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {randomBytes} = require('node:crypto');
const {upload,chunkSize} = require('../public/assets/recording-upload');
const batch = require('../netlify/lib/saaras-batch.cjs');
const {encrypt,decrypt} = require('../scripts/phc-backup.cjs');

test('a failed recording upload resumes at the committed storage offset', async t => {
  const file = new Blob([Buffer.alloc(chunkSize + 17)],{type:'audio/webm'});
  const endpoint = 'https://storage.example.test/storage/v1/upload/resumable/sign';
  const state = {resumable:{endpoint,token:'synthetic-token',publishableKey:'synthetic-publishable',
    bucket:'phc-consultation-audio',objectName:'visit/recording'}};
  const methods = [];
  const progress = [];
  let offset = 0;
  let fail = true;
  t.mock.method(globalThis,'fetch',async (url,request) => {
    methods.push(request.method);
    assert.equal(request.headers['x-signature'],'synthetic-token');
    assert.equal(request.headers.apikey,'synthetic-publishable');
    if (request.method === 'POST') {
      assert.equal(String(url),endpoint);
      assert.equal(request.headers['Upload-Length'],String(file.size));
      return new Response(null,{status:201,headers:{Location:endpoint + '/synthetic-upload'}});
    }
    assert.equal(String(url),endpoint + '/synthetic-upload');
    if (request.method === 'HEAD') return new Response(null,{headers:{'Upload-Offset':offset}});
    assert.equal(request.headers['Upload-Offset'],String(offset));
    if (offset && fail) {
      fail = false;
      throw Error('Simulated disconnection');
    }
    offset += request.body.size;
    return new Response(null,{status:204,headers:{'Upload-Offset':offset}});
  });
  await assert.rejects(upload(file,state,received => progress.push(received)),/Simulated disconnection/);
  await upload(file,state,received => progress.push(received));
  assert.deepEqual(methods,['POST','PATCH','PATCH','HEAD','PATCH']);
  assert.deepEqual(progress,[0,chunkSize,chunkSize,file.size]);
});

test('speaker transcription authenticates its ticket and maps timestamped output', async t => {
  const prior = {storage:process.env.PHC_SUPABASE_SERVER_KEY,saaras:process.env.PHC_SARVAM_API_KEY};
  process.env.PHC_SUPABASE_SERVER_KEY = 'synthetic-storage-key';
  process.env.PHC_SARVAM_API_KEY = 'synthetic-provider-key';
  t.after(() => {
    if (prior.storage === undefined) delete process.env.PHC_SUPABASE_SERVER_KEY;
    else process.env.PHC_SUPABASE_SERVER_KEY = prior.storage;
    if (prior.saaras === undefined) delete process.env.PHC_SARVAM_API_KEY;
    else process.env.PHC_SARVAM_API_KEY = prior.saaras;
  });
  const audioUrl = 'https://phc.example.test/recording';
  const uploadUrl = 'https://synthetic.blob.core.windows.net/one?sig=test';
  const resultUrl = 'https://storage.googleapis.com/result.json?signature=test';
  const bytes = new Uint8Array([1,2,3,4]);
  let started = false;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const address = String(url);
    if (address === audioUrl) return new Response(bytes,{headers:{'Content-Type':'audio/webm','Content-Length':bytes.length}});
    if (address === uploadUrl) {
      assert.equal(options.method,'PUT');
      assert.equal(options.headers['x-ms-blob-type'],'BlockBlob');
      assert.equal(options.headers['api-subscription-key'],undefined);
      assert.deepEqual(new Uint8Array(await new Response(options.body).arrayBuffer()),bytes);
      return new Response(null,{status:201});
    }
    if (address === resultUrl) return Response.json({diarized_transcript:{entries:[
      {speaker_id:'synthetic-B',transcript:'नमस्कार',start_time_seconds:0,end_time_seconds:1},
      {speaker_id:'synthetic-A',transcript:'मला खोकला आहे',start_time_seconds:2.5,end_time_seconds:4},
      {speaker_id:'synthetic-B',transcript:'कधीपासून?',start_time_seconds:4.5,end_time_seconds:5}
    ]}});
    assert.equal(options.headers['api-subscription-key'],'synthetic-provider-key');
    const endpoint = new URL(url).pathname.slice('/speech-to-text/job/v1'.length);
    if (!endpoint) {
      assert.deepEqual(JSON.parse(options.body),{job_parameters:{
        model:'saaras:v4',language_code:'mr-IN',mode:'transcribe',with_diarization:true
      }});
      return Response.json({job_id:'job-synthetic'});
    }
    if (endpoint === '/upload-files') return Response.json({upload_urls:{'consultation.webm':{file_url:uploadUrl}}});
    if (endpoint === '/download-files') return Response.json({download_urls:{'result.json':{file_url:resultUrl}}});
    if (endpoint.endsWith('/start')) {
      started = true;
      return Response.json({job_state:'Running'});
    }
    assert.ok(endpoint.endsWith('/status'));
    return Response.json(started
      ? {job_state:'Completed',job_details:[{outputs:[{file_name:'result.json'}]}]}
      : {job_state:'Accepted'});
  });
  const token = await batch.prepare(audioUrl,'mr-IN','transcribe',{actor:'doctor',visit:'visit',recording:'recording'});
  assert.equal(batch.readTicket(token,'another-doctor'),null);
  assert.equal(batch.readTicket('A' + token,'doctor'),null);
  const ticket = batch.readTicket(token,'doctor');
  assert.equal(ticket.recording,'recording');
  assert.deepEqual(await batch.check(ticket,true),{state:'pending'});
  assert.deepEqual(await batch.check(ticket,false),{state:'ready',segments:[
    {speaker:1,text:'नमस्कार',start:0,end:1},{speaker:2,text:'मला खोकला आहे',start:2.5,end:4},
    {speaker:1,text:'कधीपासून?',start:4.5,end:5}
  ]});
});

test('backup archive recovers original bytes and rejects a wrong key or corrupt backup', async () => {
  const scratch = await fs.mkdtemp(path.join(tmpdir(),'phc-backup-test-'));
  try {
    const original = path.join(scratch,'synthetic-original');
    const archive = path.join(scratch,'encrypted');
    const restored = path.join(scratch,'restored');
    const bytes = Buffer.from('Synthetic database dump and audio bytes');
    const key = randomBytes(32);
    await fs.writeFile(original,bytes);
    await encrypt(original,archive,key);
    assert.equal((await fs.stat(archive)).mode & 0o777,0o600);
    await decrypt(archive,restored,key);
    assert.deepEqual(await fs.readFile(restored),bytes);
    await assert.rejects(decrypt(archive,path.join(scratch,'wrong-key'),randomBytes(32)));
    const tampered = await fs.readFile(archive);
    tampered[tampered.length - 23] ^= 1;
    await fs.writeFile(archive,tampered);
    await assert.rejects(decrypt(archive,path.join(scratch,'tampered'),key));
  } finally {
    await fs.rm(scratch,{recursive:true,force:true});
  }
});

test('transcription accuracy is reported per language from matched synthetic references', () => {
  const {score} = require('../scripts/score-saaras-transcript.cjs');
  const [hindi,english,marathi] = score([
    {language:'hi-IN',reference:'मुझे खाँसी है।',actual:'मुझे खाँसी है'},
    {language:'en-IN',reference:'Dry cough at night',actual:'Dry cold at night'},
    {language:'mr-IN',reference:'मला खोकला आहे',actual:''}
  ]);
  assert.equal(hindi.wordErrorRate,0);
  assert.equal(hindi.graphemeErrorRate,0);
  assert.equal(english.wordErrorRate,0.25);
  assert.equal(marathi.graphemeErrorRate,1);
  assert.throws(() => score([{language:'hi-IN',reference:'',actual:'खाँसी'}]),/one spoken word/);
});
