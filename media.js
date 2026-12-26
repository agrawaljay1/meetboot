// The web process never waits for these daemons. They start only for a meeting.
import {spawn} from 'node:child_process';
import {mkdtemp,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function check(command,args,env,timeout=2000){
  return new Promise((resolve,reject)=>{
    const p=spawn(command,args,{env,stdio:['ignore','ignore','pipe']});
    let err='';
    p.stderr.on('data',v=>{err=(err+v).slice(-400)});
    const t=setTimeout(()=>{p.kill('SIGKILL');reject(Error(command+' timeout'))},timeout);
    p.once('error',e=>{clearTimeout(t);reject(e)});
    p.once('close',code=>{clearTimeout(t);code===0?resolve():reject(Error(command+' exited '+code+': '+err))});
  });
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

export async function startMedia({headless=false,signal}={}){
  const dir=await mkdtemp(join(tmpdir(),'meet-runtime-'));
  await chmod(dir,0o700);
  const env={...process.env,XDG_RUNTIME_DIR:dir,PULSE_SERVER:'unix:'+join(dir,'pulse.sock'),PULSE_SOURCE:'meet_mic',PULSE_SINK:'meet_speaker'};
  const children=[];
  const fail=(message)=>{throw Error(message)};
  const cancelled=()=>{if(signal?.aborted)fail('Cancelled')};
  async function close(){
    for(const p of children) if(p.exitCode===null && p.signalCode===null) p.kill('SIGTERM');
    await Promise.all(children.map(p=>new Promise(resolve=>{
      if(p.exitCode!==null || p.signalCode!==null || !p.pid)return resolve();
      const timer=setTimeout(()=>{p.kill('SIGKILL');resolve()},1000);
      p.once('close',()=>{clearTimeout(timer);resolve()});
    })));
    await rm(dir,{recursive:true,force:true});
  }
  try {
    cancelled();
    // A separate private audio server per job prevents shared sinks between meetings.
    const pulse=spawn('pulseaudio',[
      '--daemonize=no','--exit-idle-time=-1','--use-pid-file=no','--disable-shm=yes',
      '--log-target=stderr','-n',
      '-L','module-native-protocol-unix socket='+join(dir,'pulse.sock'),
      '-L','module-null-sink sink_name=meet_feed',
      '-L','module-remap-source master=meet_feed.monitor source_name=meet_mic',
      '-L','module-null-sink sink_name=meet_speaker'
    ],{env,stdio:['ignore','ignore','pipe']});
    children.push(pulse);
    let pulseError='';
    pulse.stderr.on('data',v=>{pulseError=(pulseError+v).slice(-1000)});
    pulse.on('error',e=>{pulseError=e.message});
    let ready=false;
    let checkError='';
    const deadline=Date.now()+12000;
    while(Date.now()<deadline){
      cancelled();
      if(pulse.exitCode!==null || pulse.signalCode!==null || !pulse.pid)break;
      try{await check('pactl',['info'],env);ready=true;break}catch(e){checkError=e.message}
      await sleep(250);
    }
    if(!ready)fail('PulseAudio initialization failed: '+checkError+'; '+pulseError);
    await check('pactl',['set-default-source','meet_mic'],env);
    await check('pactl',['set-default-sink','meet_speaker'],env);
    console.log('Meeting audio initialized');
    if(!headless){
      cancelled();
      const display=await new Promise((resolve,reject)=>{
        const xvfb=spawn('Xvfb',['-displayfd','3','-screen','0','1024x768x24','-nolisten','tcp','-noreset','-ac'],{env,stdio:['ignore','ignore','pipe','pipe']});
        children.push(xvfb);
        let output='',errors='';
        const timer=setTimeout(()=>reject(Error('Xvfb startup timed out: '+errors)),10000);
        xvfb.stderr.on('data',v=>{errors=(errors+v).slice(-800)});
        xvfb.stdio[3].on('data',v=>{
          output+=v;
          if(output.includes('\n')){
            clearTimeout(timer);
            const number=output.split('\n')[0].trim();
            /^\d+$/.test(number)?resolve(':'+number):reject(Error('Invalid Xvfb display number'));
          }
        });
        xvfb.on('error',e=>{clearTimeout(timer);reject(e)});
        xvfb.once('exit',code=>{clearTimeout(timer);reject(Error('Xvfb exited '+code+': '+errors))});
      });
      env.DISPLAY=display;
      console.log('Meeting display initialized');
    }
    cancelled();
    return {env,close};
  }catch(e){await close().catch(()=>{});throw e;}
}
