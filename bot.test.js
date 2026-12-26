import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mediaControlState} from './bot.js';

test('recognizes media toggle action labels and explicit state',()=>{
  for(const [kind, attrs, expected] of [
    ['microphone',{label:'Turn off microphone (Ctrl+D)'},true],
    ['microphone',{label:'Turn on microphone (Ctrl+D)'},false],
    ['microphone',{label:'Turn your microphone off'},true],
    ['microphone',{label:'Turn your microphone on'},false],
    ['microphone',{label:'Mute microphone'},true],
    ['microphone',{label:'Unmute microphone'},false],
    ['microphone',{label:'Microphone is muted'},false],
    ['microphone',{label:'Microphone is unmuted'},true],
    ['microphone',{label:'Microphone',muted:'true'},false],
    ['microphone',{tooltipText:'Turn on microphone'},false],
    ['camera',{label:'Turn off camera'},true],
    ['camera',{label:'Turn on camera'},false],
    ['camera',{label:'Camera is off'},false],
    ['microphone',{label:'Turn on microphone',muted:'false'},null],
    ['microphone',{label:'Microphone settings'},null],
    ['microphone',{label:'Turn off camera',muted:'false'},null],
  ])assert.equal(mediaControlState(kind,attrs),expected,JSON.stringify(attrs));
});

import {MeetBot,JOIN_LABEL,GUEST_LABEL,NAME_LABEL,CHECKS,nextStep,timeoutCode} from './bot.js';

test('labels seen in the live guest form, including its longer accessible name',()=>{
  assert.ok(GUEST_LABEL.test('Continue as guest'));
  assert.ok(NAME_LABEL.test('Enter your name'));
  for(const label of ['Join now without microphone & camera','Join now without camera','Join now','Ask to join','Ask to join without microphone and camera','Join meeting'])assert.ok(JOIN_LABEL.test(label),label);
  for(const label of ['Other ways to join','Sign in to join','Rejoin','Join by phone','Leave call','Join with Google'])assert.equal(JOIN_LABEL.test(label),false,label);
});

test('ordinary footer and sign-in option do not trigger a block',()=>{
  const reason = string=>CHECKS.find(([,regex])=>regex.test(string))?.[0];
  assert.equal(reason("System info will be sent to confirm you're not a bot."),undefined);
  assert.equal(reason('Or sign in to join'),undefined);
  assert.equal(reason('This call is open to anyone'),undefined);
  assert.equal(reason('You can’t join this video call'),'DENIED');
  assert.equal(reason('This meeting has ended'),'ENDED');
  assert.equal(reason('Sign in to confirm you’re not a bot'),'VERIFY');
  assert.equal(reason('Check your meeting code'),'BAD_CODE');
  assert.equal(reason('Sign in to join this meeting'),'LOGIN');
});
test('no controls, stalled guest, loading, sign-in and admission are distinct',()=>{
  assert.equal(timeoutCode({},{}),'NO_CONTROLS');
  assert.equal(timeoutCode({},{guest:true}),'GUEST_STALLED');
  assert.equal(timeoutCode({loading:true},{}),'GETTING_READY');
  assert.equal(timeoutCode({signin:true},{}),'SIGN_IN_SCREEN');
  assert.equal(timeoutCode({},{submitted:true}),'ADMISSION');
  assert.equal(timeoutCode({name:true,join:true,enabled:false},{}),'NO_SUBMIT');
});
test('device choice and verification handling',()=>{
  assert.equal(nextStep({device:true,without:true,guest:true},{},true),'device');
  assert.equal(nextStep({device:true,without:true,guest:true},{},false),'without');
  assert.equal(nextStep({block:'VERIFY',guest:true},{},true),'stop');
  assert.equal(nextStep({name:true,filled:true,join:true,enabled:true},{submitted:true},true),'wait');
});

// Synthetic browser controls. No external network or real meeting is used.
function fixture({blocked,delay=false}={}) {
  const calls=[],logs=[];
  const bot=new MeetBot(null,new AbortController().signal,m=>logs.push(m));
  const schedule={botName:'Schedule Assistant Bot'};
  bot.leaveAt=Date.now()+30000;
  let step='guest',name='';
  bot.page={url:()=> 'https://meet.google.com/abc-defg-hij',isClosed:()=>false,
    waitForTimeout:async()=>{if(step==='pending')step='inside'}};
  bot.muteVisible=async()=>calls.push('mute');
  function control(shown,onClick){
    return {first(){return this},isVisible:async()=>!!shown(),isEnabled:async()=>!!name,
      getAttribute:async()=> '60', inputValue:async()=>name,fill:async n=>{name=n;calls.push('fill')},
      click:async opts=>{if(!shown())throw Error('hidden'); if(opts?.trial){calls.push('trial');return}onClick()}};
  }
  const none=control(()=>false);
  bot.locators=()=>({
    inside:control(()=>step==='inside'),guest:control(()=>step==='guest',()=>{calls.push('guest');step='name'}),
    name:control(()=>step==='name'),join:control(()=>step==='name'&&JOIN_LABEL.test('Join now without microphone & camera'),()=>{calls.push('submit');step=delay?'pending':'inside'}),
    device:none,without:none,loading:none,continueName:none,signin:control(()=>step==='guest'),
    waiting:none,verify:none,checks:blocked?[[blocked,control(()=>true)]]:[]
  });
  return {bot,calls,logs,schedule};
}
test('preflight stops at the enabled button and does not request admission',async()=>{
  const f=fixture();
  await f.bot.driveGuestJoin(f.schedule,true);
  assert.deepEqual(f.calls,['mute','guest','fill','trial']);
  assert.match(f.logs.at(-1),/READY/);
  assert.equal(f.bot.admitted,false);
});
test('scheduled guest joins only once, requires admission and checks mute',async()=>{
  const f=fixture({delay:true});
  await f.bot.driveGuestJoin(f.schedule);
  assert.deepEqual(f.calls,['mute','guest','fill','mute','submit','mute']);
  assert.equal(f.bot.admitted,true);
  assert.ok(f.logs.every(t=>!t.includes(f.schedule.botName)));
});
test('access and human verification errors stop before a guest attempt',async()=>{
  for(const blocked of ['VERIFY','DENIED','BAD_CODE','ENDED']){
    const f=fixture({blocked});
    await assert.rejects(f.bot.driveGuestJoin(f.schedule),new RegExp('v5/'+blocked));
    assert.deepEqual(f.calls,[]);
  }
});
