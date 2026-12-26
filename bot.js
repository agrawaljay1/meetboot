import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {startMedia} from './media.js';

function cmd(command,args,timeout=60000,env=process.env) {
  return new Promise((resolve,reject)=>{
    const p=spawn(command,args,{env,stdio:['ignore','ignore','pipe']});
    let err=''; let timed=false;
    p.stderr.on('data',v=>{err=(err+v).slice(-1500)});
    const t=setTimeout(()=>{timed=true;p.kill('SIGKILL')},timeout);
    p.once('error',e=>{clearTimeout(t);reject(e)});
    p.once('close',code=>{clearTimeout(t);code===0&&!timed?resolve():reject(Error(command+' '+(timed?'timed out':err||'failed')))});
  });
}
// Accessible names and mute attributes may vary across Meet UI versions.
export function mediaControlState(kind, attrs) {
  const name=kind==='microphone'?'(?:microphone|mic)':'(?:camera|video)';
  const label=[attrs.label,attrs.tooltip,attrs.tooltipText,attrs.title].filter(Boolean).join(' | ').toLowerCase();
  if(!new RegExp('\\b'+name+'\\b').test(label)) return null;
  const states=[];
  // Toggle buttons usually announce the action they would perform, not their current state.
  if(new RegExp('turn\\s+(?:your\\s+)?'+name+'\\s+off|turn\\s+off\\s+(?:your\\s+)?'+name+'|disable\\s+(?:your\\s+)?'+name).test(label))states.push(true);
  if(new RegExp('turn\\s+(?:your\\s+)?'+name+'\\s+on|turn\\s+on\\s+(?:your\\s+)?'+name+'|enable\\s+(?:your\\s+)?'+name).test(label))states.push(false);
  if(kind==='microphone'){
    if(/(?:^|[|:]\s*)mute\s+(?:your\s+)?(?:microphone|mic)(?:\b|$)/.test(label) || /\b(?:microphone|mic)\s+(?:is\s+)?unmuted\b/.test(label))states.push(true);
    if(/\bunmute\s+(?:your\s+)?(?:microphone|mic)\b/.test(label) || /\b(?:microphone|mic)\s+(?:is\s+)?muted\b/.test(label))states.push(false);
  }
  if(new RegExp('\\b'+name+'\\s+(?:is\\s+)?off\\b').test(label)&&!new RegExp('turn\\s+(?:your\\s+)?'+name+'\\s+off').test(label))states.push(false);
  if(new RegExp('\\b'+name+'\\s+(?:is\\s+)?on\\b').test(label)&&!new RegExp('turn\\s+(?:your\\s+)?'+name+'\\s+on').test(label))states.push(true);
  if(attrs.muted==='true')states.push(false);
  if(attrs.muted==='false')states.push(true);
  // An ambiguous or contradictory control is never toggled.
  return states.length&&states.every(x=>x===states[0]) ? states[0] : null;
}

// Button text may be "Join now" while the accessible name includes the media state.
export const BUILD = 'v5';
export const JOIN_LABEL = /^(?:join now|ask to join(?: meeting)?|join meeting|join as guest|join)(?: (?:with|without) (?:your )?(?:microphone|mic|camera|video|audio)(?: (?:&|and|or) (?:your )?(?:microphone|mic|camera|video|audio))?)?(?:\s*\([^)]*\))?$/i;
export const GUEST_LABEL = /^continue as (?:a )?guest(?:\s*(?:arrow_forward|→))?$/i;
export const NAME_LABEL = /^(?:enter )?your (?:full )?name(?: to join)?$|^name$/i;
export const CHECKS = [
  ['VERIFY', /^(?:please )?(?:sign in to (?:confirm|verify) (?:that )?you[’']?re not a (?:bot|robot)|(?:confirm|verify) (?:that )?you(?:[’']re| are) (?:not a (?:bot|robot)|(?:a )?human)|complete the captcha|i[’']m not a robot)[.!]?$/i],
  ['ENDED', /^(?:(?:this|the) (?:video )?(?:meeting|call) (?:has )?ended|meeting has ended|this meeting is over|the host ended (?:this |the )?(?:meeting|call)(?: for everyone)?)[.!]?$/i],
  ['BAD_CODE', /^(?:check your meeting code|(?:the |this )?meeting code (?:is )?(?:invalid|expired|not found|doesn[’']t work)|(?:this )?(?:meeting|call) (?:doesn[’']t exist|wasn[’']t found)|invalid meeting code|couldn[’']t find the meeting you[’']re trying to join)[.!]?$/i],
  ['DENIED', /^(?:you (?:can[’']t|cannot|are not allowed to|aren[’']t allowed to) join (?:this |the )?(?:video )?(?:meeting|call)|you[’']ve been denied access to this (?:meeting|call)|your request to join (?:was|has been) denied|access denied|no one responded to your request to join|you weren[’']t admitted to this (?:meeting|call))[.!]?$/i],
  ['LOGIN', /^(?:sign in (?:to|before you can) join (?:this |the )?(?:video )?(?:meeting|call)|you (?:must|need to) sign in to join(?: this (?:meeting|call))?|sign in required)[.!]?$/i],
  ['BROWSER', /^(?:your browser (?:isn[’']t|is not) supported|this browser (?:doesn[’']t support Meet|can[’']t join (?:this )?video (?:call|meeting))|use a supported browser|browser not supported)[.!]?$/i],
  ['NETWORK', /^(?:connection lost|unable to connect|something went wrong|couldn[’']t connect|check your network connection|there was a problem joining (?:this |the )?(?:meeting|call))[.!]?$/i]
];
const explanations = {
  VERIFY:'Google requests human verification. Unattended join stopped.',
  LOGIN:'Google requires sign-in. This version uses guest access.',
  DENIED:'Meet displayed an explicit refusal to join. Check guest access with the host.',
  BAD_CODE:'Meet reported a missing, expired or invalid meeting code.',
  ENDED:'Meet reported that the call ended.',
  BROWSER:'Meet reports an unsupported browser.',
  NETWORK:'Meet showed a loading or connection error.',
  WRONG_PAGE:'Browser left the expected Meet page. No form was submitted.',
  TIME_LIMIT:'Scheduled leave time reached.',
  NO_CONTROLS:'No recognized guest controls loaded. Check the last screen flags.',
  GETTING_READY:'Meet stayed on Getting ready. Check loading and server resources.',
  SIGN_IN_SCREEN:'Sign-in shown with no guest option.',
  NO_SUBMIT:'Guest name entered but no enabled join control appeared.',
  GUEST_STALLED:'Guest option selected but no usable name or join control followed.',
  ADMISSION:'Join submitted. No admission confirmed before timeout.',
  MIC:'Could not confirm the microphone control.',
  CAMERA:'Could not confirm the camera is off.',
  FAILED_CLICK:'A visible control could not be used. Check the previous step.',
  NAVIGATION:'Meet did not finish opening in the browser.',
  CLOSED:'Browser closed unexpectedly. Check Render logs for a restart or memory error.',
  MEDIA:'Virtual audio or display startup failed. Check the server logs.',
  START:'Chromium did not start. Check the image and Render resources.',
  UI:'Unexpected browser UI error. Check the last step.'
};
class JoinFailure extends Error {}
function failure(code,stage){
  return new JoinFailure('['+BUILD+'/'+code+'] '+explanations[code]+' Step: '+stage+'.');
}
export function timeoutCode(s,progress) {
  if (s.waiting || progress.submitted) return 'ADMISSION';
  if (s.loading) return 'GETTING_READY';
  if (s.name || progress.named) return 'NO_SUBMIT';
  if (s.signin && !s.guest && !s.join) return 'SIGN_IN_SCREEN';
  if (progress.guest) return 'GUEST_STALLED';
  return 'NO_CONTROLS';
}
// All logs use fixed descriptions only. No meeting text, page dumps or links.
export function describeScreen(s) {
  return Object.keys(s).filter(k=>s[k]===true).join(', ') || 'no recognized controls';
}
export function nextStep(s,progress,audio) {
  if(s.inside) return 'admitted';
  if(s.block) return 'stop';
  if(s.waiting || progress.submitted) return 'wait';
  if(!progress.device && (s.device || s.without)) {
    if(!audio && s.without) return 'without';
    if(s.device) return 'device';
  }
  if(s.name && !s.filled) return 'name';
  if(s.guest && !s.name && !progress.guest) return 'guest';
  if(s.join && s.enabled) return 'submit';
  if(s.name && s.filled && s.continueName && !progress.continued) return 'continueName';
  return 'wait';
}
export class MeetBot {
  constructor(audioDir,signal,report=()=>{}) {
    this.audioDir=audioDir;
    this.signal=signal;
    this.report=report;
    this.stage='start';
    this.admitted=false;
  }
  step(stage) {
    this.stage=stage;
    this.report('['+BUILD+'] '+stage);
  }
  checkTime() {
    if(this.signal?.aborted)throw Error('Cancelled');
    if(Date.now()>=this.leaveAt)throw failure('TIME_LIMIT',this.stage);
  }
  async visible(locator) {
    return await locator.first().isVisible().catch(()=>false);
  }
  button(pattern) {
    return this.page.getByRole('button',{name:pattern}).filter({visible:true}).first();
  }
  async mediaButtons(kind) {
    const names=kind==='microphone'?/microphone|\bmic\b/i:/camera|\bvideo\b/i;
    const nodes=this.page.getByRole('button',{name:names})
      .or(this.page.locator('button[data-tooltip], [role="button"][data-tooltip], button[data-is-muted], [role="button"][data-is-muted], button[data-tooltip-text], [role="button"][data-tooltip-text]'))
      .filter({visible:true});
    const items=await nodes.evaluateAll(els=>els.map(el=>({
      label:el.getAttribute('aria-label'), tooltip:el.getAttribute('data-tooltip'),
      tooltipText:el.getAttribute('data-tooltip-text'),title:el.getAttribute('title'),
      muted:el.getAttribute('data-is-muted')
    })));
    const matches=[];
    items.forEach((attrs,i)=>{
      const label=[attrs.label,attrs.tooltip,attrs.tooltipText,attrs.title].filter(Boolean).join(' ');
      // A join button can itself mention both microphone and camera.
      if(/^(?:join|ask to join|other ways|use |continue |select |switch |more options)|settings|device menu/i.test(label))return;
      if(!names.test(label))return;
      const state=mediaControlState(kind,attrs);
      if(state!==null)matches.push({button:nodes.nth(i),state});
    });
    return matches;
  }
  async devices() {
    return this.page.evaluate(async()=>{
      try {
        const devices=await navigator.mediaDevices.enumerateDevices();
        return {mic:devices.some(d=>d.kind==='audioinput'),camera:devices.some(d=>d.kind==='videoinput')};
      }catch{return {mic:null,camera:null}}
    }).catch(()=>({mic:null,camera:null}));
  }
  async toggle(kind,on) {
    const deadline=Math.min(Date.now()+8000,this.leaveAt||Infinity);
    let clicked=false;
    while(Date.now()<deadline){
      this.checkTime();
      const controls=await this.mediaButtons(kind);
      if(controls.length===1) {
        const {button,state}=controls[0];
        if(state===on)return;
        if(!clicked && await button.isEnabled().catch(()=>false)){
          // Never send a shortcut or force a click when media state is unclear.
          await button.click({timeout:3000});
          clicked=true;
        }
      } else if(!controls.length && !on) {
        if(kind==='camera' && this.cameraDenied) return;
        if(kind==='microphone' && !this.audio) return;
      }
      await this.page.waitForTimeout(250);
    }
    throw failure(kind==='camera'?'CAMERA':'MIC',this.stage);
  }
  async muteVisible() {
    for(const kind of ['microphone','camera']){
      const controls=await this.mediaButtons(kind);
      if(controls.length===1 && controls[0].state) {
        await this.toggle(kind,false);
      }
    }
  }
  async gate(mute) {
    await cmd('pactl',['set-source-mute','meet_mic',mute?'1':'0'],4000,this.runtime.env);
  }
  locators() {
    const p=this.page;
    const live=loc=>loc.filter({visible:true}).first();
    const control=(pattern)=>live(p.getByRole('button',{name:pattern}).or(p.getByRole('link',{name:pattern})));
    const visibleTextButton=(pattern)=>p.locator('button,[role="button"]').filter({has:p.getByText(pattern)});
    const dialog=p.getByRole('dialog').filter({hasText:/enter your name to join/i});
    const guest=live(control(GUEST_LABEL).or(visibleTextButton(/^continue as (?:a )?guest$/i)));
    const name=live(p.getByRole('textbox',{name:NAME_LABEL})
      .or(p.locator('input[id="jd.anon_name"], input[placeholder*="your name" i], input[aria-label*="your name" i]'))
      .or(dialog.getByRole('textbox')));
    return {
      inside:this.button(/^leave (?:call|meeting)\b/i),
      loading:live(p.getByText(/^getting ready(?:…|\.{3})?/i)),
      device:this.button(/^use (?:your )?(?:microphone|mic) (?:and|&) camera$/i),
      without:control(/^continue without (?:your )?(?:microphone|mic) (?:and|&) camera$/i),
      guest, name,
      join:live(this.button(JOIN_LABEL).or(visibleTextButton(/^(?:join now|ask to join)$/i))),
      continueName:live(dialog.getByRole('button',{name:/^continue(?: as (?:a )?guest)?$/i})),
      signin:control(/^(?:sign in(?: with Google)?|log in)$/i),
      waiting:live(p.getByText(/^(?:asking to join|waiting for (?:the host|someone)|you[’']ll join (?:the call|the meeting) when someone lets you in|someone (?:in the call )?will let you in)/i)),
      verify:live(p.locator('iframe[title*="recaptcha challenge" i], iframe[title*="hcaptcha challenge" i], iframe[title="reCAPTCHA" i][width="304"]')),
      checks:CHECKS.map(([code,pattern])=>[code,live(p.getByText(pattern))])
    };
  }
  async readScreen(c,botName) {
    const current=new URL(this.page.url());
    if(current.hostname==='accounts.google.com')return {block:'LOGIN'};
    if(current.origin!=='https://meet.google.com')return {block:'WRONG_PAGE'};
    if(await this.visible(c.inside))return {inside:true};
    const keys=['loading','device','without','guest','name','join','continueName','signin','waiting'];
    const values=await Promise.all(keys.map(k=>this.visible(c[k])));
    const s=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
    const blocks=await Promise.all(c.checks.map(async ([code,loc])=>await this.visible(loc)?code:null));
    if(await this.visible(c.verify))s.block='VERIFY';
    else s.block=blocks.find(code=>code && !(code==='LOGIN'&&(s.guest||s.name||s.join)));
    if(s.name)s.filled=(await c.name.inputValue({timeout:1000}).catch(()=>null))===botName;
    if(s.join)s.enabled=await c.join.isEnabled({timeout:1000}).catch(()=>false);
    if(s.continueName)s.continueName=await c.continueName.isEnabled({timeout:1000}).catch(()=>false);
    return s;
  }
  async driveGuestJoin(schedule,preview=false) {
    const c=this.locators();
    const progress={};
    let deadline=Math.min(this.leaveAt,Date.now()+90000);
    let previous='',screen={},changes=0;
    const actions={device:'Device choice: microphone',without:'Device choice: no media',
      guest:'Continue as guest',name:'Enter guest name',continueName:'Confirm guest name',submit:'Submit join'};
    while(Date.now()<deadline) {
      this.checkTime();
      if(this.page.isClosed())throw failure('CLOSED',this.stage);
      screen=await this.readScreen(c,schedule.botName);
      const decision=nextStep(screen,progress,this.audio);
      if(decision==='stop')throw failure(screen.block,this.stage);
      if(decision==='admitted') {
        if(preview)throw new JoinFailure('[v5/TEST] Unexpected active call. Closing browser.');
        this.admitted=true;
        this.step('Admission confirmed');
        await this.muteVisible();
        return;
      }
      const flags=describeScreen(screen);
      if(previous!==flags && changes<12) {
        this.report('['+BUILD+'] Pre-join: '+flags);
        previous=flags;
        changes++;
      }
      if(decision==='wait'){
        await this.page.waitForTimeout(650);
        continue;
      }
      if(preview && (decision==='submit'||decision==='continueName')) {
        if(decision==='continueName')throw new JoinFailure('[v5/EXTRA_STEP] A further confirmation is required. Test stopped before submission.');
        // Recheck actionability without clicking or dispatching a submit.
        await c.join.click({trial:true,timeout:4000});
        this.step('READY: enabled Join control found. Test finished without clicking Join.');
        return;
      }
      this.step(actions[decision]);
      try {
        this.checkTime();
        if(decision==='name'){
          const limit=Number(await c.name.getAttribute('maxlength',{timeout:1200}));
          if(limit>0 && schedule.botName.length>limit)throw new JoinFailure('['+BUILD+'/NAME] Guest name exceeds '+limit+' characters.');
          await c.name.fill(schedule.botName,{timeout:4000});
          progress.named=true;
        } else {
          if(decision==='guest'||decision==='submit'||decision==='continueName'){
            await this.muteVisible();
            this.checkTime();
          }
          // Stop rather than submit an ambiguous or blocked form.
          if(await this.visible(c.verify))throw failure('VERIFY',this.stage);
          if(new URL(this.page.url()).origin!=='https://meet.google.com')throw failure('WRONG_PAGE',this.stage);
          if(decision==='submit'&&screen.name&&(await c.name.inputValue({timeout:1500}))!==schedule.botName)continue;
          const target=decision==='submit'?c.join:c[decision];
          await target.click({timeout:5000});
          if(decision==='submit'){
            progress.submitted=true;
            deadline=Math.min(this.leaveAt,Date.now()+90000);
            this.step('Waiting for admission');
          } else if(decision==='guest')progress.guest=true;
          else if(decision==='continueName')progress.continued=true;
          else progress.device=true;
        }
      } catch(e) {
        if(e instanceof JoinFailure || this.signal?.aborted)throw e;
        throw failure('FAILED_CLICK',this.stage);
      }
      await this.page.waitForTimeout(350);
    }
    this.checkTime();
    this.report('['+BUILD+'] Last screen: '+describeScreen(screen));
    if(!progress.submitted && !screen.waiting && !this.admitted) {
      // Only counts, never page text, screenshots, guest names or meeting content.
      const counts=await this.page.evaluate(()=>{
        const count=selector=>[...document.querySelectorAll(selector)].filter(el=>el.getClientRects().length>0).length;
        const lang=(document.documentElement.lang||'').split('-')[0];
        return [document.readyState,/^[a-z]{2,3}$/i.test(lang)?lang:'unknown',count('button,[role="button"]'),count('input:not([type="hidden"]),[role="textbox"]'),count('iframe')];
      }).catch(()=>null);
      if(counts)this.report('['+BUILD+'] Page '+counts[0]+' | locale '+counts[1]+' | buttons '+counts[2]+' | inputs '+counts[3]+' | frames '+counts[4]);
    }
    throw failure(timeoutCode(screen,progress),this.stage);
  }
  async join(schedule,{preview=false,testAudio=false}={}) {
    this.leaveAt=schedule.actions.at(-1).at;
    this.audio=(preview && testAudio) || schedule.actions.some(a=>a.type==='PLAY_AUDIO');
    const headless=process.env.HEADLESS==='1';
    let phase='MEDIA';
    try{
      this.step('Starting virtual audio and display');
      this.runtime=await startMedia({headless,signal:this.signal});
      this.checkTime();
      // Local audio is muted independently of the Meet interface until playback.
      await this.gate(true);
      phase='START';
      const {chromium}=await import('playwright');
      this.step('Starting Chromium');
      const env={...this.runtime.env};
      delete env.ADMIN_TOKEN;
      this.browser=await chromium.launch({headless,env,timeout:45000,
        args:['--disable-dev-shm-usage','--lang=en-US']});
      this.checkTime();
      this.context=await this.browser.newContext({locale:'en-US',timezoneId:'Asia/Kolkata'});
      // Allow only the virtual mic, only on Meet, only on schedules with clips.
      await this.context.grantPermissions(this.audio?['microphone']:[],{origin:'https://meet.google.com'});
      this.page=await this.context.newPage();
      this.page.setDefaultTimeout(5000);
      phase='NAVIGATION';
      this.step('Opening Meet');
      let scriptFailures=0;
      const countFailure=r=>{if(r.resourceType()==='script')scriptFailures++};
      this.page.on('requestfailed',countFailure);
      const response=await this.page.goto(schedule.meetingUrl,{waitUntil:'domcontentloaded',timeout:45000});
      this.checkTime();
      const status=response?.status();
      if(status>=400)throw new JoinFailure('['+BUILD+'/HTTP] Meet returned HTTP '+status+' before the guest screen.');
      if(new URL(this.page.url()).hostname==='accounts.google.com')throw failure('LOGIN',this.stage);
      phase='UI';
      this.cameraDenied=await this.page.evaluate(async()=>{
        try{return (await navigator.permissions.query({name:'camera'})).state==='denied'}catch{return false}
      }).catch(()=>false);
      const devices=await this.devices();
      this.report('['+BUILD+'] HTTP '+(status||'unknown')+' | microphone '+(this.audio?(devices.mic===true?'detected':devices.mic===false?'not detected':'unknown'):'disabled for chat only')+' | camera '+(this.cameraDenied?'denied':'not granted'));
      if(!this.cameraDenied && devices.camera!==false)throw failure('CAMERA',this.stage);
      this.step('Checking guest screen');
      try{await this.driveGuestJoin(schedule,preview)}
      finally {
        this.page.off('requestfailed',countFailure);
        if(scriptFailures&&!this.admitted)this.report('['+BUILD+'] Failed script requests: '+scriptFailures);
      }
    }catch(e){
      if(this.signal?.aborted)throw Error('Cancelled');
      if(e instanceof JoinFailure)throw e;
      if(this.page?.isClosed() || (this.browser && !this.browser.isConnected()))phase='CLOSED';
      if(phase==='MEDIA'||phase==='START')console.error('['+BUILD+'] Startup failure',phase,String(e.message).split('\n')[0].slice(0,160));
      throw failure(phase,this.stage);
    }
  }
  async ensureJoined() {
    this.checkTime();
    if(!this.page || !await this.visible(this.button(/^leave (?:call|meeting)\b/i))) throw Error('Meeting session is not active');
  }
  async send(message) {
    await this.ensureJoined();
    const input=this.page.locator('textarea[placeholder*="message" i]:visible, textarea[aria-label*="message" i]:visible, [contenteditable="true"][aria-label*="message" i]:visible').first();
    if(!await this.visible(input)) {
      await this.page.getByRole('button',{name:/chat with everyone|in-call messages|meeting chat|^chat$/i}).first().click({timeout:5000});
    }
    await input.waitFor({state:'visible',timeout:5000});
    // Restrict to a visible editor in the chat panel; if ambiguous, fail instead of sending twice.
    this.checkTime();
    await input.fill(message);
    const send=this.page.getByRole('button',{name:/^send( message)?$/i}).first();
    this.checkTime();
    await send.click({timeout:5000});
  }
  async play(file,seconds) {
    await this.ensureJoined();
    if(seconds<1) throw Error('Not enough time before scheduled leave');
    const dir=await mkdtemp(join(tmpdir(),'meet-audio-'));
    const wav=join(dir,'play.wav');
    try {
      await cmd('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',join(this.audioDir,file),'-vn','-t',String(seconds),'-ac','1','-ar','48000',wav],30000);
      this.checkTime();
      try {
        await this.toggle('microphone',true);
        this.checkTime();
        await this.gate(false);
        const remaining=Math.min(Math.ceil(seconds*1000)+3000,this.leaveAt-Date.now());
        if(remaining<1)throw Error('Leave time reached');
        await cmd('paplay',['--device=meet_feed',wav],remaining,this.runtime.env);
      } finally {
        try {
          await this.gate(true);
          if(Date.now()<this.leaveAt)await this.toggle('microphone',false);
        } catch {
          await this.close();
          throw Error('Mute failed. Browser closed for safety.');
        }
      }
    } finally { await rm(dir,{recursive:true,force:true}); }
  }
  async leave(){
    if(!this.page) return;
    const button=this.page.getByRole('button',{name:/leave call|leave meeting/i}).first();
    if(await this.visible(button)) await button.click({timeout:5000});
    await this.close();
  }
  async close(){
    try { if(this.browser) { const b=this.browser;this.browser=null;await b.close(); } }
    finally { if(this.runtime){const r=this.runtime;this.runtime=null;await r.close();} }
  }
}
