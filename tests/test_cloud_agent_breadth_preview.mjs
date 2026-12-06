import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {unseeBreadthPreview} from '../cloud_agent_breadth_preview.mjs';

const target='https://www.douyin.com/video/123',author='https://www.douyin.com/user/author';
const row=(id,pending=false)=>({id,sender:'https://www.douyin.com/user/user_'+id,body:'body '+id,pending});
function fixture(){
  const pages=new Map(),opens=[],writes=[],top=[row('a',true),row('b',true),row('c',true)];
  return {opens,writes,opts:{target,tab:{url:async()=>target},budgetMs:10000,topLimit:3,
    preflight:async()=>true,save:async s=>{writes.push(s);return {saved:true};},
    read:async id=>{
      if(!id)return {target,author,rows:top,rendered:top.length,end:true};
      const count=pages.get(id)??0, rows=Array.from({length:count},(_,i)=>row(id+(i+1)));
      return {target,author,owner:row(id),rows,rendered:rows.length,
        control:count<(id==='a'?3:2)?id:null};
    },
    activate:async s=>{opens.push(s.owner.id);pages.set(s.owner.id,(pages.get(s.owner.id)??0)+1);}
  }};
}
test('collects main first, then requeues deep reply threads behind other parents',async()=>{
  const f=fixture();
  const out=await unseeBreadthPreview({...f.opts,replyActions:6});
  assert.deepEqual(f.opens,['a','b','c','a','b','c']);
  assert.equal(f.writes[0].top.length,3);
  assert.deepEqual(f.writes[0].queue,['a','b','c']);
  assert.equal(out.replies,6);
  assert.equal(out.queued,1);
  assert.equal(out.readyForExecution,false);
  assert.equal(out.coverage,'partial_preview');
  assert.equal(out.accountWrites,0);
});
test('resume keeps order by stable ID despite changed display order',async()=>{
  const f=fixture();
  await unseeBreadthPreview({...f.opts,replyActions:1});
  const resume=f.writes.at(-1);
  assert.deepEqual(resume.queue,['b','c','a']);
  await unseeBreadthPreview({...f.opts,replyActions:2,resume});
  assert.deepEqual(f.opens,['a','b','c']);
});
test('a reply page that made no progress does not monopolize the queue',async()=>{
  const f=fixture(),actual=f.opts.activate;
  f.opts.activate=async s=>{if(s.owner.id==='a'){f.opens.push('a');return;}return actual(s);};
  const out=await unseeBreadthPreview({...f.opts,replyActions:4});
  assert.deepEqual(f.opens,['a','b','c','b']);
  assert.equal(out.retry,1);
});
test('blocks a changed owner and never clicks a challenged page',async()=>{
  const f=fixture(),read=f.opts.read;
  f.opts.read=async id=>id==='a'?{...await read(id),owner:row('impostor')}:id==='b'?{gate:true}:read(id);
  const out=await unseeBreadthPreview(f.opts);
  assert.equal(out.error,'site_restriction_visible');
  assert.deepEqual(f.opens,[]);
  assert.equal(f.writes.at(-1).top.length,3);
});
test('storage failure or viewer mismatch stops reply actions',async()=>{
  for(const mode of ['save','preflight']){
    const f=fixture();f.opts[mode]=async()=>false;
    await assert.rejects(()=>unseeBreadthPreview(f.opts),/checkpoint_not_acknowledged|breadth_preflight_failed/);
    assert.deepEqual(f.opens,[]);
  }
});
test('static browser build runs without dynamic code or module loading',async()=>{
  const text=execFileSync(process.execPath,['cua/build.mjs','breadth-preview-cell'],{encoding:'utf8'});
  const direct=runInNewContext(text+'\nunseeBreadthPreview;',{Date},{codeGeneration:{strings:false,wasm:false}});
  const f=fixture();
  const out=await direct({...f.opts,replyActions:1});
  assert.equal(out.replies,1);
  assert.equal(out.top,3);
});

test('a thrown checkpoint acknowledgement is not retried blindly',async()=>{
  const f=fixture();
  let saves=0;
  f.opts.save=async()=>{saves++;throw Error('lost acknowledgement');};
  await assert.rejects(()=>unseeBreadthPreview(f.opts),/checkpoint_not_acknowledged/);
  assert.equal(saves,1);
  assert.deepEqual(f.opens,[]);
});
