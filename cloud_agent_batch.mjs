import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const profile = u=>typeof u==='string' && /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/.test(u);
const work = u=>typeof u==='string' && /^https:\/\/www\.douyin\.com\/(?:note|video)\/\d+$/.test(u);
const identifier = s=>typeof s==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(s);
const account = s=>typeof s==='string' && /^[\p{L}\p{N}_.-]{1,48}$/u.test(s);
const completed = new Set(['blocked_verified','already','self_skipped']);
const clean = value=>JSON.parse(JSON.stringify(value));

export function buildManagedBatch(req, scan) {
  if (!req || !identifier(req.runId) || !work(req.target) || !account(req.viewerHandle) ||
      !['all','selected'].includes(req.mode) || typeof req.includeAuthor!=='boolean' ||
      req.mode==='all'&&Object.hasOwn(req,'selection')) {
    throw Error('invalid_explicit_batch_request');
  }
  const explicit=req.maxComments!==undefined, limit=explicit?req.maxComments:1000;
  if(!Number.isSafeInteger(limit)||limit<1||limit>20000||explicit&&req.mode!=='selected')
    throw Error('invalid_max_comments');
  const e=scan?.commentEvidence, rows=e?.rows;
  const atLimit=explicit&&scan?.scanStatus==='bounded'&&scan.stopReason==='requested_comment_limit'&&
    e?.capped===true&&rows?.length===limit;
  const atEnd=scan?.scanStatus==='observed_end'&&scan.stopReason==='observed_end_marker'&&
    scan.pendingLoadingRowsCurrent===0&&scan.unresolvedRowsCurrent===0&&
    scan.pendingReplyControls===0&&scan.activeLoadingNow===false&&e?.capped===false;
  if (!scan || scan.target!==req.target || !profile(scan.author) || scan.maxComments!==req.maxComments ||
      (!atEnd&&!atLimit) || scan.rowsRemovedObserved!==false ||
      !Array.isArray(scan.commentCandidates) || scan.commentCandidates.length>(explicit?limit:5000) ||
      scan.commentCandidates.some(u=>!profile(u))) throw Error('comment_scan_not_ready');
  if (!Array.isArray(rows) || explicit&&(rows.length>limit||e.accountWrites!==0||
      e.format!=='unsee-comment-evidence-v1'||e.coverage!=='observed_only')) throw Error('comment_evidence_invalid');
  const coverage = { scope:atLimit?'requested_comment_limit':'visible_to_current_account', observedRows:rows.length,
    ...(explicit?{maxComments:limit}:{}),
    displayedTotal:!scan.displayedCommentTotalChanged && Number.isSafeInteger(scan.displayedCommentTotal) &&
      scan.displayedCommentTotal>=0 ? scan.displayedCommentTotal : null };
  if (!Array.isArray(req.protectProfiles) || req.protectProfiles.some(u=>!profile(u))) throw Error('invalid_protection_list');
  const protect=new Set(req.protectProfiles);
  const observed=[...new Set(scan.commentCandidates)].filter(p=>p!==scan.author&&!protect.has(p));
  const observedSet=new Set(observed), selected=new Set();
  if (req.mode==='selected') {
    if (!Array.isArray(req.selection) || req.selection.length>limit) throw Error('invalid_selection');
    const matches=new Map(), exact=new Map();
    for(const r of rows){
      if(r?.ambiguous!==false||r.body?.truncated||typeof r.body?.text!=='string')continue;
      const group=JSON.stringify([r.sender,r.body.text]);
      const exactKey=JSON.stringify([r.sender,r.body.text,r.rowId]);
      matches.set(group,(matches.get(group)??0)+1);
      exact.set(exactKey,(exact.get(exactKey)??0)+1);
    }
    for (const x of req.selection) {
      if (!x || !observedSet.has(x.sender) || selected.has(x.sender) ||
          typeof x.text!=='string' || !x.text.trim() || x.text.length>5000 ||
          !(x.rowId===null || typeof x.rowId==='string'&&x.rowId.length>0&&x.rowId.length<=256) ||
          (x.rowId===null?matches.get(JSON.stringify([x.sender,x.text])):
            exact.get(JSON.stringify([x.sender,x.text,x.rowId])))!==1) {
        throw Error('selection_evidence_mismatch');
      }
      selected.add(x.sender);
    }
  }
  const entries=observed.filter(p=>req.mode==='all'||selected.has(p)).map(profile=>({profile,role:'commenter',state:'queued'}));
  if (req.includeAuthor&&!protect.has(scan.author)) entries.push({profile:scan.author,role:'author',state:'queued'});
  return {version:1,runId:req.runId,target:req.target,viewerHandle:req.viewerHandle,author:scan.author,
    mode:req.mode,includeAuthor:req.includeAuthor,coverage,entries,cancelled:false};
}

function summary(run) {
  const counts={queued:0,confirm_intent_recorded:0,unknown:0,blocked_verified:0,already:0,self_skipped:0};
  for (const e of run.entries) counts[e.state]++;
  return {runId:run.runId,target:run.target,stopped:run.cancelled,planned:run.entries.length,coverage:run.coverage,counts,
    done:!run.cancelled&&run.entries.every(e=>completed.has(e.state))};
}

function step(run,e) {
  return {runId:run.runId,target:run.target,profile:e.profile,role:e.role,
    author:run.author,viewerHandle:run.viewerHandle,status:e.state};
}

export function applyBatchCommand(run, action, data=null) {
  if (!run || run.version!==1) throw Error('unknown_batch');
  if (action==='status') return summary(run);
  if (action==='stop') {run.cancelled=true;return summary(run);}
  if (run.cancelled && !['finish','recover'].includes(action)) throw Error('run_stopped');
  const entry=run.entries.find(e=>!completed.has(e.state));
  if (action==='next') {
    if (!entry) return {status:'done',...summary(run)};
    return {...step(run,entry),operation:entry.state==='queued'?'open_dialog':'readback_only'};
  }
  if (!entry || data?.runId!==run.runId || data.profile!==entry.profile) throw Error('not_current_entry');
  if (action==='arm') {
    if (entry.state!=='queued' || data?.status!=='confirm_ready' || typeof data.tabId!=='string' ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(data.tabId)) throw Error('send_permit_not_available');
    entry.state='confirm_intent_recorded';
    entry.tabId=data.tabId;
    return {...step(run,entry),tabId:entry.tabId};
  }
  if (action==='finish'||action==='recover') {
    const result=data.status;
    if (!['blocked_verified','already','self_skipped','unknown'].includes(result) ||
        (['already','self_skipped'].includes(result) &&
          (action!=='finish'||entry.state!=='queued'||run.cancelled)) ||
        (['blocked_verified','unknown'].includes(result) &&
          !['confirm_intent_recorded','unknown'].includes(entry.state)) ||
        (action==='finish'&&entry.state==='confirm_intent_recorded'&&data.tabId!==entry.tabId) ||
        (action==='recover'&&!['blocked_verified','unknown'].includes(result))) throw Error('invalid_entry_result');
    entry.state=result;
    return summary(run);
  }
  throw Error('unknown_batch_command');
}

export function withBatchJournal(folder, viewerHandle, fn) {
  if (!account(viewerHandle)) throw Error('invalid_viewer');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(folder,'managed-unsee.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, viewer TEXT NOT NULL, record TEXT NOT NULL) STRICT; BEGIN IMMEDIATE');
    const key=createHash('sha256').update(viewerHandle).digest('hex');
    db.exec('CREATE TABLE IF NOT EXISTS scan_checkpoints (id TEXT PRIMARY KEY, viewer TEXT NOT NULL, record TEXT NOT NULL) STRICT');
    const result=fn({
      stageCapturePiece(id,part) {
        db.exec('CREATE TABLE IF NOT EXISTS capture_pieces (run TEXT, viewer TEXT, binding TEXT, base INTEGER, packet TEXT, idx INTEGER, total INTEGER, chunk TEXT, PRIMARY KEY(run,viewer,binding,base,packet,idx)) STRICT');
        const keys=[id,key,part.binding,part.base,part.requestId];
        const scope='run=? AND viewer=? AND binding=? AND base=? AND packet=?';
        db.prepare('INSERT OR IGNORE INTO capture_pieces VALUES (?,?,?,?,?,?,?,?)').run(...keys,part.index,part.total,part.chunk);
        const stored=db.prepare('SELECT idx,total,chunk FROM capture_pieces WHERE '+scope+' AND idx=?').get(...keys,part.index);
        if(stored.total!==part.total||stored.chunk!==part.chunk)throw Error('capture_piece_conflict');
        const info=db.prepare('SELECT COUNT(*) AS n,MIN(total) AS lo,MAX(total) AS hi FROM capture_pieces WHERE '+scope).get(...keys);
        if(info.lo!==part.total||info.hi!==part.total)throw Error('capture_piece_conflict');
        if(info.n!==part.total)return null;
        const chunks=db.prepare('SELECT chunk FROM capture_pieces WHERE '+scope+' ORDER BY idx').all(...keys);
        return JSON.parse(chunks.map(r=>r.chunk).join(''));
      },
      recordCaptureCommit(id, audit) {
        db.exec('CREATE TABLE IF NOT EXISTS capture_commits (run TEXT, viewer TEXT, revision INTEGER, audit TEXT, PRIMARY KEY(run,viewer,revision)) STRICT');
        const pieces=db.prepare('SELECT chunk FROM capture_pieces WHERE run=? AND viewer=? AND binding=? AND base=? AND packet=? ORDER BY idx')
          .all(id,key,audit.binding,audit.revision-1,audit.requestId);
        audit.pieceDigests=pieces.map(p=>createHash('sha256').update(JSON.stringify(p.chunk)).digest('hex'));
        audit.bytes=pieces.reduce((n,p)=>n+Buffer.byteLength(p.chunk),0);
        db.prepare('INSERT INTO capture_commits VALUES (?,?,?,?)').run(id,key,audit.revision,JSON.stringify(audit));
      },
      captureAudit(id,revision) {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='capture_commits'").get()) return null;
        const row=db.prepare('SELECT audit FROM capture_commits WHERE run=? AND viewer=? AND revision=?').get(id,key,revision);
        return row ? JSON.parse(row.audit) : null;
      },
      clearCapturePieces(id,base) {
        db.prepare('DELETE FROM capture_pieces WHERE run=? AND viewer=? AND base<=?').run(id,key,base);
      },
      loadScan(id) {
        const item=db.prepare('SELECT viewer,record FROM scan_checkpoints WHERE id=?').get(id);
        if(item&&item.viewer!==key)throw Error('viewer_mismatch');
        return item?JSON.parse(item.record):null;
      },
      saveScan(id,snapshot,metrics) {
        const limit=snapshot?.maxComments===undefined?1000:snapshot.maxComments;
        if(!identifier(id)||!work(snapshot?.target)||!profile(snapshot.author)||
          !Number.isSafeInteger(limit)||limit<1||limit>20000||snapshot.commentEvidence?.accountWrites!==0||
          !Array.isArray(snapshot.commentEvidence?.rows)||snapshot.commentEvidence.rows.length>limit||
          !['bounded','observed_end'].includes(snapshot.scanStatus))throw Error('invalid_scan_checkpoint');
        const old=this.loadScan(id);
        if(old&&(old.snapshot.target!==snapshot.target||old.snapshot.author!==snapshot.author||old.snapshot.maxComments!==snapshot.maxComments))throw Error('scan_checkpoint_source_changed');
        if(old?.snapshot.scanStatus==='observed_end'&&snapshot.scanStatus!=='observed_end'){
          const previous=old.snapshot.commentEvidence.rows;
          // Rechecking a previously completed run can span multiple tool calls.
          if(snapshot.stopReason!=='slice_paused'||snapshot.captureState?.version!==2||
             previous.some((r,i)=>JSON.stringify(r)!==JSON.stringify(snapshot.commentEvidence.rows[i])))return false;
        }
        if(old&&snapshot.scanStatus!=='observed_end'&&old.snapshot.commentEvidence.rows.length>snapshot.commentEvidence.rows.length)return false;
        const record=JSON.stringify({snapshot,metrics});
        if(record.length>Math.max(6_000_000,limit*6500))throw Error('scan_checkpoint_too_large');
        db.prepare('INSERT INTO scan_checkpoints VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record').run(id,key,record);
        return true;
      },
      load(id) {
        const item=db.prepare('SELECT viewer,record FROM runs WHERE id=?').get(id);
        if (item && item.viewer!==key) throw Error('viewer_mismatch');
        return item?JSON.parse(item.record):null;
      },
      write(run, create) {
        if (run.viewerHandle!==viewerHandle) throw Error('viewer_mismatch');
        const args=JSON.stringify(run);
        const changes=create?db.prepare('INSERT INTO runs VALUES (?,?,?)').run(run.runId,key,args).changes:
          db.prepare('UPDATE runs SET record=? WHERE id=? AND viewer=?').run(args,run.runId,key).changes;
        if (changes!==1) throw Error('durable_write_failed');
      }
    });
    db.exec('COMMIT');
    return result;
  } catch(e) {
    try {db.exec('ROLLBACK');} catch {}
    throw e;
  } finally {db.close();}
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  process.umask(0o077);
  try {
    const [dir,viewer,verb,id]=process.argv.slice(2);
    if (!dir||!identifier(id)||!['freeze','next','arm','finish','recover','status','stop','scan-save','scan-load'].includes(verb)) throw Error('invalid_batch_arguments');
    const input=['next','status','stop','scan-load'].includes(verb)?null:JSON.parse(readFileSync(0,'utf8'));
    const output=withBatchJournal(dir,viewer,j=>{
      if(verb==='scan-load')return j.loadScan(id);
      if(verb==='scan-save')return {saved:j.saveScan(id,input?.snapshot,input?.metrics)};
      const run=j.load(id);
      if (verb==='freeze') {
        if (run || input?.request?.runId!==id || input?.request?.viewerHandle!==viewer) throw Error('freeze_conflict');
        const fresh=buildManagedBatch(input.request,input.scan);
        j.write(fresh,true); return summary(fresh);
      }
      const result=applyBatchCommand(run,verb,input);
      if (!['next','status'].includes(verb)) j.write(run,false);
      return clean(result);
    });
    console.log(JSON.stringify(output));
  } catch(e) { console.error(e.message); process.exitCode=1; }
}
