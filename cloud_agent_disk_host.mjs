// Run in the cloud computer's terminal. The managed browser uses the form on
// a separate loopback tab. No browser debugging connection or site access.
import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {unseePieceChecksum} from './cua/checksum.mjs';
import {withBatchJournal} from './cloud_agent_batch.mjs';

const [folder,requestFile,mode='0',partNumber,expectedRevision]=process.argv.slice(2);
if(!folder||!requestFile)throw Error('usage: node cloud_agent_disk_host.mjs STATE REQUEST.json [PORT]');
process.umask(0o077);
const request=JSON.parse(readFileSync(requestFile,'utf8'));
const {runId,viewerHandle,target,maxComments}=request;
if(!/^[\w-]{1,80}$/.test(runId??'')||!/^https:\/\/www\.douyin\.com\/(video|note)\/\d+$/.test(target??'')||
   (maxComments!==undefined&&(!Number.isSafeInteger(maxComments)||maxComments<1||maxComments>20000)))
  throw Error('invalid_capture_request');
const fingerprint=x=>createHash('sha256').update(x).digest('hex');
const binding=fingerprint(JSON.stringify([runId,viewerHandle,target,maxComments,request.criteria,request.includeAuthor,request.protectProfiles]));
const route='/capture/'+randomBytes(24).toString('hex');
const chunkSize=65536;
function load(j){
  const rec=j.loadScan(runId);
  if(rec&&(rec.snapshot.target!==target||rec.snapshot.maxComments!==maxComments||
      rec.metrics?.hostBinding&&rec.metrics.hostBinding!==binding))throw Error('disk_request_mismatch');
  return rec;
}
const revision=rec=>rec?(rec.metrics?.hostRevision??1):0;
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function commit(j,data){
  const previous=load(j),rev=revision(previous);
  if(data.binding!==binding||typeof data.requestId!=='string'||data.requestId.length>100)throw Error('disk_packet_invalid');
  const digest=fingerprint(JSON.stringify(data));
  if(data.base===rev-1&&previous?.metrics?.hostPacketDigest===digest)return rev;
  if(data.base!==rev)throw Error('disk_revision_conflict');
  const old=previous?.snapshot, rows=old?.commentEvidence.rows.slice()??[];
  if(data.start!==rows.length||!Array.isArray(data.rows)||data.rows.length>32||
     data.rows.some((r,i)=>r.ref!=='c'+(rows.length+i+1)))throw Error('disk_row_delta_invalid');
  rows.push(...data.rows);
  const s=data.header,parents=new Map(data.resetParents?[]:old?.captureState?.parents);
  for(const [k,v] of data.parents)parents.set(k,v);
  if(s.target!==target||s.maxComments!==maxComments||s.captureState.version!==2||
      s.commentEvidence.accountWrites!==0||s.captureState.verified>rows.length)throw Error('disk_scan_mismatch');
  s.captureState.parents=[...parents];
  s.commentEvidence.rows=rows;
  s.commentCandidates=[...new Set(rows.map(r=>r.sender).filter(p=>p!==s.author))];
  if(!j.saveScan(runId,s,{...data.metrics,hostRevision:rev+1,hostBinding:binding,hostRequestId:data.requestId,hostPacketDigest:digest}))throw Error('disk_save_rejected');
  return rev+1;
}
function receipt(saved){
  return {binding,request,revision:revision(saved),requestId:saved?.metrics?.hostRequestId??null,rows:saved?.snapshot.commentEvidence.rows.length??0,
    stopReason:saved?.snapshot.stopReason??null,verified:saved?.snapshot.captureState?.verified??0};
}
function restorePart(saved,part,rev,size=chunkSize){
  if(!saved||rev!==String(revision(saved))||!Number.isSafeInteger(part)||part<0)throw Error('disk_restore_conflict');
  const json=JSON.stringify(saved.snapshot);
  if(part*size>=json.length)throw Error('disk_restore_offset');
  return {part,parts:Math.ceil(json.length/size),chunk:json.slice(part*size,(part+1)*size)};
}
if(['status','part','part-wire','part-editor','commit','piece','audit'].includes(mode)){
  const output=withBatchJournal(folder,viewerHandle,j=>{
    if(mode==='audit'){
      const result=j.captureAudit(runId,Number(partNumber));
      if(!result||result.binding!==binding)throw Error('capture_audit_missing');
      const {pieceDigests,...counts}=result;return {...counts,pieces:pieceDigests.length};
    }
    if(mode==='piece'){
      const p=JSON.parse(readFileSync(0,'utf8'));
      const saved=load(j),rev=revision(saved);
      if(!Number.isSafeInteger(p.base)||p.base<0||p.binding!==binding||typeof p.requestId!=='string'||!/^[-a-z0-9]{1,100}$/.test(p.requestId)||
         !Number.isSafeInteger(p.total)||p.total<1||p.total>4096||!Number.isSafeInteger(p.index)||
         p.index<0||p.index>=p.total||typeof p.chunk!=='string'||!p.chunk.length||p.chunk.length>16000)
        throw Error('invalid_capture_piece');
      if(p.checksum!==undefined&&p.checksum!==unseePieceChecksum(p.chunk))throw Error('capture_piece_checksum');
      if(rev===p.base+1&&saved.metrics?.hostRequestId===p.requestId){
        const audit=j.captureAudit(runId,rev);
        if(!audit||audit.pieceDigests.length!==p.total||audit.pieceDigests[p.index]!==fingerprint(JSON.stringify(p.chunk)))
          throw Error('capture_piece_conflict');
        return receipt(saved);
      }
      if(rev!==p.base)throw Error('disk_revision_conflict');
      const packet=j.stageCapturePiece(runId,p);
      if(!packet)return {status:'piece_saved',base:rev,index:p.index,total:p.total,requestId:p.requestId};
      if(packet.requestId!==p.requestId||packet.binding!==p.binding||packet.base!==rev)throw Error('disk_packet_invalid');
      commit(j,packet);
      j.recordCaptureCommit(runId,{revision:rev+1,binding,requestId:p.requestId,
        committedAt:new Date().toISOString(),added:packet.rows.length,rows:packet.start+packet.rows.length,
        verified:packet.header.captureState.verified,stopReason:packet.header.stopReason});
      j.clearCapturePieces(runId,rev);
    }
    if(mode==='commit')commit(j,JSON.parse(readFileSync(0,'utf8')));
    const saved=load(j);
    return {...receipt(saved),...(mode.startsWith('part')?restorePart(saved,Number(partNumber),expectedRevision,mode==='part-wire'?1000:mode==='part-editor'?6000:chunkSize):{})};
  });
  await new Promise(done=>process.stdout.write(JSON.stringify(output)+'\n',done));
  process.exit(0);
}
const server=createServer(async(req,res)=>{
  const origin='http://127.0.0.1:'+server.address().port;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  try{
    const url=new URL(req.url,origin);
    if(req.headers.host!==new URL(origin).host||url.pathname!==route){res.writeHead(404).end();return;}
    if(req.method==='POST'){
      if(req.headers.origin!==origin||req.headers['content-type']!=='application/x-www-form-urlencoded')
        throw Error('invalid_disk_form');
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>4000000)throw Error('disk_delta_too_large');chunks.push(chunk);}
      const data=JSON.parse(new URLSearchParams(Buffer.concat(chunks).toString()).get('packet'));
      const rev=withBatchJournal(folder,viewerHandle,j=>commit(j,data));
      res.writeHead(303,{Location:route+'?saved='+rev}).end();return;
    }
    if(req.method!=='GET')throw Error('invalid_disk_method');
    const saved=withBatchJournal(folder,viewerHandle,load),meta=receipt(saved);
    let extra='';
    if(url.searchParams.has('part')){
      const {parts,chunk}=restorePart(saved,Number(url.searchParams.get('part')),url.searchParams.get('rev'));
      meta.parts=parts;
      extra='<pre id="chunk">'+esc(JSON.stringify(chunk))+'</pre>';
    }
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><title>Unsee local capture journal</title>'+
      '<pre id="receipt">'+esc(JSON.stringify(meta))+'</pre>'+extra+'<form method="post" action="'+route+'">'+
      '<label>Capture batch<textarea name="packet"></textarea></label><button type="submit">Save batch</button></form>');
  }catch(e){res.writeHead(409,{'Content-Type':'text/plain; charset=utf-8'}).end(e.message);}
});
server.listen(Number(mode),'127.0.0.1',()=>console.log(JSON.stringify({url:'http://127.0.0.1:'+server.address().port+route,runId})));
