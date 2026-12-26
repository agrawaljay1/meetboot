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

export class MeetBot {
  constructor(audioDir,signal) { this.audioDir=audioDir; this.signal=signal; }
  async visible(locator) { return await locator.first().isVisible().catch(()=>false); }
  async mediaButtons(kind) {
    const re=kind==='microphone'?/microphone|\bmic\b/i:/camera|\bvideo\b/i;
    const list=this.page.getByRole('button',{name:re}).or(this.page.locator('button[data-tooltip],[role="button"][data-tooltip],button[data-is-muted],[role="button"][data-is-muted],button[data-tooltip-text],[role="button"][data-tooltip-text]'));
    const matches=[];
    const n=Math.min(await list.count(),100);
    for(let i=0;i<n;i++){
      const button=list.nth(i);
      if(!await button.isVisible().catch(()=>false))continue;
      const attrs=await button.evaluate(el=>({label:el.getAttribute('aria-label'),tooltip:el.getAttribute('data-tooltip'),tooltipText:el.getAttribute('data-tooltip-text'),title:el.getAttribute('title'),muted:el.getAttribute('data-is-muted')})).catch(()=>null);
      if(!attrs)continue;
      const state=mediaControlState(kind,attrs);
      if(state!==null) matches.push({button,state});
    }
    return matches;
  }
  async noCamera(){
    return await this.page.evaluate(async()=>{
      try{return !(await navigator.mediaDevices.enumerateDevices()).some(d=>d.kind==='videoinput')}catch{return false}
    }).catch(()=>false);
  }
  async toggle(kind,on) {
    const deadline=Date.now()+10000;
    let clicked=false;
    while(Date.now()<deadline){
      if(this.signal?.aborted)throw Error('Cancelled');
      const matches=await this.mediaButtons(kind);
      if(matches.length===1){
        if(matches[0].state===on)return;
        if(!clicked&&await matches[0].button.isEnabled().catch(()=>false)){
          await matches[0].button.click({timeout:5000});
          clicked=true;
        }
      }else if(kind==='camera'&&!on&&matches.length===0&&await this.noCamera())return;
      await this.page.waitForTimeout(300);
    }
    throw Error('Cannot confirm '+kind+' '+(on?'on':'off')+'; '+(await this.prejoinStatus()));
  }
  guestButton(){
    return this.page.getByRole('button',{name:/^continue as guest$/i});
  }
  deviceChoice(){
    return this.page.getByRole('button',{name:/^use microphone and camera$/i});
  }
  nameField(){
    const named=this.page.getByRole('textbox',{name:/your name|enter your name|^name$/i}).or(this.page.locator('input[placeholder*="your name" i],input[aria-label*="your name" i]'));
    const dialog=this.page.getByRole('dialog').filter({hasText:/enter your name to join/i});
    return named.or(dialog.getByRole('textbox')).first();
  }
  joinControl(){
    const standard=this.page.getByRole('button',{name:/^(join now|ask to join|join meeting|ask to join meeting|join as guest|join)(?:\s*\([^)]*\))?$/i});
    const guestDialog=this.page.getByRole('dialog').filter({hasText:/enter your name to join/i});
    return standard.or(guestDialog.getByRole('button',{name:/^continue(?: as guest)?$/i})).first();
  }
  async verificationRequired(){
    // Stop on an actual verification prompt; never interact with a CAPTCHA.
    return await this.visible(this.page.getByText(/^(verify (that )?you('re| are) (a )?human|verify (that )?you('re| are) not a robot|confirm (that )?you('re| are) not a bot|complete the captcha)$/i))
      || await this.visible(this.page.locator('iframe[title*="challenge" i],iframe[title*="reCAPTCHA" i],iframe[title*="hCaptcha" i]'));
  }
  async prejoinStatus(){
    if(!this.page)return 'no browser page';
    // Only report predefined flags; do not collect page text, participant data, or meeting link.
    const host=await this.page.evaluate(()=>location.hostname).catch(()=> 'unknown');
    if(host==='accounts.google.com')return 'Google account login required';
    if(this.admitted)return 'meeting admitted; '+(await this.mediaButtons('microphone')).length+' identifiable microphone controls; '+(await this.mediaButtons('camera')).length+' identifiable camera controls';
    if(await this.verificationRequired())return 'Human verification required; unattended join stopped';
    const guest=await this.visible(this.guestButton());
    const deviceChoice=await this.visible(this.deviceChoice());
    const name=await this.visible(this.nameField());
    const join=await this.visible(this.joinControl());
    const signIn=await this.visible(this.page.getByRole('button',{name:/^sign in(?: with Google)?$|^log in$/i}).or(this.page.getByRole('link',{name:/^sign in(?: with Google)?$|^log in$/i})));
    const permission=await this.visible(this.page.getByText(/allow access to (?:your )?(?:camera|microphone)|use your camera and microphone|allow (?:your )?microphone/i));
    const restricted=await this.visible(this.page.getByText(/^(?:you can[’']?t join (?:this |the )?(?:meeting|call)|you cannot join (?:this |the )?(?:meeting|call)|you are not allowed to join(?: this meeting)?|(?:this )?meeting has ended|(?:the )?meeting code (?:is )?invalid)[.!]?$/i));
    const devices=await this.page.evaluate(async()=>{
      try{const d=await navigator.mediaDevices.enumerateDevices();return d.some(x=>x.kind==='audioinput')?'mic detected':'no mic detected'}catch{return 'devices unverified'}
    }).catch(()=> 'devices unverified');
    if(restricted&&!guest&&!deviceChoice&&!name&&!join)return 'Meet access denied or meeting unavailable';
    return 'join button '+(join?'visible':'absent')+'; guest button '+(guest?'visible':'absent')+'; name field '+(name?'visible':'absent')+'; '+(deviceChoice?'device-choice popup; ':'')+(signIn?'sign-in prompt; ':'')+(permission?'device permission prompt; ':'')+devices;
  }
  async join(schedule) {
    const {chromium}=await import('playwright');
    const headless=process.env.HEADLESS==='1';
    this.runtime=await startMedia({headless,signal:this.signal});
    if(this.signal?.aborted) throw Error('Cancelled');
    this.browser=await chromium.launch({headless,env:this.runtime.env,timeout:45000,args:['--disable-dev-shm-usage','--lang=en-US']});
    if(this.signal?.aborted) throw Error('Cancelled');
    this.context=await this.browser.newContext({permissions:['microphone','camera'],locale:'en-US'});
    this.page=await this.context.newPage();
    await this.page.goto(schedule.meetingUrl,{waitUntil:'domcontentloaded',timeout:45000});
    const leave=this.page.getByRole('button',{name:/leave call|leave meeting/i}).first();
    const deadline=Math.min(Date.now()+90000,schedule.actions.at(-1).at);
    let joinReady=false;
    let deviceClicked=false;
    let guestClicked=false;
    while(Date.now()<deadline) {
      if(this.signal?.aborted) throw Error('Cancelled');
      if(await this.page.evaluate(()=>location.hostname==='accounts.google.com').catch(()=>false))throw Error('Google account login required; this bot only supports permitted guest access');
      if(await this.verificationRequired())throw Error('Human verification required; unattended join stopped');
      const device=this.deviceChoice().first();
      if(!deviceClicked && await this.visible(device)){
        if(!await this.noCamera())throw Error('Camera device present; cannot safely choose microphone and camera');
        await device.click({timeout:5000});
        deviceClicked=true;
        await this.page.waitForTimeout(500);
        continue;
      }
      const guest=this.guestButton().first();
      if(!guestClicked && await this.visible(guest)){
        // Turn off any active media control before opening the name dialog.
        for(const kind of ['microphone','camera']){
          const controls=await this.mediaButtons(kind);
          if(controls.length===1&&controls[0].state===true)await this.toggle(kind,false);
        }
        await guest.click({timeout:5000});
        guestClicked=true;
        await this.page.waitForTimeout(500);
        continue;
      }
      const nameBox=this.nameField();
      if(await this.visible(nameBox)) await nameBox.fill(schedule.botName);
      const joinButton=this.joinControl();
      if(await this.visible(joinButton)&&await joinButton.isEnabled().catch(()=>false)){
        joinReady=true;
        break;
      }
      await this.page.waitForTimeout(500);
    }
    if(!joinReady)throw Error('Meet pre-join screen not ready; '+await this.prejoinStatus());
    await this.toggle('microphone',false);
    await this.toggle('camera',false);
    if(await this.verificationRequired())throw Error('Human verification required; unattended join stopped');
    await this.joinControl().click({timeout:5000});
    // The organizer may have to admit the bot. No bypass is attempted.
    const admissionEnd=Math.min(Date.now()+90000,schedule.actions.at(-1).at);
    while(Date.now()<admissionEnd) {
      if(this.signal?.aborted) throw Error('Cancelled');
      if(await this.visible(leave)) { this.admitted=true; await this.toggle('microphone',false); await this.toggle('camera',false); return; }
      if(await this.verificationRequired())throw Error('Human verification required; unattended join stopped');
      await this.page.waitForTimeout(500);
    }
    throw Error('Not admitted before timeout; check meeting access or login requirements');
  }
  async ensureJoined() {
    if(!this.page || !await this.visible(this.page.getByRole('button',{name:/leave call|leave meeting/i}))) throw Error('Meeting session is not active');
  }
  async send(message) {
    await this.ensureJoined();
    const input=this.page.locator('textarea[placeholder*="message" i]:visible, textarea[aria-label*="message" i]:visible, [contenteditable="true"][aria-label*="message" i]:visible').first();
    if(!await this.visible(input)) {
      await this.page.getByRole('button',{name:/chat with everyone|in-call messages|meeting chat|^chat$/i}).first().click({timeout:5000});
    }
    await input.waitFor({state:'visible',timeout:5000});
    // Restrict to a visible editor in the chat panel; if ambiguous, fail instead of sending twice.
    await input.fill(message);
    const send=this.page.getByRole('button',{name:/^send( message)?$/i}).first();
    await send.click({timeout:5000});
  }
  async play(file,seconds) {
    await this.ensureJoined();
    if(seconds<1) throw Error('Not enough time before scheduled leave');
    const dir=await mkdtemp(join(tmpdir(),'meet-audio-'));
    const wav=join(dir,'play.wav');
    try {
      await cmd('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',join(this.audioDir,file),'-vn','-t',String(seconds),'-ac','1','-ar','48000',wav],30000);
      await this.toggle('microphone',true);
      try { await cmd('paplay',['--device=meet_feed',wav],Math.ceil(seconds*1000)+3000,this.runtime.env); }
      finally { await this.toggle('microphone',false).catch(async()=>{await this.close();throw Error('Mute failed; browser closed for safety')}); }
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
