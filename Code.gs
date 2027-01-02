// Croissant Siri Logger v2 — Google Apps Script (V8)
// Same endpoint, API token, and shortcut request/response fields as v1.
// Readings and injections are records only; this script never recommends a dose.
// Configure SPREADSHEET_ID in Project Settings > Script properties.
function spreadsheetId() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id || !/^[\w-]+$/.test(id)) fail('Configure SPREADSHEET_ID in script properties.');
  return id;
}
// Apps Script globals are scoped to one execution. Never cache care data here.
let configuredZone;
function timezone() {
  if (!configuredZone) configuredZone = PropertiesService.getScriptProperties().getProperty('TIMEZONE') || 'America/Los_Angeles';
  return configuredZone;
}
// Bump for each Code.gs release. Independent of Google's deployment number.
const SCRIPT_RELEASE = '2.5.0';
const HEADER = 6;
const FIRST = 7;
const CYCLES = { am: { bg: 2, dose: 3, time: 4 }, pm: { bg: 16, dose: 17, time: 18 } };

const ACTIONS = ['am_preshot','pm_preshot','am_insulin','pm_insulin','am_skip','pm_skip','mid_cycle','remarks','last_glucose','last_insulin','today','care_week','notifications','backdate'];
function clientFor(token, props) {
  if (typeof token !== 'string' || !token.trim()) return '';
  for (const [name,key] of [['pwa','PWA_TOKEN'],['siri','SIRI_TOKEN'],['legacy','API_TOKEN']]) {
    if (token === props.getProperty(key)) return name;
  }
  return '';
}
// Called under the script lock. Fixed one-minute window per credential slot.
function admit(props, client, now) {
  const key = 'LIMIT_' + client, minute = Math.floor(now / 60000);
  const [windowId, count] = (props.getProperty(key)||'').split(':').map(Number);
  const used = windowId === minute ? count : 0;
  if (used >= 60) return false;
  props.setProperty(key, minute + ':' + (used+1));
  return true;
}
// Keep day labels tied to sheet rows. Overnight readings stay with their PM cycle.
function careWeek(ss, now, daysRequested, report = false) {
  const today = day(now);
  const count = [14,30].includes(daysRequested) ? daysRequested : 7;
  const vial = {openings:[]};
  const rows = withReadings(ss,history(ss,now,true,count,vial),now);
  const days = [];
  let date = today;
  for (let n=0;n<count;n++,date=previousDay(date)) {
    const row = rows.find(r=>r.date===date);
    if (!row) {
      days.push({date,missing:true});
      continue;
    }
    const cycles = cycleValues(row);
    // Return only verified logging instants. Never send raw cell notes.
    const logged = {};
    for (const [key,c] of Object.entries(CYCLES)) {
      const values = [cycles[key].glucose,...cycles[key].readings];
      if (!values.some(Boolean)) continue;
      const shot = cycles[key].time ? shotTime(date,cycles[key].time) : null;
      logged[key] = values.map((v,h)=>{
        if (!v) return null;
        const at = noteTime(row,h ? c.time+h : c.bg,v,now,h ? 'mid_cycle' : 'preshot',shot,key);
        return at ? at.getTime() : null;
      });
    }
    days.push({date,...(report ? {remarks:row.values[30] || ""} : {}),cycles,logged,extra:row.extra||[],vialOpened:vial.openings.includes(date)});
  }
  const remarks = rows.find(r=>r.date===today)?.values[30] || '';
  return reply(true,'Recent sheet entries.',{date:today,days,remarks,...(report ? {report:true} : {})});
}
function cycleValues(row) {
  const cycles = {};
  for (const [key,c] of Object.entries(CYCLES)) {
    const v = row.values;
    cycles[key] = {glucose:v[c.bg-1],dose:v[c.dose-1],time:v[c.time-1],
      readings:v.slice(c.time,c.time+11)};
  }
  return cycles;
}
function todayStatus(row, summary = {}) {
  return reply(true,'Current sheet entries.',{date:row.date,cycles:cycleValues(row),...summary});
}
function doPost(e) {
  let client='', action='', stage='request', result;
  const started=Date.now();
  try {
    result = handleRequest(e, (who,what,step)=>{client=who;action=what;stage=step;});
    return result;
  } finally {
    if (client) {
      let success=false;
      try { success=JSON.parse(result.getContent()).success===true; } catch (_) {}
      console.log(JSON.stringify({client,action,success,stage,elapsedMs:Date.now()-started}));
    }
  }
}
function handleRequest(e, audit) {
  let lock, readOnly=false, stage='request';
  try {
    let p;
    try { p = JSON.parse(e.postData.contents); }
    catch (_) { return reply(false, 'Invalid request.'); }
    if (!p || typeof p !== 'object' || Array.isArray(p)) return reply(false, 'Invalid request.');
    const props=PropertiesService.getScriptProperties();
    const client=clientFor(p.token,props), secret=p.token;
    if (!client) return reply(false,'Unauthorized request.');
    if (!ACTIONS.includes(p.action)) return reply(false,'Unknown action.');
    // An old deployment must reject this envelope instead of recording at receipt time.
    const historical=p.action==='backdate';
    const action=historical?p.entry:p.action;
    if(historical){
      const allowed=client==='pwa' ? ['am_insulin','pm_insulin','am_preshot','pm_preshot','mid_cycle','remarks'] : ['am_skip','pm_skip'];
      if(!allowed.includes(action))return reply(false,'Not saved. Unsupported historical entry.');
    }else if(p.occurred_at!==undefined)return reply(false,'Not saved. Use the backdate action.');
    const mark = step => { stage=step; audit(client,action,step); };
    mark('authorized');
    // Only these actions may proceed without exclusive spreadsheet access.
    readOnly = ['today','last_glucose','last_insulin','care_week'].includes(action);
    if (client==='pwa' && p.action.endsWith('_skip')) return reply(false,'Action not allowed.');
    mark('lock');
    lock = LockService.getScriptLock();
    if (!lock.tryLock(readOnly ? 1500 : 10000)) {
      return reply(false, readOnly ? 'Sheet busy. Refresh in a moment.' : 'Sheet busy. Nothing saved by this request. Check the sheet before retrying.');
    }
    mark('rate_limit');
    if (!admit(props,client,Date.now())) return reply(false,"Too many requests. Wait one minute.");
    if (action==='notifications') {
      if (client!=='pwa') return reply(false,'Unauthorized request.');
      return notificationSettings_(props,p);
    }
    if (readOnly) {
      lock.releaseLock();
      lock=null;
    }
    mark('open');
    const ss = SpreadsheetApp.openById(spreadsheetId());
    const received = new Date();
    const now = historical ? eventInstant_(p,received,action) : received;
    const today = day(now);
    const when = historical ? 'on '+today : 'today';
    mark(readOnly ? 'read' : 'record');
    // Compare after obtaining the lock. Siri and older Workers omit this field.
    if (p.expected_date !== undefined && p.expected_date !== day(received))
      return reply(false,'The sheet date changed. Nothing saved. Review the date before logging.');
    if (action === 'care_week' && client === 'pwa') return careWeek(ss, now, p.days, p.report === true);
    if (action === 'last_insulin') return lastInsulin(ss, now);
    if (action === 'last_glucose') return lastGlucose(ss, now);
    if (action === 'mid_cycle') return midCycle(ss, received, p, secret, historical ? now : null);
    if (action === 'today' && p.summary === true) return overview(ss, now);
    if (action === 'today') return todayStatus(findRow(ss,today));
    if (action === 'remarks') return appendRemark(findRow(ss,today),p.value,now,p.request_id,historical?received:null);
    if (!['am_preshot','pm_preshot','am_insulin','pm_insulin','am_skip','pm_skip'].includes(action)) fail('Unknown action.');
    const row = findRow(ss, today, historical);
    const cycle = action.startsWith('am_') ? 'am' : 'pm';
    const c = CYCLES[cycle];
    const label = cycle.toUpperCase();
    if(historical && action.endsWith('_preshot')){
      const clock=row.values[c.time-1];
      const shot=shotTime(today,clock);
      if(clock && (!shot || now>shot || !clock.trim().toUpperCase().endsWith(label)))
        fail('Not saved. Check the pre-shot time against the injection.');
    }
    if (action === 'am_preshot' || action === 'pm_preshot') {
      return writeGlucose(row, c.bg, glucose(p.value), `${cycleName(cycle)} pre-shot`, now, 'preshot',ss,today+' '+label,0,'','',null,historical?received:null);
    }
    if (action === 'am_insulin' || action === 'pm_insulin' || action === 'am_skip' || action === 'pm_skip') {
      // Log ONLY after administration, or after deciding to skip.
      const skip = action.endsWith('_skip');
      const dose = skip ? 'SKIP' : positive(p.value, 'Insulin dose');
      const pair = row.sheet.getRange(row.number, physicalColumn(row,c.dose), 1, row.compact?1:2);
      checkDestination(pair);
      const priorNote=row.compact ? pair.getNote() : '';
      if (!pair.isBlank()) {
        const [oldDose, oldTime] = row.compact
          ? [String(pair.getValue()),doseClock(priorNote,today,cycle,pair.getValue())]
          : pair.getDisplayValues()[0];
        const same = skip ? /^skip$/i.test(oldDose.trim()) && !oldTime.trim() :
          oldDose.trim() !== '' && Number(oldDose) === dose &&
          !!shotTime(today,oldTime) && (historical?+shotTime(today,oldTime)===+now:shotTime(today,oldTime)<=now) && oldTime.trim().toUpperCase().endsWith(label);
        const existing = oldDose || oldTime ? describeInsulin(oldDose, oldTime) : 'occupied by a formula or hidden value';
        return reply(false, `${same ? 'Already recorded' : 'Not saved'}: ${historical?today:"today's"} ${cycleName(cycle).toLowerCase()} insulin entry is ${existing}. No new entry was made. Check the sheet before changing it.`, {already_recorded: same});
      }
      const clock = Utilities.formatDate(now, timezone(), 'h:mm a');
      if(historical&&!skip){
        const pre=noteTime(row,c.bg,row.values[c.bg-1],received,'preshot',null,cycle);
        if(pre && pre.getTime()>now.getTime()+59999)fail('Not saved. The pre-shot time is later than this injection. Check the sheet.');
      }
      const auditLine=historical?entryAudit_(now,received):'';
      if (!skip && !clock.endsWith(label)) fail(`It is ${clock}. The ${label} shortcut does not match the current half of the day. Log manually if this is an unusual schedule.`);
      if (row.compact) {
        if(doseClock(priorNote,today,cycle,''))fail('Check the existing shot note before recording insulin.');
        const note=[priorNote,skip?'':SHOT_PREFIX+today+' '+label+' '+dose+' U at '+clock,auditLine].filter(Boolean).join('\n');
        checkDestination(pair);
        if(!pair.isBlank()||pair.getNote()!==priorNote)fail('Insulin cell changed. Check the sheet.');
        pair.setValue(dose);
        if(!skip||historical){
          if(pair.getNote()!==priorNote)fail('Shot note changed. Check the Units cell before retrying.');
          pair.setNote(note);
        }
        SpreadsheetApp.flush();
        if(pair.getValue()!==dose || (!skip && doseClock(pair.getNote(),today,cycle,dose)!==clock))
          fail('Insulin save unconfirmed. Check the Units cell and note before retrying.');
        return reply(true,skip ? `${cycleName(cycle)} insulin marked as skipped ${when}.` :
          `Recorded ${dose} units for ${cycleName(cycle).toLowerCase()} insulin at ${clock} ${when}.`);
      }
      checkDestination(pair);
      if(!pair.isBlank())fail('Insulin cells changed. Check the sheet.');
      const units=historical?row.sheet.getRange(row.number,c.dose):null;
      const before=units?units.getNote():'';
      if (skip) {
        pair.setValues([['SKIP', '']]);
      } else {
        const minutes = Number(Utilities.formatDate(now, timezone(), 'H')) * 60 + Number(Utilities.formatDate(now, timezone(), 'm'));
        // Preserve the template's formatting. Time-formatted cells retain
        // numeric sheet times. General cells get the explicit AM/PM label.
        const format=row.sheet.getRange(row.number,c.time).getNumberFormat();
        const numeric=/h+:mm(?::ss)?\s*am\/pm/i.test(format);
        pair.setValues([[dose, numeric ? minutes / 1440 : "'"+clock]]);
      }
      SpreadsheetApp.flush();
      if(units)appendAudit_(units,before,auditLine);
      const saved = pair.getDisplayValues()[0];
      return reply(true, skip ? `${cycleName(cycle)} insulin marked as skipped ${when}.` : `Recorded ${saved[0]} units for ${cycleName(cycle).toLowerCase()} insulin at ${saved[1]} ${when}.`);
    }
    fail('Unknown action.');
  } catch (err) {

    if (err && err.userSafe) return reply(false,err.message);
    if (stage==='open') return reply(false,'Could not open the spreadsheet. Check the script configuration and access.');
    if (readOnly) return reply(false,'Could not read the spreadsheet. Refresh or check the sheet.');
    return reply(false,'Unable to complete the request. Check the spreadsheet before retrying.');
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function ambiguousHour_(at){
  const local=t=>Utilities.formatDate(t,timezone(),'yyyy-MM-dd HH:mm');
  return [-3600000,3600000].some(delta=>local(new Date(at.getTime()+delta))===local(at));
}
function eventInstant_(p,received,action){
  const at=new Date(p.occurred_at);
  if(typeof p.occurred_at!=='string'||!Number.isFinite(+at)||at.toISOString()!==p.occurred_at||
     at.getUTCSeconds()||at.getUTCMilliseconds()||at>received||ambiguousHour_(at))
    fail('Not saved. Choose an unambiguous past time.');
  if(timezone()!=='America/Los_Angeles'||day(at)!==p.event_date)
    fail('Not saved. Verify the Pacific date and time.');
  if(/^(am|pm)_/.test(action)&&Utilities.formatDate(at,timezone(),'a')!==action.slice(0,2).toUpperCase())
    fail('Not saved. The time does not match the selected morning or evening entry.');
  if(action.endsWith('_insulin')&&p.confirmed_at!==p.occurred_at)
    fail('Not saved. Confirm the actual injection time.');
  return at;
}
function entryAudit_(at,received){
  return 'Pastry Protocol event: '+at.toISOString()+' recorded '+received.toISOString();
}
function appendAudit_(cell,prior,line){
  if(cell.getNote()!==prior)fail('Entry note changed. Verify the sheet before retrying.');
  cell.setNote([prior,line].filter(Boolean).join('\n'));
}
function day(d) { return Utilities.formatDate(d, timezone(), 'yyyy-MM-dd'); }
function previousDay(d) {
  const utc = new Date(d + 'T12:00:00Z');
  utc.setUTCDate(utc.getUTCDate() - 1);
  return utc.toISOString().slice(0, 10);
}
function cycleName(cycle) { return cycle === 'am' ? 'Morning' : 'Evening'; }
function dateLabel(date, now) {
  const today = day(now);
  if (date === today) return 'today';
  if (date === previousDay(today)) return 'yesterday';
  return 'on ' + Utilities.formatDate(new Date(date + 'T12:00:00Z'), timezone(),
    date.slice(0,4) === today.slice(0,4) ? 'MMMM d' : 'MMMM d, yyyy');
}
function describeInsulin(dose, clock) {
  if (/^skip$/i.test(String(dose).trim()) || (String(dose).trim() && Number(dose) === 0)) {
    return clock ? `skipped, with a time of ${clock} also entered` : 'marked as skipped';
  }
  return `${dose ? dose + ' units' : 'missing a dose'}${clock ? ' at ' + clock : ', with no time recorded'}`;
}
function ageWarning(time, now) {
  const hours = (now - time) / 3600000;
  if (hours < 24) return '';
  const days = Math.floor(hours / 24);
  return ` This record is ${days} ${days === 1 ? 'day' : 'days'} old. The log may be out of date.`;
}
function fail(message) { const e = new Error(message); e.userSafe = true; throw e; }
function reply(success, message, extra = {}) {
  return ContentService.createTextOutput(JSON.stringify({ success, message, ...extra }))
    .setMimeType(ContentService.MimeType.JSON);
}
function positive(v, label) {
  if ((typeof v !== 'number' && typeof v !== 'string') || String(v).trim() === '' || (typeof v === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v.trim())) || !Number.isFinite(Number(v)) || Number(v) <= 0) fail(`Invalid ${label}.`);
  return Number(v);
}
function glucose(v) {
  const n = positive(v, 'glucose reading');
  if (!Number.isSafeInteger(n)) fail('Glucose must be a whole number in milligrams per deciliter.');
  return n;
}
// Read both FDSG templates into the original 31 logical slots. No structural
// edits to annual sheets. Map logical slots back only at the sheet boundary.
const HOURS=Array.from({length:11},(_,i)=>'+'+(i+1));
const FULL_HEADER=['date','amps','units','time',...HOURS,'pmps','units','time',...HOURS,'weight(lbs)','remarks'];
const COMPACT_HEADER=['date','amps','units',...HOURS,'pmps','units',...HOURS,'remarks'];
// One-based column numbers. Zero placeholders denote the absent Time
// and Weight cells, which must never be used as write destinations.
const COMPACT_COLUMNS=[1,2,3,0,...HOURS.map((_,i)=>4+i),15,16,0,...HOURS.map((_,i)=>17+i),0,28];
function physicalColumn(row,col) {
  const target=row.compact ? COMPACT_COLUMNS[col-1] : col;
  if (!target) fail('Missing sheet column. Check the layout.');
  return target;
}
function yearSheet(ss, year, required = true, layout = {}) {
  const sheet = ss.getSheetByName(String(year));
  if (!sheet) {
    if (required) fail(`No tab named ${year}. Create the annual tab before logging.`);
    return null;
  }
  const width=Math.min(sheet.getMaxColumns(),31);
  const h=sheet.getRange(HEADER,1,1,width).getDisplayValues()[0].map(v=>v.toLowerCase().replace(/\s/g,''));
  const matches=expected=>expected.every((v,i)=>h[i]===v);
  layout.compact=matches(COMPACT_HEADER);
  if (!layout.compact && !matches(FULL_HEADER)) fail(`The ${year} tab layout does not match the expected glucose log.`);
  return sheet;
}
function cellDay(raw, display, sheetZone) {
  if (raw instanceof Date) return Utilities.formatDate(raw, sheetZone, 'yyyy-MM-dd');
  const s = String(display).trim();
  if (!s) return '';
  for (const format of ['MMM d, yyyy', 'yyyy-MM-dd', 'M/d/yyyy']) {
    try {
      // Reject mismatched formats rather than relying on lenient parsing.
      if (format === 'MMM d, yyyy' && !/^[A-Za-z]{3} \d{1,2}, \d{4}$/.test(s)) continue;
      if (format === 'yyyy-MM-dd' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
      if (format === 'M/d/yyyy' && !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) continue;
      const parsed = Utilities.parseDate(s, timezone(), format);
      const normalized = format === 'M/d/yyyy' ? s.replace(/\b0(\d)(?=\/)/g, '$1') :
        format === 'MMM d, yyyy' ? s.replace(/ 0(\d),/, ' $1,') : s;
      if (Utilities.formatDate(parsed, timezone(), format) !== normalized) continue;
      return day(parsed);
    } catch (_) {}
  }
  return '';
}
// The annual template puts a banner in B and the opening date in A on
// the next physical row. Remarks and calculated dates are not markers.
function vialStart(raw,labels,zone,today,openings) {
  let latest='';
  for(let i=0;i<raw.length;i++){
    if (!/^new\s+lantus\s+vial\s+opened[.!]*$/i.test(String(raw[i][1]||'').trim())) continue;
    if (!raw[i+1]) { if(openings)continue; return null; }
    const date=cellDay(raw[i+1][0],labels ? labels[i+1][0] : raw[i+1][0],zone);
    if (!date) { if(openings)continue; return null; }
    if (openings && date<=today) openings.push(date);
    if (date<=today && date>latest) latest=date;
  }
  return latest;
}
function previousVial(ss,year,today) {
  try {
    const sheet=yearSheet(ss,year,false);
    if (!sheet || sheet.getLastRow()<FIRST) return null;
    const range=sheet.getRange(FIRST,1,sheet.getLastRow()-FIRST+1,2);
    return vialStart(range.getValues(),null,ss.getSpreadsheetTimeZone(),today);
  } catch (_) {
    // An unavailable older tab must not block today's dashboard.
    return null;
  }
}
function rowsForYear(ss, year, required = true, includeNotes = false, window = null, vial = null) {
  const layout={};
  const sheet = yearSheet(ss, year, required, layout);
  const width=layout.compact?28:31;
  if (!sheet) return [];
  const count = sheet.getLastRow() - FIRST + 1;
  if (count <= 0) return [];
  // Scan the date column to preserve duplicate detection even on unsorted tabs.
  const dates = sheet.getRange(FIRST, 1, count, vial ? 2 : 1);
  const raw = dates.getValues();
  const sheetZone = raw.some(r=>r[0] instanceof Date) ? ss.getSpreadsheetTimeZone() : null;
  const labels = window && raw.some(r=>r[0] && !(r[0] instanceof Date)) ? dates.getDisplayValues() : null;
  if (vial && vial.openings) vialStart(raw,labels,sheetZone,window.to,vial.openings);
  else if (vial && vial.opened==='') vial.opened=vialStart(raw,labels,sheetZone,window.to);
  const full = window ? null : sheet.getRange(FIRST,1,count,width);
  const shown = full ? full.getDisplayValues() : null;
  const seen = new Set(), rows = [];
  raw.forEach(([value],i)=>{
    const date = cellDay(value,shown ? shown[i][0] : labels ? labels[i][0] : '',sheetZone);
    if (!date || !date.startsWith(String(year)+'-')) return;
    if (seen.has(date)) fail(`Duplicate date ${date} in the ${year} tab.`);
    seen.add(date);
    if (!window || (date>=window.from && date<=window.to)) rows.push({sheet,number:FIRST+i,date});
  });
  if (!rows.length) return [];
  const first = full ? FIRST : rows[0].number;
  const range = full || sheet.getRange(first,1,rows[rows.length-1].number-first+1,width);
  const values = shown || range.getDisplayValues();
  const notes = includeNotes || layout.compact ? range.getNotes() : null;
  const rawCompact=layout.compact ? range.getValues() : null;
  return rows.map(row=>{
    const i = row.number-first;
    if (layout.compact) {
      const expand=cells=>COMPACT_COLUMNS.map(col=>col ? cells[col-1] : '');
      const v=expand(values[i]),n=expand(notes[i]);
      for(const [key,c] of Object.entries(CYCLES)){
        const dose=rawCompact[i][COMPACT_COLUMNS[c.dose-1]-1];
        if(typeof dose==='number')v[c.dose-1]=String(dose);
        v[c.time-1]=doseClock(n[c.dose-1],row.date,key,v[c.dose-1]);
      }
      return {...row,compact:true,values:v,notes:includeNotes?n:null};
    }
    return {...row,values:values[i],notes:notes ? notes[i] : null};
  });
}
// Keep the numeric dose in Units. The associated note contains only a
// human-readable local time and the fields needed to reject stale notes.
const SHOT_PREFIX='Pastry Protocol shot: ';
function doseClock(note,date,key,dose) {
  const entries=String(note||'').split('\n').filter(x=>x.startsWith(SHOT_PREFIX));
  if(!entries.length)return '';
  const match=entries[0].slice(SHOT_PREFIX.length).match(/^(\d{4}-\d{2}-\d{2}) (AM|PM) (\S+) U at ((?:[1-9]|1[0-2]):[0-5]\d (AM|PM))$/);
  if(entries.length!==1||!match||match[1]!==date||match[2]!==key.toUpperCase()||
     match[5]!==match[2]||!(Number(dose)>0)||match[3]!==String(Number(dose)))return 'Check dose note';
  return match[4];
}
function checkDestination(range) {
  if(range.isPartOfMerge() || range.getFormulas()[0].some(Boolean))
    fail('Not saved. The destination is merged or contains a formula. Check the sheet.');
}
function findRow(ss, date, notes=false) {
  const row = rowsForYear(ss, date.slice(0,4),true,notes).find(r=>r.date===date);
  if (!row) fail(`No row for ${date}. Nothing saved.`);
  return row;
}
function history(ss, now, includeNotes = false, days = 0, vial = null) {
  const today = day(now), year = Number(today.slice(0,4));
  let from=today;
  for(let i=1;i<days;i++) from=previousDay(from);
  const window=days ? {from,to:today} : null;
  const rows=rowsForYear(ss,year,false,includeNotes,window,vial);
  if (!window || Number(from.slice(0,4))<year) {
    rows.push(...rowsForYear(ss,year-1,false,includeNotes,window,vial));
  } else if (vial && vial.opened==='') {
    vial.opened=previousVial(ss,year-1,today);
  }
  return rows.filter(r=>r.date <= today).sort((a,b)=>b.date.localeCompare(a.date));
}
function dashboardHistory(ss,now,vial) {
  const rows=history(ss,now,true,7,vial);
  const today=day(now);
  if (!rows.some(r=>r.date===today)) return rows;
  // Reserve two dates for overnight glucose ordering. Skips need earlier
  // shot context, so use full history if the window contains only skips.
  let threshold=today;
  for(let i=0;i<4;i++) threshold=previousDay(threshold);
  const enoughGlucose=rows.some(r=>r.date>=threshold &&
    Object.values(CYCLES).some(c=>r.values[c.bg-1].trim() || r.values.slice(c.time,c.time+11).some(v=>v.trim())));
  const enoughInsulin=rows.some(r=>Object.values(CYCLES).some(c=>{
    const dose=r.values[c.dose-1].trim();
    return dose && !/^skip$/i.test(dose) && Number(dose)>0;
  }));
  return enoughGlucose && enoughInsulin ? rows : history(ss,now,true);
}
// Preserve existing notes. Metadata binds a timestamp to the date, column and
// value so an obviously changed or moved entry does not reuse the old timestamp.
function readingNote(row, col, value, measured, kind) {
  return `Siri Logger v2: ${JSON.stringify({date:row.date,col:physicalColumn(row,col),value,at:measured.toISOString(),kind})}`;
}
// Annual cells remain authoritative for first readings. Only Additional
// rows supplement them. Never put a token or a confirmation in the sheet.
const READING_HEADER=['Logged at','Glucose (mg/dL)','Sheet cycle','Hour','Elapsed minutes','Entry','Logged (epoch ms)'];
function readingLog(ss,create=false) {
  let sheet=ss.getSheetByName('Readings');
  if (!sheet && create) {
    sheet=ss.insertSheet('Readings');
    sheet.getRange(1,1,1,READING_HEADER.length).setValues([READING_HEADER]);
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1,180);
    sheet.setColumnWidth(3,145);
    sheet.setColumnWidth(7,150);
    sheet.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
    sheet.getRange('C2:C').setNumberFormat('@');
  }
  if (!sheet) return null;
  const last=sheet.getLastRow();
  const rows=sheet.getRange(1,1,Math.max(1,last),READING_HEADER.length).getValues();
  if (READING_HEADER.some((name,i)=>rows[0][i]!==name))
    fail('Not saved or read. Check the Readings tab headers before continuing.');
  return {sheet,rows:rows.slice(1)};
}
function appendReading(log,measured,value,cycle,hour,minutes,type,received=null) {
  // Column A is the audit time. The epoch column orders measurements.
  log.sheet.appendRow([received||measured,value,cycle,hour,minutes,type,measured.getTime()]);
  SpreadsheetApp.flush();
}
function withReadings(ss,rows,now) {
  const log=readingLog(ss);
  if (!log) return rows;
  const index=new Map(rows.map(row=>[row.date,row]));
  const seen=new Set();
  for (const [,value,cycle,hour,minutes,type,at] of log.rows) {
    if (type!=='Additional') continue;
    const match=/^(\d{4}-\d{2}-\d{2}) (AM|PM)$/.exec(cycle);
    const row=match && index.get(match[1]);
    if (!row) continue;
    if (!Number.isSafeInteger(value)||value<1||!Number.isInteger(hour)||hour<1||hour>11||
        !Number.isInteger(minutes)||Math.round(minutes/60)!==hour||
        !Number.isSafeInteger(at)||at<=0||at>now.getTime()||
        (day(new Date(at))!==row.date && previousDay(day(new Date(at)))!==row.date))
      fail('Check the Readings tab. A repeat reading could not be verified.');
    const id=cycle+' '+at;
    if (seen.has(id)) fail('Check for duplicate entries in Readings.');
    seen.add(id);
    if (!row.extra) row.extra=[];
    row.extra.push({key:match[2].toLowerCase(),hour,value,at,minutes});
  }
  return rows;
}
function writeGlucose(row,col,value,label,measured,kind,ss,cycle,hour=0,minutes='',detail='',log=null,received=null) {
  const cell = row.sheet.getRange(row.number, physicalColumn(row,col));
  checkDestination(cell);
  if (!cell.isBlank()) {
    const old = cell.getDisplayValue();
    const same = old.trim() !== '' && Number(old) === value;
    return reply(false, `${same ? 'Already recorded' : 'Not saved'}: ${label} contains ${old || 'a formula'}. No new reading was saved.`, {already_recorded:same});
  }
  const target=log || readingLog(ss,true);
  checkDestination(cell);
  if (!cell.isBlank()) return reply(false,'Not saved. The glucose cell changed. Check the sheet.');
  const humanNote = received ? 'Measured '+Utilities.formatDate(measured,timezone(),'yyyy-MM-dd h:mm a')+' local time.\n'+entryAudit_(measured,received) : detail || `Siri logged: ${Utilities.formatDate(measured,timezone(),'yyyy-MM-dd h:mm a')} local time (logging time, not independently verified measurement time).`;
  const prior=cell.getNote();
  const note = [prior, humanNote, readingNote(row,col,value,measured,kind)].filter(Boolean).join('\n');
  cell.setValue(value);
  if(cell.getNote()!==prior)fail('Reading note changed. Check the annual cell before retrying.');
  cell.setNote(note);
  SpreadsheetApp.flush();
  // The tabs cannot be committed atomically. Never retry an ambiguous append.
  try {
    appendReading(target,measured,value,cycle,hour,minutes,'Annual',received);
  } catch (_) {
    return reply(true,label+' saved in the annual tab. Check Readings because its copy is unconfirmed. Do not log again.');
  }
  return reply(true, `${label} of ${cell.getDisplayValue()} saved${kind === 'mid_cycle' && row.date !== day(measured) ? ' to the previous day’s cycle' : ''}.`);
}
function noteTime(row, col, value, now, kind, shot, cycle) {
  const note = row.notes ? row.notes[col-1] : '';
  const records = String(note || '').split('\n').filter(x=>x.startsWith('Siri Logger v2: '));
  if (!records.length) return null;
  try {
    const m = JSON.parse(records[records.length-1].slice('Siri Logger v2: '.length));
    const at = new Date(m.at);
    if (m.date !== row.date || m.col !== physicalColumn(row,col) || m.value !== Number(value) || m.kind !== kind ||
        !Number.isFinite(at.getTime()) || at > now) return null;
    if (kind === 'preshot') {
      // Backfilled pre-shots may be logged much later than measured. Do not
      // rank them by log time if the recorded shot already happened or the
      // log time falls in the opposite half of the day.
      if (day(at) !== row.date || !Utilities.formatDate(at,timezone(),'a').endsWith(cycle.toUpperCase()) ||
          (shot && at.getTime() > shot.getTime()+59999)) return null;
    } else if (day(at) !== row.date && previousDay(day(at)) !== row.date) return null;
    return at;
  } catch (_) { return null; }
}
// Older v1 notes include a time but not the glucose value. Use those for
// estimated ordering only; the value may have been manually edited since.
function legacyMidTime(row, col, now) {
  const note = row.notes ? row.notes[col-1] : '';
  if (String(note || '').includes('Siri Logger v2: ')) return null;
  const matches = [...String(note || '').matchAll(/^Siri reading: (\d{4}-\d{2}-\d{2}) (\d{1,2}:\d{2} [AP]M) local time;/gm)];
  if (!matches.length) return null;
  const m = matches[matches.length-1];
  const at = shotTime(m[1],m[2]);
  if (!at || at > now || (m[1] !== row.date && previousDay(m[1]) !== row.date)) return null;
  return at;
}
function shotTime(date, text) {
  const m = String(text).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (!m || Number(m[1])<1 || Number(m[1])>12 || Number(m[2])>59 || Number(m[3]||0)>59) return null;
  try {
    const canonical = `${Number(m[1])}:${m[2]} ${m[4].toUpperCase()}`;
    const d = Utilities.parseDate(`${date} ${canonical}`, timezone(), 'yyyy-MM-dd h:mm a');
    // Reject nonexistent local times (e.g. spring-forward gap).
    return Utilities.formatDate(d,timezone(),'yyyy-MM-dd h:mm a') === `${date} ${canonical}` ? d : null;
  } catch (_) { return null; }
}
function events(rows, now, latestOnly = false) {
  const result = [];
  for (const row of rows) {
    for (const cycle of ['pm','am']) {
      const c = CYCLES[cycle];
      const dose = row.values[c.dose-1].trim();
      const clock = row.values[c.time-1].trim();
      if (!dose && !clock) continue;
      const skip = /^skip$/i.test(dose) || (dose !== '' && Number(dose)===0);
      const time = shotTime(row.date, clock);
      const valid = !skip && Number.isFinite(Number(dose)) && Number(dose)>0 && time && time<=now && clock.toUpperCase().endsWith(cycle.toUpperCase());
      result.push({row,cycle,dose,clock,skip,time,valid});
      // A skip needs the nearest prior non-skip or inconsistent record.
      if (latestOnly && (!skip || clock)) return result;
    }
  }
  return result;
}
function resultData(success,message) { return {success,message}; }
function lastInsulin(ss, now) {
  const result = insulinSummary(history(ss,now),now);
  return reply(result.success,result.message);
}
function lastGlucose(ss, now) {
  const result = glucoseSummary(withReadings(ss,history(ss,now,true),now),now);
  return reply(result.success,result.message);
}
// Share a single sheet snapshot across all three dashboard sections.
function overview(ss, now) {
  const vial={opened:''};
  const rows = withReadings(ss,dashboardHistory(ss,now,vial),now);
  const date = day(now);
  const row = rows.find(r=>r.date===date);
  if (!row) fail(`No row for ${date}. Check the annual tab.`);
  const preshotTimes={};
  for (const [key,c] of Object.entries(CYCLES)) {
    const value=row.values[c.bg-1];
    if (!value) continue;
    const shot=shotTime(date,row.values[c.time-1]);
    const at=noteTime(row,c.bg,value,now,'preshot',shot,key);
    if (at) preshotTimes[key]=Utilities.formatDate(at,timezone(),'h:mm a');
  }
  return todayStatus(row, {
    diagnostics: {version:SCRIPT_RELEASE, layout:row.compact?'compact':'full'},
    preshotTimes,
    vialOpened:vial.opened || null,
    glucose: glucoseSummary(rows, now),
    insulin: insulinSummary(rows, now)
  });
}
function insulinSummary(rows, now) {
  const list = events(rows,now,true);
  const latest = list[0];
  if (!latest) return resultData(false,'No insulin entries found in this year or last year.');
  const label = `${cycleName(latest.cycle).toLowerCase()} cycle ${dateLabel(latest.row.date,now)}`;
  if ((!latest.skip && !latest.valid) || (latest.skip && latest.clock)) return resultData(false, `Latest insulin entry is incomplete or inconsistent: ${label}, ${describeInsulin(latest.dose,latest.clock)}. Check the sheet.`);
  if (!latest.skip) return resultData(true, `Last recorded insulin was ${latest.dose} units at ${latest.clock} ${dateLabel(latest.row.date,now)}.${ageWarning(latest.time,now)}`);
  const earlier = list.find(x=>!x.skip || x.clock);
  const prior = earlier && earlier.valid ? ` Previous recorded shot: ${earlier.dose} units at ${earlier.clock} ${dateLabel(earlier.row.date,now)}.${ageWarning(earlier.time,now)}` : ' Previous shot could not be verified.';
  return resultData(true, `Latest insulin entry: ${label} was skipped.${prior}`);
}
function glucoseSummary(rows, now) {
  const items=[];
  // history() is newest first. A PM cycle or verified note may extend into
  // the next day. Keep two earlier dates for overnight and DST overlap.
  let cutoff='';
  for (const row of rows) {
    if (cutoff && row.date < cutoff) break;
    for (const r of row.extra||[]) {
      if (!cutoff) cutoff=previousDay(previousDay(row.date));
      items.push({value:r.value,order:r.at,estimate:r.at,at:new Date(r.at),
        label:r.key.toUpperCase()+' plus '+r.hour,date:row.date,hour:r.hour});
    }
    for (const cycle of ['am','pm']) {
      const c=CYCLES[cycle], label=cycle.toUpperCase();
      if (!row.values[c.bg-1].trim() && !row.values.slice(c.time,c.time+11).some(v=>v.trim())) continue;
      const shot=shotTime(row.date,row.values[c.time-1]);
      const validShot=shot && row.values[c.time-1].toUpperCase().trim().endsWith(label) && shot<=now ? shot : null;
      const base=validShot || shotTime(row.date,cycle==='am'?'7:00 AM':'7:00 PM');
      if (!base) continue;
      for (let hour=0;hour<=11;hour++) {
        const col=hour===0?c.bg:c.time+hour;
        const value=row.values[col-1].trim();
        if (!value) continue;
        const at=noteTime(row,col,value,now,hour?'mid_cycle':'preshot',validShot,cycle);
        // Historical entries have no verified measurement timestamp. Retain
        // their original cycle order, but never report a guessed future time.
        const legacy=hour ? legacyMidTime(row,col,now) : null;
        const estimate=legacy ? legacy.getTime() : base.getTime()+hour*3600000;
        // A repeat is later than the original in its slot, even when a
        // manually entered original has only a rounded time.
        if (!at && row.extra?.some(r=>r.key===cycle && r.hour===hour)) continue;
        const order=at ? at.getTime() : Math.min(estimate,now.getTime());
        if (!cutoff) cutoff=previousDay(previousDay(row.date));
        items.push({value,order,estimate,at,canEstimate:!!(legacy || validShot),label:hour?`${label} plus ${hour}`:`${cycleName(cycle)} pre-shot`,date:row.date,hour});
      }
    }
  }
  items.sort((a,b)=>b.order-a.order || b.estimate-a.estimate);
  const x=items[0];
  if (!x) return resultData(false,'No glucose entries found.');
  return resultData(true, glucoseMessage(x,now));
}
function glucoseMessage(x, now) {
  const time = x.at || (x.canEstimate && x.estimate <= now.getTime() ? new Date(x.estimate) : null);
  const prefix = `Last glucose reading was ${x.value} at ${x.label}`;
  if (!time) return `${prefix} ${dateLabel(x.date,now)}. Time unknown.`;
  const format = Utilities.formatDate(time,timezone(),'m') === '0' ? 'h a' : 'h:mm a';
  const clock = Utilities.formatDate(time,timezone(),format);
  return `${prefix}, ${x.at ? 'logged at' : 'around'} ${clock} ${dateLabel(day(time),now)}.${x.at ? ageWarning(x.at,now) : ''}`;
}
function midTarget(ss, now, measured, historical=false, received=now) {
  const today=day(now), yesterday=previousDay(today);
  const rows=history(ss,now,false,historical?2:0).filter(r=>r.date===today || r.date===yesterday);
  if(historical&&!rows.some(r=>r.date===today))fail('Not saved. Check the sheet row for the measurement date.');
  const list=events(rows,received);
  // Look back from the reading. Later injections cannot own this measurement.
  const shot=historical ? list.find(e=>{
    if(e.row.date===today&&e.cycle==='pm'&&Utilities.formatDate(measured,timezone(),'a')==='AM')return false;
    return !e.valid||e.time<=measured;
  }):list[0];
  if(historical&&(!shot?.valid||ambiguousHour_(shot.time)))fail('Not saved. Check the injection and any skips before the reading.');
  if (!shot || !shot.valid) fail('No recent complete, non-skipped insulin entry. Check the sheet; mid-cycle reading not saved.');
  const elapsedMs=measured.getTime()-shot.time.getTime();
  if (elapsedMs<0) fail('The reading was logged before the latest recorded shot. Start Mid Cycle again.');
  const minutes=Math.floor(elapsedMs/60000);
  const hour=Math.round(elapsedMs/3600000);
  if (hour<1 || hour>11) fail('Reading falls outside the plus 1 through plus 11 columns. Enter it manually.');
  return {row:shot.row,col:CYCLES[shot.cycle].time+hour,minutes,hour,cycle:shot.cycle,shot};
}
function signature(secret, payload) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload,secret));
}
function midCycle(ss, now, p, secret, occurred=null) {
  const value=glucose(p.value);
  const commit=p.stage==='commit';
  if (!commit && p.stage!=='preview') fail('Mid Cycle requires a preview and confirmation.');
  const measured=occurred || (commit ? new Date(p.measured_at) : now);
  const issued=occurred&&commit ? p.preview_at : now.getTime();
  if(occurred&&commit&&(p.measured_at!==occurred.toISOString()||!Number.isSafeInteger(issued)||issued>+now||now-issued>300000))
    fail('Mid-cycle confirmation expired. Start again.');
  if (!Number.isFinite(measured.getTime()) || measured>now || (!occurred && now-measured>300000)) fail('Mid-cycle confirmation expired. Start again.');
  const t=midTarget(ss,occurred||now,measured,!!occurred,now);
  const label=`${t.cycle.toUpperCase()} plus ${t.hour}`;
  const h=Math.floor(t.minutes/60), m=t.minutes%60;
  const elapsed=[h?`${h} ${h===1?'hour':'hours'}`:'',m?`${m} ${m===1?'minute':'minutes'}`:''].filter(Boolean).join(' and ') || 'less than a minute';
  const stamp=measured.toISOString();
  const cell=t.row.sheet.getRange(t.row.number,physicalColumn(t.row,t.col));
  if(cell.isPartOfMerge())fail('Check the merged reading cell. Nothing saved.');
  const occupied=!cell.isBlank();
  const old=occupied?cell.getDisplayValue().trim():'';
  if (occupied && (cell.getFormula() || !/^\d+$/.test(old) || !Number.isSafeInteger(+old) || +old<1))
    return reply(false,'Not saved. Check the existing '+label+' cell before logging.');
  const cycle=t.row.date+' '+t.cycle.toUpperCase();
  const log=readingLog(ss);
  const existing=log ? log.rows.filter(r=>r[2]===cycle && r[3]===t.hour) : [];
  if (existing.some(r=>r[6]===measured.getTime() || (occurred && Math.floor(r[6]/60000)===Math.floor(+measured/60000))))
    return reply(false,'Already recorded. Check Readings. No new reading was saved.',{already_recorded:true});
  const payload=JSON.stringify([stamp,value,t.row.sheet.getSheetId(),t.row.number,physicalColumn(t.row,t.col),t.shot.dose,t.shot.clock,old,existing.length]);
  const sig=signature(secret, occurred?JSON.stringify(['backdate',issued,cycle,payload]):payload);
  if (commit && p.confirmation!==sig) {
    if (occupied && +old===value) return reply(false,'Already recorded in this cell. Check both tabs. No new reading saved.',{already_recorded:true});
    fail('The reading or target changed. Check both tabs and start Mid Cycle again.');
  }
  if (!commit) {
    const question=occupied
      ? label+' already contains '+old+'. Keep it and save '+value+' as a separate test in Readings?'
      : 'Save to '+label+'?';
    const context=occurred?'Measured '+Utilities.formatDate(measured,timezone(),'yyyy-MM-dd h:mm a')+' PT. Sheet cycle '+cycle+'. ':'';
    return reply(true,context+'The reading is '+value+', '+elapsed+' after the '+cycleName(t.cycle).toLowerCase()+' shot. '+question,
      {measured_at:stamp,confirmation:sig,...(occurred?{preview_at:issued}:{})});
  }
  if (occupied) {
    const target=log || readingLog(ss,true);
    if (cell.getFormula() || cell.getDisplayValue().trim()!==old)
      return reply(false,'The reading or target changed. Check the sheet and start Mid Cycle again.');
    appendReading(target,measured,value,cycle,t.hour,t.minutes,'Additional',occurred?now:null);
    return reply(true,'Saved '+value+' separately in Readings for '+label+' '+dateLabel(t.row.date,now)+'. Kept '+old+' in the annual tab.');
  }
  const note='Reading logged '+Utilities.formatDate(measured,timezone(),'yyyy-MM-dd h:mm a')+' local time, '+elapsed+' after recorded injection ('+t.shot.clock+'). Rounded to +'+t.hour+'.';
  return writeGlucose(t.row,t.col,value,label,measured,'mid_cycle',ss,cycle,t.hour,t.minutes,note,log,occurred?now:null);
}

// Remarks are ordinary cell text, not Google Sheets cell notes.
function remarkText(value) {
  if (typeof value !== 'string') fail('Please dictate a text remark.');
  const text = value.trim();
  if (!text || text.length > 2000) fail('Remark must contain 1 to 2000 characters.');
  return text;
}
function appendRemark(row, value, now, requestId,received=null) {
  const text = remarkText(value);
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId))) fail('Invalid request ID.');
  const props=PropertiesService.getScriptProperties();
  const recent=JSON.parse(props.getProperty('REMARK_IDS')||'[]');
  if (requestId && recent.includes(requestId)) return reply(false,'This request was already processed. Check the sheet.',{already_recorded:true});
  const cell = row.sheet.getRange(row.number, physicalColumn(row,31));
  if(cell.isPartOfMerge())fail('Check the merged remarks cell. Nothing saved.');
  if (cell.getFormula()) fail('The remarks cell contains a formula. Add your remark manually.');
  const existing = cell.getValue();
  if(typeof existing!=='string')fail('Check the non-text remarks cell. Nothing saved.');
  const prior=received?cell.getNote():'';
  const line = Utilities.formatDate(now, timezone(), 'h:mm a') + ': ' + text;
  // The time prefix prevents dictated text from becoming a formula. Protect
  // existing literal text starting with '=' when rewriting the combined cell.
  const combined = existing ? existing + '\n' + line : line;
  if (combined.length > 50000) fail('The remarks cell is full. Add your remark manually.');
  // Reserve before writing. A timeout must never trigger a blind second append.
  if (requestId) props.setProperty('REMARK_IDS',JSON.stringify([...recent.slice(-49),requestId]));
  if(cell.getFormula()||cell.getValue()!==existing)fail('Remarks changed. Check the sheet before adding a note.');
  cell.setValue(combined.startsWith('=') ? "'" + combined : combined);
  SpreadsheetApp.flush();
  if (String(cell.getValue()) !== combined) fail('Could not verify the saved remark. Check the spreadsheet before retrying.');
  if(received)appendAudit_(cell,prior,entryAudit_(now,received));
  return reply(true, 'Remark saved for '+(received?day(now):'today')+'.');
}


// Run once in the editor as the owner. No device is enrolled by installation.
function installReminderClock() {
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const previous=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='checkReminders');
    if(!previous.length)ScriptApp.newTrigger('checkReminders').timeBased().everyMinutes(5).create();
    previous.slice(1).forEach(t=>ScriptApp.deleteTrigger(t));
    PropertiesService.getScriptProperties().setProperty('REMINDER_CLOCK','installed');
    console.log('Reminder clock installed. Enable alerts in Settings on the receiving device.');
  } finally {lock.releaseLock()}
}

function validReminders_(p) {
  return p && [0,15,30,60].includes(p.before) && typeof p.mark==='boolean' &&
    [0,15,30,60].includes(p.late) && [0,3,4,5,6,7].includes(p.mid) &&
    [0,28,30,60,90].includes(p.vial);
}
function validReceiver_(s) {
  // Browser push services only. No user-selected hosts, ports, redirects or query strings.
  return s && typeof s.endpoint==='string' && s.endpoint.length<1800 &&
    /^https:\/\/(?:web\.push\.apple\.com\/|fcm\.googleapis\.com\/(?:fcm\/send|wp)\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/)[a-zA-Z0-9_=-]+$/.test(s.endpoint) &&
    typeof s.keys?.auth==='string' && /^[\w-]{22}$/.test(s.keys.auth) &&
    typeof s.keys?.p256dh==='string' && /^B[\w-]{86}$/.test(s.keys.p256dh);
}
function notificationSettings_(props,p) {
  const op=p.operation;
  if(!['status','enable','disable','test'].includes(op))return reply(false,'Unknown notification request.');
  const saved=JSON.parse(props.getProperty('REMINDER_DEVICE')||'null');
  const same=!!saved && saved.sub.endpoint===p.receiver;
  if(op==='disable'){
    if(saved&&!same&&!p.allDevices)return reply(false,'This device is not registered.');
    props.deleteProperty('REMINDER_DEVICE');
    return reply(true,'Reminders turned off.');
  }
  if(!props.getProperty('REMINDER_CLOCK'))return reply(false,'Run installReminderClock in Apps Script first.');
  let seed=props.getProperty('REMINDER_SEED');
  if(!seed){
    if(op!=='status'||typeof p.seed!=='string'||!/^[-\w]{86}$/.test(p.seed))
      return reply(false,'Reopen Notifications to initialize delivery.');
    // Initial entropy comes from Worker Web Crypto. Never return the seed.
    seed=p.seed;
    props.setProperty('REMINDER_SEED',seed);
  }
  const keys=pushKeys_(seed);
  if(op==='status')return reply(true,'Ready.',{
    publicKey:keys.publicKey,enabled:same,other:!!saved&&!same,
    settings:same?saved.settings:null,delivery:same?saved.delivery||'':''
  });
  const now=Date.now();
  if(op==='test'){
    if(!same)return reply(false,'Save notifications on this device first.');
    if(now-(saved.tested||0)<30000)return reply(false,'Wait 30 seconds before another test.');
    saved.tested=now;
    props.setProperty('REMINDER_DEVICE',JSON.stringify(saved));
    const status=pushSend_(keys,saved.sub,'Your reminders are working. 🥐','test');
    return reply(status==='sent',status==='sent'?'Test accepted by the push service.':'Test failed. Check notification access and reconnect.');
  }
  const s=p.subscription, prefs=p.settings;
  if(!validReceiver_(s)||!validReminders_(prefs)||p.publicKey!==keys.publicKey)
    return reply(false,'Check the notification settings and device.');
  if(saved&&saved.sub.endpoint!==s.endpoint&&p.replace!==true)return reply(false,'Another device is already registered.');
  const sub={endpoint:s.endpoint,keys:{auth:s.keys.auth,p256dh:s.keys.p256dh}};
  const {before,mark,late,mid,vial}=prefs;
  props.setProperty('REMINDER_DEVICE',JSON.stringify({sub,settings:{before,mark,late,mid,vial},
    since:saved?.sub.endpoint===s.endpoint?saved.since:now,seen:saved?.seen||{},tested:saved?.tested||0}));
  return reply(true,'Reminders saved on this device.');
}

function dueReminders_(device,latest,opened,now) {
  const prefs=device.settings, due=[];
  if(prefs.vial && opened){
    const date=day(now);
    const days=(Date.parse(date+'T12:00:00Z')-Date.parse(opened+'T12:00:00Z'))/86400000;
    if(days===prefs.vial && Number(Utilities.formatDate(now,timezone(),'H'))>=9)
      due.push({kind:'vial',id:opened,body:'Croissant’s Lantus vial is '+days+' days old today. Opened '+
        Utilities.formatDate(new Date(opened+'T12:00:00Z'),'UTC','MMMM d')+'.'});
  }
  if(!latest||latest.skip||!latest.valid||!latest.time)return due;
  const start=latest.time.getTime();
  if(ambiguousHour_(latest.time))return due;
  // A late entry starts only reminders whose target is still ahead at save time.
  const note=latest.row?.notes?.[CYCLES[latest.cycle].dose-1]||'';
  let since=device.since;
  for(const line of note.split('\n')){
    const match=/^Pastry Protocol event: (\S+) recorded (\S+)$/.exec(line);
    if(match&&Date.parse(match[1])===start)since=Math.max(since,Date.parse(match[2]));
  }
  const minutes=Math.floor((now.getTime()-start)/60000);
  if(!Number.isFinite(minutes)||minutes<0||minutes>=1440)return due;
  const add=(kind,offset,body)=>{
    // Allow trigger jitter without backfilling a missed reminder hours later.
    if(minutes>=offset&&minutes<offset+10&&start+offset*60000>=since)
      due.push({kind,id:String(start),body});
  };
  const clock=t=>Utilities.formatDate(t,timezone(),'h:mm a');
  const shot=clock(latest.time);
  const period=shot.endsWith('AM')?'morning':'evening';
  const mark=new Date(start+720*60000);
  const next=clock(mark).endsWith('AM')?'morning':'evening';
  const hours=Math.floor(minutes/60),rest=minutes%60;
  const elapsed=hours+' hours'+(rest?' and '+rest+(rest===1?' minute':' minutes'):'');
  if(prefs.before&&minutes<720)add('before',720-prefs.before,
    'Croissant’s 12-hour mark is coming up at '+clock(mark)+'.');
  if(prefs.mark)add('mark',720,'It’s been '+elapsed+' since Croissant’s '+period+' shot at '+shot+'.');
  if(prefs.late)add('late',720+prefs.late,
    'No '+next+' shot logged yet. It’s been '+elapsed+' since her last recorded injection.');
  if(prefs.mid)add('mid',prefs.mid*60,'Time for Croissant’s +'+prefs.mid+' glucose check. Her '+period+' shot was at '+shot+'.');
  return due;
}

// Only a registered clock trigger reads the sheet. Never write care data here.
function checkReminders() {
  const props=PropertiesService.getScriptProperties();
  if(!props.getProperty('REMINDER_DEVICE'))return;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  let device,seed,due;
  try {
    device=JSON.parse(props.getProperty('REMINDER_DEVICE')||'null');
    if(!device||!validReceiver_(device.sub)||!validReminders_(device.settings))return;
    seed=props.getProperty('REMINDER_SEED');
    if(!seed)return;
    const now=new Date(),vial={opened:''};
    const rows=history(SpreadsheetApp.openById(spreadsheetId()),now,true,3,device.settings.vial?vial:null);
    if(!rows.some(r=>r.date===day(now)))return;
    const last=events(rows,now,true)[0];
    due=dueReminders_(device,last,vial.opened,now).filter(item=>device.seen[item.kind]!==item.id);
    if(!due.length)return;
    for(const item of due)device.seen[item.kind]=item.id;
    // Reserve before delivery so a timeout cannot trigger duplicate alerts.
    props.setProperty('REMINDER_DEVICE',JSON.stringify(device));
  } finally {lock.releaseLock()}
  const keys=pushKeys_(seed);
  for(const item of due){
    if(props.getProperty('REMINDER_DEVICE')!==JSON.stringify(device))return;
    const status=pushSend_(keys,device.sub,item.body,item.kind);
    if(!lock.tryLock(1000))return;
    try {
      if(props.getProperty('REMINDER_DEVICE')!==JSON.stringify(device))return;
      if(status==='expired'){props.deleteProperty('REMINDER_DEVICE');return}
      device.delivery=status;
      props.setProperty('REMINDER_DEVICE',JSON.stringify(device));
    } finally {lock.releaseLock()}
  }
}

function pushBytes_(s){return Uint8Array.from(Utilities.newBlob(s).getBytes())}
function pushSigned_(a){return Array.from(a,x=>x>127?x-256:x)}
function push64_(a){return Utilities.base64EncodeWebSafe(pushSigned_(a)).replace(/=+$/,'')}
function pushDecode_(s){return Uint8Array.from(Utilities.base64DecodeWebSafe(s+'='.repeat((4-s.length%4)%4)))}
function pushKeys_(encoded){
  const lib=pushPrimitives_(),seed=pushDecode_(encoded);
  const secret=lib.key(seed.slice(0,48));
  return {lib,secret,publicKey:push64_(lib.point(secret)),saltKey:seed.slice(48)};
}
// RFC 8291 and 8188 single-record Web Push, with RFC 8292 VAPID authentication.
// This routine never takes a caller-supplied message, destination origin or header.
function pushPacket_(keys,sub,body,kind,now,unique){
  if(!validReceiver_(sub))throw Error('Unsupported push service.');
  const {lib,secret,publicKey,saltKey}=keys;
  const join=(...parts)=>Uint8Array.from(parts.flatMap(x=>Array.from(x)));
  const b=pushBytes_;
  const aud=sub.endpoint.split('/').slice(0,3).join('/');
  const jwt=push64_(b('{"typ":"JWT","alg":"ES256"}'))+'.'+push64_(b(JSON.stringify({
    aud,exp:Math.floor(now/1000)+3600,sub:'https://github.com/magshi/pastry-protocol'
  })));
  const signed=jwt+'.'+push64_(lib.sign(b(jwt),secret));
  const remote=pushDecode_(sub.keys.p256dh);
  const material=lib.derive(saltKey,b(unique),b('Pastry web push'),64);
  const salt=material.slice(48),priv=lib.key(material.slice(0,48)),pub=lib.point(priv);
  const ikm=lib.derive(lib.share(priv,remote),pushDecode_(sub.keys.auth),
    join(b('WebPush: info\0'),remote,pub),32);
  const key=lib.derive(ikm,salt,b('Content-Encoding: aes128gcm\0'),16);
  const nonce=lib.derive(ikm,salt,b('Content-Encoding: nonce\0'),12);
  const payload=join(b(JSON.stringify({body,kind,expires:now+300000})),[2]);
  const bytes=join(salt,[0,0,16,0,65],pub,lib.encrypt(key,nonce,payload));
  return {method:'post',contentType:'application/octet-stream',payload:pushSigned_(bytes),
    headers:{Authorization:'vapid t='+signed+', k='+publicKey,TTL:'300','Content-Encoding':'aes128gcm'},
    followRedirects:false,muteHttpExceptions:true};
}
function pushSend_(keys,sub,body,kind){
  try {
    const packet=pushPacket_(keys,sub,body,kind,Date.now(),Utilities.getUuid());
    const status=UrlFetchApp.fetch(sub.endpoint,packet).getResponseCode();
    return status===404||status===410?'expired':status>=200&&status<300?'sent':'failed';
  }catch(_){return 'failed'}
}

// Generated by push/build.mjs — do not edit below.
/* @noble/curves
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.*/
/* @noble/hashes
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.*/
/* @noble/ciphers
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)
Copyright (c) 2016 Thomas Pornin <pornin@bolet.org>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.*/
function pushPrimitives_(){
var lib=(()=>{var Te=Object.defineProperty;var vr=Object.getOwnPropertyDescriptor;var Hr=Object.getOwnPropertyNames;var _r=Object.prototype.hasOwnProperty;var Lr=(t,e)=>{for(var r in e)Te(t,r,{get:e[r],enumerable:!0})},Ur=(t,e,r,n)=>{if(e&&typeof e=="object"||typeof e=="function")for(let o of Hr(e))!_r.call(t,o)&&
o!==r&&Te(t,o,{get:()=>e[o],enumerable:!(n=vr(e,o))||n.enumerable});return t};var Ir=t=>Ur(Te({},"__esModule",{value:!0}),t);var Co={};Lr(Co,{derive:()=>_o,encrypt:()=>To,key:()=>Lo,point:()=>Uo,share:()=>Io,sign:()=>Oo});var Ht=typeof globalThis=="object"&&"crypto"in globalThis?globalThis.crypto:void 0;function _t(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function Wt(t){if(!Number.isSafeInteger(t)||t<0)throw new Error(
"positive integer expected, got "+t)}function Q(t,...e){if(!_t(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("U\
int8Array expected of length "+e+", got length="+t.length)}function ie(t){if(typeof t!="function"||typeof t.create!="function")throw new Error("Hash should be w\
rapped by utils.createHasher");Wt(t.outputLen),Wt(t.blockLen)}function Rt(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)
throw new Error("Hash#digest() has already been called")}function hn(t,e){Q(t);let r=e.outputLen;if(t.length<r)throw new Error("digestInto() expects output buff\
er of length at least "+r)}function lt(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function fe(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}function J(t,e){return t<<32-e|
t>>>e}var dn=typeof Uint8Array.from([]).toHex=="function"&&typeof Uint8Array.fromHex=="function",Or=Array.from({length:256},(t,e)=>e.toString(16).padStart(2,"0"));function ht(t){
if(Q(t),dn)return t.toHex();let e="";for(let r=0;r<t.length;r++)e+=Or[t[r]];return e}var ut={_0:48,_9:57,A:65,F:70,a:97,f:102};function ln(t){if(t>=ut._0&&t<=ut.
_9)return t-ut._0;if(t>=ut.A&&t<=ut.F)return t-(ut.A-10);if(t>=ut.a&&t<=ut.f)return t-(ut.a-10)}function Lt(t){if(typeof t!="string")throw new Error("hex string\
 expected, got "+typeof t);if(dn)return Uint8Array.fromHex(t);let e=t.length,r=e/2;if(e%2)throw new Error("hex string expected, got unpadded hex of length "+e);
let n=new Uint8Array(r);for(let o=0,s=0;o<r;o++,s+=2){let i=ln(t.charCodeAt(s)),f=ln(t.charCodeAt(s+1));if(i===void 0||f===void 0){let c=t[s]+t[s+1];throw new Error(
'hex string expected, got non-hex character "'+c+'" at index '+s)}n[o]=i*16+f}return n}function xn(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function zt(t){return typeof t=="string"&&(t=xn(t)),Q(t),t}function tt(...t){let e=0;for(let n=0;n<t.length;n++){let o=t[n];Q(o),e+=o.length}let r=new Uint8Array(e);for(let n=0,o=0;n<t.length;n++){let s=t[n];r.set(s,o),
o+=s.length}return r}var Nt=class{};function ce(t){let e=n=>t().update(zt(n)).digest(),r=t();return e.outputLen=r.outputLen,e.blockLen=r.blockLen,e.create=()=>t(),e}function ae(t=32){if(Ht&&typeof Ht.getRandomValues=="function")return Ht.getRandomValues(new Uint8Array(t));if(Ht&&typeof Ht.randomBytes=="function")return Uint8Array.
from(Ht.randomBytes(t));throw new Error("crypto.getRandomValues must be defined")}var Re=BigInt(0),Ne=BigInt(1);function Pt(t,e=""){if(typeof t!="boolean"){let r=e&&`"${e}"`;throw new Error(r+"expected boolean, got type="+typeof t)}return t}function wt(t,e,r=""){let n=_t(
t),o=t?.length,s=e!==void 0;if(!n||s&&o!==e){let i=r&&`"${r}" `,f=s?` of length ${e}`:"",c=n?`length=${o}`:`type=${typeof t}`;throw new Error(i+"expected Uint8A\
rray"+f+", got "+c)}return t}function Yt(t){let e=t.toString(16);return e.length&1?"0"+e:e}function bn(t){if(typeof t!="string")throw new Error("hex string expe\
cted, got "+typeof t);return t===""?Re:BigInt("0x"+t)}function Vt(t){return bn(ht(t))}function Ve(t){return Q(t),bn(ht(Uint8Array.from(t).reverse()))}function ue(t,e){
return Lt(t.toString(16).padStart(e*2,"0"))}function qe(t,e){return ue(t,e).reverse()}function G(t,e,r){let n;if(typeof e=="string")try{n=Lt(e)}catch(s){throw new Error(t+" must be hex string or Uint8Array, cause: "+s)}else if(_t(e))n=Uint8Array.
from(e);else throw new Error(t+" must be hex string or Uint8Array");let o=n.length;if(typeof r=="number"&&o!==r)throw new Error(t+" of length "+r+" expected, go\
t "+o);return n}var Ce=t=>typeof t=="bigint"&&Re<=t;function pn(t,e,r){return Ce(t)&&Ce(e)&&Ce(r)&&e<=t&&t<r}function gn(t,e,r,n){if(!pn(e,r,n))throw new Error("expected valid "+
t+": "+r+" <= n < "+n+", got "+e)}function le(t){let e;for(e=0;t>Re;t>>=Ne,e+=1);return e}var mt=t=>(Ne<<BigInt(t))-Ne;function yn(t,e,r){if(typeof t!="number"||t<2)throw new Error("hashLen must be a number");if(typeof e!="number"||e<2)throw new Error(
"qByteLen must be a number");if(typeof r!="function")throw new Error("hmacFn must be a function");let n=h=>new Uint8Array(h),o=h=>Uint8Array.of(h),s=n(t),i=n(t),
f=0,c=()=>{s.fill(1),i.fill(0),f=0},a=(...h)=>r(i,s,...h),d=(h=n(0))=>{i=a(o(0),h),s=a(),h.length!==0&&(i=a(o(1),h),s=a())},l=()=>{if(f++>=1e3)throw new Error("\
drbg: tried 1000 values");let h=0,g=[];for(;h<e;){s=a();let y=s.slice();g.push(y),h+=s.length}return tt(...g)};return(h,g)=>{c(),d(h);let y;for(;!(y=g(l()));)d();
return c(),y}}function Xt(t,e,r={}){if(!t||typeof t!="object")throw new Error("expected valid options object");function n(o,s,i){let f=t[o];if(i&&f===void 0)return;let c=typeof f;
if(c!==s||f===null)throw new Error(`param "${o}" is invalid: expected ${s}, got ${c}`)}Object.entries(e).forEach(([o,s])=>n(o,s,!1)),Object.entries(r).forEach(([
o,s])=>n(o,s,!0))}function ke(t){let e=new WeakMap;return(r,...n)=>{let o=e.get(r);if(o!==void 0)return o;let s=t(r,...n);return e.set(r,s),s}}var Y=BigInt(0),W=BigInt(1),Ut=BigInt(2),Bn=BigInt(3),En=BigInt(4),An=BigInt(5),Tr=BigInt(7),Sn=BigInt(8),Cr=BigInt(9),vn=BigInt(16);function et(t,e){let r=t%e;
return r>=Y?r:e+r}function wn(t,e){if(t===Y)throw new Error("invert: expected non-zero number");if(e<=Y)throw new Error("invert: expected positive modulus, got "+e);let r=et(t,e),
n=e,o=Y,s=W,i=W,f=Y;for(;r!==Y;){let a=n/r,d=n%r,l=o-i*a,u=s-f*a;n=r,r=d,o=i,s=f,i=l,f=u}if(n!==W)throw new Error("invert: does not exist");return et(o,e)}function De(t,e,r){
if(!t.eql(t.sqr(e),r))throw new Error("Cannot find square root")}function Hn(t,e){let r=(t.ORDER+W)/En,n=t.pow(e,r);return De(t,n,e),n}function Nr(t,e){let r=(t.
ORDER-An)/Sn,n=t.mul(e,Ut),o=t.pow(n,r),s=t.mul(e,o),i=t.mul(t.mul(s,Ut),o),f=t.mul(s,t.sub(i,t.ONE));return De(t,f,e),f}function Rr(t){let e=it(t),r=_n(t),n=r(
e,e.neg(e.ONE)),o=r(e,n),s=r(e,e.neg(n)),i=(t+Tr)/vn;return(f,c)=>{let a=f.pow(c,i),d=f.mul(a,n),l=f.mul(a,o),u=f.mul(a,s),h=f.eql(f.sqr(d),c),g=f.eql(f.sqr(l),
c);a=f.cmov(a,d,h),d=f.cmov(u,l,g);let y=f.eql(f.sqr(d),c),S=f.cmov(a,d,y);return De(f,S,c),S}}function _n(t){if(t<Bn)throw new Error("sqrt is not defined for s\
mall field");let e=t-W,r=0;for(;e%Ut===Y;)e/=Ut,r++;let n=Ut,o=it(t);for(;mn(o,n)===1;)if(n++>1e3)throw new Error("Cannot find square root: probably non-prime P");
if(r===1)return Hn;let s=o.pow(n,e),i=(e+W)/Ut;return function(c,a){if(c.is0(a))return a;if(mn(c,a)!==1)throw new Error("Cannot find square root");let d=r,l=c.mul(
c.ONE,s),u=c.pow(a,e),h=c.pow(a,i);for(;!c.eql(u,c.ONE);){if(c.is0(u))return c.ZERO;let g=1,y=c.sqr(u);for(;!c.eql(y,c.ONE);)if(g++,y=c.sqr(y),g===d)throw new Error(
"Cannot find square root");let S=W<<BigInt(d-g-1),U=c.pow(l,S);d=g,l=c.sqr(U),u=c.mul(u,l),h=c.mul(h,U)}return h}}function Vr(t){return t%En===Bn?Hn:t%Sn===An?Nr:
t%vn===Cr?Rr(t):_n(t)}var qr=["create","isValid","is0","neg","inv","sqrt","sqr","eql","add","sub","mul","pow","div","addN","subN","mulN","sqrN"];function Ke(t){let e={ORDER:"bigint",
MASK:"bigint",BYTES:"number",BITS:"number"},r=qr.reduce((n,o)=>(n[o]="function",n),e);return Xt(t,r),t}function kr(t,e,r){if(r<Y)throw new Error("invalid expone\
nt, negatives unsupported");if(r===Y)return t.ONE;if(r===W)return e;let n=t.ONE,o=e;for(;r>Y;)r&W&&(n=t.mul(n,o)),o=t.sqr(o),r>>=W;return n}function he(t,e,r=!1){
let n=new Array(e.length).fill(r?t.ZERO:void 0),o=e.reduce((i,f,c)=>t.is0(f)?i:(n[c]=i,t.mul(i,f)),t.ONE),s=t.inv(o);return e.reduceRight((i,f,c)=>t.is0(f)?i:(n[c]=
t.mul(i,n[c]),t.mul(i,f)),s),n}function mn(t,e){let r=(t.ORDER-W)/Ut,n=t.pow(e,r),o=t.eql(n,t.ONE),s=t.eql(n,t.ZERO),i=t.eql(n,t.neg(t.ONE));if(!o&&!s&&!i)throw new Error("invalid Legendre sy\
mbol result");return o?1:s?0:-1}function de(t,e){e!==void 0&&Wt(e);let r=e!==void 0?e:t.toString(2).length,n=Math.ceil(r/8);return{nBitLength:r,nByteLength:n}}function it(t,e,r=!1,n={}){if(t<=
Y)throw new Error("invalid field: expected ORDER > 0, got "+t);let o,s,i=!1,f;if(typeof e=="object"&&e!=null){if(n.sqrt||r)throw new Error("cannot specify opts \
in two arguments");let u=e;u.BITS&&(o=u.BITS),u.sqrt&&(s=u.sqrt),typeof u.isLE=="boolean"&&(r=u.isLE),typeof u.modFromBytes=="boolean"&&(i=u.modFromBytes),f=u.allowedLengths}else
typeof e=="number"&&(o=e),n.sqrt&&(s=n.sqrt);let{nBitLength:c,nByteLength:a}=de(t,o);if(a>2048)throw new Error("invalid field: expected ORDER of <= 2048 bytes");
let d,l=Object.freeze({ORDER:t,isLE:r,BITS:c,BYTES:a,MASK:mt(c),ZERO:Y,ONE:W,allowedLengths:f,create:u=>et(u,t),isValid:u=>{if(typeof u!="bigint")throw new Error(
"invalid field element: expected bigint, got "+typeof u);return Y<=u&&u<t},is0:u=>u===Y,isValidNot0:u=>!l.is0(u)&&l.isValid(u),isOdd:u=>(u&W)===W,neg:u=>et(-u,t),
eql:(u,h)=>u===h,sqr:u=>et(u*u,t),add:(u,h)=>et(u+h,t),sub:(u,h)=>et(u-h,t),mul:(u,h)=>et(u*h,t),pow:(u,h)=>kr(l,u,h),div:(u,h)=>et(u*wn(h,t),t),sqrN:u=>u*u,addN:(u,h)=>u+
h,subN:(u,h)=>u-h,mulN:(u,h)=>u*h,inv:u=>wn(u,t),sqrt:s||(u=>(d||(d=Vr(t)),d(l,u))),toBytes:u=>r?qe(u,a):ue(u,a),fromBytes:(u,h=!0)=>{if(f){if(!f.includes(u.length)||
u.length>a)throw new Error("Field.fromBytes: expected "+f+" bytes, got "+u.length);let y=new Uint8Array(a);y.set(u,r?0:y.length-u.length),u=y}if(u.length!==a)throw new Error(
"Field.fromBytes: expected "+a+" bytes, got "+u.length);let g=r?Ve(u):Vt(u);if(i&&(g=et(g,t)),!h&&!l.isValid(g))throw new Error("invalid field element: outside \
of range 0..ORDER");return g},invertBatch:u=>he(l,u),cmov:(u,h,g)=>g?h:u});return Object.freeze(l)}function Ln(t){if(typeof t!="bigint")throw new Error("field order must be bigint");let e=t.toString(2).length;return Math.ceil(e/8)}function Me(t){let e=Ln(t);return e+
Math.ceil(e/2)}function Un(t,e,r=!1){let n=t.length,o=Ln(e),s=Me(e);if(n<16||n<s||n>1024)throw new Error("expected "+s+"-1024 bytes of input, got "+n);let i=r?Ve(
t):Vt(t),f=et(i,e-W)+W;return r?qe(f,o):ue(f,o)}function Dr(t,e,r,n){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,r,n);let o=BigInt(32),s=BigInt(4294967295),i=Number(r>>o&s),f=Number(r&s),c=n?
4:0,a=n?0:4;t.setUint32(e+c,i,n),t.setUint32(e+a,f,n)}function In(t,e,r){return t&e^~t&r}function On(t,e,r){return t&e^t&r^e&r}var $t=class extends Nt{constructor(e,r,n,o){
super(),this.finished=!1,this.length=0,this.pos=0,this.destroyed=!1,this.blockLen=e,this.outputLen=r,this.padOffset=n,this.isLE=o,this.buffer=new Uint8Array(e),
this.view=fe(this.buffer)}update(e){Rt(this),e=zt(e),Q(e);let{view:r,buffer:n,blockLen:o}=this,s=e.length;for(let i=0;i<s;){let f=Math.min(o-this.pos,s-i);if(f===
o){let c=fe(e);for(;o<=s-i;i+=o)this.process(c,i);continue}n.set(e.subarray(i,i+f),this.pos),this.pos+=f,i+=f,this.pos===o&&(this.process(r,0),this.pos=0)}return this.
length+=e.length,this.roundClean(),this}digestInto(e){Rt(this),hn(e,this),this.finished=!0;let{buffer:r,view:n,blockLen:o,isLE:s}=this,{pos:i}=this;r[i++]=128,lt(
this.buffer.subarray(i)),this.padOffset>o-i&&(this.process(n,0),i=0);for(let l=i;l<o;l++)r[l]=0;Dr(n,o-8,BigInt(this.length*8),s),this.process(n,0);let f=fe(e),
c=this.outputLen;if(c%4)throw new Error("_sha2: outputLen should be aligned to 32bit");let a=c/4,d=this.get();if(a>d.length)throw new Error("_sha2: outputLen bi\
gger than state");for(let l=0;l<a;l++)f.setUint32(4*l,d[l],s)}digest(){let{buffer:e,outputLen:r}=this;this.digestInto(e);let n=e.slice(0,r);return this.destroy(),
n}_cloneInto(e){e||(e=new this.constructor),e.set(...this.get());let{blockLen:r,buffer:n,length:o,finished:s,destroyed:i,pos:f}=this;return e.destroyed=i,e.finished=
s,e.length=o,e.pos=f,o%r&&e.buffer.set(n),e}clone(){return this._cloneInto()}},dt=Uint32Array.from([1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,
528734635,1541459225]);var M=Uint32Array.from([3418070365,3238371032,1654270250,914150663,2438529370,812702999,355462360,4144912697,1731405415,4290775857,2394180231,1750603025,3675008525,
1694076839,1203062813,3204075428]),Z=Uint32Array.from([1779033703,4089235720,3144134277,2227873595,1013904242,4271175723,2773480762,1595750129,1359893119,2917565137,
2600822924,725511199,528734635,4215389547,1541459225,327033209]);var xe=BigInt(4294967295),Tn=BigInt(32);function Kr(t,e=!1){return e?{h:Number(t&xe),l:Number(t>>Tn&xe)}:{h:Number(t>>Tn&xe)|0,l:Number(t&xe)|0}}function Cn(t,e=!1){
let r=t.length,n=new Uint32Array(r),o=new Uint32Array(r);for(let s=0;s<r;s++){let{h:i,l:f}=Kr(t[s],e);[n[s],o[s]]=[i,f]}return[n,o]}var Ze=(t,e,r)=>t>>>r,je=(t,e,r)=>t<<32-r|e>>>r,It=(t,e,r)=>t>>>r|e<<32-r,Ot=(t,e,r)=>t<<32-r|e>>>r,Ft=(t,e,r)=>t<<64-r|e>>>r-32,Qt=(t,e,r)=>t>>>r-32|e<<64-r;function ft(t,e,r,n){let o=(e>>>0)+(n>>>0);return{h:t+r+(o/2**32|0)|0,l:o|0}}var Nn=(t,e,r)=>(t>>>0)+(e>>>0)+(r>>>0),Rn=(t,e,r,n)=>e+r+n+(t/2**32|0)|0,Vn=(t,e,r,n)=>(t>>>
0)+(e>>>0)+(r>>>0)+(n>>>0),qn=(t,e,r,n,o)=>e+r+n+o+(t/2**32|0)|0,kn=(t,e,r,n,o)=>(t>>>0)+(e>>>0)+(r>>>0)+(n>>>0)+(o>>>0),Dn=(t,e,r,n,o,s)=>e+r+n+o+s+(t/2**32|0)|
0;var Zr=Uint32Array.from([1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,
2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,
3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,
3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,
2361852424,2428436474,2756734187,3204031479,3329325298]),Bt=new Uint32Array(64),Ge=class extends $t{constructor(e=32){super(64,e,8,!1),this.A=dt[0]|0,this.B=dt[1]|
0,this.C=dt[2]|0,this.D=dt[3]|0,this.E=dt[4]|0,this.F=dt[5]|0,this.G=dt[6]|0,this.H=dt[7]|0}get(){let{A:e,B:r,C:n,D:o,E:s,F:i,G:f,H:c}=this;return[e,r,n,o,s,i,f,
c]}set(e,r,n,o,s,i,f,c){this.A=e|0,this.B=r|0,this.C=n|0,this.D=o|0,this.E=s|0,this.F=i|0,this.G=f|0,this.H=c|0}process(e,r){for(let l=0;l<16;l++,r+=4)Bt[l]=e.getUint32(
r,!1);for(let l=16;l<64;l++){let u=Bt[l-15],h=Bt[l-2],g=J(u,7)^J(u,18)^u>>>3,y=J(h,17)^J(h,19)^h>>>10;Bt[l]=y+Bt[l-7]+g+Bt[l-16]|0}let{A:n,B:o,C:s,D:i,E:f,F:c,G:a,
H:d}=this;for(let l=0;l<64;l++){let u=J(f,6)^J(f,11)^J(f,25),h=d+u+In(f,c,a)+Zr[l]+Bt[l]|0,y=(J(n,2)^J(n,13)^J(n,22))+On(n,o,s)|0;d=a,a=c,c=f,f=i+h|0,i=s,s=o,o=
n,n=h+y|0}n=n+this.A|0,o=o+this.B|0,s=s+this.C|0,i=i+this.D|0,f=f+this.E|0,c=c+this.F|0,a=a+this.G|0,d=d+this.H|0,this.set(n,o,s,i,f,c,a,d)}roundClean(){lt(Bt)}destroy(){
this.set(0,0,0,0,0,0,0,0),lt(this.buffer)}};var Kn=Cn(["0x428a2f98d728ae22","0x7137449123ef65cd","0xb5c0fbcfec4d3b2f","0xe9b5dba58189dbbc","0x3956c25bf348b538","0x59f111f1b605d019","0x923f82a4af194f9b","0\
xab1c5ed5da6d8118","0xd807aa98a3030242","0x12835b0145706fbe","0x243185be4ee4b28c","0x550c7dc3d5ffb4e2","0x72be5d74f27b896f","0x80deb1fe3b1696b1","0x9bdc06a725c7\
1235","0xc19bf174cf692694","0xe49b69c19ef14ad2","0xefbe4786384f25e3","0x0fc19dc68b8cd5b5","0x240ca1cc77ac9c65","0x2de92c6f592b0275","0x4a7484aa6ea6e483","0x5cb0\
a9dcbd41fbd4","0x76f988da831153b5","0x983e5152ee66dfab","0xa831c66d2db43210","0xb00327c898fb213f","0xbf597fc7beef0ee4","0xc6e00bf33da88fc2","0xd5a79147930aa725",
"0x06ca6351e003826f","0x142929670a0e6e70","0x27b70a8546d22ffc","0x2e1b21385c26c926","0x4d2c6dfc5ac42aed","0x53380d139d95b3df","0x650a73548baf63de","0x766a0abb3c\
77b2a8","0x81c2c92e47edaee6","0x92722c851482353b","0xa2bfe8a14cf10364","0xa81a664bbc423001","0xc24b8b70d0f89791","0xc76c51a30654be30","0xd192e819d6ef5218","0xd6\
9906245565a910","0xf40e35855771202a","0x106aa07032bbd1b8","0x19a4c116b8d2d0c8","0x1e376c085141ab53","0x2748774cdf8eeb99","0x34b0bcb5e19b48a8","0x391c0cb3c5c95a6\
3","0x4ed8aa4ae3418acb","0x5b9cca4f7763e373","0x682e6ff3d6b2b8a3","0x748f82ee5defb2fc","0x78a5636f43172f60","0x84c87814a1f0ab72","0x8cc702081a6439ec","0x90befff\
a23631e28","0xa4506cebde82bde9","0xbef9a3f7b2c67915","0xc67178f2e372532b","0xca273eceea26619c","0xd186b8c721c0c207","0xeada7dd6cde0eb1e","0xf57d4f7fee6ed178","0\
x06f067aa72176fba","0x0a637dc5a2c898a6","0x113f9804bef90dae","0x1b710b35131c471b","0x28db77f523047d84","0x32caab7b40c72493","0x3c9ebe0a15c9bebc","0x431d67c49c10\
0d4c","0x4cc5d4becb3e42b6","0x597f299cfc657e2a","0x5fcb6fab3ad6faec","0x6c44198c4a475817"].map(t=>BigInt(t))),jr=Kn[0],Gr=Kn[1],Et=new Uint32Array(80),At=new Uint32Array(
80),be=class extends $t{constructor(e=64){super(128,e,16,!1),this.Ah=Z[0]|0,this.Al=Z[1]|0,this.Bh=Z[2]|0,this.Bl=Z[3]|0,this.Ch=Z[4]|0,this.Cl=Z[5]|0,this.Dh=Z[6]|
0,this.Dl=Z[7]|0,this.Eh=Z[8]|0,this.El=Z[9]|0,this.Fh=Z[10]|0,this.Fl=Z[11]|0,this.Gh=Z[12]|0,this.Gl=Z[13]|0,this.Hh=Z[14]|0,this.Hl=Z[15]|0}get(){let{Ah:e,Al:r,
Bh:n,Bl:o,Ch:s,Cl:i,Dh:f,Dl:c,Eh:a,El:d,Fh:l,Fl:u,Gh:h,Gl:g,Hh:y,Hl:S}=this;return[e,r,n,o,s,i,f,c,a,d,l,u,h,g,y,S]}set(e,r,n,o,s,i,f,c,a,d,l,u,h,g,y,S){this.Ah=
e|0,this.Al=r|0,this.Bh=n|0,this.Bl=o|0,this.Ch=s|0,this.Cl=i|0,this.Dh=f|0,this.Dl=c|0,this.Eh=a|0,this.El=d|0,this.Fh=l|0,this.Fl=u|0,this.Gh=h|0,this.Gl=g|0,
this.Hh=y|0,this.Hl=S|0}process(e,r){for(let E=0;E<16;E++,r+=4)Et[E]=e.getUint32(r),At[E]=e.getUint32(r+=4);for(let E=16;E<80;E++){let C=Et[E-15]|0,q=At[E-15]|0,
F=It(C,q,1)^It(C,q,8)^Ze(C,q,7),st=Ot(C,q,1)^Ot(C,q,8)^je(C,q,7),K=Et[E-2]|0,H=At[E-2]|0,at=It(K,H,19)^Ft(K,H,61)^Ze(K,H,6),X=Ot(K,H,19)^Qt(K,H,61)^je(K,H,6),I=Vn(
st,X,At[E-7],At[E-16]),p=qn(I,F,at,Et[E-7],Et[E-16]);Et[E]=p|0,At[E]=I|0}let{Ah:n,Al:o,Bh:s,Bl:i,Ch:f,Cl:c,Dh:a,Dl:d,Eh:l,El:u,Fh:h,Fl:g,Gh:y,Gl:S,Hh:U,Hl:T}=this;
for(let E=0;E<80;E++){let C=It(l,u,14)^It(l,u,18)^Ft(l,u,41),q=Ot(l,u,14)^Ot(l,u,18)^Qt(l,u,41),F=l&h^~l&y,st=u&g^~u&S,K=kn(T,q,st,Gr[E],At[E]),H=Dn(K,U,C,F,jr[E],
Et[E]),at=K|0,X=It(n,o,28)^Ft(n,o,34)^Ft(n,o,39),I=Ot(n,o,28)^Qt(n,o,34)^Qt(n,o,39),p=n&s^n&f^s&f,b=o&i^o&c^i&c;U=y|0,T=S|0,y=h|0,S=g|0,h=l|0,g=u|0,{h:l,l:u}=ft(
a|0,d|0,H|0,at|0),a=f|0,d=c|0,f=s|0,c=i|0,s=n|0,i=o|0;let x=Nn(at,I,b);n=Rn(x,H,X,p),o=x|0}({h:n,l:o}=ft(this.Ah|0,this.Al|0,n|0,o|0)),{h:s,l:i}=ft(this.Bh|0,this.
Bl|0,s|0,i|0),{h:f,l:c}=ft(this.Ch|0,this.Cl|0,f|0,c|0),{h:a,l:d}=ft(this.Dh|0,this.Dl|0,a|0,d|0),{h:l,l:u}=ft(this.Eh|0,this.El|0,l|0,u|0),{h,l:g}=ft(this.Fh|0,
this.Fl|0,h|0,g|0),{h:y,l:S}=ft(this.Gh|0,this.Gl|0,y|0,S|0),{h:U,l:T}=ft(this.Hh|0,this.Hl|0,U|0,T|0),this.set(n,o,s,i,f,c,a,d,l,u,h,g,y,S,U,T)}roundClean(){lt(
Et,At)}destroy(){lt(this.buffer),this.set(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0)}},We=class extends be{constructor(){super(48),this.Ah=M[0]|0,this.Al=M[1]|0,this.Bh=M[2]|
0,this.Bl=M[3]|0,this.Ch=M[4]|0,this.Cl=M[5]|0,this.Dh=M[6]|0,this.Dl=M[7]|0,this.Eh=M[8]|0,this.El=M[9]|0,this.Fh=M[10]|0,this.Fl=M[11]|0,this.Gh=M[12]|0,this.
Gl=M[13]|0,this.Hh=M[14]|0,this.Hl=M[15]|0}};var Mn=ce(()=>new Ge);var Zn=ce(()=>new be),jn=ce(()=>new We);var pe=class extends Nt{constructor(e,r){super(),this.finished=!1,this.destroyed=!1,ie(e);let n=zt(r);if(this.iHash=e.create(),typeof this.iHash.update!="functi\
on")throw new Error("Expected instance of class which extends utils.Hash");this.blockLen=this.iHash.blockLen,this.outputLen=this.iHash.outputLen;let o=this.blockLen,
s=new Uint8Array(o);s.set(n.length>o?e.create().update(n).digest():n);for(let i=0;i<s.length;i++)s[i]^=54;this.iHash.update(s),this.oHash=e.create();for(let i=0;i<
s.length;i++)s[i]^=106;this.oHash.update(s),lt(s)}update(e){return Rt(this),this.iHash.update(e),this}digestInto(e){Rt(this),Q(e,this.outputLen),this.finished=!0,
this.iHash.digestInto(e),this.oHash.update(e),this.oHash.digestInto(e),this.destroy()}digest(){let e=new Uint8Array(this.oHash.outputLen);return this.digestInto(
e),e}_cloneInto(e){e||(e=Object.create(Object.getPrototypeOf(this),{}));let{oHash:r,iHash:n,finished:o,destroyed:s,blockLen:i,outputLen:f}=this;return e=e,e.finished=
o,e.destroyed=s,e.blockLen=i,e.outputLen=f,e.oHash=r._cloneInto(e.oHash),e.iHash=n._cloneInto(e.iHash),e}clone(){return this._cloneInto()}destroy(){this.destroyed=
!0,this.oHash.destroy(),this.iHash.destroy()}},ze=(t,e,r)=>new pe(t,e).update(r).digest();ze.create=(t,e)=>new pe(t,e);var qt=BigInt(0),Tt=BigInt(1);function Jt(t,e){let r=e.negate();return t?r:e}function ye(t,e){let r=he(t.Fp,e.map(n=>n.Z));return e.map((n,o)=>t.fromAffine(n.toAffine(
r[o])))}function Pn(t,e){if(!Number.isSafeInteger(t)||t<=0||t>e)throw new Error("invalid window size, expected [1.."+e+"], got W="+t)}function Pe(t,e){Pn(t,e);let r=Math.
ceil(e/t)+1,n=2**(t-1),o=2**t,s=mt(t),i=BigInt(t);return{windows:r,windowSize:n,mask:s,maxNumber:o,shiftBy:i}}function Gn(t,e,r){let{windowSize:n,mask:o,maxNumber:s,
shiftBy:i}=r,f=Number(t&o),c=t>>i;f>n&&(f-=s,c+=Tt);let a=e*n,d=a+Math.abs(f)-1,l=f===0,u=f<0,h=e%2!==0;return{nextN:c,offset:d,isZero:l,isNeg:u,isNegF:h,offsetF:a}}
function Wr(t,e){if(!Array.isArray(t))throw new Error("array expected");t.forEach((r,n)=>{if(!(r instanceof e))throw new Error("invalid point at index "+n)})}function zr(t,e){
if(!Array.isArray(t))throw new Error("array of scalars expected");t.forEach((r,n)=>{if(!e.isValid(r))throw new Error("invalid scalar at index "+n)})}var Ye=new WeakMap,
Yn=new WeakMap;function Xe(t){return Yn.get(t)||1}function Wn(t){if(t!==qt)throw new Error("invalid wNAF")}var ge=class{constructor(e,r){this.BASE=e.BASE,this.ZERO=
e.ZERO,this.Fn=e.Fn,this.bits=r}_unsafeLadder(e,r,n=this.ZERO){let o=e;for(;r>qt;)r&Tt&&(n=n.add(o)),o=o.double(),r>>=Tt;return n}precomputeWindow(e,r){let{windows:n,
windowSize:o}=Pe(r,this.bits),s=[],i=e,f=i;for(let c=0;c<n;c++){f=i,s.push(f);for(let a=1;a<o;a++)f=f.add(i),s.push(f);i=f.double()}return s}wNAF(e,r,n){if(!this.
Fn.isValid(n))throw new Error("invalid scalar");let o=this.ZERO,s=this.BASE,i=Pe(e,this.bits);for(let f=0;f<i.windows;f++){let{nextN:c,offset:a,isZero:d,isNeg:l,
isNegF:u,offsetF:h}=Gn(n,f,i);n=c,d?s=s.add(Jt(u,r[h])):o=o.add(Jt(l,r[a]))}return Wn(n),{p:o,f:s}}wNAFUnsafe(e,r,n,o=this.ZERO){let s=Pe(e,this.bits);for(let i=0;i<
s.windows&&n!==qt;i++){let{nextN:f,offset:c,isZero:a,isNeg:d}=Gn(n,i,s);if(n=f,!a){let l=r[c];o=o.add(d?l.negate():l)}}return Wn(n),o}getPrecomputes(e,r,n){let o=Ye.
get(r);return o||(o=this.precomputeWindow(r,e),e!==1&&(typeof n=="function"&&(o=n(o)),Ye.set(r,o))),o}cached(e,r,n){let o=Xe(e);return this.wNAF(o,this.getPrecomputes(
o,e,n),r)}unsafe(e,r,n,o){let s=Xe(e);return s===1?this._unsafeLadder(e,r,o):this.wNAFUnsafe(s,this.getPrecomputes(s,e,n),r,o)}createCache(e,r){Pn(r,this.bits),
Yn.set(e,r),Ye.delete(e)}hasCache(e){return Xe(e)!==1}};function Xn(t,e,r,n){let o=e,s=t.ZERO,i=t.ZERO;for(;r>qt||n>qt;)r&Tt&&(s=s.add(o)),n&Tt&&(i=i.add(o)),o=
o.double(),r>>=Tt,n>>=Tt;return{p1:s,p2:i}}function $n(t,e,r,n){Wr(r,t),zr(n,e);let o=r.length,s=n.length;if(o!==s)throw new Error("arrays of points and scalars\
 must have equal length");let i=t.ZERO,f=le(BigInt(o)),c=1;f>12?c=f-3:f>4?c=f-2:f>0&&(c=2);let a=mt(c),d=new Array(Number(a)+1).fill(i),l=Math.floor((e.BITS-1)/
c)*c,u=i;for(let h=l;h>=0;h-=c){d.fill(i);for(let y=0;y<s;y++){let S=n[y],U=Number(S>>BigInt(h)&a);d[U]=d[U].add(r[y])}let g=i;for(let y=d.length-1,S=i;y>0;y--)
S=S.add(d[y]),g=g.add(S);if(u=u.add(g),h!==0)for(let y=0;y<c;y++)u=u.double()}return u}function zn(t,e,r){if(e){if(e.ORDER!==t)throw new Error("Field.ORDER must match order: Fp == p, Fn == n");return Ke(e),e}else return it(t,{isLE:r})}function Fn(t,e,r={},n){
if(n===void 0&&(n=t==="edwards"),!e||typeof e!="object")throw new Error(`expected valid ${t} CURVE object`);for(let c of["p","n","h"]){let a=e[c];if(!(typeof a==
"bigint"&&a>qt))throw new Error(`CURVE.${c} must be positive bigint`)}let o=zn(e.p,r.Fp,n),s=zn(e.n,r.Fn,n),f=["Gx","Gy","a",t==="weierstrass"?"b":"d"];for(let c of f)
if(!o.isValid(e[c]))throw new Error(`CURVE.${c} must be valid field element of CURVE.Fp`);return e=Object.freeze(Object.assign({},e)),{CURVE:e,Fp:o,Fn:s}}var Qn=(t,e)=>(t+(t>=0?e:-e)/Jn)/e;function Pr(t,e,r){let[[n,o],[s,i]]=e,f=Qn(i*t,r),c=Qn(-o*t,r),a=t-f*n-c*s,d=-f*o-c*i,l=a<bt,u=d<bt;l&&(a=-a),u&&(d=-d);let h=mt(
Math.ceil(le(r)/2))+Dt;if(a<bt||a>=h||d<bt||d>=h)throw new Error("splitScalar (endomorphism): failed, k="+t);return{k1neg:l,k1:a,k2neg:u,k2:d}}function Fe(t){if(![
"compact","recovered","der"].includes(t))throw new Error('Signature format must be "compact", "recovered", or "der"');return t}function $e(t,e){let r={};for(let n of Object.
keys(e))r[n]=t[n]===void 0?e[n]:t[n];return Pt(r.lowS,"lowS"),Pt(r.prehash,"prehash"),r.format!==void 0&&Fe(r.format),r}var Qe=class extends Error{constructor(e=""){
super(e)}},xt={Err:Qe,_tlv:{encode:(t,e)=>{let{Err:r}=xt;if(t<0||t>256)throw new r("tlv.encode: wrong tag");if(e.length&1)throw new r("tlv.encode: unpadded data");
let n=e.length/2,o=Yt(n);if(o.length/2&128)throw new r("tlv.encode: long form length too big");let s=n>127?Yt(o.length/2|128):"";return Yt(t)+s+o+e},decode(t,e){
let{Err:r}=xt,n=0;if(t<0||t>256)throw new r("tlv.encode: wrong tag");if(e.length<2||e[n++]!==t)throw new r("tlv.decode: wrong tlv");let o=e[n++],s=!!(o&128),i=0;
if(!s)i=o;else{let c=o&127;if(!c)throw new r("tlv.decode(long): indefinite length not supported");if(c>4)throw new r("tlv.decode(long): byte length is too big");
let a=e.subarray(n,n+c);if(a.length!==c)throw new r("tlv.decode: length bytes not complete");if(a[0]===0)throw new r("tlv.decode(long): zero leftmost byte");for(let d of a)
i=i<<8|d;if(n+=c,i<128)throw new r("tlv.decode(long): not minimal encoding")}let f=e.subarray(n,n+i);if(f.length!==i)throw new r("tlv.decode: wrong value length");
return{v:f,l:e.subarray(n+i)}}},_int:{encode(t){let{Err:e}=xt;if(t<bt)throw new e("integer: negative integers are not allowed");let r=Yt(t);if(Number.parseInt(r[0],
16)&8&&(r="00"+r),r.length&1)throw new e("unexpected DER parsing assertion: unpadded hex");return r},decode(t){let{Err:e}=xt;if(t[0]&128)throw new e("invalid si\
gnature integer: negative");if(t[0]===0&&!(t[1]&128))throw new e("invalid signature integer: unnecessary leading zero");return Vt(t)}},toSig(t){let{Err:e,_int:r,
_tlv:n}=xt,o=G("signature",t),{v:s,l:i}=n.decode(48,o);if(i.length)throw new e("invalid signature: left bytes after parsing");let{v:f,l:c}=n.decode(2,s),{v:a,l:d}=n.
decode(2,c);if(d.length)throw new e("invalid signature: left bytes after parsing");return{r:r.decode(f),s:r.decode(a)}},hexFromSig(t){let{_tlv:e,_int:r}=xt,n=e.
encode(2,r.encode(t.r)),o=e.encode(2,r.encode(t.s)),s=n+o;return e.encode(48,s)}},bt=BigInt(0),Dt=BigInt(1),Jn=BigInt(2),we=BigInt(3),Yr=BigInt(4);function kt(t,e){
let{BYTES:r}=t,n;if(typeof e=="bigint")n=e;else{let o=G("private key",e);try{n=t.fromBytes(o)}catch{throw new Error(`invalid private key: expected ui8a of size ${r}\
, got ${typeof e}`)}}if(!t.isValidNot0(n))throw new Error("invalid private key: out of range [1..N-1]");return n}function Xr(t,e={}){let r=Fn("weierstrass",t,e),
{Fp:n,Fn:o}=r,s=r.CURVE,{h:i,n:f}=s;Xt(e,{},{allowInfinityPoint:"boolean",clearCofactor:"function",isTorsionFree:"function",fromBytes:"function",toBytes:"functi\
on",endo:"object",wrapPrivateKey:"boolean"});let{endo:c}=e;if(c&&(!n.is0(s.a)||typeof c.beta!="bigint"||!Array.isArray(c.basises)))throw new Error('invalid endo\
: expected "beta": bigint and "basises": array');let a=er(n,o);function d(){if(!n.isOdd)throw new Error("compression is not supported: Field does not have .isOd\
d()")}function l(I,p,b){let{x,y:w}=p.toAffine(),m=n.toBytes(x);if(Pt(b,"isCompressed"),b){d();let v=!n.isOdd(w);return tt(tr(v),m)}else return tt(Uint8Array.of(
4),m,n.toBytes(w))}function u(I){wt(I,void 0,"Point");let{publicKey:p,publicKeyUncompressed:b}=a,x=I.length,w=I[0],m=I.subarray(1);if(x===p&&(w===2||w===3)){let v=n.
fromBytes(m);if(!n.isValid(v))throw new Error("bad point: is not on curve, wrong x");let A=y(v),B;try{B=n.sqrt(A)}catch(k){let N=k instanceof Error?": "+k.message:
"";throw new Error("bad point: is not on curve, sqrt error"+N)}d();let _=n.isOdd(B);return(w&1)===1!==_&&(B=n.neg(B)),{x:v,y:B}}else if(x===b&&w===4){let v=n.BYTES,
A=n.fromBytes(m.subarray(0,v)),B=n.fromBytes(m.subarray(v,v*2));if(!S(A,B))throw new Error("bad point: is not on curve");return{x:A,y:B}}else throw new Error(`b\
ad point: got length ${x}, expected compressed=${p} or uncompressed=${b}`)}let h=e.toBytes||l,g=e.fromBytes||u;function y(I){let p=n.sqr(I),b=n.mul(p,I);return n.
add(n.add(b,n.mul(I,s.a)),s.b)}function S(I,p){let b=n.sqr(p),x=y(I);return n.eql(b,x)}if(!S(s.Gx,s.Gy))throw new Error("bad curve params: generator point");let U=n.
mul(n.pow(s.a,we),Yr),T=n.mul(n.sqr(s.b),BigInt(27));if(n.is0(n.add(U,T)))throw new Error("bad curve params: a or b");function E(I,p,b=!1){if(!n.isValid(p)||b&&
n.is0(p))throw new Error(`bad point coordinate ${I}`);return p}function C(I){if(!(I instanceof H))throw new Error("ProjectivePoint expected")}function q(I){if(!c||
!c.basises)throw new Error("no endo");return Pr(I,c.basises,o.ORDER)}let F=ke((I,p)=>{let{X:b,Y:x,Z:w}=I;if(n.eql(w,n.ONE))return{x:b,y:x};let m=I.is0();p==null&&
(p=m?n.ONE:n.inv(w));let v=n.mul(b,p),A=n.mul(x,p),B=n.mul(w,p);if(m)return{x:n.ZERO,y:n.ZERO};if(!n.eql(B,n.ONE))throw new Error("invZ was invalid");return{x:v,
y:A}}),st=ke(I=>{if(I.is0()){if(e.allowInfinityPoint&&!n.is0(I.Y))return;throw new Error("bad point: ZERO")}let{x:p,y:b}=I.toAffine();if(!n.isValid(p)||!n.isValid(
b))throw new Error("bad point: x or y not field elements");if(!S(p,b))throw new Error("bad point: equation left != right");if(!I.isTorsionFree())throw new Error(
"bad point: not in prime-order subgroup");return!0});function K(I,p,b,x,w){return b=new H(n.mul(b.X,I),b.Y,b.Z),p=Jt(x,p),b=Jt(w,b),p.add(b)}class H{constructor(p,b,x){
this.X=E("x",p),this.Y=E("y",b,!0),this.Z=E("z",x),Object.freeze(this)}static CURVE(){return s}static fromAffine(p){let{x:b,y:x}=p||{};if(!p||!n.isValid(b)||!n.
isValid(x))throw new Error("invalid affine point");if(p instanceof H)throw new Error("projective point not allowed");return n.is0(b)&&n.is0(x)?H.ZERO:new H(b,x,
n.ONE)}static fromBytes(p){let b=H.fromAffine(g(wt(p,void 0,"point")));return b.assertValidity(),b}static fromHex(p){return H.fromBytes(G("pointHex",p))}get x(){
return this.toAffine().x}get y(){return this.toAffine().y}precompute(p=8,b=!0){return X.createCache(this,p),b||this.multiply(we),this}assertValidity(){st(this)}hasEvenY(){
let{y:p}=this.toAffine();if(!n.isOdd)throw new Error("Field doesn't support isOdd");return!n.isOdd(p)}equals(p){C(p);let{X:b,Y:x,Z:w}=this,{X:m,Y:v,Z:A}=p,B=n.eql(
n.mul(b,A),n.mul(m,w)),_=n.eql(n.mul(x,A),n.mul(v,w));return B&&_}negate(){return new H(this.X,n.neg(this.Y),this.Z)}double(){let{a:p,b}=s,x=n.mul(b,we),{X:w,Y:m,
Z:v}=this,A=n.ZERO,B=n.ZERO,_=n.ZERO,L=n.mul(w,w),k=n.mul(m,m),N=n.mul(v,v),O=n.mul(w,m);return O=n.add(O,O),_=n.mul(w,v),_=n.add(_,_),A=n.mul(p,_),B=n.mul(x,N),
B=n.add(A,B),A=n.sub(k,B),B=n.add(k,B),B=n.mul(A,B),A=n.mul(O,A),_=n.mul(x,_),N=n.mul(p,N),O=n.sub(L,N),O=n.mul(p,O),O=n.add(O,_),_=n.add(L,L),L=n.add(_,L),L=n.
add(L,N),L=n.mul(L,O),B=n.add(B,L),N=n.mul(m,v),N=n.add(N,N),L=n.mul(N,O),A=n.sub(A,L),_=n.mul(N,k),_=n.add(_,_),_=n.add(_,_),new H(A,B,_)}add(p){C(p);let{X:b,Y:x,
Z:w}=this,{X:m,Y:v,Z:A}=p,B=n.ZERO,_=n.ZERO,L=n.ZERO,k=s.a,N=n.mul(s.b,we),O=n.mul(b,m),R=n.mul(x,v),D=n.mul(w,A),P=n.add(b,x),V=n.add(m,v);P=n.mul(P,V),V=n.add(
O,R),P=n.sub(P,V),V=n.add(b,w);let j=n.add(m,A);return V=n.mul(V,j),j=n.add(O,D),V=n.sub(V,j),j=n.add(x,w),B=n.add(v,A),j=n.mul(j,B),B=n.add(R,D),j=n.sub(j,B),L=
n.mul(k,V),B=n.mul(N,D),L=n.add(B,L),B=n.sub(R,L),L=n.add(R,L),_=n.mul(B,L),R=n.add(O,O),R=n.add(R,O),D=n.mul(k,D),V=n.mul(N,V),R=n.add(R,D),D=n.sub(O,D),D=n.mul(
k,D),V=n.add(V,D),O=n.mul(R,V),_=n.add(_,O),O=n.mul(j,V),B=n.mul(P,B),B=n.sub(B,O),O=n.mul(P,R),L=n.mul(j,L),L=n.add(L,O),new H(B,_,L)}subtract(p){return this.add(
p.negate())}is0(){return this.equals(H.ZERO)}multiply(p){let{endo:b}=e;if(!o.isValidNot0(p))throw new Error("invalid scalar: out of range");let x,w,m=v=>X.cached(
this,v,A=>ye(H,A));if(b){let{k1neg:v,k1:A,k2neg:B,k2:_}=q(p),{p:L,f:k}=m(A),{p:N,f:O}=m(_);w=k.add(O),x=K(b.beta,L,N,v,B)}else{let{p:v,f:A}=m(p);x=v,w=A}return ye(
H,[x,w])[0]}multiplyUnsafe(p){let{endo:b}=e,x=this;if(!o.isValid(p))throw new Error("invalid scalar: out of range");if(p===bt||x.is0())return H.ZERO;if(p===Dt)return x;
if(X.hasCache(this))return this.multiply(p);if(b){let{k1neg:w,k1:m,k2neg:v,k2:A}=q(p),{p1:B,p2:_}=Xn(H,x,m,A);return K(b.beta,B,_,w,v)}else return X.unsafe(x,p)}multiplyAndAddUnsafe(p,b,x){
let w=this.multiplyUnsafe(b).add(p.multiplyUnsafe(x));return w.is0()?void 0:w}toAffine(p){return F(this,p)}isTorsionFree(){let{isTorsionFree:p}=e;return i===Dt?
!0:p?p(H,this):X.unsafe(this,f).is0()}clearCofactor(){let{clearCofactor:p}=e;return i===Dt?this:p?p(H,this):i<o.ORDER?this.multiplyUnsafe(i):X._unsafeLadder(this,
i)}isSmallOrder(){return this.clearCofactor().is0()}toBytes(p=!0){return Pt(p,"isCompressed"),this.assertValidity(),h(H,this,p)}toHex(p=!0){return ht(this.toBytes(
p))}toString(){return`<Point ${this.is0()?"ZERO":this.toHex()}>`}get px(){return this.X}get py(){return this.X}get pz(){return this.Z}toRawBytes(p=!0){return this.
toBytes(p)}_setWindowSize(p){this.precompute(p)}static normalizeZ(p){return ye(H,p)}static msm(p,b){return $n(H,o,p,b)}static fromPrivateKey(p){return H.BASE.multiply(
kt(o,p))}}H.BASE=new H(s.Gx,s.Gy,n.ONE),H.ZERO=new H(n.ZERO,n.ONE,n.ZERO),H.Fp=n,H.Fn=o;let at=o.BITS,X=new ge(H,e.endo?Math.ceil(at/2):at);return H.BASE.precompute(
8),H}function tr(t){return Uint8Array.of(t?2:3)}function er(t,e){return{secretKey:e.BYTES,publicKey:1+t.BYTES,publicKeyUncompressed:1+2*t.BYTES,publicKeyHasPrefix:!0,signature:2*e.BYTES}}function $r(t,e={}){let{
Fn:r}=t,n=e.randomBytes||ae,o=Object.assign(er(t.Fp,r),{seed:Me(r.ORDER)});function s(h){try{return!!kt(r,h)}catch{return!1}}function i(h,g){let{publicKey:y,publicKeyUncompressed:S}=o;
try{let U=h.length;return g===!0&&U!==y||g===!1&&U!==S?!1:!!t.fromBytes(h)}catch{return!1}}function f(h=n(o.seed)){return Un(wt(h,o.seed,"seed"),r.ORDER)}function c(h,g=!0){
return t.BASE.multiply(kt(r,h)).toBytes(g)}function a(h){let g=f(h);return{secretKey:g,publicKey:c(g)}}function d(h){if(typeof h=="bigint")return!1;if(h instanceof
t)return!0;let{secretKey:g,publicKey:y,publicKeyUncompressed:S}=o;if(r.allowedLengths||g===y)return;let U=G("key",h).length;return U===y||U===S}function l(h,g,y=!0){
if(d(h)===!0)throw new Error("first arg must be private key");if(d(g)===!1)throw new Error("second arg must be public key");let S=kt(r,h);return t.fromHex(g).multiply(
S).toBytes(y)}return Object.freeze({getPublicKey:c,getSharedSecret:l,keygen:a,Point:t,utils:{isValidSecretKey:s,isValidPublicKey:i,randomSecretKey:f,isValidPrivateKey:s,
randomPrivateKey:f,normPrivateKeyToScalar:h=>kt(r,h),precompute(h=8,g=t.BASE){return g.precompute(h,!1)}},lengths:o})}function Fr(t,e,r={}){ie(e),Xt(r,{},{hmac:"\
function",lowS:"boolean",randomBytes:"function",bits2int:"function",bits2int_modN:"function"});let n=r.randomBytes||ae,o=r.hmac||((b,...x)=>ze(e,b,tt(...x))),{Fp:s,
Fn:i}=t,{ORDER:f,BITS:c}=i,{keygen:a,getPublicKey:d,getSharedSecret:l,utils:u,lengths:h}=$r(t,r),g={prehash:!1,lowS:typeof r.lowS=="boolean"?r.lowS:!1,format:void 0,
extraEntropy:!1},y="compact";function S(b){let x=f>>Dt;return b>x}function U(b,x){if(!i.isValidNot0(x))throw new Error(`invalid signature ${b}: out of range 1..\
Point.Fn.ORDER`);return x}function T(b,x){Fe(x);let w=h.signature,m=x==="compact"?w:x==="recovered"?w+1:void 0;return wt(b,m,`${x} signature`)}class E{constructor(x,w,m){
this.r=U("r",x),this.s=U("s",w),m!=null&&(this.recovery=m),Object.freeze(this)}static fromBytes(x,w=y){T(x,w);let m;if(w==="der"){let{r:_,s:L}=xt.toSig(wt(x));return new E(
_,L)}w==="recovered"&&(m=x[0],w="compact",x=x.subarray(1));let v=i.BYTES,A=x.subarray(0,v),B=x.subarray(v,v*2);return new E(i.fromBytes(A),i.fromBytes(B),m)}static fromHex(x,w){
return this.fromBytes(Lt(x),w)}addRecoveryBit(x){return new E(this.r,this.s,x)}recoverPublicKey(x){let w=s.ORDER,{r:m,s:v,recovery:A}=this;if(A==null||![0,1,2,3].
includes(A))throw new Error("recovery id invalid");if(f*Jn<w&&A>1)throw new Error("recovery id is ambiguous for h>1 curve");let _=A===2||A===3?m+f:m;if(!s.isValid(
_))throw new Error("recovery id 2 or 3 invalid");let L=s.toBytes(_),k=t.fromBytes(tt(tr((A&1)===0),L)),N=i.inv(_),O=q(G("msgHash",x)),R=i.create(-O*N),D=i.create(
v*N),P=t.BASE.multiplyUnsafe(R).add(k.multiplyUnsafe(D));if(P.is0())throw new Error("point at infinify");return P.assertValidity(),P}hasHighS(){return S(this.s)}toBytes(x=y){
if(Fe(x),x==="der")return Lt(xt.hexFromSig(this));let w=i.toBytes(this.r),m=i.toBytes(this.s);if(x==="recovered"){if(this.recovery==null)throw new Error("recove\
ry bit must be present");return tt(Uint8Array.of(this.recovery),w,m)}return tt(w,m)}toHex(x){return ht(this.toBytes(x))}assertValidity(){}static fromCompact(x){
return E.fromBytes(G("sig",x),"compact")}static fromDER(x){return E.fromBytes(G("sig",x),"der")}normalizeS(){return this.hasHighS()?new E(this.r,i.neg(this.s),this.
recovery):this}toDERRawBytes(){return this.toBytes("der")}toDERHex(){return ht(this.toBytes("der"))}toCompactRawBytes(){return this.toBytes("compact")}toCompactHex(){
return ht(this.toBytes("compact"))}}let C=r.bits2int||function(x){if(x.length>8192)throw new Error("input is too large");let w=Vt(x),m=x.length*8-c;return m>0?w>>
BigInt(m):w},q=r.bits2int_modN||function(x){return i.create(C(x))},F=mt(c);function st(b){return gn("num < 2^"+c,b,bt,F),i.toBytes(b)}function K(b,x){return wt(
b,void 0,"message"),x?wt(e(b),void 0,"prehashed message"):b}function H(b,x,w){if(["recovered","canonical"].some(R=>R in w))throw new Error("sign() legacy option\
s not supported");let{lowS:m,prehash:v,extraEntropy:A}=$e(w,g);b=K(b,v);let B=q(b),_=kt(i,x),L=[st(_),st(B)];if(A!=null&&A!==!1){let R=A===!0?n(h.secretKey):A;L.
push(G("extraEntropy",R))}let k=tt(...L),N=B;function O(R){let D=C(R);if(!i.isValidNot0(D))return;let P=i.inv(D),V=t.BASE.multiply(D).toAffine(),j=i.create(V.x);
if(j===bt)return;let se=i.create(P*i.create(N+j*_));if(se===bt)return;let an=(V.x===j?0:2)|Number(V.y&Dt),un=se;return m&&S(se)&&(un=i.neg(se),an^=1),new E(j,un,
an)}return{seed:k,k2sig:O}}function at(b,x,w={}){b=G("message",b);let{seed:m,k2sig:v}=H(b,x,w);return yn(e.outputLen,i.BYTES,o)(m,v)}function X(b){let x,w=typeof b==
"string"||_t(b),m=!w&&b!==null&&typeof b=="object"&&typeof b.r=="bigint"&&typeof b.s=="bigint";if(!w&&!m)throw new Error("invalid signature, expected Uint8Array\
, hex string or Signature instance");if(m)x=new E(b.r,b.s);else if(w){try{x=E.fromBytes(G("sig",b),"der")}catch(v){if(!(v instanceof xt.Err))throw v}if(!x)try{x=
E.fromBytes(G("sig",b),"compact")}catch{return!1}}return x||!1}function I(b,x,w,m={}){let{lowS:v,prehash:A,format:B}=$e(m,g);if(w=G("publicKey",w),x=K(G("messag\
e",x),A),"strict"in m)throw new Error("options.strict was renamed to lowS");let _=B===void 0?X(b):E.fromBytes(G("sig",b),B);if(_===!1)return!1;try{let L=t.fromBytes(
w);if(v&&_.hasHighS())return!1;let{r:k,s:N}=_,O=q(x),R=i.inv(N),D=i.create(O*R),P=i.create(k*R),V=t.BASE.multiplyUnsafe(D).add(L.multiplyUnsafe(P));return V.is0()?
!1:i.create(V.x)===k}catch{return!1}}function p(b,x,w={}){let{prehash:m}=$e(w,g);return x=K(x,m),E.fromBytes(b,"recovered").recoverPublicKey(x).toBytes()}return Object.
freeze({keygen:a,getPublicKey:d,getSharedSecret:l,utils:u,lengths:h,Point:t,sign:at,verify:I,recoverPublicKey:p,Signature:E,hash:e})}function Qr(t){let e={a:t.a,b:t.b,p:t.Fp.ORDER,n:t.n,h:t.h,Gx:t.Gx,Gy:t.Gy},r=t.Fp,n=t.allowedPrivateKeyLengths?Array.from(new Set(t.allowedPrivateKeyLengths.map(
i=>Math.ceil(i/2)))):void 0,o=it(e.n,{BITS:t.nBitLength,allowedLengths:n,modFromBytes:t.wrapPrivateKey}),s={Fp:r,Fn:o,allowInfinityPoint:t.allowInfinityPoint,endo:t.
endo,isTorsionFree:t.isTorsionFree,clearCofactor:t.clearCofactor,fromBytes:t.fromBytes,toBytes:t.toBytes};return{CURVE:e,curveOpts:s}}function Jr(t){let{CURVE:e,
curveOpts:r}=Qr(t),n={hmac:t.hmac,randomBytes:t.randomBytes,lowS:t.lowS,bits2int:t.bits2int,bits2int_modN:t.bits2int_modN};return{CURVE:e,curveOpts:r,hash:t.hash,
ecdsaOpts:n}}function to(t,e){let r=e.Point;return Object.assign({},e,{ProjectivePoint:r,CURVE:Object.assign({},t,de(r.Fn.ORDER,r.Fn.BITS))})}function nr(t){let{CURVE:e,curveOpts:r,
hash:n,ecdsaOpts:o}=Jr(t),s=Xr(e,r),i=Fr(s,n,o);return to(t,i)}function me(t,e){let r=n=>nr({...t,hash:n});return{...r(e),create:r}}var rr={p:BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),n:BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632\
551"),h:BigInt(1),a:BigInt("0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc"),b:BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bc\
e3c3e27d2604b"),Gx:BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),Gy:BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb\
6406837bf51f5")},or={p:BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff"),n:BigInt("0xffffffffffffffff\
ffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973"),h:BigInt(1),a:BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffff\
ffffffffffeffffffff0000000000000000fffffffc"),b:BigInt("0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef"),Gx:BigInt(
"0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7"),Gy:BigInt("0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a1\
47ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f")},sr={p:BigInt("0x1ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff\
ffffffffffffffffffffffffffffffffffffffffff"),n:BigInt("0x01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb\
5c9b8899c47aebb6fb71e91386409"),h:BigInt(1),a:BigInt("0x1fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff\
ffffffffffffffffffffffffffc"),b:BigInt("0x0051953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef\
451fd46b503f00"),Gx:BigInt("0x00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd\
66"),Gy:BigInt("0x011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650")},eo=it(
rr.p),no=it(or.p),ro=it(sr.p);var ir=me({...rr,Fp:eo,lowS:!1},Mn);var ds=me({...or,Fp:no,lowS:!1},jn);var xs=me({...sr,Fp:ro,lowS:!1,allowedPrivateKeyLengths:[130,131,132]},Zn);var te=ir;function oo(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function Be(t){if(!Number.isSafeInteger(t)||t<0)throw new Error(
"positive integer expected, got "+t)}function Mt(t,...e){if(!oo(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("\
Uint8Array expected of length "+e+", got length="+t.length)}function ee(t){if(typeof t!="function"||typeof t.create!="function")throw new Error("Hash should be \
wrapped by utils.createHasher");Be(t.outputLen),Be(t.blockLen)}function Zt(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)
throw new Error("Hash#digest() has already been called")}function fr(t,e){Mt(t);let r=e.outputLen;if(t.length<r)throw new Error("digestInto() expects output buf\
fer of length at least "+r)}function pt(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function Ee(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}function nt(t,e){return t<<32-e|
t>>>e}function so(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function St(t){return typeof t=="string"&&(t=so(t)),Mt(t),t}var Kt=class{};function cr(t){let e=n=>t().update(St(n)).digest(),r=t();return e.outputLen=r.outputLen,e.blockLen=r.blockLen,e.create=()=>t(),e}function io(t,e,r,n){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,r,n);let o=BigInt(32),s=BigInt(4294967295),i=Number(r>>o&s),f=Number(r&s),c=n?
4:0,a=n?0:4;t.setUint32(e+c,i,n),t.setUint32(e+a,f,n)}function ar(t,e,r){return t&e^~t&r}function ur(t,e,r){return t&e^t&r^e&r}var Ae=class extends Kt{constructor(e,r,n,o){
super(),this.finished=!1,this.length=0,this.pos=0,this.destroyed=!1,this.blockLen=e,this.outputLen=r,this.padOffset=n,this.isLE=o,this.buffer=new Uint8Array(e),
this.view=Ee(this.buffer)}update(e){Zt(this),e=St(e),Mt(e);let{view:r,buffer:n,blockLen:o}=this,s=e.length;for(let i=0;i<s;){let f=Math.min(o-this.pos,s-i);if(f===
o){let c=Ee(e);for(;o<=s-i;i+=o)this.process(c,i);continue}n.set(e.subarray(i,i+f),this.pos),this.pos+=f,i+=f,this.pos===o&&(this.process(r,0),this.pos=0)}return this.
length+=e.length,this.roundClean(),this}digestInto(e){Zt(this),fr(e,this),this.finished=!0;let{buffer:r,view:n,blockLen:o,isLE:s}=this,{pos:i}=this;r[i++]=128,pt(
this.buffer.subarray(i)),this.padOffset>o-i&&(this.process(n,0),i=0);for(let l=i;l<o;l++)r[l]=0;io(n,o-8,BigInt(this.length*8),s),this.process(n,0);let f=Ee(e),
c=this.outputLen;if(c%4)throw new Error("_sha2: outputLen should be aligned to 32bit");let a=c/4,d=this.get();if(a>d.length)throw new Error("_sha2: outputLen bi\
gger than state");for(let l=0;l<a;l++)f.setUint32(4*l,d[l],s)}digest(){let{buffer:e,outputLen:r}=this;this.digestInto(e);let n=e.slice(0,r);return this.destroy(),
n}_cloneInto(e){e||(e=new this.constructor),e.set(...this.get());let{blockLen:r,buffer:n,length:o,finished:s,destroyed:i,pos:f}=this;return e.destroyed=i,e.finished=
s,e.length=o,e.pos=f,o%r&&e.buffer.set(n),e}clone(){return this._cloneInto()}},gt=Uint32Array.from([1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,
528734635,1541459225]);var fo=Uint32Array.from([1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,
2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,
3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,
3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,
2361852424,2428436474,2756734187,3204031479,3329325298]),vt=new Uint32Array(64),Se=class extends Ae{constructor(e=32){super(64,e,8,!1),this.A=gt[0]|0,this.B=gt[1]|
0,this.C=gt[2]|0,this.D=gt[3]|0,this.E=gt[4]|0,this.F=gt[5]|0,this.G=gt[6]|0,this.H=gt[7]|0}get(){let{A:e,B:r,C:n,D:o,E:s,F:i,G:f,H:c}=this;return[e,r,n,o,s,i,f,
c]}set(e,r,n,o,s,i,f,c){this.A=e|0,this.B=r|0,this.C=n|0,this.D=o|0,this.E=s|0,this.F=i|0,this.G=f|0,this.H=c|0}process(e,r){for(let l=0;l<16;l++,r+=4)vt[l]=e.getUint32(
r,!1);for(let l=16;l<64;l++){let u=vt[l-15],h=vt[l-2],g=nt(u,7)^nt(u,18)^u>>>3,y=nt(h,17)^nt(h,19)^h>>>10;vt[l]=y+vt[l-7]+g+vt[l-16]|0}let{A:n,B:o,C:s,D:i,E:f,F:c,
G:a,H:d}=this;for(let l=0;l<64;l++){let u=nt(f,6)^nt(f,11)^nt(f,25),h=d+u+ar(f,c,a)+fo[l]+vt[l]|0,y=(nt(n,2)^nt(n,13)^nt(n,22))+ur(n,o,s)|0;d=a,a=c,c=f,f=i+h|0,
i=s,s=o,o=n,n=h+y|0}n=n+this.A|0,o=o+this.B|0,s=s+this.C|0,i=i+this.D|0,f=f+this.E|0,c=c+this.F|0,a=a+this.G|0,d=d+this.H|0,this.set(n,o,s,i,f,c,a,d)}roundClean(){
pt(vt)}destroy(){this.set(0,0,0,0,0,0,0,0),pt(this.buffer)}};var lr=cr(()=>new Se);var Je=lr;var ve=class extends Kt{constructor(e,r){super(),this.finished=!1,this.destroyed=!1,ee(e);let n=St(r);if(this.iHash=e.create(),typeof this.iHash.update!="functi\
on")throw new Error("Expected instance of class which extends utils.Hash");this.blockLen=this.iHash.blockLen,this.outputLen=this.iHash.outputLen;let o=this.blockLen,
s=new Uint8Array(o);s.set(n.length>o?e.create().update(n).digest():n);for(let i=0;i<s.length;i++)s[i]^=54;this.iHash.update(s),this.oHash=e.create();for(let i=0;i<
s.length;i++)s[i]^=106;this.oHash.update(s),pt(s)}update(e){return Zt(this),this.iHash.update(e),this}digestInto(e){Zt(this),Mt(e,this.outputLen),this.finished=
!0,this.iHash.digestInto(e),this.oHash.update(e),this.oHash.digestInto(e),this.destroy()}digest(){let e=new Uint8Array(this.oHash.outputLen);return this.digestInto(
e),e}_cloneInto(e){e||(e=Object.create(Object.getPrototypeOf(this),{}));let{oHash:r,iHash:n,finished:o,destroyed:s,blockLen:i,outputLen:f}=this;return e=e,e.finished=
o,e.destroyed=s,e.blockLen=i,e.outputLen=f,e.oHash=r._cloneInto(e.oHash),e.iHash=n._cloneInto(e.iHash),e}clone(){return this._cloneInto()}destroy(){this.destroyed=
!0,this.oHash.destroy(),this.iHash.destroy()}},He=(t,e,r)=>new ve(t,e).update(r).digest();He.create=(t,e)=>new ve(t,e);function co(t,e,r){return ee(t),r===void 0&&(r=new Uint8Array(t.outputLen)),He(t,St(r),St(e))}var tn=Uint8Array.from([0]),hr=Uint8Array.of();function ao(t,e,r,n=32){
ee(t),Be(n);let o=t.outputLen;if(n>255*o)throw new Error("Length should be <= 255*HashLen");let s=Math.ceil(n/o);r===void 0&&(r=hr);let i=new Uint8Array(s*o),f=He.
create(t,e),c=f._cloneInto(),a=new Uint8Array(f.outputLen);for(let d=0;d<s;d++)tn[0]=d+1,c.update(d===0?hr:a).update(r).update(tn).digestInto(a),i.set(a,o*d),f.
_cloneInto(c);return f.destroy(),c.destroy(),pt(a,tn),i.slice(0,n)}var dr=(t,e,r,n,o)=>ao(t,co(t,e,r),n,o);function xr(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"}function uo(t){if(typeof t!="boolean")throw new Error(`b\
oolean expected, not ${t}`)}function z(t,...e){if(!xr(t))throw new Error("Uint8Array expected");if(e.length>0&&!e.includes(t.length))throw new Error("Uint8Array expected of length "+e+", g\
ot length="+t.length)}function ne(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)throw new Error("Hash#digest() has already been called")}
function en(t,e){z(t);let r=e.outputLen;if(t.length<r)throw new Error("digestInto() expects output buffer of length at least "+r)}function br(t){return new Uint8Array(
t.buffer,t.byteOffset,t.byteLength)}function rt(t){return new Uint32Array(t.buffer,t.byteOffset,Math.floor(t.byteLength/4))}function ot(...t){for(let e=0;e<t.length;e++)
t[e].fill(0)}function jt(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}var lo=new Uint8Array(new Uint32Array([287454020]).buffer)[0]===68;function ho(t){if(typeof t!="string")throw new Error("string expected");return new Uint8Array(new TextEncoder().encode(t))}function Gt(t){if(typeof t=="string")t=ho(t);else if(xr(t))t=Ct(t);else throw new Error("Uint8Array expected, got "+typeof t);return t}function pr(t,e){if(t.length!==e.length)return!1;let r=0;for(let n=0;n<t.length;n++)r|=t[n]^e[n];return r===0}var gr=(t,e)=>{function r(n,...o){if(z(n),!lo)throw new Error("Non little-endian hardware is not yet supported");if(t.nonceLength!==void 0){let d=o[0];if(!d)throw new Error(
"nonce / iv required");t.varSizeNonce?z(d):z(d,t.nonceLength)}let s=t.tagLength;s&&o[1]!==void 0&&z(o[1]);let i=e(n,...o),f=(d,l)=>{if(l!==void 0){if(d!==2)throw new Error(
"cipher output not supported");z(l)}},c=!1;return{encrypt(d,l){if(c)throw new Error("cannot encrypt() twice with same key + nonce");return c=!0,z(d),f(i.encrypt.
length,l),i.encrypt(d,l)},decrypt(d,l){if(z(d),s&&d.length<s)throw new Error("invalid ciphertext length: smaller than tagLength="+s);return f(i.decrypt.length,l),
i.decrypt(d,l)}}}return Object.assign(r,t),r};function yr(t,e,r=!0){if(e===void 0)return new Uint8Array(t);if(e.length!==t)throw new Error("invalid output lengt\
h, expected "+t+", got: "+e.length);if(r&&!re(e))throw new Error("invalid output, must be aligned");return e}function _e(t,e,r,n){if(typeof t.setBigUint64=="fun\
ction")return t.setBigUint64(e,r,n);let o=BigInt(32),s=BigInt(4294967295),i=Number(r>>o&s),f=Number(r&s),c=n?4:0,a=n?0:4;t.setUint32(e+c,i,n),t.setUint32(e+a,f,
n)}function wr(t,e,r){uo(r);let n=new Uint8Array(16),o=jt(n);return _e(o,0,BigInt(e),r),_e(o,8,BigInt(t),r),n}function re(t){return t.byteOffset%4===0}function Ct(t){
return Uint8Array.from(t)}var yt=16,rn=new Uint8Array(16),ct=rt(rn),xo=225,bo=(t,e,r,n)=>{let o=n&1;return{s3:r<<31|n>>>1,s2:e<<31|r>>>1,s1:t<<31|e>>>1,s0:t>>>1^xo<<24&-(o&1)}},$=t=>(t>>>
0&255)<<24|(t>>>8&255)<<16|(t>>>16&255)<<8|t>>>24&255|0;function po(t){t.reverse();let e=t[15]&1,r=0;for(let n=0;n<t.length;n++){let o=t[n];t[n]=o>>>1|r,r=(o&1)<<
7}return t[0]^=-e&225,t}var go=t=>t>64*1024?8:t>1024?4:2,Le=class{constructor(e,r){this.blockLen=yt,this.outputLen=yt,this.s0=0,this.s1=0,this.s2=0,this.s3=0,this.
finished=!1,e=Gt(e),z(e,16);let n=jt(e),o=n.getUint32(0,!1),s=n.getUint32(4,!1),i=n.getUint32(8,!1),f=n.getUint32(12,!1),c=[];for(let g=0;g<128;g++)c.push({s0:$(
o),s1:$(s),s2:$(i),s3:$(f)}),{s0:o,s1:s,s2:i,s3:f}=bo(o,s,i,f);let a=go(r||1024);if(![1,2,4,8].includes(a))throw new Error("ghash: invalid window size, expected\
 2, 4 or 8");this.W=a;let l=128/a,u=this.windowSize=2**a,h=[];for(let g=0;g<l;g++)for(let y=0;y<u;y++){let S=0,U=0,T=0,E=0;for(let C=0;C<a;C++){if(!(y>>>a-C-1&1))
continue;let{s0:F,s1:st,s2:K,s3:H}=c[a*g+C];S^=F,U^=st,T^=K,E^=H}h.push({s0:S,s1:U,s2:T,s3:E})}this.t=h}_updateBlock(e,r,n,o){e^=this.s0,r^=this.s1,n^=this.s2,o^=
this.s3;let{W:s,t:i,windowSize:f}=this,c=0,a=0,d=0,l=0,u=(1<<s)-1,h=0;for(let g of[e,r,n,o])for(let y=0;y<4;y++){let S=g>>>8*y&255;for(let U=8/s-1;U>=0;U--){let T=S>>>
s*U&u,{s0:E,s1:C,s2:q,s3:F}=i[h*f+T];c^=E,a^=C,d^=q,l^=F,h+=1}}this.s0=c,this.s1=a,this.s2=d,this.s3=l}update(e){ne(this),e=Gt(e),z(e);let r=rt(e),n=Math.floor(
e.length/yt),o=e.length%yt;for(let s=0;s<n;s++)this._updateBlock(r[s*4+0],r[s*4+1],r[s*4+2],r[s*4+3]);return o&&(rn.set(e.subarray(n*yt)),this._updateBlock(ct[0],
ct[1],ct[2],ct[3]),ot(ct)),this}destroy(){let{t:e}=this;for(let r of e)r.s0=0,r.s1=0,r.s2=0,r.s3=0}digestInto(e){ne(this),en(e,this),this.finished=!0;let{s0:r,s1:n,
s2:o,s3:s}=this,i=rt(e);return i[0]=r,i[1]=n,i[2]=o,i[3]=s,e}digest(){let e=new Uint8Array(yt);return this.digestInto(e),this.destroy(),e}},nn=class extends Le{constructor(e,r){
e=Gt(e),z(e);let n=po(Ct(e));super(n,r),ot(n)}update(e){e=Gt(e),ne(this);let r=rt(e),n=e.length%yt,o=Math.floor(e.length/yt);for(let s=0;s<o;s++)this._updateBlock(
$(r[s*4+3]),$(r[s*4+2]),$(r[s*4+1]),$(r[s*4+0]));return n&&(rn.set(e.subarray(o*yt)),this._updateBlock($(ct[3]),$(ct[2]),$(ct[1]),$(ct[0])),ot(ct)),this}digestInto(e){
ne(this),en(e,this),this.finished=!0;let{s0:r,s1:n,s2:o,s3:s}=this,i=rt(e);return i[0]=r,i[1]=n,i[2]=o,i[3]=s,e.reverse()}};function mr(t){let e=(n,o)=>t(o,n.length).
update(Gt(n)).digest(),r=t(new Uint8Array(16),0);return e.outputLen=r.outputLen,e.blockLen=r.blockLen,e.create=(n,o)=>t(n,o),e}var on=mr((t,e)=>new Le(t,e)),yo=mr(
(t,e)=>new nn(t,e));var fn=16,wo=4,Ue=new Uint8Array(fn),mo=283;function cn(t){return t<<1^mo&-(t>>7)}function Br(t,e){let r=0;for(;e>0;e>>=1)r^=t&-(e&1),t=cn(t);return r}var Bo=(()=>{
let t=new Uint8Array(256);for(let r=0,n=1;r<256;r++,n^=cn(n))t[r]=n;let e=new Uint8Array(256);e[0]=99;for(let r=0;r<255;r++){let n=t[255-r];n|=n<<8,e[t[r]]=(n^n>>
4^n>>5^n>>6^n>>7^99)&255}return ot(t),e})();var Eo=t=>t<<24|t>>>8,sn=t=>t<<8|t>>>24;function Ao(t,e){if(t.length!==256)throw new Error("Wrong sbox length");let r=new Uint32Array(256).map((a,d)=>e(t[d])),n=r.map(sn),o=n.map(sn),s=o.map(sn),i=new Uint32Array(
256*256),f=new Uint32Array(256*256),c=new Uint16Array(256*256);for(let a=0;a<256;a++)for(let d=0;d<256;d++){let l=a*256+d;i[l]=r[a]^n[d],f[l]=o[a]^s[d],c[l]=t[a]<<
8|t[d]}return{sbox:t,sbox2:c,T0:r,T1:n,T2:o,T3:s,T01:i,T23:f}}var Ar=Ao(Bo,t=>Br(t,3)<<24|t<<16|t<<8|Br(t,2));var So=(()=>{let t=new Uint8Array(16);for(let e=0,r=1;e<16;e++,r=cn(r))t[e]=r;return t})();function vo(t){z(t);let e=t.length;if(![16,24,32].includes(e))throw new Error(
"aes: invalid key size, should be 16, 24 or 32, got "+e);let{sbox2:r}=Ar,n=[];re(t)||n.push(t=Ct(t));let o=rt(t),s=o.length,i=c=>oe(r,c,c,c,c),f=new Uint32Array(
e+28);f.set(o);for(let c=s;c<f.length;c++){let a=f[c-1];c%s===0?a=i(Eo(a))^So[c/s-1]:s>6&&c%s===4&&(a=i(a)),f[c]=f[c-s]^a}return ot(...n),f}function Ie(t,e,r,n,o,s){return t[r<<8&65280|n>>>8&255]^e[o>>>8&65280|s>>>24&255]}function oe(t,e,r,n,o){return t[e&255|r&65280]|t[n>>>16&255|o>>>16&65280]<<16}
function Er(t,e,r,n,o){let{sbox2:s,T01:i,T23:f}=Ar,c=0;e^=t[c++],r^=t[c++],n^=t[c++],o^=t[c++];let a=t.length/4-2;for(let g=0;g<a;g++){let y=t[c++]^Ie(i,f,e,r,n,
o),S=t[c++]^Ie(i,f,r,n,o,e),U=t[c++]^Ie(i,f,n,o,e,r),T=t[c++]^Ie(i,f,o,e,r,n);e=y,r=S,n=U,o=T}let d=t[c++]^oe(s,e,r,n,o),l=t[c++]^oe(s,r,n,o,e),u=t[c++]^oe(s,n,
o,e,r),h=t[c++]^oe(s,o,e,r,n);return{s0:d,s1:l,s2:u,s3:h}}function Oe(t,e,r,n,o){z(r,fn),z(n),o=yr(n.length,o);let s=r,i=rt(s),f=jt(s),c=rt(n),a=rt(o),d=e?0:12,l=n.length,u=f.getUint32(d,e),{s0:h,s1:g,s2:y,s3:S}=Er(t,i[0],
i[1],i[2],i[3]);for(let T=0;T+4<=c.length;T+=4)a[T+0]=c[T+0]^h,a[T+1]=c[T+1]^g,a[T+2]=c[T+2]^y,a[T+3]=c[T+3]^S,u=u+1>>>0,f.setUint32(d,u,e),{s0:h,s1:g,s2:y,s3:S}=
Er(t,i[0],i[1],i[2],i[3]);let U=fn*Math.floor(c.length/wo);if(U<l){let T=new Uint32Array([h,g,y,S]),E=br(T);for(let C=U,q=0;C<l;C++,q++)o[C]=n[C]^E[q];ot(T)}return o}function Ho(t,e,r,n,o){let s=o?o.length:0,i=t.create(r,n.length+s);o&&i.update(o);let f=wr(8*n.length,8*s,e);i.update(n),i.update(f);let c=i.digest();return ot(
f),c}var Sr=gr({blockSize:16,nonceLength:12,tagLength:16,varSizeNonce:!0},function(e,r,n){if(r.length<8)throw new Error("aes/gcm: invalid nonce length");let o=16;
function s(f,c,a){let d=Ho(on,!1,f,a,n);for(let l=0;l<c.length;l++)d[l]^=c[l];return d}function i(){let f=vo(e),c=Ue.slice(),a=Ue.slice();if(Oe(f,!1,a,a,c),r.length===
12)a.set(r);else{let l=Ue.slice(),u=jt(l);_e(u,8,BigInt(r.length*8),!1);let h=on.create(c).update(r).update(l);h.digestInto(a),h.destroy()}let d=Oe(f,!1,a,Ue);return{
xk:f,authKey:c,counter:a,tagMask:d}}return{encrypt(f){let{xk:c,authKey:a,counter:d,tagMask:l}=i(),u=new Uint8Array(f.length+o),h=[c,a,d,l];re(f)||h.push(f=Ct(f)),
Oe(c,!1,d,f,u.subarray(0,f.length));let g=s(a,l,u.subarray(0,u.length-o));return h.push(g),u.set(g,f.length),ot(...h),u},decrypt(f){let{xk:c,authKey:a,counter:d,
tagMask:l}=i(),u=[c,a,l,d];re(f)||u.push(f=Ct(f));let h=f.subarray(0,-o),g=f.subarray(-o),y=s(a,l,h);if(u.push(y),!pr(y,g))throw new Error("aes/gcm: invalid gha\
sh tag");let S=Oe(c,!1,d,h);return ot(...u),S}}});var _o=(t,e,r,n)=>dr(Je,t,e,r,n),Lo=t=>te.utils.randomSecretKey(t),Uo=t=>te.getPublicKey(t,!1),Io=(t,e)=>te.getSharedSecret(t,e,!1).slice(1,33),Oo=(t,e)=>te.sign(
Je(t),e).toCompactRawBytes(),To=(t,e,r)=>Sr(t,e).encrypt(r);return Ir(Co);})();

return lib;
}
