// Cloud terminal only. Print exactly the next static CUA call.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const [folder,request,option]=process.argv.slice(2);
if(!folder||!request||(option&&option!=='--start'))throw Error('usage: node cua/handoff.mjs STATE REQUEST [--start]');
let command=['status'],input;
if(!option){
  const wire=JSON.parse(readFileSync(0,'utf8'));
  if(wire.status==='needs_disk_part'){
    if(!Number.isSafeInteger(wire.part)||!Number.isSafeInteger(wire.revision))throw Error('invalid_restore_request');
    command=['part-wire',String(wire.part),String(wire.revision)];
  }else{
    command=['piece'];input=JSON.stringify(wire);
  }
}
const cli=fileURLToPath(new URL('../cloud_agent_disk_host.mjs',import.meta.url));
const result=JSON.parse(execFileSync(process.execPath,[cli,folder,request,...command],{encoding:'utf8',input,maxBuffer:1_000_000}));
if(result.status==='piece_saved'){
  const next=(result.index+1)%result.total;
  console.log('nodeRepl.write(JSON.stringify(session.piece('+next+')));');
}else{
  // Quote JSON as a string so capture text stays data even when it contains
  // quotes, backticks, line separators or an object key named __proto__.
  const literal=JSON.stringify(JSON.stringify(result)).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  console.log('nodeRepl.write(JSON.stringify(await session.step(JSON.parse('+literal+'))));');
}
