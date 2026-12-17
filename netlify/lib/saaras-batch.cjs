'use strict';

const {createHmac,timingSafeEqual} = require('node:crypto');
const root = 'https://api.sarvam.ai/speech-to-text/job/v1';
const languageCodes = new Set('unknown hi-IN en-IN as-IN bn-IN brx-IN doi-IN gu-IN kn-IN kok-IN ks-IN mai-IN ml-IN mni-IN mr-IN ne-IN od-IN pa-IN sa-IN sat-IN sd-IN ta-IN te-IN ur-IN'.split(' '));
const extensions = new Map(Object.entries({
  'audio/webm':'webm','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/mpeg':'mp3','audio/aac':'aac',
  'audio/ogg':'ogg','audio/wav':'wav','audio/x-wav':'wav'
}));
const providerJob = /^[A-Za-z0-9_-]{1,128}$/u;

function key() {
  return process.env.PHC_SARVAM_API_KEY?.trim();
}

function ticketSignature(payload) {
  return createHmac('sha256',process.env.PHC_SUPABASE_SERVER_KEY)
    .update('phc-saaras-batch-v1:' + payload).digest();
}

function issueTicket({actor,visit,recording,job}) {
  const data = Buffer.from(JSON.stringify({actor,visit,recording,job,expires:Date.now() + 7200000})).toString('base64url');
  return data + '.' + ticketSignature(data).toString('base64url');
}

function readTicket(value, actor) {
  if (typeof value !== 'string' || value.length > 2048 || !/^[\w-]+\.[\w-]+$/u.test(value)) return null;
  const [payload,mac] = value.split('.');
  const received = Buffer.from(mac,'base64url');
  const expected = ticketSignature(payload);
  if (received.length !== expected.length || !timingSafeEqual(received,expected)) return null;
  try {
    const ticket = JSON.parse(Buffer.from(payload,'base64url'));
    return ticket.actor === actor && ticket.expires > Date.now() && providerJob.test(ticket.job) ? ticket : null;
  } catch { return null; }
}

async function provider(path, body, signal) {
  const response = await fetch(root + path,{
    method:body === undefined ? 'GET' : 'POST', redirect:'error', signal,
    headers:{'api-subscription-key':key(),...(body === undefined ? {} : {'Content-Type':'application/json'})},
    body:body === undefined ? undefined : JSON.stringify(body)
  });
  if (!response.ok) throw Error('Saaras batch request failed.');
  return response.json();
}

function providerStorage(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.search ||
      !/^(?:[a-z0-9]+\.blob\.core\.windows\.net|(?:[a-z0-9.-]+\.)?storage\.googleapis\.com)$/u.test(url.hostname)) {
    throw Error('Invalid Saaras storage URL.');
  }
  return url;
}

async function prepare(audioUrl, language, mode, owner) {
  const signal = AbortSignal.timeout(23000);
  const source = await fetch(audioUrl,{redirect:'error',signal});
  const mime = source.headers.get('Content-Type')?.split(';')[0];
  const length = Number(source.headers.get('Content-Length'));
  if (!source.ok || !source.body || !extensions.has(mime) || !Number.isSafeInteger(length) ||
      length < 1 || length > 50 * 1024 * 1024) throw Error('Recording is unavailable for Saaras.');
  const filename = 'consultation.' + extensions.get(mime);
  const {job_id:job} = await provider('',{job_parameters:{
    model:'saaras:v4',language_code:language,mode,with_diarization:true
  }},signal);
  if (!providerJob.test(job || '')) throw Error('Invalid Saaras job.');
  const links = await provider('/upload-files',{job_id:job,files:[filename]},signal);
  const destination = providerStorage(links.upload_urls?.[filename]?.file_url);
  const transfer = await fetch(destination,{method:'PUT',redirect:'error',signal,duplex:'half',body:source.body,
    headers:{'Content-Type':mime,'Content-Length':String(length),
      ...(destination.hostname.endsWith('.blob.core.windows.net') ? {'x-ms-blob-type':'BlockBlob'} : {})}});
  if (!transfer.ok) throw Error('Could not transfer recording to Saaras.');
  return issueTicket({...owner,job});
}

function segmentsFrom(result) {
  const speakers = new Map();
  const segments = [];
  let characters = 0;
  for (const item of result?.diarized_transcript?.entries || []) {
    const text = typeof item?.transcript === 'string' ? item.transcript.replace(/\s+/gu,' ').trim() : '';
    const start = item?.start_time_seconds, end = item?.end_time_seconds;
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start ||
        typeof item.speaker_id !== 'string' || item.speaker_id.length > 80) continue;
    if (characters + text.length + 16 > 70000 || segments.length >= 2000) {
      throw Error('Speaker transcript exceeds the case limit.');
    }
    if (!speakers.has(item.speaker_id)) speakers.set(item.speaker_id,speakers.size + 1);
    segments.push({speaker:speakers.get(item.speaker_id),text,start,end});
    characters += text.length + 16;
  }
  if (!segments.length) throw Error('Saaras did not return speaker segments.');
  return segments.sort((a,b) => a.start - b.start);
}

async function check(ticket, start) {
  const signal = AbortSignal.timeout(16000);
  const path = '/' + ticket.job;
  let status = await provider(path + '/status',undefined,signal);
  if (start && status.job_state === 'Accepted') status = await provider(path + '/start',{},signal);
  if (status.job_state === 'Failed') return {state:'failed'};
  if (status.job_state !== 'Completed') {
    if (!['Accepted','Pending','Running'].includes(status.job_state)) throw Error('Invalid Saaras job status.');
    return {state:'pending'};
  }
  const filename = status.job_details?.[0]?.outputs?.[0]?.file_name;
  if (typeof filename !== 'string' || !/^[A-Za-z0-9_.-]{1,128}\.json$/u.test(filename)) throw Error('Saaras result unavailable.');
  const links = await provider('/download-files',{job_id:ticket.job,files:[filename]},signal);
  const response = await fetch(providerStorage(links.download_urls?.[filename]?.file_url),{redirect:'error',signal});
  if (!response.ok) throw Error('Could not download speaker transcript.');
  return {state:'ready',segments:segmentsFrom(await response.json())};
}

module.exports = {languageCodes,key,prepare,readTicket,check,segmentsFrom,providerStorage};
