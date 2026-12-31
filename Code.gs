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
const SCRIPT_RELEASE = '2.2.0';
const HEADER = 6;
const FIRST = 7;
const CYCLES = { am: { bg: 2, dose: 3, time: 4 }, pm: { bg: 16, dose: 17, time: 18 } };

const ACTIONS = ['am_preshot','pm_preshot','am_insulin','pm_insulin','am_skip','pm_skip','mid_cycle','remarks','last_glucose','last_insulin','today','care_week'];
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
    const action = p.action;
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
    if (readOnly) {
      lock.releaseLock();
      lock=null;
    }
    mark('open');
    const ss = SpreadsheetApp.openById(spreadsheetId());
    const now = new Date();
    const today = day(now);
    mark(readOnly ? 'read' : 'record');
    // Compare after obtaining the lock. Siri and older Workers omit this field.
    if (p.expected_date !== undefined && p.expected_date !== today)
      return reply(false,'The sheet date changed. Nothing saved. Review the date before logging.');
    if (action === 'care_week' && client === 'pwa') return careWeek(ss, now, p.days, p.report === true);
    if (action === 'last_insulin') return lastInsulin(ss, now);
    if (action === 'last_glucose') return lastGlucose(ss, now);
    if (action === 'mid_cycle') return midCycle(ss, now, p, secret);
    if (action === 'today' && p.summary === true) return overview(ss, now);
    if (action === 'today') return todayStatus(findRow(ss,today));
    if (action === 'remarks') return appendRemark(findRow(ss,today),p.value,now,p.request_id);
    if (!['am_preshot','pm_preshot','am_insulin','pm_insulin','am_skip','pm_skip'].includes(action)) fail('Unknown action.');
    const row = findRow(ss, today);
    const cycle = action.startsWith('am_') ? 'am' : 'pm';
    const c = CYCLES[cycle];
    const label = cycle.toUpperCase();
    if (action === 'am_preshot' || action === 'pm_preshot') {
      return writeGlucose(row, c.bg, glucose(p.value), `${cycleName(cycle)} pre-shot`, now, 'preshot',ss,today+' '+label);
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
          !!shotTime(today,oldTime) && shotTime(today,oldTime)<=now && oldTime.trim().toUpperCase().endsWith(label);
        const existing = oldDose || oldTime ? describeInsulin(oldDose, oldTime) : 'occupied by a formula or hidden value';
        return reply(false, `${same ? 'Already recorded' : 'Not saved'}: today's ${cycleName(cycle).toLowerCase()} insulin entry is ${existing}. No new entry was made. Check the sheet before changing it.`, {already_recorded: same});
      }
      const clock = Utilities.formatDate(now, timezone(), 'h:mm a');
      if (!skip && !clock.endsWith(label)) fail(`It is ${clock}. The ${label} shortcut does not match the current half of the day. Log manually if this is an unusual schedule.`);
      if (row.compact) {
        if(doseClock(priorNote,today,cycle,''))fail('Check the existing shot note before recording insulin.');
        const note=[priorNote,SHOT_PREFIX+today+' '+label+' '+dose+' U at '+clock].filter(Boolean).join('\n');
        checkDestination(pair);
        if(!pair.isBlank()||pair.getNote()!==priorNote)fail('Insulin cell changed. Check the sheet.');
        pair.setValue(dose);
        if(!skip){
          if(pair.getNote()!==priorNote)fail('Shot note changed. Check the Units cell before retrying.');
          pair.setNote(note);
        }
        SpreadsheetApp.flush();
        if(pair.getValue()!==dose || (!skip && doseClock(pair.getNote(),today,cycle,dose)!==clock))
          fail('Insulin save unconfirmed. Check the Units cell and note before retrying.');
        return reply(true,skip ? `${cycleName(cycle)} insulin marked as skipped today.` :
          `Recorded ${dose} units for ${cycleName(cycle).toLowerCase()} insulin at ${clock} today.`);
      }
      checkDestination(pair);
      if(!pair.isBlank())fail('Insulin cells changed. Check the sheet.');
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
      const saved = pair.getDisplayValues()[0];
      return reply(true, skip ? `${cycleName(cycle)} insulin marked as skipped today.` : `Recorded ${saved[0]} units for ${cycleName(cycle).toLowerCase()} insulin at ${saved[1]} today.`);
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
function findRow(ss, date) {
  const row = rowsForYear(ss, date.slice(0,4)).find(r=>r.date===date);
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
function appendReading(log,measured,value,cycle,hour,minutes,type) {
  log.sheet.appendRow([measured,value,cycle,hour,minutes,type,measured.getTime()]);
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
function writeGlucose(row,col,value,label,measured,kind,ss,cycle,hour=0,minutes='',detail='',log=null) {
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
  const humanNote = detail || `Siri logged: ${Utilities.formatDate(measured,timezone(),'yyyy-MM-dd h:mm a')} local time (logging time, not independently verified measurement time).`;
  const prior=cell.getNote();
  const note = [prior, humanNote, readingNote(row,col,value,measured,kind)].filter(Boolean).join('\n');
  cell.setValue(value);
  if(cell.getNote()!==prior)fail('Reading note changed. Check the annual cell before retrying.');
  cell.setNote(note);
  SpreadsheetApp.flush();
  // The tabs cannot be committed atomically. Never retry an ambiguous append.
  try {
    appendReading(target,measured,value,cycle,hour,minutes,'Annual');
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
function midTarget(ss, now, measured) {
  const today=day(now), yesterday=previousDay(today);
  const rows=history(ss,now).filter(r=>r.date===today || r.date===yesterday);
  const list=events(rows,now);
  const shot=list[0];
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
function midCycle(ss, now, p, secret) {
  const value=glucose(p.value);
  const commit=p.stage==='commit';
  if (!commit && p.stage!=='preview') fail('Mid Cycle requires a preview and confirmation.');
  const measured=commit ? new Date(p.measured_at) : now;
  if (!Number.isFinite(measured.getTime()) || measured>now || now-measured>300000) fail('Mid-cycle confirmation expired. Start again.');
  const t=midTarget(ss,now,measured);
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
  if (existing.some(r=>r[6]===measured.getTime()))
    return reply(false,'Already recorded. Check Readings. No new reading was saved.',{already_recorded:true});
  const payload=JSON.stringify([stamp,value,t.row.sheet.getSheetId(),t.row.number,physicalColumn(t.row,t.col),t.shot.dose,t.shot.clock,old,existing.length]);
  const sig=signature(secret, payload);
  if (commit && p.confirmation!==sig) {
    if (occupied && +old===value) return reply(false,'Already recorded in this cell. Check both tabs. No new reading saved.',{already_recorded:true});
    fail('The reading or target changed. Check both tabs and start Mid Cycle again.');
  }
  if (!commit) {
    const question=occupied
      ? label+' already contains '+old+'. Keep it and save '+value+' as a separate test in Readings?'
      : 'Save to '+label+'?';
    return reply(true,'The reading is '+value+', '+elapsed+' after the '+cycleName(t.cycle).toLowerCase()+' shot. '+question,
      {measured_at:stamp,confirmation:sig});
  }
  if (occupied) {
    const target=log || readingLog(ss,true);
    if (cell.getFormula() || cell.getDisplayValue().trim()!==old)
      return reply(false,'The reading or target changed. Check the sheet and start Mid Cycle again.');
    appendReading(target,measured,value,cycle,t.hour,t.minutes,'Additional');
    return reply(true,'Saved '+value+' separately in Readings for '+label+' '+dateLabel(t.row.date,now)+'. Kept '+old+' in the annual tab.');
  }
  const note='Reading logged '+Utilities.formatDate(measured,timezone(),'yyyy-MM-dd h:mm a')+' local time, '+elapsed+' after recorded injection ('+t.shot.clock+'). Rounded to +'+t.hour+'.';
  return writeGlucose(t.row,t.col,value,label,measured,'mid_cycle',ss,cycle,t.hour,t.minutes,note,log);
}

// Remarks are ordinary cell text, not Google Sheets cell notes.
function remarkText(value) {
  if (typeof value !== 'string') fail('Please dictate a text remark.');
  const text = value.trim();
  if (!text || text.length > 2000) fail('Remark must contain 1 to 2000 characters.');
  return text;
}
function appendRemark(row, value, now, requestId) {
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
  return reply(true, 'Remark saved for today.');
}

