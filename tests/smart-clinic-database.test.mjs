import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration = readFileSync(new URL('../supabase/migrations/20261125090000_smart_clinic.sql', import.meta.url), 'utf8');
const prescriptionMigration = readFileSync(new URL('../supabase/migrations/20261212151613_phc_consultation_prescription.sql', import.meta.url), 'utf8');
const categoriesMigration = readFileSync(new URL('../supabase/migrations/20261213090342_phc_prescription_categories.sql', import.meta.url), 'utf8');
const tinctureMigration = readFileSync(new URL('../supabase/migrations/20261213101336_phc_mother_tincture_quantity.sql', import.meta.url), 'utf8');
const quantityMigration = readFileSync(new URL('../supabase/migrations/20261213104151_phc_prescription_quantity_units.sql', import.meta.url), 'utf8');
const sessionMigration = readFileSync(new URL('../supabase/migrations/20261212153657_phc_consultation_sessions.sql', import.meta.url), 'utf8');
const kentMigration = readFileSync(new URL('../supabase/migrations/20261128162701_phc_private_kent_account_index.sql', import.meta.url), 'utf8');
const doctor = '11111111-1111-4111-8111-111111111111';
const inactive = '22222222-2222-4222-8222-222222222222';
const visit = '33333333-3333-4333-8333-333333333333';
const followUpVisit = '44444444-4444-4444-8444-444444444444';
const unrelatedVisit = '55555555-5555-4555-8555-555555555555';
const audioId = '66666666-6666-4666-8666-666666666666';

test('consultation database enforces authorization, consent, version and review integrity', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE public.phc_admin_accounts(user_id uuid PRIMARY KEY, active boolean NOT NULL);
      CREATE TABLE public.phc_visits(id uuid PRIMARY KEY, patient_id uuid NOT NULL, visit_date date NOT NULL, visit_time text NOT NULL);
      GRANT SELECT ON public.phc_visits TO service_role;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit integer, allowed_mime_types text[]);
      CREATE TABLE storage.objects(bucket_id text, name text, metadata jsonb);
      CREATE TABLE public.phc_audit_log(actor uuid, action text, entity_id text);
      INSERT INTO public.phc_admin_accounts VALUES ('${doctor}', true), ('${inactive}', false);
      INSERT INTO public.phc_visits VALUES
        ('${visit}', '${doctor}', '2026-12-12', '11:00'),
        ('${followUpVisit}', '${doctor}', '2026-12-18', '11:00'),
        ('${unrelatedVisit}', '${inactive}', '2026-12-18', '11:00');
    `);
    await db.exec(migration);
    await db.exec(kentMigration);
    const digest = 'a'.repeat(64);
    await db.query('INSERT INTO public.phc_kent_account_indexes VALUES ($1,$2,3,1)', [doctor, digest]);
    await db.query("INSERT INTO public.phc_kent_index_parts VALUES($1,$2,0,decode('010203','hex'))", [doctor, digest]);
    const save = async (version, consent, reviewed, actor = doctor) => (await db.query(
      'SELECT * FROM public.phc_save_consultation_document($1,$2,$3,$4,$5,$6,$7,$8)',
      [actor, visit, version, 'Synthetic history', '', '', consent, reviewed]
    )).rows[0];
    const prescription = [{name: 'Synthetic medicine', potency: 'Test potency', days: 3, directions: 'Synthetic directions'}];
    const followUpOn = '2026-12-18';
    const savePrescription = async (version, items = prescription, date = followUpOn, actor = doctor) => (await db.query(
      'SELECT * FROM public.phc_save_consultation_prescription($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [actor, visit, version, 'Synthetic history', '', 'Synthetic follow-up', true, true, JSON.stringify(items), date]
    )).rows[0];
    for (const role of ['anon', 'authenticated']) {
      await db.exec('SET ROLE ' + role);
      await assert.rejects(db.query('SELECT * FROM public.phc_kent_account_indexes'), {code: '42501'});
      await assert.rejects(db.query('SELECT * FROM public.phc_kent_index_parts'), {code: '42501'});
      await assert.rejects(db.query('SELECT * FROM public.phc_reference_progress'), {code: '42501'});
      await assert.rejects(db.query('SELECT * FROM public.phc_consultation_documents'), {code: '42501'});
      await assert.rejects(save(0, true, true), {code: '42501'});
      await db.exec('RESET ROLE');
    }
    await db.exec('SET ROLE service_role');
    assert.equal((await db.query("SELECT encode(content,'hex') AS value FROM public.phc_kent_index_parts WHERE doctor_id=$1", [doctor])).rows[0].value, '010203');
    await assert.rejects(db.query('UPDATE public.phc_kent_index_parts SET content=content'), {code:'42501'});
    await assert.rejects(save(0, true, false, inactive), {code: '42501'});
    await assert.rejects(save(0, false, true), {code: '22023'});
    assert.equal((await save(0, true, false)).reviewed_at, null);
    const reviewed = await save(1, true, true);
    assert.equal(reviewed.version, 2);
    assert.ok(reviewed.reviewed_at);
    assert.equal((await save(2, true, false)).reviewed_at, null);
    await assert.rejects(save(1, true, false), {code: '40001'});
    await assert.rejects(db.query('UPDATE public.phc_consultation_documents SET version=1'), {code: '42501'});
    await db.exec('RESET ROLE');
    const {rows} = await db.query('SELECT * FROM public.phc_audit_log');
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.entity_id === visit && row.actor === doctor));
    await db.query(
      'INSERT INTO public.phc_reference_progress(doctor_id,book_id,bookmarked,note,last_opened) VALUES($1,$2,true,$3,now())',
      [doctor, 'boger', 'Synthetic reference note']
    );
    await db.exec(prescriptionMigration);
    const migrated = (await db.query('SELECT prescription, follow_up_on FROM public.phc_consultation_documents')).rows[0];
    assert.deepEqual(migrated, {prescription: [], follow_up_on: null});
    await db.exec('SET ROLE authenticated');
    await assert.rejects(savePrescription(3), {code: '42501'});
    await db.exec('SET ROLE service_role');
    await assert.rejects(savePrescription(3, [{...prescription[0], days: 1.5}]), {code: '22023'});
    await assert.rejects(savePrescription(3, prescription, '2101-01-01'), {code: '22023'});
    await assert.rejects(savePrescription(3, prescription, followUpOn, inactive), {code: '42501'});
    const prescribed = await savePrescription(3);
    assert.equal(prescribed.version, 4);
    assert.deepEqual(prescribed.prescription, prescription);
    assert.equal(prescribed.follow_up_on.toISOString().slice(0, 10), followUpOn);
    await assert.rejects(savePrescription(3, []), {code: '40001'});
    await db.exec('RESET ROLE');
    await db.exec(sessionMigration);
    await db.exec(categoriesMigration);
    await db.exec(tinctureMigration);
    await db.exec(quantityMigration);
    const tincture = {name:'Synthetic tincture', category:'mother-tincture', potency:'', days:3,
      directions:'Synthetic directions', quantity_ml:30};
    const categorized = [{...prescription[0],quantity:{amount:2,unit:'dram'}}, ...[
      ['biochemical-salts','Test potency'], ['cosmetics',''], ['herbal-products','']
    ].map(([category,potency]) => ({name:'Synthetic ' + category, category, potency, days:2, directions:''})), tincture];
    const session = {transcript: 'Synthetic original transcript',
      rubrics:[{label:'Head → Synthetic example',source:'Test',pageLabel:'Page 1'}]};
    const saveSession = async version => (await db.query(
      'SELECT * FROM public.phc_save_consultation_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      [doctor,visit,version,'Synthetic history','','Synthetic follow-up',true,true,
        JSON.stringify(categorized),followUpOn,JSON.stringify(session),audioId]
    )).rows[0];
    const previous = async id => (await db.query('SELECT public.phc_previous_consultation($1) AS document',[id])).rows[0].document;
    await db.exec('SET ROLE authenticated');
    await assert.rejects(savePrescription(4, categorized), {code:'42501'});
    await assert.rejects(saveSession(4), {code:'42501'});
    await assert.rejects(previous(followUpVisit), {code:'42501'});
    await db.exec('SET ROLE service_role');
    await assert.rejects(savePrescription(4, [{...prescription[0], category:'unknown'}]), {code:'22023'});
    await assert.rejects(savePrescription(4, [{...prescription[0], category:'biochemical-salts', potency:''}]), {code:'22023'});
    await assert.rejects(savePrescription(4, [{...prescription[0], category:null}]), {code:'22023'});
    for (const amount of [undefined, '30', 20, null]) {
      await assert.rejects(savePrescription(4, [{...tincture, quantity_ml:amount}]), {code:'22023'});
    }
    await assert.rejects(savePrescription(4, [{...prescription[0], quantity_ml:30}]), {code:'22023'});
    for (const quantity of [{amount:0,unit:'dram'}, {amount:1,unit:'unknown'}, {amount:1.001,unit:'dram'}, '1 dram']) {
      await assert.rejects(savePrescription(4, [{...prescription[0],quantity}]), {code:'22023'});
    }
    await assert.rejects(savePrescription(4, [{...tincture,quantity:{amount:1,unit:'dram'}}]), {code:'22023'});
    await assert.rejects(saveSession(4), {code:'22023'});
    assert.deepEqual((await previous(followUpVisit)).recordings, []);
    assert.equal((await previous(followUpVisit)).version, 4);
    await db.exec('RESET ROLE');
    await db.query("INSERT INTO storage.objects VALUES ('phc-consultation-audio',$1,'{\"size\":2000}')",[visit+'/'+audioId]);
    await db.exec('SET ROLE service_role');
    const savedSession = await saveSession(4);
    assert.deepEqual(savedSession.session_details, session);
    assert.deepEqual(savedSession.recordings, [audioId]);
    assert.equal((await previous(followUpVisit)).visit_id, visit);
    assert.deepEqual((await previous(followUpVisit)).prescription, categorized);
    assert.equal(await previous(unrelatedVisit), null);
    assert.equal(await previous(visit), null);
    await db.exec('RESET ROLE');

    const restored = await PGlite.create({loadDataDir: await db.dumpDataDir('gzip')});
    try {
      const {rows: [record]} = await restored.query(
        'SELECT d.version, d.consent_at, d.reviewed_at, d.prescription, d.follow_up_on, d.session_details, d.recordings FROM public.phc_consultation_documents d JOIN public.phc_visits v ON v.id = d.visit_id WHERE v.id = $1',
        [visit]
      );
      assert.equal(record.version, 5);
      assert.ok(record.consent_at && record.reviewed_at);
      assert.deepEqual(record.prescription, categorized);
      assert.equal(record.follow_up_on.toISOString().slice(0, 10), followUpOn);
      assert.deepEqual(record.session_details, session);
      assert.deepEqual(record.recordings, [audioId]);
      assert.equal((await restored.query('SELECT count(*)::integer AS total FROM public.phc_audit_log')).rows[0].total, 5);
      const {rows: [bookmark]} = await restored.query(
        'SELECT bookmarked, note, last_opened FROM public.phc_reference_progress WHERE doctor_id = $1 AND book_id = $2',
        [doctor, 'boger']
      );
      assert.equal(bookmark.bookmarked, true);
      assert.equal(bookmark.note, 'Synthetic reference note');
      assert.ok(bookmark.last_opened);
      await restored.exec('SET ROLE authenticated');
      await assert.rejects(restored.query('SELECT * FROM public.phc_consultation_documents'), {code: '42501'});
    } finally {
      await restored.close();
    }

  } finally {
    await db.close();
  }
});

test('OPD permissions and previous comparison are scoped to the current visit unit', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE public.phc_admin_accounts(user_id uuid PRIMARY KEY,active boolean NOT NULL);
      CREATE TABLE public.phc_visits(id uuid PRIMARY KEY,patient_id uuid NOT NULL,visit_date date NOT NULL,visit_time text NOT NULL);
      CREATE TABLE public.phc_consultation_documents(visit_id uuid PRIMARY KEY,history text NOT NULL);
      GRANT SELECT ON public.phc_admin_accounts,public.phc_visits,public.phc_consultation_documents TO service_role;
      INSERT INTO public.phc_admin_accounts VALUES ('${doctor}',true),('${inactive}',false);
      INSERT INTO public.phc_visits VALUES
        ('${visit}','${doctor}','2026-12-12','11:00'),
        ('${unrelatedVisit}','${doctor}','2026-12-13','11:00'),
        ('${followUpVisit}','${doctor}','2026-12-18','11:00');
      INSERT INTO public.phc_consultation_documents VALUES
        ('${visit}','Same unit'),('${unrelatedVisit}','Other unit');
    `);
    await db.exec(readFileSync(new URL('../supabase/migrations/20261216071835_phc_clinic_opd_access.sql',import.meta.url),'utf8'));
    assert.equal((await db.query('SELECT opd_only FROM public.phc_admin_accounts WHERE user_id = $1',[doctor])).rows[0].opd_only,false);
    const [{id:unit},{id:otherUnit}] = (await db.query(
      "INSERT INTO public.phc_clinic_units(clinic_name,opd_name) VALUES ('Synthetic clinic','General'),('Synthetic clinic','Second OPD') RETURNING id"
    )).rows;
    await db.query('UPDATE public.phc_admin_accounts SET opd_only=true');
    await db.query("INSERT INTO public.phc_opd_members VALUES ($1,$3,'viewer'),($2,$3,'clinician')",[doctor,inactive,unit]);
    await db.query('INSERT INTO public.phc_opd_visits VALUES ($1,$4),($2,$4),($3,$5)',[visit,followUpVisit,unrelatedVisit,unit,otherUnit]);
    const role = (actor,id) => db.query('SELECT public.phc_opd_visit_role($1,$2) AS role',[actor,id]);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(db.query('SELECT * FROM public.phc_clinic_units'),{code:'42501'});
    await assert.rejects(role(doctor,visit),{code:'42501'});
    await db.exec('SET ROLE service_role');
    assert.equal((await role(doctor,visit)).rows[0].role,'viewer');
    assert.equal((await role(doctor,unrelatedVisit)).rows[0].role,null);
    assert.equal((await role(inactive,visit)).rows[0].role,null);
    const previous = (actor,id) => db.query('SELECT public.phc_opd_previous_consultation($1,$2) AS previous',[actor,id]);
    assert.equal((await previous(doctor,followUpVisit)).rows[0].previous.history,'Same unit');
    assert.equal((await previous(doctor,unrelatedVisit)).rows[0].previous,null);
    await db.query('DELETE FROM public.phc_opd_members WHERE user_id=$1 AND unit_id=$2',[doctor,unit]);
    assert.equal((await role(doctor,visit)).rows[0].role,null);
    assert.equal((await previous(doctor,followUpVisit)).rows[0].previous,null);
  } finally {
    await db.close();
  }
});
