import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {validateSchedule} from './scheduler.js';

const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const script=html.split('<script>')[1].split('</script>')[0];
function field(){
  return {children:[],attributes:{},append(el){this.children.push(el)},
    setAttribute(k,v){this.attributes[k]=v},getAttribute(k){return this.attributes[k]},
    add(option){this.children.push(option)},
    querySelector(s){return this.children.map(el=>el.children[0]).find(el=>el.className===s.slice(1))}};
}
function setup(){
  const map=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,Object.assign(field(),{id})]));
  const ctx={document:{getElementById:k=>map[k],createElement:field},
    Option:class {constructor(label,value){this.label=label;this.value=value}},
    fetch:async()=>({json:async()=>({ok:true,build:'v5'})})};
  vm.runInNewContext(script,ctx);
  map.consent.checked=true;
  map.name.value='Schedule Assistant Bot';
  map.link.value='https://meet.google.com/abc-defg-hij';
  return {ctx,map};
}
test('separate hour and minute selectors contain 00 through 23 and 00 through 59',()=>{
  const {ctx,map}=setup();
  assert.equal(html.includes('datetime-local'),false);
  for(const box of [map.join,map.leave]){
    const h=box.querySelector('.hour'),m=box.querySelector('.minute');
    assert.equal(h.children.length,24); assert.equal(m.children.length,60);
    assert.equal(m.children[0].value,'00'); assert.equal(m.children[5].value,'05');
    assert.equal(m.children[59].value,'59');
  }
  assert.equal(ctx.parts(Date.parse('2027-01-01T18:35:00Z')).join(' '),'2027-01-02 00 05');
});
test('UI sends correct IST join, sorted messages and leave across midnight',async()=>{
  const {ctx,map}=setup();
  const fill=(box,iso)=>{const [day,h,m]=ctx.parts(Date.parse(iso+'+05:30'));box.querySelector('.date').value=day;box.querySelector('.hour').value=h;box.querySelector('.minute').value=m};
  fill(map.join,'2027-01-01T23:57');fill(map.leave,'2027-01-02T00:10');
  for(const iso of ['2027-01-02T00:05','2027-01-01T23:59','2027-01-02T00:00']){
    const box=field();ctx.buildTime(box,Date.parse(iso+'+05:30'),'Chat');
    map.actions.children.push({dataset:{type:'SEND_MESSAGE'},querySelector:s=>s==='.payload'?{value:'Test'}:box});
  }
  const {schedule}=await ctx.makePayload();
  const v=validateSchedule(schedule,Date.parse('2027-01-01T23:55+05:30'));
  assert.equal(v.actions.map(a=>ctx.parts(a.at).slice(1).join(':')).join(','),'23:57,23:59,00:00,00:05,00:10');
  map.actions.children.push(map.actions.children[0]);
  await assert.rejects(ctx.makePayload(),/minute already taken/);
});
test('new actions default to different minutes after the selected join time',()=>{
  const {ctx,map}=setup();
  const a=ctx.defaultActionTime(),box=field();ctx.buildTime(box,a,'Chat');
  map.actions.children.push({querySelector:()=>box});
  const b=ctx.defaultActionTime();
  assert.ok(b>a && a>Date.parse(ctx.readTime(map.join)) && b<Date.parse(ctx.readTime(map.leave)));
});
