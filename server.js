import http from 'node:http';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {timingSafeEqual} from 'node:crypto';
import {validateSchedule,executeSchedule} from './scheduler.js';
import {MeetBot,BUILD} from './bot.js';
console.log('Starting Meet Scheduler HTTP server',BUILD);
const token=process.env.ADMIN_TOKEN;
if(!token || token.length<24) { console.error('Set ADMIN_TOKEN to a random secret of at least 24 characters');process.exit(1); }
const port=Number(process.env.PORT||3000);
const page=await readFile(new URL('./index.html',import.meta.url),'utf8');
let state={status:'idle',logs:[]};
let active=null;
function auth(req) {
  const a=Buffer.from(req.headers.authorization||'');const b=Buffer.from('Bearer '+token);
  return a.length===b.length && timingSafeEqual(a,b);
}
function send(res,code,data,type='application/json'){
  res.writeHead(code,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY'});
  res.end(type.startsWith('text/html')?data:JSON.stringify(data));
}
async function json(req){
  let size=0;const chunks=[];
  for await(const c of req) {size+=c.length;if(size>12*1024*1024) throw Error('Upload limit: 12 MB encoded');chunks.push(c);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function log(type,message) {
  state.logs.push({at:new Date().toISOString(),type,message});
  if(state.logs.length>100) state.logs.shift();
}
const server=http.createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(req.method==='GET'&&pathname==='/health') return send(res,200,{ok:true,build:BUILD});
  if(req.method==='GET'&&pathname==='/') return send(res,200,page,'text/html; charset=utf-8');
  if(!auth(req)) return send(res,401,{error:'Invalid admin token'});
  if(req.method==='GET'&&pathname==='/api/status') return send(res,200,state);
  if(req.method==='POST'&&pathname==='/api/cancel'){
    if(active){active.controller.abort();await active.bot?.close().catch(()=>{});return send(res,200,{ok:true});}
    return send(res,409,{error:'No active schedule'});
  }
  if(req.method==='POST' && pathname==='/api/preflight'){
    if(active) return send(res,409,{error:'Wait for the current schedule or test to finish.'});
    const controller=new AbortController();
    active={controller};
    try {
      const payload=await json(req);
      const now=Date.now();
      const schedule=validateSchedule({meetingUrl:payload.meetingUrl,botName:payload.botName,
        actions:[{type:'JOIN',at:new Date(now+10000).toISOString().replace(/\.\d{3}Z$/,'Z')},
          {type:'LEAVE',at:new Date(now+210000).toISOString().replace(/\.\d{3}Z$/,'Z')}]},now);
      if(schedule.botName.length>60)throw Error('Guest display name must be 60 characters or fewer');
      if(controller.signal.aborted)throw Error('Cancelled');
      const bot=new MeetBot(null,controller.signal,msg=>log('TEST',msg));
      active.bot=bot;
      state={status:'testing',logs:[]};
      log('SYSTEM','['+BUILD+'] Testing the guest screen only. No admission request.');
      (async()=>{
        let result='test_ready';
        try {
          await bot.join(schedule,{preview:true,testAudio:payload.testAudio===true});
        } catch(e) {
          result=controller.signal.aborted?'cancelled':'test_failed';
          log('TEST',controller.signal.aborted?'Cancelled':String(e.message).slice(0,200));
        } finally {
          await bot.close().catch(()=>{});
          state.status=result;
          active=null;
        }
      })();
      return send(res,202,{ok:true});
    } catch(e) {active=null;return send(res,400,{error:String(e.message).slice(0,160)});}
  }
  if(req.method==='POST'&&pathname==='/api/schedule'){
    if(active) return send(res,409,{error:'One meeting at a time'});
    const controller=new AbortController();
    active={controller}; // reserve while parsing upload
    let dir;
    try{
      const payload=await json(req);const schedule=validateSchedule(payload.schedule);
      if(schedule.botName.length>60)throw Error('Guest display name must be 60 characters or fewer');
      const files=payload.files||{};
      if(typeof files!=='object'||Array.isArray(files)) throw Error('Invalid audio files');
      dir=await mkdtemp(join(tmpdir(),'meet-job-'));
      let total=0;
      for(const name of new Set(schedule.actions.filter(a=>a.type==='PLAY_AUDIO').map(a=>a.file))){
        const encoded=Object.hasOwn(files,name)?files[name]:null;
        if(typeof encoded!=='string'||!encoded.length||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw Error('Missing/invalid audio: '+name);
        const bytes=Buffer.from(encoded,'base64');total+=bytes.length;
        if(total>8*1024*1024) throw Error('Max audio upload total 8 MB');
        await writeFile(join(dir,name),bytes);
      }
      if(controller.signal.aborted)throw Error('Cancelled');
      const bot=new MeetBot(dir,controller.signal,msg=>{state.status='joining';log('JOIN',msg)});active.bot=bot;
      state={status:'scheduled',logs:[],schedule};
      log('SYSTEM','['+BUILD+'] Scheduled. Waiting for join time.');
      executeSchedule(schedule,bot,(type,message)=>{if(type==='JOIN'&&message==='completed')state.status='in_meeting';log(type,message)},{signal:controller.signal})
        .then(result=>{state.status=result})
        .catch(e=>{state.status=controller.signal.aborted?'cancelled':'failed';log('SYSTEM',controller.signal.aborted?'Cancelled.':'Schedule stopped. See preceding activity.')})
        .finally(async()=>{await rm(dir,{recursive:true,force:true}).catch(()=>{});active=null});
      return send(res,202,{ok:true});
    }catch(e){if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});active=null;return send(res,400,{error:String(e.message).slice(0,200)});}
  }
  return send(res,404,{error:'Not found'});
});
server.on('error',e=>{console.error('HTTP startup failed:',e.message);process.exit(1)});
server.listen(port,'0.0.0.0',()=>console.log('Listening on 0.0.0.0:'+port));
process.on('SIGTERM',async()=>{active?.controller.abort();await active?.bot?.close().catch(()=>{});server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),4000).unref()});
