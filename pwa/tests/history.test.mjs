import {clientSource} from '../scripts/bundle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const ctx=vm.createContext({});
vm.runInContext(clientSource('history','timeline'),ctx);
const cycle=(dose='',time='')=>({glucose:'',dose,time,readings:Array(11).fill('')});
const day=date=>({date,cycles:{am:cycle('2','7:30 AM'),pm:cycle('2.00','7:30 PM')}});
const now=Date.parse('2027-01-02T06:00Z');
test('log times, estimates and unknowns remain distinct across midnight and New Year',()=>{
 const d=day('2026-12-31');
 d.cycles.pm.readings[5]='175';
 d.cycles.pm.glucose='210';
 d.cycles.pm.readings[6]='HI';
 let [result]=ctx.historyDays([d],now);
 assert.equal(result.points[0].when,'Time unknown');
 assert.equal(result.points[1].when,'Est. 1:30 AM · Jan 1');
 assert.equal(result.points[2].value,null);
 d.logged={pm:{6:Date.parse('2027-01-01T09:23Z')}};
 [result]=ctx.historyDays([d],now);
 assert.equal(result.points[1].when,'Logged 1:23 AM · Jan 1');
});
test('consecutive dose changes only, with gaps, skips and partial records',()=>{
 const a=day('2026-12-29'),b=day('2026-12-31'),c=day('2027-01-01');
 b.vialOpened=true;b.cycles.am=cycle('1.5','7:25 AM');
 c.cycles.am=cycle('SKIP');c.cycles.pm=cycle('1.25');
 const rows=ctx.historyDays([c,b,{date:'2026-12-30',missing:true},a],now);
 assert.equal(rows[0].events.length,0);
 assert.equal(rows[2].events.join(','),'New vial,PM dose changed');
 assert.equal(rows[3].events.length,0);
 assert.equal(rows[3].shots[0].state,'Skipped');
 assert.equal(rows[3].shots[1].state,'Check sheet');
});
test('spring forward uses elapsed hours and ambiguous fall shot times stay unverified',()=>{
 const d=day('2026-03-07');
 d.cycles.pm.readings[6]='188';
 assert.equal(ctx.historyDays([d],now)[0].points[0].when,'Est. 3:30 AM · Mar 8');
 const f=day('2026-11-01');f.cycles.am=cycle('2','1:30 AM');
 f.cycles.am.readings[0]='200';
 const [result]=ctx.historyDays([f],now);
 assert.equal(result.points[0].when,'Time unknown');
 assert.equal(result.shots[0].state,'Check sheet');
});
test('older deployments label the returned range and correct the toggle',async()=>{
 const nodes={week:{open:true},weekData:{replaceChildren(){},append(){}},weekState:{}};
 const pressed=[];
 const c=vm.createContext({$:id=>nodes[id],document:{hidden:false},config:true,clockDay:()=>'today',
  options:[0,1,2].map(i=>({setAttribute(_,v){pressed[i]=v}})),
  readHistory:async()=>({success:true,days:Array(7),date:'today'})});
 vm.runInContext(clientSource('history')+';period=30;weekChart=()=>{};',c);
 await c.loadWeek();
 assert.match(nodes.weekState.textContent,/Showing 7 days.*30 days/);
 assert.deepEqual(pressed,['true','false','false']);
 await c.loadWeek();
 assert.equal(nodes.weekState.textContent,"");
});
test('same-hour readings remain individually selectable in logging order',()=>{
 const d=day('2026-12-31');
 d.cycles.pm.readings[5]='159';
 d.logged={pm:{6:Date.parse('2027-01-01T09:20Z')}};
 d.extra=[42,31].map(m=>({key:'pm',hour:6,at:Date.parse('2027-01-01T09:'+m+'Z'),minutes:330+m,value:159}));
 const points=ctx.historyDays([d],now)[0].points;
 assert.deepEqual(Array.from(points,p=>p.when),[20,31,42].map(m=>'Logged 1:'+m+' AM · Jan 1'));
 assert.ok(points[0].slot<points[1].slot&&points[1].slot<points[2].slot);
});

test('report refuses older scripts, incomplete ranges and invalidated reads',async()=>{
 const node=()=>({append(...nodes){this.nodes=nodes},setAttribute(){}});
 const c=vm.createContext({element:node,config:true,busy:false,clockDay:()=>'today',document:{hidden:false},weekRevision:1});
 vm.runInContext(clientSource('report'),c);
 const [open,status]=c.reportButton(7,1).nodes;
 c.request=async()=>({success:true,date:'today',days:Array(7)});
 await open.onclick();
 assert.match(status.textContent,/Update Apps Script/);
 c.request=async()=>({success:true,date:'today',days:Array(6),report:true});
 await open.onclick();
 assert.match(status.textContent,/verify/);
 c.request=async()=>{c.weekRevision++;return {success:true,date:'today',days:Array(7),report:true}};
 await open.onclick();
 assert.match(status.textContent,/Checking/);
});

test('30-day report retains missing dates, explicit skips, repeated tests and plain text notes',()=>{
 function element(tag,text,cls){
  return {tag,text,cls,cells:[],dataset:{},append(...children){this.cells.push(...children)},
   setAttribute(){},insertCell(){const cell=element('td');cell.cellIndex=this.cells.length;this.append(cell);return cell},
   insertRow(){const row=element('tr');this.append(row);return row},
   createTHead(){return this},createTBody(){return this}};
 }
 const c=vm.createContext({element,document:{createElementNS:(_,tag)=>element(tag)}});
 vm.runInContext(clientSource('history','timeline','report'),c);
 const rows=Array.from({length:30},(_,i)=>day('2025-12-'+(31-i).toString().padStart(2,'0')));
 rows[1].cycles.pm=cycle('SKIP');
 rows[1].cycles.am.readings[5]='152';
 rows[1].extra=[{key:'am',hour:6,value:152,at:Date.parse('2025-12-30T21:44Z'),minutes:374}];
 rows[1].remarks='<b>sample</b>';
 rows[2]={date:rows[2].date,missing:true};
 const report=c.vetPreview(rows);
 const flat=node=>[node,...node.cells.flatMap(flat)];
 const nodes=flat(report);
 assert.equal(report.cells.length,2);
 assert.equal(nodes.filter(n=>n.tag==='tr').length,31);
 assert.equal(nodes.filter(n=>n.tag==='span'&&n.text===152).length,2);
 assert.ok(nodes.some(n=>n.text==='Skipped'));
 assert.ok(nodes.some(n=>n.textContent==='Sheet row unavailable'));
 assert.ok(nodes.some(n=>n.text==='Dec 30 · <b>sample</b>'));
});

test('vet bands and summary include repeats and exclude blanks, invalid readings and skipped shots',()=>{
 const c=vm.createContext({});
 vm.runInContext(clientSource('report'),c);
 for(const [i,pair] of [[1,49],[50,99],[100,199],[200,299],[300,399],[400,499],[500,650]].entries())
  for(const v of pair)assert.equal(c.reportBand(v),'band'+i);
 assert.equal(c.reportBand(null),'');
 const days=[{date:'2026-12-31',points:[100,100,null,201,245].map(value=>({value})),shots:[{time:'7:30 AM',state:'2'},{state:'Skipped'}]}];
 const stats=c.reportStats(days);
 assert.equal(stats.n,4);assert.equal(stats.median,150.5);assert.equal(stats.range,'100–245');
 assert.equal(stats.last.state,'2');
 assert.equal(c.reportStats([]).median,null);
});
