(()=>{'use strict';
const $=id=>document.getElementById(id),content=$('content');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const money=p=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2});
const sections=[['overview','Overview'],['calendar','Doctor calendar'],['settings','Timings & holidays'],['patients','Patient records'],['unpaid','Unpaid booking attempts'],['appointments','Appointments'],['fees','Consultation fees'],['clinic_requests','Pay at Clinic requests'],['pending','Pending payments'],['payments','Payment settings'],['alerts','Booking notifications'],['account','Security & account'],['repertorisation','Repertorisation'],['medicines','Medicine'],['clinic_units','Clinics & OPDs']];
let smartClinic=false, opdOnly=false, editorBeforeClose=null;
const opdSections = new Set(['clinic_units','account','repertorisation','medicines']);
let section='overview',page=0,settings=null,profile=null,editorSave=null,busy=false,refreshTask=null;
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function button(text,fn,cls='secondary'){const n=el('button',text,cls);n.type='button';n.addEventListener('click',fn);return n;}
function message(text,error=false,id='message'){$(id).textContent=text;$(id).classList.toggle('error',error);}
async function api(path,body,retry=true){
 const res=await fetch('/.netlify/functions/'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 let data;try{data=await res.json();}catch{throw Error('The server could not complete this request.');}
 if(res.status===401&&retry&&!path.startsWith('doctor-auth')){
  try{if(!refreshTask)refreshTask=api('doctor-auth',{action:'refresh'},false).finally(()=>{refreshTask=null;});await refreshTask;return api(path,body,false);}catch{showLogin();throw Error('Your session expired. Please sign in again.');}
 }
 if(!res.ok)throw Error(data.error||'Request failed');return data;
}
const read=(name,filter={})=>api('doctor-dashboard?'+new URLSearchParams({section:name,page,...filter}));
const write=(action,data)=>api('doctor-dashboard',{action,data});
function field(name,label,type='text',value='',options){const wrap=el('label',label),input=el(type==='textarea'?'textarea':type==='select'?'select':'input');input.name=name;if(!['textarea','select'].includes(type))input.type=type;if(options)for(const [v,t]of options){const o=el('option',t);o.value=v;input.append(o);}input.value=value??'';wrap.append(input);return wrap;}
function card(title,parent=content){const n=el('section',undefined,'card');if(title)n.append(el('h2',title));parent.append(n);return n;}
function badge(text){return el('span',text||'unlinked','badge '+text);}
function table(parent,head,rows){const wrap=el('div',undefined,'table-wrap'),t=el('table'),h=el('thead'),tr=el('tr');head.forEach(x=>tr.append(el('th',x)));h.append(tr);t.append(h);const body=el('tbody');rows.forEach(row=>{const tr=el('tr');row.forEach(value=>{const td=el('td');td.append(value instanceof Node?value:document.createTextNode(value??'—'));tr.append(td);});body.append(tr);});t.append(body);wrap.append(t);parent.append(wrap);if(!rows.length)parent.append(el('p','No matching records.','empty'));}
function pager(parent,more,reload){const n=el('div',undefined,'pager'),prev=button('← Previous',()=>{page--;reload();}),next=button('Next →',()=>{page++;reload();});prev.disabled=page===0;next.disabled=!more;n.append(prev,el('span','Page '+(page+1)),next);parent.append(n);}
function modal(title,fields,save,{workspace=false,beforeClose=null,readOnly=false}={}){
 const editor=$('editor'),body=$('editorFields');
 editor.classList.toggle('phc-consultation-editor',workspace);
 $('editorTitle').textContent=title;
 body.replaceChildren(...fields);
 body.scrollTop=0;
 message('',false,'editorMessage');
 editorSave=readOnly?null:save;
 editorBeforeClose=beforeClose;
 $('editorSave').textContent=workspace?'Save reviewed consultation':'Save changes';
 $('editorSave').hidden=readOnly;
 editor.showModal();
}
const canCloseEditor=()=>!busy&&(!editorBeforeClose||editorBeforeClose());
$('closeEditor').onclick=()=>{if(canCloseEditor())$('editor').close();};
$('editor').addEventListener('cancel',event=>{if(!canCloseEditor())event.preventDefault();});
$('editor').addEventListener('close',()=>{if(!$('editor').open){$('editorFields').replaceChildren();editorSave=null;editorBeforeClose=null;}});
async function submitEditor(submitter){
 const form=$('editorForm');
 if(busy||!editorSave||!form.reportValidity())return;
 busy=true;
 const buttons=new Set([$('editorSave'),$('closeEditor'),submitter].filter(Boolean));
 for(const button of buttons)button.disabled=true;
 try{
  const close=await editorSave(Object.fromEntries(new FormData(form)),submitter);
  if(close!==false){$('editor').close();message('Saved.');}
 }catch(error){message(error.message,true,'editorMessage');}
 finally{busy=false;for(const button of buttons)button.disabled=false;}
}
$('editorForm').onsubmit=e=>{e.preventDefault();void submitEditor(e.submitter);};
function showLogin(){window.PHCSmartClinic?.close();window.PHCSmartClinic?.clearAccount();$('editor').close();$('editorFields').replaceChildren();editorSave=null;smartClinic=false;$('smartThemeNav').hidden=true;PHCPatientExport.clear();$('appView').hidden=true;$('loginView').hidden=false;content.replaceChildren();profile=null;settings=null;}
async function enter(user,features){
 smartClinic=features.smartClinic===true&&Boolean(window.PHCSmartClinic);
 opdOnly=Boolean(user.opdOnly);
 if(opdOnly&&!smartClinic)throw Error('This deployment does not offer the OPD workspace.');
 for(const item of $('nav').querySelectorAll('[data-section]')){
  item.hidden=(opdOnly&&!opdSections.has(item.dataset.section))||(!smartClinic&&item.dataset.section==='clinic_units');
 }
 $('smartThemeNav').hidden=!smartClinic;
 if(smartClinic)window.PHCSmartClinic.init(user.id||user.email);
 $('password').value='';
 $('loginView').hidden=true;
 $('appView').hidden=false;
 $('accountEmail').textContent=user.email;
 await navigate(opdOnly?'clinic_units':'overview');
}
$('loginForm').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;try{const session=await api('doctor-auth',{action:'login',email:$('email').value.trim(),password:$('password').value},false);await enter(session.user,session);}catch(e){message(e.message,true,'loginMessage');}finally{b.disabled=false;}};
$('recoverButton').onclick=async()=>{try{const r=await api('doctor-auth',{action:'recover',email:$('email').value.trim()},false);message(r.message,false,'loginMessage');}catch(e){message(e.message,true,'loginMessage');}};
$('logout').onclick=async()=>{try{await api('doctor-auth',{action:'logout'},false);}catch{}showLogin();};
for(const [key,title]of sections){const item=button(title,()=>navigate(key));item.dataset.section=key;$('nav').append(item);}
const themeNav=button('Toggle light / dark theme',()=>window.PHCSmartClinic.toggleTheme());
themeNav.id='smartThemeNav';themeNav.hidden=true;
$('nav').append(themeNav);
async function navigate(key){window.PHCSmartClinic?.close();PHCPatientExport.clear();section=key;page=0;message('');[...$('nav').children].forEach((n,i)=>n.classList.toggle('active',sections[i]?.[0]===key));$('pageTitle').textContent=sections.find(s=>s[0]===key)[1];content.replaceChildren(el('p','Loading…'));try{if(key==='clinic_units')await clinicUnits();else if(key==='medicines'){if(smartClinic)await window.PHCSmartClinic.medicines(content,api);else{content.replaceChildren();card().append(el('p','Medicine is unavailable in this environment.','help'));}}else if(key==='repertorisation'){if(smartClinic)await window.PHCSmartClinic.repertorisation(content,api);else{content.replaceChildren();card().append(el('p','Repertorisation is unavailable in this environment.','help'));}}else if(key==='patients')await patients();else if(key==='appointments'||key==='overview')await appointments();else if(key==='calendar')await calendar();else if(key==='clinic_requests')await clinicRequests();else if(key==='alerts')await bookingAlerts();else if(key==='unpaid')await unpaidAttempts();else if(key==='pending')await pendingPayments();else if(['settings','fees','payments'].includes(key))await clinicSettings();else await account();}catch(e){content.replaceChildren();message(e.message,true);}}
function datesToolbar(parent,defaults={}){const n=el('form',undefined,'toolbar');n.append(field('from','From','date',defaults.from||today()),field('to','To','date',defaults.to||today()),field('status','Status','select',defaults.status||'',[['','All'],['paid','Online paid'],['clinic_paid','Cash received'],['clinic_due','Clinic payment due'],['planned','Planned visit'],['completed','Completed visit'],['no_show','No show']]),field('kind','Consultation','select',defaults.kind||'',[['','All'],['new','New patient'],['followup','Follow-up']]));const b=el('button','Apply');n.append(b);parent.append(n);return n;}
let appointmentFilter={},patientFilter={};
function openConsultation(visit, mode) {
 const patientVisit={...visit,patientName:visit.patientName||profile?.full_name,patientCode:visit.patientCode||profile?.patient_id};
 return window.PHCSmartClinic.consultation(patientVisit,{api,field,el,button,modal,message,submitEditor},mode);
}

async function clinicUnits(selected='', offset=0){
 const route='smart-clinic?section=clinic-units';
 const {units}=await api(route);
 if(section!=='clinic_units')return;
 content.replaceChildren();
 const panel=card('Clinics & OPDs');
 if(!opdOnly)panel.append(button('Add clinic / OPD',()=>modal('Add clinic / OPD',[
  field('clinic','Clinic name'),field('opd','OPD name')
 ],async data=>{
  const {unit}=await api(route,{action:'create',...data});
  await clinicUnits(unit.id);
 })));
 if(!units.length){panel.append(el('p','No OPDs are available for this account.','help'));return;}
 const chosen=units.some(unit=>unit.id===selected)?selected:units[0].id;
 const picker=field('unit','Clinic / OPD','select',chosen,units.map(unit=>[unit.id,unit.clinic_name+' / '+unit.opd_name]));
 picker.lastChild.onchange=()=>clinicUnits(picker.lastChild.value).catch(error=>message(error.message,true));
 panel.append(picker);
 const {visits,members,role,more}=await api(route+'&'+new URLSearchParams({unitId:chosen,offset}));
 if(!panel.isConnected)return;
 if(!opdOnly){
  panel.append(button('Grant OPD access',()=>modal('Grant OPD access',[
   field('userId','Existing Supabase Auth user ID'),field('role','OPD role','select','clinician',[
    ['clinician','Clinician'],['viewer','Viewer']
   ])
  ],async data=>{
   await api(route,{action:'grant',unitId:chosen,...data});
   await clinicUnits(chosen);
  })));
  table(panel,['User ID','Role',''],(members||[]).map(member=>[member.user_id,member.role,
   button('Revoke access',()=>modal('Revoke this OPD access',[el('p',member.user_id)],async()=>{
    await api(route,{action:'revoke',unitId:chosen,userId:member.user_id});
    await clinicUnits(chosen);
   }))]));
 }
 const list=card('Assigned visits');
 table(list,['Patient','Visit date','Visit time',''],visits.map(visit=>[visit.patientName,visit.visit_date,visit.visit_time,
  button('Open assigned visit',()=>openConsultation({...visit,readOnly:role==='viewer'}))]));
 if(offset)list.append(button('Previous visits',()=>clinicUnits(chosen,offset-50).catch(error=>message(error.message,true))));
 if(more)list.append(button('More visits',()=>clinicUnits(chosen,offset+50).catch(error=>message(error.message,true))));
}

async function assignVisitToOpd(visit){
 const route='smart-clinic?section=clinic-units';
 const {units}=await api(route);
 if(!units.length){message('Add a clinic / OPD before assigning a visit.',true);return;}
 modal('Assign visit to clinic / OPD',[field('unitId','Clinic / OPD','select','',[
  ['','Choose a clinic / OPD'],...units.map(unit=>[unit.id,unit.clinic_name+' / '+unit.opd_name])
 ])],async data=>{
  await api(route,{action:'assign',visitId:visit.id,...data});
 });
}

function patientCaseSearch(patientId) {
 const box=el('details');
 const form=el('form',undefined,'toolbar');
 const results=el('div');
 const status=el('p',undefined,'help');
 status.setAttribute('role','status');
 const input=field('term','Search notes and transcripts','search');
 input.lastChild.required=true;
 input.lastChild.minLength=2;
 input.lastChild.maxLength=80;
 form.append(input,el('button','Search case history'));
 box.append(el('summary','Search this patient’s case history'),form,status,results);
 let request=0;
 form.onsubmit=async event=>{
  event.preventDefault();
  const version=++request;
  results.replaceChildren();
  status.textContent='Searching saved consultations…';
  try {
   const {items,truncated}=await api('smart-clinic',{action:'search_history',patientId,term:input.lastChild.value.trim()});
   if(version!==request || !box.isConnected || profile?.id!==patientId)return;
   status.textContent=items.length ? (truncated ? 'Showing the 30 most recent matches.' : items.length+' matching visits.') : 'No matching consultations.';
   for(const visit of items) {
    const entry=el('div',undefined,'actions');
    entry.append(el('span',visit.visit_date+' · '+visit.kind+(visit.reviewed?' · Reviewed':'')),
     button('Open matching visit',()=>openConsultation(visit)));
    results.append(entry);
   }
  } catch(error) {
   if(version===request && box.isConnected)status.textContent=error.message;
  }
 };
 return box;
}

function consultationHome(parent){
 const home=card(null,parent);
 home.classList.add('phc-case-workspace');
 const intro=el('header',undefined,'phc-case-intro');
 intro.append(el('div','PHC','phc-case-mark'),el('div'));
 intro.lastChild.append(el('h2','Consultation workspace'),el('p','Start a case or return to a patient.'));
 const panel=el('section',undefined,'phc-case-controls');
 const workflows=el('div',undefined,'phc-case-actions');
 const patientsPanel=el('section',undefined,'phc-case-patients');
 const form=el('form',undefined,'phc-case-search');
 const searchField=field('query','Find a patient by name, mobile or Patient ID','search');
 const input=searchField.querySelector('input');
 const search=el('button','Search');
 form.append(searchField,search);
 const list=el('div',undefined,'phc-case-results');
 const status=el('p','', 'help');
 status.setAttribute('role','status');
 const actions=el('div',undefined,'actions');
 const back=button('Previous',()=>void load(patientPage-1));
 const more=button('Next',()=>void load(patientPage+1));
 actions.append(back,more);
 actions.hidden=true;
 let mode, patientPage=0, searchVersion=0, term='';
 async function load(targetPage=0){
  const version=++searchVersion;
  status.textContent='Checking patient records…';
  list.replaceChildren();
  actions.hidden=true;
  try{
   const {items=[],has_more}=await read('patients',{search:term,page:targetPage});
   if(!patientsPanel.isConnected||version!==searchVersion)return;
   patientPage=targetPage;
   status.textContent=items.length?'':'No patients found. Use Add new patient to register someone.';
   for(const patient of items.slice(0,30)){
    const entry=el('article',undefined,'phc-case-patient');
    const identity=el('div');
    identity.append(el('strong',patient.full_name),el('p',[patient.patient_id,patient.mobile].filter(Boolean).join(' · ')));
    entry.append(identity,button('Open patient',()=>openPatient(patient.id,0,mode)));
    list.append(entry);
   }
   back.disabled=targetPage===0;
   more.disabled=!has_more&&items.length<=30;
   actions.hidden=back.disabled&&more.disabled;
  }catch(error){
   if(version===searchVersion&&patientsPanel.isConnected)status.textContent=error.message;
  }
 }
 form.onsubmit=event=>{
  event.preventDefault();
  term=input.value.trim();
  void load();
 };
 const modes=[['record','Record consultation','Microphone'],['upload','Upload recording','Audio file'],['manual','Write case notes','Typed consultation']];
 for(const [key,label,detail] of modes){
  const start=button('',()=>{
   mode=key;
   for(const item of workflows.children)item.setAttribute('aria-pressed',String(item===start));
   prompt.textContent='Choose an existing patient or add a new patient.';
   input.focus();
  });
  start.setAttribute('aria-pressed','false');
  start.append(el('strong',label),el('span',detail));
  workflows.append(start);
 }
 const patientHeading=el('div',undefined,'split');
 const patientActions=el('div',undefined,'actions');
 patientActions.append(button('+ Add new patient',()=>patientEditor(null,mode||'manual'), ''),
  button('Patient records',()=>navigate('patients')));
 patientHeading.append(el('h3','Patients'),patientActions);
 const prompt=el('p','','help');
 prompt.setAttribute('role','status');
 patientsPanel.append(patientHeading,prompt,form,status,list,actions);
 panel.append(workflows);
 home.append(intro,panel,window.PHCSmartClinic.microphoneSetup(),patientsPanel);
 void load();
}
async function appointments(){
 content.replaceChildren();
 let parent=content;
 if(section==='overview'&&smartClinic){
  parent=el('div',undefined,'phc-overview');
  content.append(parent);
  consultationHome(parent);
 }
 const c=card(section==='overview'?"Today's clinic":"Appointment management",parent);
 if(parent!==content)c.classList.add('phc-overview-appointments');
 const form=datesToolbar(c,appointmentFilter);
 form.onsubmit=e=>{e.preventDefault();appointmentFilter=Object.fromEntries(new FormData(form));page=0;appointments().catch(e=>message(e.message,true));};
 const r=await read('appointments',{from:today(),to:today(),...appointmentFilter});
 const rows=r.items||[];
 if(section==='overview'){const grid=el('div',undefined,'grid');for(const [label,value]of [['Appointments on this page',Math.min(rows.length,30)],['Paid bookings',rows.slice(0,30).filter(b=>b.status==='paid').length]]){const stat=el('div',undefined,'stat');stat.append(el('strong',value),el('span',label));grid.append(stat);}c.append(grid);}
 c.append(el('p','Payment status and consultation completion are separate. Paid or order-linked appointments cannot be cancelled or moved here.','help'));
 table(c,['Date / time','Patient','Type','Payment','Visit','Action'],rows.slice(0,30).map(b=>{const actions=el('div',undefined,'actions');if(b.courier_address)actions.append(button('Courier address',()=>modal('Medicine courier address',[el('p',b.courier_address)],null,{readOnly:true})));if(b.patient_id)actions.append(button('Profile',()=>openPatient(b.patient_id)));else actions.append(button('Link patient',()=>linkBooking(b)));if(b.visit_id&&['paid','clinic_paid'].includes(b.status))actions.append(button('Visit status',()=>visitState({id:b.visit_id,version:b.visit_version})));return [b.slot_date+' · '+b.slot_time,b.patient_name+' · '+b.mobile,b.consultation_kind+' · '+b.mode,el('span',money(b.amount_paise)+' · '+b.status),badge(b.visit_state),actions];}));pager(c,rows.length>30,()=>appointments().catch(e=>message(e.message,true)));}
function patientEditor(patient,caseMode){
 const fields=[
  field('name','Full name','text',patient?.full_name),
  field('mobile','10-digit mobile','tel',patient?.mobile),
  field('notes','Confidential administrative notes','textarea',patient?.admin_notes)
 ];
 const name=fields[0].querySelector('input'),mobile=fields[1].querySelector('input');
 name.required=true;
 name.maxLength=80;
 mobile.pattern='[0-9]{10}';
 mobile.required=true;
 modal(patient?'Edit patient':'Register patient',fields,async data=>{
  const {result}=await write('patient_save',{...data,id:patient?.id,version:patient?.version});
  await openPatient(result.id,0,caseMode);
  if(!patient&&caseMode&&profile?.id===result.id){
   $('editor').addEventListener('close',()=>visitEditor(null,caseMode,'new'),{once:true});
  }
 });
}
async function patients(){content.replaceChildren();const c=card('Patient records'),top=el('div',undefined,'split');top.append(el('p','Names or phone numbers alone never merge patient records.','help'),button('+ Register patient',()=>patientEditor(null),''));c.append(top);const search=el('form',undefined,'toolbar');search.append(field('search','Name, mobile or Patient ID','search',patientFilter.search||''));search.append(field('from','Appointment from','date',patientFilter.from||''),field('to','Appointment to','date',patientFilter.to||''),field('kind','Consultation','select',patientFilter.kind||'',[['','All'],['new','New'],['followup','Follow-up']]),field('status','Status','select',patientFilter.status||'',[['','All'],['held','Held'],['paid','Paid'],['completed','Completed'],['planned','Planned'],['cancelled','Cancelled']]));search.append(el('button','Search'));const exportArea=el('div',undefined,'export-download');const exportButton=button('Download Excel (.xlsx)',async()=>{exportButton.disabled=true;try{const filter=Object.fromEntries(new FormData(search));filter.filterVisits=String(Boolean(filter.from||filter.to||filter.kind||filter.status));const records=await PHCPatientExport.collect(f=>read('patients',f),filter,count=>{exportButton.textContent='Preparing '+count+' patients…';});PHCPatientExport.download(records,'PHC-patients-'+today()+'.xlsx',exportArea);message('Excel ready: '+records.length+' patients. Tap Save Excel file to download, then save it to Files if prompted.');}catch(error){message(error.message,true);}finally{exportButton.disabled=false;exportButton.textContent='Download Excel (.xlsx)';}});search.append(exportButton);c.append(search,el('p','Excel includes all patients matching the filters above, across every page.','help'),exportArea);search.onsubmit=e=>{e.preventDefault();patientFilter=Object.fromEntries(new FormData(search));patientFilter.filterVisits=String(Boolean(patientFilter.from||patientFilter.to||patientFilter.kind||patientFilter.status));page=0;patients().catch(e=>message(e.message,true));};const r=await read('patients',patientFilter),rows=r.items||[];table(c,['Patient ID','Name','Mobile','Registered','Completed',''],rows.slice(0,30).map(p=>[p.patient_id,p.full_name,p.mobile,p.registered_at.slice(0,10),p.completed_visits,button('Open profile',()=>openPatient(p.id))]));pager(c,rows.length>30,()=>patients().catch(e=>message(e.message,true)));}
async function openPatient(id,visitPage=0,caseMode){try{const r=await read('patient',{patientId:id,page:visitPage});if(!r.patient)throw Error('Patient not found.');profile=r.patient;if(profile.merged_into){await openPatient(profile.merged_into,0,caseMode);return;}content.replaceChildren();const c=card(),head=el('div',undefined,'split'),title=el('div',undefined,'profile-title'),avatar=el('div',profile.full_name[0],'avatar'),names=el('div');names.append(el('h2',profile.full_name),el('p',profile.patient_id+' · '+profile.mobile));title.append(avatar,names);const profileActions=el('div',undefined,'actions');profileActions.append(button('Edit details',()=>patientEditor(profile)),button('Link returning patient',()=>mergePatient()));head.append(title,profileActions);c.append(head,el('p','Registered '+profile.registered_at.slice(0,10)+' · Completed visits: '+r.summary.completed+' · Upcoming plans: '+r.summary.upcoming,'help'),el('p','First appointment: '+(r.summary.first||'—')+' · Latest appointment: '+(r.summary.latest||'—'),'help'));if(profile.admin_notes)c.append(el('p',profile.admin_notes));for(const source of r.source_profiles||[]){const retained=el('details');retained.append(el('summary','Retained notes · '+source.patient_id),el('p',source.notes||'No administrative notes'));c.append(retained);}const visits=card('Consultations & follow-ups');if(smartClinic)visits.append(button('Start new follow-up',()=>visitEditor(null,caseMode||'record','followup',true),''),patientCaseSearch(id));visits.append(button('+ Add manual visit / follow-up',()=>visitEditor(null,caseMode),''),el('p','Manual entries record walk-in visits or follow-up plans. They do not reserve an online slot or record payment.','help'));for(const v of r.visits){const n=el('article',undefined,'visit'),actions=el('div',undefined,'actions');n.append(el('h3',v.visit_date+' · '+v.visit_time+' · '+v.kind),el('p',v.mode+' · '+v.state+' · '+(v.payment_status||'Manual entry; payment not recorded')+(v.receipt_number?' · Cash receipt #'+v.receipt_number:''),'help'));if(v.notes)n.append(el('pre',v.notes));actions.append(button('Edit visit notes',()=>visitEditor(v)),button('Update visit status',()=>visitState(v)));if(smartClinic)actions.append(button(caseMode?'Continue with this visit':'Consultation document',()=>openConsultation(v,caseMode)),button('Assign to clinic / OPD',()=>assignVisitToOpd(v).catch(error=>message(error.message,true))));n.append(actions);visits.append(n);}const p=el('div',undefined,'pager');if(visitPage)p.append(button('← Newer',()=>openPatient(id,visitPage-1,caseMode)));if(r.visits.length===100)p.append(button('Older visits →',()=>openPatient(id,visitPage+1,caseMode)));visits.append(p);message('');}catch(e){message(e.message,true);}}
function mergePatient(){modal('Use one verified patient profile',[el('p','After verifying identity, move this profile’s visit history into the existing permanent Patient ID. No booking or payment is edited. The original profile is retained as an alias, including its original notes.','help'),field('target_code','Existing permanent Patient ID (for example PHC-000001)'),field('identity_confirmed','Identity verified','select','false',[['false','Select after verifying'],['true','I verified both profiles belong to the same patient']])],async data=>{const r=await write('patient_merge',{...data,source_id:profile.id,version:profile.version});await openPatient(r.result.id);});}
function visitEditor(visit, caseMode, kind='followup', followUpCase=false) {
 const localTime = followUpCase ? new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Kolkata', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
 }).format(new Date()) : '11:00';
 const fields = [
  field('date','Visit / follow-up date','date',visit?.visit_date||today()),
  field('time','Time (Asia/Kolkata)','time',visit?.visit_time||localTime),
  field('kind','Consultation type','select',visit?.kind||kind,[['new','New'],['followup','Follow-up']]),
  field('mode','Consultation mode','select',visit?.mode||'walkin',[['walkin','Walk-in'],['audio','Audio'],['video','Video']]),
  field('notes','Confidential consultation notes','textarea',visit?.notes)
 ];
 if(visit?.booking_id||visit?.clinic_request_id)fields.slice(0,4).forEach(item=>item.querySelector('input,select').disabled=true);
 if(followUpCase) {
  fields[2].hidden = fields[4].hidden = true;
  for (const index of [0,1]) fields[index].querySelector('input').required = true;
 }
 modal(followUpCase?'New follow-up visit':visit?'Edit visit':'Add manual visit',fields,async data=>{
  const patientId=profile.id;
  const details = {date:visit?.visit_date,time:visit?.visit_time,kind:visit?.kind,mode:visit?.mode,
   ...data,id:visit?.id,version:visit?.version,patient_id:patientId};
  const {result} = await write('visit_save',details);
  await openPatient(patientId,0,caseMode);
  if(caseMode&&result?.id&&profile?.id===patientId) {
   const savedVisit = {visit_date:details.date,visit_time:details.time,kind:details.kind,mode:details.mode,...result};
   $('editor').addEventListener('close',()=>openConsultation(savedVisit,caseMode),{once:true});
  }
 });
}
function visitState(v){modal('Consultation status',[el('p','This changes consultation history only. Payment records and reserved slots stay protected.','help'),field('state','Status','select',v.state||'planned',[['planned','Planned'],['completed','Completed'],['no_show','No show'],['cancelled','Cancelled manual visit']])],async data=>{await write('visit_status',{...data,id:v.id,version:v.version});if(profile)await openPatient(profile.id);else await appointments();});}
function linkBooking(b){modal('Link an existing booking',[el('p','Select a patient only after verifying their identity. Name or mobile matches are not sufficient. Use the permanent PHC Patient ID shown in Patient records.','help'),field('patient_code','Permanent Patient ID (for example PHC-000001)'),field('identity_confirmed','Identity verified','select','false',[['false','Select after verifying'],['true','I verified this patient’s identity']])],async data=>{await write('link_booking',{...data,booking_id:b.id});await appointments();});}
let clinicFilter={};
async function clinicRequests(){
 content.replaceChildren();const c=card('Pay at Clinic requests'),form=el('form',undefined,'toolbar');form.append(field('from','From','date',clinicFilter.from||today()),field('to','To','date',clinicFilter.to||today()),el('button','Show requests'));c.append(form,el('p','Requests do not reserve slots. Verify identity before approval. Record cash only after receiving it. Paid receipts cannot be edited or cancelled here.','help'));form.onsubmit=e=>{e.preventDefault();clinicFilter=Object.fromEntries(new FormData(form));page=0;clinicRequests().catch(e=>message(e.message,true));};
 const r=await read('clinic_requests',{from:today(),to:today(),...clinicFilter});
 for(const request of (r.items||[]).slice(0,30)){
  const n=el('article',undefined,'visit');n.append(el('h3',request.slot_date+' · '+request.slot_time),el('p',request.patient_name+' · '+request.mobile),el('p',request.consultation_kind+' · '+request.mode+' · '+money(request.amount_paise)+' · '+request.status));const actions=el('div',undefined,'actions');
  if(request.courier_address)n.append(el('p','Medicine courier address: '+request.courier_address));
  if(request.status==='requested'){
   actions.append(button('Review & approve',()=>modal('Approve clinic request',[el('p','Approval reserves this slot. Cash payment remains due. Use an existing Patient ID only after verifying identity.','help'),field('patient_code','Existing Patient ID (leave empty for a new profile)'),field('identity_confirmed','Identity verified','select','false',[['false','Select after verifying'],['true','I verified this patient’s identity']])],async data=>{await write('clinic_approve',{...data,id:request.id,version:request.version});await clinicRequests();})),button('Decline request',()=>modal('Decline request',[el('p','This request has no reserved slot or payment. Decline this appointment request?')],async()=>{await write('clinic_decline',{id:request.id,version:request.version});await clinicRequests();})));
  }else if(request.status==='confirmed'){
   if(request.receipt_number)n.append(el('p','Cash receipt #'+request.receipt_number+' · '+money(request.received_paise)));
   else actions.append(button('Record cash received',()=>modal('Record received cash',[el('p','Confirm only after physically receiving '+money(request.amount_paise)+'. This creates a permanent receipt.','help'),field('cash_received','Cash received','select','false',[['false','Not yet received'],['true','Yes, I received the full amount']])],async data=>{const result=await write('clinic_receive_cash',{...data,id:request.id,amount_paise:request.amount_paise});await clinicRequests();message('Cash receipt #'+result.result.receipt+' recorded.');})),button('Cancel unpaid appointment',()=>modal('Cancel unpaid clinic appointment',[el('p','Cancel only after confirming no cash was collected. This releases this clinic appointment’s slot.','help')],async()=>{await write('clinic_cancel_unpaid',{id:request.id,version:request.version});await clinicRequests();})));
   if(request.patient_id)actions.append(button('Patient profile',()=>openPatient(request.patient_id)));
  }
  n.append(actions);c.append(n);
 }
 if(!r.items?.length)c.append(el('p','No clinic requests in this date range.','empty'));pager(c,(r.items||[]).length>30,()=>clinicRequests().catch(e=>message(e.message,true)));
}
async function bookingAlerts(){content.replaceChildren();const c=card('Booking notification delivery');let testKey=crypto.randomUUID();const test=button('Send setup test email',async()=>{test.disabled=true;try{await write('alert_email_test',{requestKey:testKey});testKey=crypto.randomUUID();message('Test email queued for the next minute. Check your clinic inbox and this delivery table.');}catch(e){message(e.message,true);}finally{test.disabled=false;}});c.append(test);c.append(el('p','Accepted means the provider accepted the message; it does not confirm inbox delivery or WhatsApp read status. Review entries need a delivery check before any resend. Missing channel setup leaves jobs pending.','help'));const r=await read('alerts');table(c,['Created','Channel','State','Attempts','Booking','Result'],(r.items||[]).slice(0,30).map(x=>[new Date(x.created_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}),x.channel,x.state==='sent'?'Provider accepted':x.state,x.attempts,x.booking_id,x.last_code]));pager(c,(r.items||[]).length>30,()=>bookingAlerts().catch(e=>message(e.message,true)));}
let unpaidFilter;
async function unpaidAttempts(){
 const end=today(), start=new Date(end+'T00:00:00Z');
 start.setUTCDate(start.getUTCDate()-14);
 unpaidFilter??={from:start.toISOString().slice(0,10),to:end,search:''};
 content.replaceChildren();
 const c=card('Unpaid online booking attempts'), form=el('form',undefined,'toolbar');
 form.append(field('from','Submitted from','date',unpaidFilter.from),
  field('to','Submitted to','date',unpaidFilter.to),field('search','Name or mobile','search',unpaidFilter.search),el('button','Search'));
 const reload=()=>unpaidAttempts().catch(error=>message(error.message,true));
 form.onsubmit=event=>{
  event.preventDefault();
  unpaidFilter=Object.fromEntries(new FormData(form));
  page=0;
  reload();
 };
 const exportArea=el('div',undefined,'export-download');
 const exportButton=button('Download Excel (.xlsx)',async()=>{
  exportButton.disabled=true;
  exportArea.replaceChildren();
  try{
   const records=await PHCPatientExport.collect(filter=>read('unpaid',filter),unpaidFilter,count=>{
    exportButton.textContent='Preparing '+count+' attempts…';
   });
   if(!c.isConnected)return;
   PHCPatientExport.download(records.map(unpaidRow),'PHC-unpaid-attempts-'+today()+'.xlsx',exportArea,
    {build:PHCPatientExport.unpaidWorkbook,label:'attempts'});
  }catch(error){if(c.isConnected)message(error.message,true);}
  finally{exportButton.disabled=false;exportButton.textContent='Download Excel (.xlsx)';}
 });
 c.append(form,exportButton,exportArea,el('p','Excel includes all attempts matching the applied filters. Submission times are in IST.','help'));
 const currentPage=page;
 const {items=[]}=await read('unpaid',unpaidFilter);
 if(section!=='unpaid'||currentPage!==page||!c.isConnected)return;
 table(c,['No.','Submitted at (IST)','Patient','Mobile','Requested appointment','Consultation','Fee','Status'],
  items.slice(0,30).map((booking,i)=>{
   const row=unpaidRow(booking,currentPage*30+i);
   row[6]=money(booking.amount_paise);
   return row;
  }));
 pager(c,items.length>30,reload);
}
const attemptTime=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'medium'});
const attemptStatuses={held:'Payment pending',expired:'Expired',cancelled:'Cancelled'};
function unpaidRow(booking,index){
 return [index+1,attemptTime.format(new Date(booking.created_at)),booking.patient_name,booking.mobile,
  booking.slot_date+' · '+booking.slot_time,
  (booking.consultation_kind==='followup'?'Follow-up':'New patient')+' · '+(booking.mode==='video'?'Video':'Audio'),
  booking.amount_paise/100,attemptStatuses[booking.status]||booking.status];
}
async function pendingPayments(){
 content.replaceChildren();
 const c=card('Pending payments — review only'),form=el('form',undefined,'toolbar');
 form.append(field('date','Appointment date','date',calendarDate),el('button','Show pending payments'));
 c.append(form,el('p','Check existing Razorpay orders. Unpaid orders are never released or marked paid by this check.','help'));
 form.onsubmit=async e=>{
  e.preventDefault();calendarDate=new FormData(form).get('date');
  try{
   const r=await api('phc-reconcile?date='+encodeURIComponent(calendarDate));
   const old=c.querySelector('.pending-list');if(old)old.remove();
   const list=el('div',undefined,'pending-list');
   if(!r.pending.length)list.append(el('p','No pending payment orders for this date.','empty'));
   for(const booking of r.pending){
    const entry=el('article',undefined,'pending-entry');
    const result=el('p',undefined,'pending-result');result.setAttribute('role','status');result.setAttribute('aria-live','polite');
    const check=button('Check payment safely',async()=>{
     check.disabled=true;result.textContent='Checking this payment…';result.classList.remove('error');
     try{
      const response=await api('phc-reconcile',{bookingId:booking.bookingId});
      result.textContent=response.message||response.status;
     }catch(error){result.textContent=error.message;result.classList.add('error');}
     finally{check.disabled=false;}
    },'');
    entry.append(el('h3',booking.time+' — Pending payment'),el('p','Order: '+booking.orderId,'pending-order'),check,result);
    list.append(entry);
   }
   c.append(list);
  }catch(error){message(error.message,true);}
 };
}
let calendarDate=today();
async function calendar(){content.replaceChildren();const c=card('Doctor calendar'),form=el('form',undefined,'toolbar');form.append(field('date','Date','date',calendarDate),el('button','Show calendar'));c.append(form);form.onsubmit=e=>{e.preventDefault();calendarDate=new FormData(form).get('date');calendar().catch(e=>message(e.message,true));};const r=await read('calendar',{from:calendarDate,to:calendarDate}),closures=r.closures||[],allClosed=closures.some(x=>x.slot_time===null);c.append(el('p','Paid bookings and payment-pending holds remain reserved. Conflicting closure changes are blocked.','help'));c.append(button(allClosed?'Reopen full day':'Close full day',()=>closure(null,!allClosed)));const grid=el('div',undefined,'slot-grid');for(const time of r.slots){const b=r.items.find(x=>x.slot_time===time&&x.reserved),closed=allClosed||closures.some(x=>x.slot_time===time),n=el('div',undefined,'slot'+(closed?' closed':''));n.append(el('strong',time),el('small',b?b.status:closed?'Closed':'Available'));if(!b)n.append(button(closed?'Reopen':'Block slot',()=>closure(time,!closed)));else if(b.patient_id)n.append(button('Patient',()=>openPatient(b.patient_id)));grid.append(n);}c.append(grid);if(r.items.length>30)c.append(el('p','More bookings exist. Use Appointments to view every page.','help'));}
async function closure(time,closed){try{await write('closure',{date:calendarDate,time,closed,reason:'Doctor unavailable'});await calendar();message('Calendar updated.');}catch(e){message(e.message,true);}}
function sessionEditor(ranges,onchange){const wrap=el('div');function draw(){wrap.replaceChildren();ranges.forEach((pair,i)=>{const row=el('div',undefined,'session-row');pair.forEach((value,j)=>{const input=el('input');input.type='time';input.value=value;input.setAttribute('aria-label',j?'Session closing time':'Session opening time');input.onchange=()=>{ranges[i][j]=input.value;onchange(ranges);};row.append(input);});row.append(button('Remove',()=>{ranges.splice(i,1);onchange(ranges);draw();}));wrap.append(row);});wrap.append(button('+ Session',()=>{ranges.push(['09:00','10:00']);onchange(ranges);draw();}));if(!ranges.length)wrap.prepend(el('span','Closed all day · ','help'));}draw();return wrap;}
async function clinicSettings(){settings=await read('settings');const config=structuredClone(settings.config);content.replaceChildren();if(section==='settings'){const c=card('Weekly clinic hours');c.append(el('p','Times use Asia/Kolkata. Add separate sessions for morning and evening; gaps are lunch or breaks. Leave a weekday empty to close it. Sessions must be ordered without overlaps.','help'));const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];days.forEach((d,i)=>{const row=el('div',undefined,'week-row');row.append(el('strong',d),sessionEditor(config.weekly[i],v=>config.weekly[i]=v));c.append(row);});const duration=field('duration','Slot duration (minutes)','number',config.slotMinutes);duration.querySelector('input').min=5;duration.querySelector('input').max=180;c.append(duration);const special=card('Holidays, special hours & temporary breaks');special.append(el('p','Add a date with no sessions for a holiday, or set special sessions and leave gaps for temporary breaks. Existing appointments must be resolved before conflicting changes.','help'));const list=el('div');function draw(){list.replaceChildren();Object.entries(config.overrides).sort().forEach(([date,ranges])=>{const row=el('div',undefined,'week-row'),left=el('div');left.append(el('strong',date),button('Remove date',()=>{delete config.overrides[date];draw();}));row.append(left,sessionEditor(ranges,v=>config.overrides[date]=v));list.append(row);});}draw();special.append(list);const add=el('div',undefined,'toolbar'),date=field('overrideDate','Special date','date');add.append(date,button('Add date',()=>{const d=date.querySelector('input').value;if(d&&!config.overrides[d]){config.overrides[d]=[];draw();}}));special.append(add);special.append(button('Save clinic schedule',()=>saveSettings({...config,slotMinutes:Number(duration.querySelector('input').value)}),''));}
 else if(section==='fees'){const c=card('Consultation fees'),form=el('form');form.append(el('p','New fees apply only to newly reserved bookings. Existing amounts and Razorpay orders are preserved.','help'),field('newFee','New-patient fee (₹)','number',config.newFeePaise/100),field('followupFee','Follow-up fee (₹)','number',config.followupFeePaise/100));form.querySelectorAll('input').forEach(n=>{n.min=1;n.max=100000;n.step='.01';n.required=true;});form.append(el('button','Save fees'));form.onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(form));saveSettings({...config,newFeePaise:Math.round(Number(d.newFee)*100),followupFeePaise:Math.round(Number(d.followupFee)*100)});};c.append(form);}
 else{const c=card('Payment options');c.append(el('h3','Razorpay online payments'),el('p','This setting can pause online booking. It cannot activate live payments or change payment credentials. The deployment safety switch must also permit booking.','help'));const check=el('label',undefined,'checkbox'),input=el('input');input.type='checkbox';input.checked=config.onlineEnabled;check.append(input,document.createTextNode('Allow online booking when deployment permits it'));c.append(check,button('Save payment option',()=>saveSettings({...config,onlineEnabled:input.checked}),''),el('hr'),el('h3','Pay at Clinic'),el('p','Patients send requests. Doctor approval reserves the slot; payment stays due until cash is physically received and a receipt is recorded. This never changes Razorpay payments.','help'));const cash=field('clinic','Allow Pay at Clinic requests','select',String(config.payAtClinic),[['false','OFF'],['true','ON — doctor approval required']]);c.append(cash,button('Save clinic request option',()=>saveSettings({...config,payAtClinic:cash.querySelector('select').value==='true'}),''));}}
async function saveSettings(config){try{await write('settings_save',{config,version:settings.version});await clinicSettings();message('Settings saved. New booking availability will use them.');}catch(e){message(e.message,true);}}
async function account(){content.replaceChildren();const c=card('Account security');c.append(el('p','Only explicitly authorized clinic accounts can access this workspace. There is no public registration. Sessions use secure cookies; patient data is not stored in browser local storage.','help'),button('Change password',()=>passwordEditor()));if(opdOnly)return;const a=card('Recent audit activity'),r=await read('audit');table(a,['Time (Asia/Kolkata)','Action','Record reference'],(r.items||[]).slice(0,30).map(x=>[new Date(x.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}),x.action,x.entity_id]));pager(a,(r.items||[]).length>30,()=>account().catch(e=>message(e.message,true)));}
function passwordEditor(){const fields=[field('password','New password (at least 12 characters)','password'),field('confirm','Confirm new password','password')];fields.forEach(f=>{f.querySelector('input').minLength=12;f.querySelector('input').required=true;f.querySelector('input').autocomplete='new-password';});modal('Change password',fields,async data=>{if(data.password!==data.confirm)throw Error('Passwords do not match.');await api('doctor-auth',{action:'password',password:data.password},false);showLogin();message('Password changed. Sign in again.',false,'loginMessage');});}
(async()=>{
 const u=new URL(location.href),fragment=new URLSearchParams(location.hash.slice(1));
 const hash=fragment.get('token_hash')||u.searchParams.get('token_hash'),code=u.searchParams.get('code');
 const providerError=fragment.has('error')||u.searchParams.has('error');
 if(hash||code||providerError){
  history.replaceState(null,'','/admin');
  if(providerError){message('Recovery link expired or could not be verified. Request a new recovery email.',true,'loginMessage');return;}
  const recovery=code?{action:'exchangeRecoveryCode',code}:{action:'verifyRecovery',tokenHash:hash};
  const proceed=button('Continue password reset',async()=>{
   proceed.disabled=true;
   proceed.remove();
   try{await api('doctor-auth',recovery,false);message('',false,'loginMessage');passwordEditor();}
   catch(error){message(error.message,true,'loginMessage');}
  });
  message('Use the button below to verify your recovery link.',false,'loginMessage');
  $('loginMessage').after(proceed);
  proceed.focus();
  return;
 }
 try{const session=await api('doctor-auth',undefined,false);await enter(session.user,session);}
 catch(error){if(!error.message.includes('sign in'))message(error.message,true,'loginMessage');}
})();
})();
