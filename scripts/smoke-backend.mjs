// Real stdio + local STT smoke check. No paid calls or private microphone audio.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp,copyFile,access,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const source=process.argv[2];if(!source)throw new Error('Pass a consented test WAV path');
const root=await mkdtemp(path.join(os.tmpdir(),'ainad-smoke-'));
const audio=path.join(root,'recording-aabb.wav');await copyFile(source,audio);
const child=spawn(process.execPath,['apps/backend/dist/main.mjs'],{env:{...process.env,OPENAI_API_KEY:'',AINAD_AUDIO_ROOT:root},stdio:['pipe','pipe','pipe']});
const requests=new Map();let next=0;let diagnostics='';child.stderr.on('data',chunk=>diagnostics+=chunk);
createInterface({input:child.stdout}).on('line',line=>{const m=JSON.parse(line);if(m.id&&requests.has(m.id)){const p=requests.get(m.id);requests.delete(m.id);m.ok?p.resolve(m.result):p.reject(new Error(m.error.message));}});
function call(method,params={}){const id=String(++next);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{requests.delete(id);reject(new Error('Timed out'));},120000);requests.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});child.stdin.write(JSON.stringify({v:1,id,method,params})+'\n');});}
try{
 const ready=await call('initialize');assert.equal(ready.stage,'idle');
 await call('begin',{language:'en'});const result=await call('transcribe',{audioPath:audio});
 assert.ok(result.originalTranscript.length>0);assert.equal(result.stage,'error');assert.match(result.message,/OPENAI_API_KEY/);
 // The response is sent before the finally block deletes audio; a following turn observes cleanup.
 await call('snapshot');await new Promise(resolve=>setTimeout(resolve,100));await assert.rejects(access(audio));
 assert.ok(!diagnostics.includes(result.originalTranscript));
 console.log(JSON.stringify({model:ready.speech,transcript:result.originalTranscript,stage:result.stage,timings:result.timings,audioDeleted:true,contentAbsentFromLogs:true},null,2));
 const exited=new Promise(resolve=>child.once('exit',resolve));child.stdin.end();await exited;
}finally{child.kill();await rm(root,{recursive:true,force:true});}
