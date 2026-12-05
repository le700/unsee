/* Managed cloud-browser bindings. Load after cloud_agent_bridge.js and
 * cloud_agent_live_canary.js in the supported browser JS session. */
async function unseeBatchCheck(tabs,step) {
  if (!tabs?.workTab || !tabs.viewerTab || !tabs.profileTab ||
      new Set([tabs.workTab.id,tabs.viewerTab.id,tabs.profileTab.id]).size!==3 ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(step?.runId ?? '') ||
      !unseeLiveProfileURL.test(step.profile ?? '') || !unseeLiveProfileURL.test(step.author ?? '') ||
      !['commenter','author'].includes(step.role) ||
      (step.profile===step.author)!==(step.role==='author') ||
      !step.viewerHandle) throw Error('untrusted_batch_step');
  const viewer=await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,step);
  if (!viewer.viewerPinned) throw Error('wrong_viewer');
}

async function unseeBatchPositive(tab,profile,timeout) {
  if (await tab.url()!==profile) throw Error('wrong_profile');
  const status=tab.playwright.getByText('你已经拉黑对方，无法查看其作品',{exact:true});
  if (timeout) await status.waitFor({state:'visible',timeout});
  return await status.count()===1 && await status.isVisible() && await tab.url()===profile;
}

async function unseeBatchOpen(tabs,step) {
  if (step?.status!=='queued'||step.operation!=='open_dialog') throw Error('entry_not_queued');
  await unseeBatchCheck(tabs,step);
  const tab=tabs.profileTab,base={runId:step.runId,profile:step.profile,tabId:tab.id};
  if (await tab.url()!==step.profile) await tab.goto(step.profile);
  await tab.playwright.waitForURL(step.profile,{timeout:10000,waitUntil:'domcontentloaded'});
  if (await unseeBatchPositive(tab,step.profile)) return {...base,status:'already'};
  const header=tab.playwright.locator('[data-e2e="user-info"] span').filter({hasText:/^\s*抖音号\s*[:：]\s*\S+\s*$/u});
  try {await header.first().waitFor({state:'visible',timeout:5000});} catch (e) {
    if (await unseeBatchPositive(tab,step.profile)) return {...base,status:'already'};
    throw e;
  }
  const who=await unseeReadVisibleHandle(tab);
  if (!who || await tab.url()!==step.profile) throw Error('profile_identity_missing');
  if (who===step.viewerHandle) return {...base,status:'self_skipped'};
  // Use the exact native controls demonstrated in the live cloud-browser canary.
  const more=tab.playwright.locator('button.VDBpHQxP');
  if (await more.count()!==1||!await more.isVisible()) throw Error('no_unique_more');
  await more.click({timeout:3500});
  const action=tab.playwright.getByRole('menuitem',{name:'拉黑',exact:true});
  await action.waitFor({state:'visible',timeout:4500});
  if (await action.count()!==1||await tab.url()!==step.profile) throw Error('no_unique_block_action');
  await action.click({timeout:3500});
  const confirm=tab.playwright.getByRole('button',{name:'确认拉黑',exact:true});
  await confirm.waitFor({state:'visible',timeout:4500});
  if (await confirm.count()!==1||await tab.url()!==step.profile) throw Error('no_unique_confirmation');
  return {...base,status:'confirm_ready',handle:who};
}

async function unseeBatchCommit(tabs,prepared,permit) {
  if (permit?.status!=='confirm_intent_recorded') throw Error('durable_send_permit_required');
  await unseeBatchCheck(tabs,permit);
  const handle=await unseeReadVisibleHandle(tabs.profileTab);
  if(!handle||handle!==prepared.handle||handle===permit.viewerHandle)throw Error('profile_identity_changed');
  const result=await unseeCanarySubmit(tabs.profileTab,tabs.workTab,prepared,permit);
  return {...result,profile:permit.profile};
}

async function unseeBatchReadback(tabs,step) {
  if (!['unknown','confirm_intent_recorded'].includes(step?.status)) throw Error('no_pending_confirmation');
  await unseeBatchCheck(tabs,step);
  if (await tabs.profileTab.url()!==step.profile) await tabs.profileTab.goto(step.profile);
  await tabs.profileTab.playwright.waitForURL(step.profile,{timeout:10000,waitUntil:'domcontentloaded'});
  if (!(await unseeBatchPositive(tabs.profileTab,step.profile,8500))) throw Error('no_verified_result');
  return {runId:step.runId,profile:step.profile,tabId:tabs.profileTab.id,status:'blocked_verified'};
}

/* Browser transport failures can be recovered by the host, never by
 * repeating a submitted confirmation. Only a verified readback advances. */
function unseeIsBrowserTransportError(error) {
  return /renderer crashed|runtime\.evaluate timed out|page\.enable timed out|tab (?:is )?closed/i.test(String(error));
}

async function unseeRunManagedBatch(runId,host) {
  if (!host || !['journal','open','send','recover','isStopped'].every(k=>typeof host[k]==='function')) {
    throw Error('managed_agent_host_required');
  }
  const local=async (cmd,payload)=>host.journal(runId,cmd,payload);
  const rotate=async (phase,entry,error)=>typeof host.rotateProfile==='function'&&
    !await host.isStopped()&&await host.rotateProfile({phase,entry,error})!==false;
  while (!await host.isStopped()) {
    const entry=await local('next');
    if (entry.status==='done') return local('status');
    if (entry.operation==='readback_only') {
      await rotate('readback',entry).catch(()=>false);
      const prior=await Promise.resolve().then(()=>host.recover(entry)).catch(()=>null);
      if (!prior || prior.status!=='blocked_verified') return local('status');
      await local('recover',prior);
      continue;
    }
    let prepared;
    try {
      await rotate('before_profile',entry);
      prepared=await host.open(entry);
    } catch (error) {
      if (!unseeIsBrowserTransportError(error)||!await rotate('open',entry,error).catch(()=>false)) throw error;
      prepared=await host.open(entry);
    }
    if (await host.isStopped()) break;
    if (prepared.status==='already'||prepared.status==='self_skipped') {
      await local('finish',prepared);
      continue;
    }
    const permit=await local('arm',prepared);
    if (await host.isStopped()) break;
    try {
      await local('finish',await host.send(prepared,permit));
    } catch (error) {
      // Persist uncertainty even if no new tab can be created. Calling send
      // again for this entry is never an available recovery action.
      await local('finish',{...permit,status:'unknown'}).catch(()=>{});
      if (!unseeIsBrowserTransportError(error)||typeof host.rotateProfile!=='function') return local('status');
    }
  }
  return local('status');
}
