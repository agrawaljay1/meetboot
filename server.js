import http from 'node:http';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {timingSafeEqual} from 'node:crypto';
import {validateSchedule,executeSchedule} from './scheduler.js';
import {MeetBot} from './bot.js';
console.log('Starting Meet Scheduler HTTP server');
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
  if(req.method==='GET'&&pathname==='/health') return send(res,200,{ok:true});
  if(req.method==='GET'&&pathname==='/') return send(res,200,page,'text/html; charset=utf-8');
  if(!auth(req)) return send(res,401,{error:'Invalid admin token'});
  if(req.method==='GET'&&pathname==='/api/status') return send(res,200,state);
  if(req.method==='POST'&&pathname==='/api/cancel'){
    if(active){active.controller.abort();await active.bot?.close().catch(()=>{});return send(res,200,{ok:true});}
    return send(res,409,{error:'No active schedule'});
  }
  if(req.method==='POST'&&pathname==='/api/schedule'){
    if(active) return send(res,409,{error:'One meeting at a time'});
    const controller=new AbortController();
    active={controller}; // reserve while parsing upload
    let dir;
    try{
      const payload=await json(req);const schedule=validateSchedule(payload.schedule);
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
      const bot=new MeetBot(dir,controller.signal);active.bot=bot;
      state={status:'scheduled',logs:[],schedule};
      log('SYSTEM','Scheduled; waiting for join time');
      executeSchedule(schedule,bot,(type,message)=>{if(type==='JOIN'&&message==='completed')state.status='in_meeting';log(type,message)},{signal:controller.signal})
        .then(result=>{state.status=result})
        .catch(e=>{state.status=controller.signal.aborted?'cancelled':'failed';log('SYSTEM',String(e.message).slice(0,180))})
        .finally(async()=>{await rm(dir,{recursive:true,force:true}).catch(()=>{});active=null});
      return send(res,202,{ok:true});
    }catch(e){if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});active=null;return send(res,400,{error:String(e.message).slice(0,200)});}
  }
  return send(res,404,{error:'Not found'});
});
server.on('error',e=>{console.error('HTTP startup failed:',e.message);process.exit(1)});
server.listen(port,'0.0.0.0',()=>console.log('Listening on 0.0.0.0:'+port));
process.on('SIGTERM',async()=>{active?.controller.abort();await active?.bot?.close().catch(()=>{});server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),4000).unref()});
