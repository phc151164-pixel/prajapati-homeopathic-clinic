'use strict';

const {createCipheriv,createDecipheriv,createHash,randomBytes} = require('node:crypto');
const {spawn} = require('node:child_process');
const {createReadStream,createWriteStream} = require('node:fs');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {Readable} = require('node:stream');
const {pipeline} = require('node:stream/promises');

const magic = Buffer.from('PHC-backup-v1\0');
const recordingName = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw Error('Set ' + name + '.');
  return value;
}

function encryptionKey() {
  const key = Buffer.from(required('PHC_BACKUP_ENCRYPTION_KEY'),'base64');
  if (key.length !== 32) throw Error('PHC_BACKUP_ENCRYPTION_KEY must encode 32 random bytes.');
  return key;
}

function pgEnvironment(value) {
  const url = new URL(value);
  if (!['postgres:','postgresql:'].includes(url.protocol) || !url.username || url.pathname.length < 2) {
    throw Error('Choose a valid PostgreSQL connection URL.');
  }
  return {...process.env, PGHOST:url.hostname, PGPORT:url.port || '5432', PGUSER:decodeURIComponent(url.username),
    PGPASSWORD:decodeURIComponent(url.password), PGDATABASE:decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE:url.searchParams.get('sslmode') || 'require'};
}

function command(program,args,options = {}) {
  return new Promise((resolve,reject) => {
    const child = spawn(program,args,{...options,stdio:['ignore','pipe','ignore']});
    let result = '';
    child.stdout.setEncoding('utf8').on('data',chunk => { result += chunk; });
    child.once('error',() => reject(Error(program + ' is unavailable.')));
    child.once('close',code => code === 0 ? resolve(result) : reject(Error(program + ' did not complete.')));
  });
}

async function databaseSnapshot(directory,environment) {
  const client = spawn('psql',['-X','-A','-t','-q','-v','ON_ERROR_STOP=1'],
    {env:environment,stdio:['pipe','pipe','ignore']});
  const lines = createInterface({input:client.stdout});
  const iterator = lines[Symbol.asyncIterator]();
  const exited = new Promise(resolve => {
    client.once('close',resolve);
    client.once('error',() => resolve(1));
  });
  client.stdin.on('error',() => {});
  client.stdin.write(
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n" +
    "SELECT coalesce(json_agg(name ORDER BY name),'[]'::json)::text FROM (" +
    "SELECT DISTINCT visit_id::text || '/' || audio::text AS name " +
    "FROM public.phc_consultation_documents CROSS JOIN LATERAL unnest(recordings) audio) AS files;\n");
  try {
    const snapshot = (await iterator.next()).value;
    if (!/^[A-Fa-f0-9]+-[A-Fa-f0-9]+-\d+$/u.test(snapshot || '')) throw Error('Could not open the database snapshot.');
    const objects = JSON.parse((await iterator.next()).value);
    if (!Array.isArray(objects) || !objects.every(name => recordingName.test(name))) {
      throw Error('Database returned an invalid recording inventory.');
    }
    await command('pg_dump',['--format=custom','--no-password','--snapshot=' + snapshot,
      '--file=' + path.join(directory,'database.dump')],{env:environment});
    return objects;
  } finally {
    client.stdin.end('ROLLBACK;\n\\q\n');
    client.kill();
    lines.close();
    await exited;
  }
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function encrypt(source,destination,key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(magic);
  await fs.writeFile(destination,Buffer.concat([magic,nonce]),{flag:'wx',mode:0o600});
  await pipeline(createReadStream(source),cipher,createWriteStream(destination,{flags:'a'}));
  await fs.appendFile(destination,cipher.getAuthTag());
}

async function decrypt(source,destination,key) {
  const file = await fs.open(source,'r');
  let size, nonce, tag;
  try {
    size = (await file.stat()).size;
    if (size <= magic.length + 28) throw Error('Incomplete PHC backup.');
    const header = Buffer.alloc(magic.length + 12);
    tag = Buffer.alloc(16);
    await file.read(header,0,header.length,0);
    await file.read(tag,0,16,size - 16);
    if (!header.subarray(0,magic.length).equals(magic)) throw Error('Unknown PHC backup format.');
    nonce = header.subarray(magic.length);
  } finally {
    await file.close();
  }
  const decipher = createDecipheriv('aes-256-gcm',key,nonce);
  decipher.setAAD(magic);
  decipher.setAuthTag(tag);
  await pipeline(createReadStream(source,{start:magic.length + 12,end:size - 17}),decipher,
    createWriteStream(destination,{flags:'wx',mode:0o600}));
}

async function saveBackup(work,key,output) {
  const directory = path.join(work,'payload');
  await fs.mkdir(directory,{mode:0o700});
  const project = new URL(required('PHC_BACKUP_SUPABASE_URL'));
  if (project.protocol !== 'https:' || project.pathname !== '/' || project.username || project.password ||
      !/^[a-z0-9]+\.supabase\.co$/u.test(project.hostname)) throw Error('Choose a Supabase project origin for backup.');
  const token = required('PHC_BACKUP_SUPABASE_KEY');
  const inventory = await databaseSnapshot(directory,pgEnvironment(required('PHC_BACKUP_DATABASE_URL')));
  const files = {'database.dump':await digest(path.join(directory,'database.dump'))};
  for (const name of inventory) {
    const relative = 'audio/' + name;
    const local = path.join(directory,relative);
    await fs.mkdir(path.dirname(local),{recursive:true,mode:0o700});
    const source = new URL('/storage/v1/object/authenticated/phc-consultation-audio/' + name,project);
    const response = await fetch(source,{redirect:'error',signal:AbortSignal.timeout(90000),
      headers:{apikey:token,Authorization:'Bearer ' + token}});
    if (!response.ok || !response.body) throw Error('A referenced recording could not be backed up.');
    await pipeline(Readable.fromWeb(response.body),createWriteStream(local,{flags:'wx',mode:0o600}));
    files[relative] = await digest(local);
  }
  await fs.writeFile(path.join(directory,'manifest.json'),
    JSON.stringify({version:1,createdAt:new Date().toISOString(),project:project.origin,files}),{flag:'wx',mode:0o600});
  const archive = path.join(work,'data.tar.gz');
  await command('tar',['-czf',archive,'-C',directory,'.']);
  const partial = output + '.' + randomBytes(8).toString('hex') + '.partial';
  try {
    await encrypt(archive,partial,key);
    await fs.link(partial,output);
  } finally {
    await fs.rm(partial,{force:true});
  }
  return {recordings:inventory.length};
}

async function restorePayload(work,backup,key) {
  const archive = path.join(work,'data.tar.gz');
  await decrypt(backup,archive,key);
  const directory = path.join(work,'payload');
  await fs.mkdir(directory,{mode:0o700});
  await command('tar',['-xzf',archive,'--no-same-owner','--no-same-permissions','-C',directory]);
  const manifest = JSON.parse(await fs.readFile(path.join(directory,'manifest.json'),'utf8'));
  if (manifest.version !== 1 || !Object.hasOwn(manifest.files || {},'database.dump')) throw Error('Backup manifest is incomplete.');
  for (const [name,sha] of Object.entries(manifest.files)) {
    if (name !== 'database.dump' && !(name.startsWith('audio/') && recordingName.test(name.slice(6)))) {
      throw Error('Backup manifest contains an invalid path.');
    }
    const file = path.join(directory,name);
    if (!(await fs.lstat(file)).isFile() || await digest(file) !== sha) throw Error('Backup checksum verification failed.');
  }
  await command('pg_restore',['--list',path.join(directory,'database.dump')]);
  return {directory,manifest};
}

async function main([mode,value]) {
  if (!['backup','verify','restore-local'].includes(mode) || !value) {
    throw Error('Use phc-backup.cjs backup|verify|restore-local /private/path/clinic.phc-backup.');
  }
  const key = encryptionKey();
  const backup = path.resolve(value);
  const work = await fs.mkdtemp(path.join(tmpdir(),'phc-recovery-'));
  try {
    if (mode === 'backup') {
      const result = await saveBackup(work,key,backup);
      process.stdout.write(JSON.stringify(result) + '\n');
      return;
    }
    const {directory,manifest} = await restorePayload(work,backup,key);
    if (mode === 'restore-local') {
      const target = new URL(required('PHC_RECOVERY_DATABASE_URL'));
      if (!['localhost','127.0.0.1','[::1]'].includes(target.hostname)) throw Error('Choose a disposable local recovery database.');
      const environment = pgEnvironment(target.href);
      environment.PGHOST = target.hostname.replace(/^\[|\]$/gu,'');
      const tables = await command('psql',['-X','-A','-t','-q','-c',
        "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema');"],{env:environment});
      if (tables.trim() !== '0') throw Error('The local recovery database must be empty.');
      const audioOutput = path.resolve(required('PHC_RECOVERY_AUDIO_DIR'));
      await fs.mkdir(audioOutput,{mode:0o700});
      try {
        for (const name of Object.keys(manifest.files).filter(name => name.startsWith('audio/'))) {
          const targetFile = path.join(audioOutput,name.slice(6));
          await fs.mkdir(path.dirname(targetFile),{recursive:true,mode:0o700});
          await fs.copyFile(path.join(directory,name),targetFile);
        }
        await command('pg_restore',['--no-owner','--no-acl','--exit-on-error','--single-transaction','--dbname='+environment.PGDATABASE,
          path.join(directory,'database.dump')],{env:environment});
      } catch (error) {
        await fs.rm(audioOutput,{recursive:true,force:true});
        throw error;
      }
    }
    process.stdout.write(JSON.stringify({verified:true,recordings:Object.keys(manifest.files).length-1}) + '\n');
  } finally {
    await fs.rm(work,{recursive:true,force:true});
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  process.stderr.write((error.code ? 'PHC backup operation could not access a required resource.' : error.message) + '\n');
  process.exitCode = 1;
});
module.exports = {encrypt,decrypt};
