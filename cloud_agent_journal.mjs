/* Local cloud-agent orchestration only. Never run this inside the web page.
 * No browser/network use, secrets, or account switching. */
import { readFileSync } from 'node:fs';
import { openJournal } from './cloud_native_host.mjs';

const [dir, viewer, operation, runId] = process.argv.slice(2);
const profile = /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/;
const work = /^https:\/\/www\.douyin\.com\/(?:note|video)\/\d+$/;
let store;
try {
  if (!dir || !profile.test(viewer ?? '') || !/^[A-Za-z0-9_-]{1,80}$/.test(runId ?? '') ||
      !['freeze','arm','read','finish'].includes(operation)) throw Error('invalid_arguments');
  store=openJournal(dir,viewer);
  const input=operation==='read'?null:JSON.parse(readFileSync(0,'utf8'));
  let saved=store.load(runId);
  if (operation==='freeze') {
    if (saved) throw Error('run_already_exists');
    if (!input || input.runId!==runId || input.viewerProfile!==viewer ||
        !/^[\p{L}\p{N}_.-]{1,48}$/u.test(input.viewerHandle ?? '') ||
        !work.test(input.target ?? '') || !profile.test(input.profile ?? '') ||
        !profile.test(input.author ?? '') || input.profile===viewer || input.profile===input.author ||
        !input.row || input.row.sender!==input.profile || input.row.ambiguous!==false ||
        typeof input.row.text!=='string' || !input.row.text.trim() || input.row.text.length>5000) {
      throw Error('invalid_verified_intent');
    }
    saved={runId,state:'frozen',intent:{runId,viewerProfile:viewer,viewerHandle:input.viewerHandle,
      target:input.target,profile:input.profile,author:input.author,row:input.row}};
    if (!store.create(saved)) throw Error('checkpoint_create_failed');
    console.log(JSON.stringify(saved));
  } else {
    if (!saved || saved.runId!==runId) throw Error('run_not_found');
    if (operation==='read') {
      // Never reissue a send permit on lookup or retry.
      console.log(JSON.stringify({runId,state:saved.state,intent:saved.intent}));
    } else if (operation==='arm') {
      if (saved.state!=='frozen') throw Error('send_permit_already_consumed');
      if (!input || input.status!=='confirm_ready' || input.runId!==runId ||
          input.profile!==saved.intent.profile || typeof input.tabId!=='string' ||
          input.confirm?.label!=='确认拉黑' || typeof input.confirm.css!=='string') throw Error('dialog_receipt_mismatch');
      const receipt={runId,profile:input.profile,tabId:input.tabId,confirm:input.confirm,status:'confirm_intent_recorded'};
      saved.state='confirm_intent_recorded';
      if (!store.save(saved)) throw Error('checkpoint_before_confirm_failed');
      console.log(JSON.stringify(receipt));
    } else {
      if (!input || input.runId!==runId || input.profile!==saved.intent.profile ||
         !['already','blocked_verified','unknown'].includes(input.status) ||
         input.status==='already'&&saved.state!=='frozen' ||
         input.status!=='already'&&!['confirm_intent_recorded','unknown'].includes(saved.state)) throw Error('invalid_result');
      saved.state=input.status;
      if (!store.save(saved)) throw Error('result_checkpoint_failed');
      console.log(JSON.stringify({runId,state:saved.state}));
    }
  }
} catch(e) {
  console.error(e.message);
  process.exitCode=1;
} finally {store?.close();}
