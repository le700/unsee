// Private, local file exchange for a documented native editor on this Work.
// No listener, browser control, application credentials, or account-write verbs.
import {execFileSync} from 'node:child_process';
import {mkdirSync, lstatSync, readdirSync, readFileSync, realpathSync, existsSync, writeFileSync, renameSync, unlinkSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {unseePieceChecksum} from './checksum.mjs';

const [state, request] = process.argv.slice(2);
if (!state || !request) throw Error('usage: node cua/editor-host.mjs PRIVATE_STATE REQUEST.json');
process.umask(0o077);
const folder = resolve(state);
const exchange = join(folder, 'editor');
for (const path of [folder, exchange]) {
  mkdirSync(path, {recursive:true, mode:0o700});
  const info = lstatSync(path);
  if (realpathSync(path)!==path || !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw Error('owner_only_directory_required');
  }
}
const cli = fileURLToPath(new URL('../cloud_agent_disk_host.mjs', import.meta.url));
function invoke(args, input) {
  return JSON.parse(execFileSync(process.execPath, [cli, folder, request, ...args], {
    input, encoding:'utf8', stdio:['pipe','pipe','pipe'], maxBuffer:1_000_000
  }));
}
const {binding} = invoke(['status']);
const anchor = join(exchange,'anchor.txt');
writeFileSync(anchor,'Unsee private capture editor '+binding+'\n',{mode:0o600});
function handle(name) {
  const path = join(exchange, name);
  const id = name.slice(3,-5);
  const output = join(exchange,'ack-'+id+'.json');
  if (existsSync(output)) return;
  const info = lstatSync(path);
  if (!info.isFile() || info.size > 200000 || info.size === 0) return;
  let msg;
  try { msg = JSON.parse(readFileSync(path,'utf8')); } catch { return; } // partial editor save
  let reply;
  try {
    if (msg.id !== id || msg.binding !== binding || typeof msg.data !== 'string' ||
        unseePieceChecksum(msg.data) !== msg.sum) throw Error('editor_frame_invalid');
    const data = JSON.parse(msg.data);
    if (data.verb === 'status') reply = invoke(['status']);
    else if (data.verb === 'part' && Number.isSafeInteger(data.part) && Number.isSafeInteger(data.revision)) {
      reply = invoke(['part-editor', String(data.part), String(data.revision)]);
    } else if (data.verb === 'piece') reply = invoke(['piece'], JSON.stringify(data.piece));
    else throw Error('invalid_editor_verb');
  } catch (err) {
    // Do not forward command input, error stacks, or captured text to logs.
    const detail = err.stderr?.match(/^Error: ([a-z_]+)$/m)?.[1];
    reply = {error:detail || 'editor_request_rejected'};
  }
  const payload = JSON.stringify(reply).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  writeFileSync(output+'.'+process.pid+'.tmp',JSON.stringify({id,binding,data:payload,sum:unseePieceChecksum(payload)})+'\n',{flush:true});
  renameSync(output+'.'+process.pid+'.tmp',output);
  // The editor may still have the input open. Clean old envelopes on later passes.
}
console.log(JSON.stringify({exchange,binding,anchor}));
// Only the exchange is transient. SQLite is authoritative across host restarts.
for (;;) {
  const names = readdirSync(exchange);
  const seen = new Set(names);
  for (const name of names) {
    if (!/^in-[a-z0-9]+-[a-z0-9]+\.json$/.test(name)) continue;
    if (!seen.has('ack-'+name.slice(3))) handle(name);
  }
  // Leave completed requests available until the editor has closed both tabs.
  // Removing the input first makes cleanup safe if the worker is interrupted.
  for (const name of names) {
    if (!/^ack-[a-z0-9]+-[a-z0-9]+\.json$/.test(name)) continue;
    const output=join(exchange,name);
    const info=lstatSync(output,{throwIfNoEntry:false});
    if (!info || Date.now()-info.mtimeMs < 60000) continue;
    for (const file of [join(exchange,'in-'+name.slice(4)),output]) {
      try { unlinkSync(file); } catch(err) { if(err.code!=='ENOENT')throw err; }
    }
  }
  await delay(150);
}
