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
export class MeetBot {
  constructor(audioDir,signal) { this.audioDir=audioDir; this.signal=signal; }
  async visible(locator) { return await locator.first().isVisible().catch(()=>false); }
  async toggle(kind,on) {
    const desired=on?'off':'on'; // button announces the next action
    const opposite=on?'on':'off';
    const button=(word)=>this.page.getByRole('button',{name:new RegExp('Turn '+word+' '+kind,'i')}).first();
    if(await this.visible(button(desired))) return;
    if(await this.visible(button(opposite))) {
      await button(opposite).click({timeout:5000});
      await button(desired).waitFor({state:'visible',timeout:5000});
      return;
    }
    throw Error('Cannot confirm '+kind+' state; Meet UI may have changed');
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
    const joinButton=this.page.getByRole('button',{name:/^(join now|ask to join|join meeting)$/i}).first();
    const nameBox=this.page.getByRole('textbox',{name:/your name|name/i}).first();
    const leave=this.page.getByRole('button',{name:/leave call|leave meeting/i}).first();
    const deadline=Date.now()+40000;
    while(Date.now()<deadline) {
      if(this.signal?.aborted) throw Error('Cancelled');
      if(await this.visible(joinButton)) break;
      if(await this.visible(nameBox)) await nameBox.fill(schedule.botName);
      await this.page.waitForTimeout(500);
    }
    if(await this.visible(nameBox)) await nameBox.fill(schedule.botName);
    await this.toggle('microphone',false);
    await this.toggle('camera',false);
    await joinButton.click({timeout:5000});
    // The organizer may have to admit the bot. No bypass is attempted.
    const admissionEnd=Math.min(Date.now()+90000,schedule.actions.at(-1).at);
    while(Date.now()<admissionEnd) {
      if(this.signal?.aborted) throw Error('Cancelled');
      if(await this.visible(leave)) { await this.toggle('microphone',false); return; }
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
