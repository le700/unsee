/* Split the browser actions across tool calls so the agent can durably record
 * intent outside the managed browser. The browser is never the journal. */
function unseeAgentProfileUI(tab) {
  // Snapshot all selectors in one read; no DOM mutations or private API calls.
  async function read(url){
    const s=await tab.playwright.evaluate(()=>{
      const vis=e=>!!e&&e.getClientRects().length>0&&!e.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(e).visibility==='visible';
      const all=(root,q)=>[...root.querySelectorAll(q)].filter(vis), text=e=>(e.innerText||'').trim();
      const excluded='a,nav,aside,footer,[role="navigation"],[contenteditable],[data-e2e*="comment"],[data-e2e*="bio"],[data-e2e*="signature"],[data-e2e="video-item"],[data-e2e="note-item"],.bio,.signature';
      const header='[data-e2e="user-header"],[data-e2e="user-info"],[data-e2e="profile-header"],[data-e2e="user-profile-header"],.user-header,.profile-header';
      const raw=[...document.querySelectorAll('#user_detail_element')], heads=all(document,header).filter(e=>!e.closest(excluded));
      const outer=heads.filter(e=>!heads.some(other=>other!==e&&other.contains(e)));
      const root=raw.length?raw.length===1&&vis(raw[0])?raw[0]:null:outer.length===1?outer[0]:null;
      const panels=all(document,'[role="dialog"],dialog,.modal-pannel');
      const risk=/验证码|安全验证|操作频繁|操作受限|请先登录|登录后操作|登录失效|黑名单已满|达到上限|访问受限|请求过于频繁/.test(all(document,'[role="alert"],[role="status"],[role="dialog"],dialog,.modal-pannel').map(text).join('\n'));
      const riskPage=all(document,'button,[role="button"]').some(e=>/^(登录|立即登录|请先登录|安全验证)$/.test(text(e))&&!e.closest(excluded));
      const path=e=>{const p=[];for(let n=e;n&&n!==document.documentElement;n=n.parentElement)p.unshift('*:nth-child('+([...n.parentElement.children].indexOf(n)+1)+')');return 'html > '+p.join(' > ');};
      const ctl='button,[role="button"],[role="menuitem"],li';
      const spec=(nodes,scope,label)=>{const unique=[...new Set(nodes)];if(unique.length!==1)return null;const e=unique[0];if(e.disabled||e.getAttribute('aria-disabled')==='true')return null;const b=e.getBoundingClientRect(),x=Math.floor((Math.max(0,b.left)+Math.min(innerWidth,b.right))/2),y=Math.floor((Math.max(0,b.top)+Math.min(innerHeight,b.bottom))/2),hit=document.elementFromPoint(x,y),css=path(e);return hit&&e.contains(hit)&&document.querySelectorAll(css).length===1?{css,scope:path(scope),label,x,y}:null;};
      const exact=(scope,label)=>all(scope,ctl).filter(e=>text(e)===label&&!e.closest(excluded));
      const dot=e=>{const c=[...e.querySelectorAll('svg circle')];if(c.length!==3)return false;const d=c.map(x=>({x:Number(x.getAttribute('cx')),y:Number(x.getAttribute('cy')),r:Number(x.getAttribute('r'))}));if(d.some(x=>!Number.isFinite(x.x+x.y+x.r)||x.r<=0)||Math.max(...d.map(x=>x.r))>1.3*Math.min(...d.map(x=>x.r)))return false;const align=(a,b)=>{const v=d.slice().sort((x,y)=>x[a]-y[a]);const g=[v[1][a]-v[0][a],v[2][a]-v[1][a]],r=Math.max(...d.map(x=>x.r));return Math.max(...v.map(x=>x[b]))-Math.min(...v.map(x=>x[b]))<r&&Math.min(...g)>2*r&&Math.max(...g)<1.4*Math.min(...g);};return align('x','y')||align('y','x');};
      let more=null,block=null,confirm=null,blocked=false,identity=[];
      if(root){
        identity=all(root,'a[data-e2e="user-profile-link"][href],a[data-e2e="profile-self-link"][href]').map(e=>e.href);
        // Do not interpret a nickname, biography or arbitrary user text as success.
        const status=all(document,'[data-e2e="user-block-status"],[data-e2e="block-status"],[role="status"],[role="alert"]').filter(e=>!e.closest(excluded)&&!e.closest('[role="dialog"],dialog,.modal-pannel')&&(root.contains(e)||e.matches('[data-e2e="user-block-status"],[data-e2e="block-status"]')));
        blocked=status.some(e=>/^你已经拉黑对方[，,]\s*无法查看其作品[！!。]?$/.test(text(e)));
        const buttons=all(root,ctl).filter(e=>!e.closest(excluded)&&!e.closest('[role="dialog"],dialog,.modal-pannel'));
        let m=buttons.filter(e=>/^(更多|更多操作|更多设置|…|⋯|\.\.\.)$/.test(text(e))||/^(更多|更多操作|更多设置)$/.test(e.getAttribute('aria-label')||e.getAttribute('title')||'')||e.matches('[data-e2e="user-more"],[data-e2e="profile-more"],[data-e2e="user-more-button"],[data-e2e="user-action-more"]'));
        if(!m.length)m=buttons.filter(e=>{
          if(dot(e))return true;
          // Profile UI variant observed in the authorized web client: a compact
          // unlabeled horizontal-ellipsis SVG, not three separate SVG circles.
          if(!e.matches('button.VDBpHQxP')||text(e)||e.getAttribute('aria-label'))return false;
          const icons=[...e.querySelectorAll('svg')].filter(s=>vis(s));
          return icons.length===1&&icons[0].getAttribute('viewBox')?.trim().split(/[ ,]+/).join(' ')==='0 0 12 4'&&icons[0].querySelectorAll('path').length===1;
        });
        more=spec(m,root,'更多');
        const menus=all(document,'[role="menu"],.semi-dropdown-menu').filter(e=>!e.closest(excluded)&&!e.closest('[role="dialog"],dialog,.modal-pannel'));
        const options=[...new Set([...exact(root,'拉黑'),...menus.flatMap(e=>exact(e,'拉黑'))])];
        block=spec(options,options[0]?.closest('[role="menu"],.semi-dropdown-menu')||root,'拉黑');
        if(panels.length===1&&/拉黑后[，,]/.test(text(panels[0]))&&exact(panels[0],'取消').length===1)confirm=spec(exact(panels[0],'确认拉黑'),panels[0],'确认拉黑');
      }
      return {href:location.href,root:!!root,identity,risk:risk||riskPage,panels:panels.length,more,block,confirm,blocked};
    });
    if(!s||s.href!==url)throw Error('profile_url_mismatch');
    if(s.risk)throw Error('platform_or_login_guard');
    if(!s.root||!Array.isArray(s.identity)||s.identity.some(x=>x!==url))throw Error('profile_identity_unconfirmed');
    return s;
  }
  const wait=()=>new Promise(resolve=>setTimeout(resolve,250));
  async function until(url,stage){for(let i=0;i<16;i++){const s=await read(url);if(stage==='positive'){if(s.panels>1||s.panels===1&&!s.confirm)throw Error('confirmation_mismatch');if(s.panels===0&&s.blocked)return s;}else if(stage==='confirm'){if(s.panels>1||s.panels===1&&!s.confirm)throw Error('confirmation_mismatch');if(s.confirm)return s;}else{if(s.panels)throw Error('unexpected_panel');if(s.blocked||s[stage])return s;}await wait();}throw Error(stage==='positive'?'positive_readback_missing':stage==='confirm'?'confirmation_missing':stage+'_unconfirmed');}
  async function click(url,key,s){const fresh=await read(url);if((key==='confirm'?fresh.panels!==1:fresh.panels!==0)||fresh.blocked||!fresh[key]||JSON.stringify(fresh[key])!==JSON.stringify(s[key]))throw Error('control_changed_before_'+key);await tab.playwright.locator(fresh[key].css).click();}
  return {read,until,click};
}

const unseeExactProfile = /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/;
const unseeExactRunID = /^[A-Za-z0-9_-]{1,80}$/;

async function unseeAssertManagedIntent(tabs, intent) {
  if (!intent || !unseeExactRunID.test(intent.runId ?? '') ||
      !unseeExactProfile.test(intent.profile ?? '') ||
      !unseeExactProfile.test(intent.author ?? '') ||
      !unseeExactProfile.test(intent.viewerProfile ?? '') ||
      intent.profile === intent.author || intent.profile === intent.viewerProfile ||
      !intent.viewerHandle || !tabs?.profileTab || tabs.profileTab === tabs.viewerTab ||
      tabs.profileTab === tabs.workTab) throw Error('unsafe_single_account_intent');
  await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,intent);
  if (await tabs.profileTab.url() !== intent.profile) throw Error('profile_url_mismatch');
}

async function unseeConfirmSourceRow(workTab,intent) {
  if (!intent.row || intent.row.sender !== intent.profile || intent.row.ambiguous !== false ||
      typeof intent.row.text !== 'string' || !intent.row.text.trim()) throw Error('missing_attested_comment');
  const valid=await workTab.playwright.evaluate(({profile,author,text}) => {
    const visible=e=>!!e&&e.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"]');
    const item='[data-e2e="comment-item"],.comment-item';
    const heads='[data-e2e="note-author"],[data-e2e="video-author"],[data-e2e="note-author-name"],[data-e2e="video-author-name"],[data-e2e="user-info"]';
    const authorLinks=new Set([...document.querySelectorAll(heads)].filter(e=>visible(e)&&!e.closest(item)).flatMap(e=>[e.closest('a[href]'),...e.querySelectorAll('a[href]')]).filter(e=>visible(e)&&e.pathname?.startsWith('/user/')).map(e=>e.origin+e.pathname));
    if (authorLinks.size!==1 || !authorLinks.has(author)) return false;
    const matches=[...document.querySelectorAll(item)].filter(row=>{
      const own=query=>[...row.querySelectorAll(query)].filter(e=>e.closest(item)===row&&visible(e));
      const body=own('.FduGc_lz,[data-e2e="comment-content"],[data-e2e="comment-text"]');
      const compact=s=>s.replace(/\s+/gu,' ').trim();
      const links=new Set(own('a[href]').filter(a=>a.pathname.startsWith('/user/')&&!body.some(e=>e.contains(a))).map(a=>a.origin+a.pathname));
      return links.size===1 && links.has(profile) && body.length===1 && compact(body[0].innerText||'')===compact(text);
    });
    return matches.length===1;
  },{profile:intent.profile,author:intent.author,text:intent.row.text});
  if (!valid) throw Error('source_comment_or_author_changed');
}

/* Called after the trusted scan and durable host freeze have selected one
 * verified row for this exact post. This phase must not click Confirm. */
async function unseeOpenBlockDialog(tabs, intent) {
  await unseeAssertManagedIntent(tabs,intent);
  await unseeConfirmSourceRow(tabs.workTab,intent);
  const {until,click}=unseeAgentProfileUI(tabs.profileTab);
  const start=await until(intent.profile,'more');
  if (start.blocked) return {status:'already',writes:0};
  await click(intent.profile,'more',start);
  const menu=await until(intent.profile,'block');
  if (menu.blocked) throw Error('control_changed_before_block');
  await click(intent.profile,'block',menu);
  const dialog=await until(intent.profile,'confirm');
  return {status:'confirm_ready',runId:intent.runId,profile:intent.profile,tabId:tabs.profileTab.id,confirm:dialog.confirm,writes:0};
}

/* Call exactly once after the host has consumed this run's send permit in
 * its durable journal. After interruption call unseeRecoverBlock, never this.
 * The receipt comes from the trusted agent orchestration, not the webpage. */
async function unseeCommitBlock(tabs,intent,receipt) {
  await unseeAssertManagedIntent(tabs,intent);
  if (!receipt || receipt.runId!==intent.runId || receipt.profile!==intent.profile ||
      receipt.tabId!==tabs.profileTab.id || receipt.status!=='confirm_intent_recorded' ||
      !receipt.confirm) throw Error('durable_host_intent_required');
  const {until,click}=unseeAgentProfileUI(tabs.profileTab);
  const dialog=await until(intent.profile,'confirm');
  if (JSON.stringify(dialog.confirm)!==JSON.stringify(receipt.confirm)) throw Error('dialog_changed_before_confirm');
  await click(intent.profile,'confirm',dialog);
  return unseeRecoverBlock(tabs,intent);
}

async function unseeRecoverBlock(tabs,intent) {
  await unseeAssertManagedIntent(tabs,intent);
  const {until}=unseeAgentProfileUI(tabs.profileTab);
  await until(intent.profile,'positive');
  return {status:'blocked_verified',runId:intent.runId,profile:intent.profile};
}
