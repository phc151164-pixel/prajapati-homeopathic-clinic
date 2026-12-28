'use strict';

const {json,supa} = require('../functions/_common');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;

async function visitRole(user,id) {
  if (!user.opdOnly) return 'clinician';
  return supa('rpc/phc_opd_visit_role','POST',{p_actor:user.id,p_visit:id});
}

async function readUnits(user,q) {
  if (!q.unitId) {
    const units = user.opdOnly
      ? (await supa('phc_opd_members?user_id=eq.' + user.id + '&select=role,phc_clinic_units!inner(id,clinic_name,opd_name)'))
        .map(row => ({...row.phc_clinic_units,role:row.role}))
      : await supa('phc_clinic_units?select=id,clinic_name,opd_name&order=clinic_name,opd_name');
    return json(200,{units});
  }
  if (!uuid.test(q.unitId)) return json(400,{error:'Select an OPD.'});
  let role = 'clinician';
  if (user.opdOnly) {
    const [member] = await supa('phc_opd_members?user_id=eq.' + user.id + '&unit_id=eq.' + q.unitId + '&select=role');
    if (!member) return json(403,{error:'You do not have access to this OPD.'});
    role = member.role;
  }
  const offset = /^\d{1,5}$/u.test(q.offset || '') ? Number(q.offset) : 0;
  const assigned = await supa('phc_opd_visits?unit_id=eq.' + q.unitId +
    '&select=phc_visits!inner(id,visit_date,visit_time,kind,mode,phc_patients!phc_visits_patient_id_fkey(full_name,patient_code))' +
    '&order=phc_visits(visit_date).desc,phc_visits(visit_time).desc,visit_id.desc&limit=51&offset=' + offset);
  const visits = assigned.slice(0,50).map(({phc_visits:visit}) => {
    const {phc_patients:patient,...fields} = visit;
    return {...fields,patientName:patient?.full_name,patientCode:patient ? 'PHC-' + String(patient.patient_code).padStart(6,'0') : undefined};
  });
  const members = user.opdOnly ? undefined : await supa('phc_opd_members?unit_id=eq.' + q.unitId + '&select=user_id,role&order=user_id');
  return json(200,{visits,more:assigned.length > 50,role,members});
}

async function writeUnits(user,body) {
  if (user.opdOnly) return json(403,{error:'Clinic-wide administrator access is required.'});
  const {action,unitId,visitId,userId,role} = body;
  if (action === 'create') {
    const clinic = typeof body.clinic === 'string' ? body.clinic.trim() : '';
    const opd = typeof body.opd === 'string' ? body.opd.trim() : '';
    if (![clinic,opd].every(value => value.length >= 2 && value.length <= 100 && !/[\u0000-\u001f]/u.test(value))) {
      return json(400,{error:'Enter a clinic name and an OPD name.'});
    }
    const [unit] = await supa('phc_clinic_units','POST',{clinic_name:clinic,opd_name:opd});
    return json(201,{unit});
  }
  if (!uuid.test(unitId || '')) return json(400,{error:'Select an OPD.'});
  if (action === 'assign' && uuid.test(visitId || '')) {
    await supa('phc_opd_visits','POST',{visit_id:visitId,unit_id:unitId});
    return json(200,{ok:true});
  }
  if (!uuid.test(userId || '') || userId === user.id) return json(400,{error:'Enter another account’s user ID.'});
  const filter = 'user_id=eq.' + userId + '&unit_id=eq.' + unitId;
  if (action === 'revoke') {
    await supa('phc_opd_members?' + filter,'DELETE');
    return json(200,{ok:true});
  }
  if (action !== 'grant' || !['clinician','viewer'].includes(role)) return json(400,{error:'Choose a supported OPD role.'});
  const [unit] = await supa('phc_clinic_units?id=eq.' + unitId + '&select=id');
  if (!unit) return json(404,{error:'OPD not found.'});
  const [account] = await supa('phc_admin_accounts?user_id=eq.' + userId + '&select=opd_only,active');
  if (account && (!account.opd_only || !account.active)) {
    return json(409,{error:'Choose an active OPD account or a user ID that has not been authorized in PHC yet.'});
  }
  if (!account) await supa('phc_admin_accounts','POST',{user_id:userId,active:true,opd_only:true});
  const updated = await supa('phc_opd_members?' + filter,'PATCH',{role});
  if (!updated.length) await supa('phc_opd_members','POST',{user_id:userId,unit_id:unitId,role});
  return json(200,{ok:true});
}

module.exports = {visitRole,readUnits,writeUnits};
