const TYPES = new Set(['JOIN','SEND_MESSAGE','PLAY_AUDIO','LEAVE']);
export function validateSchedule(s, now = Date.now()) {
  if (!s || typeof s !== 'object') throw Error('Schedule required');
  let url;
  try { url = new URL(s.meetingUrl); } catch { throw Error('Invalid meeting URL'); }
  if (url.origin !== 'https://meet.google.com' || !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(url.pathname) || url.username || url.password) throw Error('Use an authorized meet.google.com meeting-code link');
  const name = String(s.botName || 'Schedule Assistant Bot').trim();
  if (!name || name.length > 80) throw Error('Bot name must be 1–80 characters');
  if (!Array.isArray(s.actions) || s.actions.length < 2 || s.actions.length > 50) throw Error('Provide 2–50 actions');
  const actions = s.actions.map((a,i) => {
    if (!TYPES.has(a.type)) throw Error('Unknown action at row '+(i+1));
    if (typeof a.at !== 'string' || !/T\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)$/.test(a.at)) throw Error('Each time needs date and timezone');
    const at = Date.parse(a.at);
    if (!Number.isFinite(at)) throw Error('Invalid date');
    const row = {type:a.type,at};
    if (a.type === 'SEND_MESSAGE') {
      if (typeof a.message !== 'string' || !a.message.trim() || a.message.length > 1000) throw Error('Message must be 1–1000 characters');
      row.message = a.message;
    }
    if (a.type === 'PLAY_AUDIO') {
      if (typeof a.file !== 'string' || !/^[\w .-]{1,100}\.(mp3|wav)$/i.test(a.file)) throw Error('Choose an MP3 or WAV file');
      row.file = a.file;
    }
    return row;
  });
  if (actions[0].type !== 'JOIN' || actions.at(-1).type !== 'LEAVE' || actions.slice(1,-1).some(a=>['JOIN','LEAVE'].includes(a.type))) throw Error('Exactly one JOIN first and one LEAVE last');
  if (actions.some((a,i)=>i && a.at <= actions[i-1].at)) throw Error('Action times must be strictly increasing');
  if (actions[0].at < now + 5000) throw Error('Join must be at least 5 seconds in the future');
  if (actions.at(-1).at - actions[0].at > 4*3600000) throw Error('Maximum meeting length is four hours');
  if (actions[0].at - now > 7*86400000) throw Error('Schedule within the next seven days');
  return {meetingUrl:url.origin+url.pathname,botName:name,actions};
}
export async function executeSchedule(schedule, bot, log, {sleep=(ms)=>new Promise(r=>setTimeout(r,ms)), now=Date.now, signal}={}) {
  let joined=false;
  let errorCount=0;
  // Wait in short intervals so cancellation is responsive.
  async function wait(at) {
    while (now() < at) {
      if(signal?.aborted) throw Error('Cancelled');
      await sleep(Math.min(1000,at-now()));
    }
    if(signal?.aborted) throw Error('Cancelled');
  }
  try {
    for (const a of schedule.actions) {
      await wait(a.at);
      if (a.type !== 'LEAVE' && now()-a.at > 60000) {
        log(a.type,'skipped (late)');
        if(a.type==='JOIN') throw Error('Join deadline missed');
        errorCount++; continue;
      }
      try {
        if(a.type==='JOIN') { await bot.join(schedule); joined=true; }
        else if(a.type==='LEAVE') { await bot.leave(); joined=false; }
        else if(!joined) throw Error('Bot not in meeting');
        else if(a.type==='SEND_MESSAGE') await bot.send(a.message);
        else await bot.play(a.file, Math.min(60, Math.max(0, (schedule.actions.at(-1).at-now())/1000)));
        log(a.type,'completed');
      } catch(err) {
        log(a.type,'failed: '+String(err.message).slice(0,180)); errorCount++;
        if(a.type==='JOIN'||a.type==='LEAVE') throw err;
      }
    }
    return errorCount ? 'completed_with_errors' : 'completed';
  } finally {
    await bot.close().catch(()=>{});
  }
}
