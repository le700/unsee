/* Live-verified in the existing Agent cloud browser. This bridge operates on
 * one source comment, not a batch. Code runs in the browser tool, not the page.
 * All durable intent storage stays in the trusted Agent workspace. */
const unseeLiveProfileURL = /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/;
const unseeLiveWorkURL = /^https:\/\/www\.douyin\.com\/(?:note|video)\/\d+$/;

async function unseeReadVisibleHandle(tab) {
  const row=tab.playwright.locator('[data-e2e="user-info"] span').filter({visible:true,hasText:/^\s*抖音号\s*[:：]\s*\S+\s*$/u});
  return await row.count()===1?(await row.innerText()).match(/[:：]\s*(\S+)\s*$/u)?.[1]:null;
}

async function unseeCanaryOpenDialog(tab,own,work,record) {
  if (!unseeLiveWorkURL.test(record?.target ?? '') || !unseeLiveProfileURL.test(record?.profile ?? '') ||
      !unseeLiveProfileURL.test(record?.author ?? '') || tab.id===own.id || tab.id===work.id ||
      await work.url()!==record.target || await tab.url()!==record.profile ||
      record.profile===record.author || record.row?.sender!==record.profile ||
      record.row?.ambiguous!==false || typeof record.row.text!=='string' || !record.row.text.trim()) {
    throw Error('wrong_profile_or_source');
  }
  const self=await unseeReadVisibleHandle(own),other=await unseeReadVisibleHandle(tab);
  if (!self || !other || self!==record.viewerHandle || other===self) throw Error('not_distinct_or_not_signed_in');
  const more=tab.playwright.locator('button.VDBpHQxP');
  if (await more.count()!==1 || !await more.isVisible()) throw Error('no_unique_more_menu');
  await more.click({timeout:3500});
  const menu=tab.playwright.getByRole('menuitem',{name:'拉黑',exact:true});
  await menu.waitFor({state:'visible',timeout:4500});
  if (await menu.count()!==1 || await tab.url()!==record.profile) throw Error('no_unique_block_option');
  await menu.click({timeout:3500});
  const confirm=tab.playwright.getByRole('button',{name:'确认拉黑',exact:true});
  await confirm.waitFor({state:'visible',timeout:4500});
  if (await confirm.count()!==1 || await tab.url()!==record.profile) throw Error('no_unique_confirmation');
  return {runId:record.runId,status:'confirm_ready',profile:record.profile,tabId:tab.id};
}

async function unseeCanarySubmit(tab,work,prepared,receipt) {
  if (receipt?.status!=='confirm_intent_recorded'||prepared?.status!=='confirm_ready'||
      prepared.runId!==receipt.runId || prepared.tabId!==receipt.tabId||tab.id!==receipt.tabId||
      prepared.profile!==receipt.profile || await work.url()!==receipt.target||await tab.url()!==receipt.profile) {
    throw Error('prepared_scope_changed');
  }
  const ok=tab.playwright.getByRole('button',{name:'确认拉黑',exact:true});
  if (await ok.count()!==1||!await ok.isVisible()) throw Error('confirmation_changed');
  await ok.click({timeout:4000});
  return unseeCanaryReadback(tab,receipt);
}

async function unseeCanaryReadback(tab,receipt) {
  const readback=tab.playwright.getByText('你已经拉黑对方，无法查看其作品',{exact:true});
  await readback.waitFor({state:'visible',timeout:9000});
  if (await readback.count()!==1||await tab.url()!==receipt.profile) throw Error('readback_not_verified');
  return {runId:receipt.runId,status:'blocked_verified',tabId:tab.id};
}
