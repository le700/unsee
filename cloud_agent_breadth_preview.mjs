// Read-only alternative traversal. Staged records are deliberately not an execution scan.
export async function unseeBreadthPreview({
  tab, target, preflight, save, resume=null, topLimit=1000, replyActions=80,
  budgetMs=120000, topBudgetMs=Math.floor(budgetMs*0.65), now=()=>Date.now(),
  read, activate, scroll, waitForPage,
}) {
  const profile=/^https:\/\/www\.douyin\.com\/user\/(?!self$)[\w-]+$/;
  const idOK=x=>typeof x==='string'&&x.length>0&&x.length<=256;
  const copy=x=>JSON.parse(JSON.stringify(x));
  const format='unsee-breadth-preview-v1';
  if(!/^https:\/\/www\.douyin\.com\/(video|note)\/\d+$/.test(target)||
     typeof preflight!=='function'||typeof save!=='function'||
     !Number.isSafeInteger(topLimit)||topLimit<1||topLimit>1000||
     !Number.isSafeInteger(replyActions)||replyActions<1||replyActions>160||
     !Number.isSafeInteger(budgetMs)||budgetMs<1000||budgetMs>240000||
     !Number.isSafeInteger(topBudgetMs)||topBudgetMs<1||topBudgetMs>budgetMs||
     await tab?.url()!==target||await preflight()!==true)throw Error('breadth_preflight_failed');
  const begin=now(), deadline=begin+budgetMs;
  let author=resume?.author??null, lastSave=begin, lastSavedTop=0, lastSavedReplies=0,
    mainStop='time', replyStop='time', unresolved=0, scrolls=0, opens=0;
  const top=new Map(),replies=new Map(),lanes=new Map(),queue=[];
  if(resume&&(resume.target!==target||resume.format!==format||resume.readyForExecution!==false||
     resume.accountWrites!==0||!profile.test(author)||resume.topLimit!==topLimit||
     !Array.isArray(resume.top)||!Array.isArray(resume.replies)||!Array.isArray(resume.lanes)||
     !Array.isArray(resume.queue)||resume.top.length>topLimit||resume.replies.length>10000||
     resume.lanes.length>topLimit||resume.queue.length>topLimit))throw Error('invalid_breadth_resume');
  function put(map,row,rootId=null){
    if(!row||!idOK(row.id)||!profile.test(row.sender)||typeof row.body!=='string'||!row.body.trim()||
       row.body.length>5000||row.truncated===true)return false;
    const v={id:row.id,sender:row.sender,body:row.body,...(rootId?{rootId}:{})},old=map.get(v.id);
    if(old&&(old.sender!==v.sender||old.body!==v.body||old.rootId!==v.rootId))throw Error('breadth_row_identity_changed');
    map.set(v.id,v);return !old;
  }
  if(resume){
    for(const r of resume.top)if(!put(top,r))throw Error('invalid_breadth_resume');
    for(const r of resume.replies)if(!top.has(r.rootId)||top.has(r.id)||!put(replies,r,r.rootId))throw Error('invalid_breadth_resume');
    for(const x of resume.lanes){
      if(!idOK(x?.id)||!top.has(x.id)||lanes.has(x.id)||!['queued','retry','no_visible_expander'].includes(x.state)||
        !Number.isSafeInteger(x.misses)||x.misses<0||x.misses>3)throw Error('invalid_breadth_resume');
      lanes.set(x.id,{id:x.id,state:x.state,misses:x.misses});
    }
    for(const key of resume.queue){
      if(lanes.get(key)?.state!=='queued'||queue.includes(key))throw Error('invalid_breadth_resume');
      queue.push(key);
    }
    if([...lanes.values()].filter(x=>x.state==='queued').length!==queue.length)throw Error('invalid_breadth_resume');
    for(const lane of lanes.values()){
      if(lane.state==='retry'&&lane.misses<3){lane.state='queued';queue.push(lane.id);}
    }
    lastSavedTop=top.size;lastSavedReplies=replies.size;
  }
  const snapshot=()=>({format,target,author,topLimit,coverage:'partial_preview',
    readyForExecution:false,accountWrites:0,top:[...top.values()],replies:[...replies.values()],
    lanes:[...lanes.values()],queue:[...queue]});
  async function checkpoint(force=false){
    if(!author||(!force&&top.size-lastSavedTop+replies.size-lastSavedReplies<120&&now()-lastSave<12000))return;
    let ack;
    try{ack=await save(copy(snapshot()));}
    catch(error){throw Error('breadth_checkpoint_not_acknowledged',{cause:error});}
    if(ack!==true&&ack?.saved!==true)throw Error('breadth_checkpoint_not_acknowledged');
    lastSavedTop=top.size;lastSavedReplies=replies.size;lastSave=now();
  }
  async function readChecked(thread=null){
    const s=await (read??sample)(thread);
    if(s?.gate)throw Error('site_restriction_visible');
    if(s?.target!==target||!profile.test(s.author)||author&&author!==s.author)throw Error('breadth_source_changed');
    author=s.author;
    if(!Array.isArray(s.rows)||s.rows.length>1200)throw Error('invalid_breadth_window');
    return s;
  }
  let error=null;
  try{
    let idle=0, prev='';
    while(top.size<topLimit&&now()-begin<topBudgetMs&&scrolls<240){
      const u=await readChecked();
      unresolved=u.unresolved??0;
      for(const r of u.rows){
        if(top.size>=topLimit)break;
        const inserted=put(top,r);
        if(r?.pending===true&&(inserted||top.has(r.id))&&!lanes.has(r.id)){
          lanes.set(r.id,{id:r.id,state:'queued',misses:0});
          queue.push(r.id);
        }
      }
      await checkpoint();
      if(top.size===topLimit){mainStop='limit';break;}
      if(u.rendered>1200){mainStop='window_limit';break;}
      if(u.end){mainStop='visible_main_end';break;}
      if(!u.point){mainStop='scroll_target_unverified';break;}
      const signature=JSON.stringify([top.size,u.position,u.rendered]);
      idle=signature===prev?idle+1:0;prev=signature;
      if(idle>=2){
        if(!u.loading||!await (waitForPage??wait)(u.rendered)){mainStop='no_main_page_progress';break;}
        idle=0;
      }
      await (scroll??(point=>tab.scroll(point,'down',2.8)))(u.point);scrolls++;
    }
    if(top.size===topLimit)mainStop='limit';
    // Preserve the full independent top-level ledger before touching reply controls.
    await checkpoint(true);
    if(now()<deadline-8000&&(await tab.url()!==target||await preflight()!==true))throw Error('breadth_preflight_failed');
    const tried=new Set();
    while(queue.length&&opens<replyActions&&now()<deadline-8000&&replies.size<10000){
      const key=queue[0];
      if(tried.has(key)){if(opens===0)break;tried.clear();}
      tried.add(key);
      const lane=lanes.get(key);
      const a=await readChecked(key);
      const parent=top.get(key);
      if(a.owner?.id!==key||a.owner.sender!==parent.sender||a.owner.body!==parent.body||a.ambiguous){
        queue.shift();lane.state='retry';lane.misses=Math.min(3,lane.misses+1);continue;
      }
      for(const r of a.rows){if(replies.size>=10000)break;if(!top.has(r.id))put(replies,r,key);}
      if(!a.control){
        queue.shift();lane.state=a.unresolved>0?'retry':'no_visible_expander';
        if(lane.state==='retry')lane.misses=Math.min(3,lane.misses+1);
        continue;
      }
      // A control is used at most once per visit; after one page the lane goes to the tail.
      await (activate??openReply)(a);opens++;
      const b=await readChecked(key);
      if(b.owner?.id!==key||b.owner.sender!==parent.sender||b.owner.body!==parent.body)throw Error('reply_owner_changed');
      let gained=0;
      for(const r of b.rows){if(replies.size>=10000)break;if(!top.has(r.id)&&put(replies,r,key))gained++;}
      queue.shift();
      const visibleProgress=b.rendered>a.rendered||gained>0;
      lane.misses=visibleProgress?0:Math.min(3,lane.misses+1);
      if(!b.control){lane.state=b.unresolved>0?'retry':'no_visible_expander';
        if(lane.state==='retry'&&visibleProgress)lane.misses=1;}
      else if(!visibleProgress||b.ambiguous)lane.state='retry';
      else queue.push(key);
      await checkpoint();
    }
    replyStop=!queue.length?'queue_drained_visible_only':opens>=replyActions?'page_budget':'time';
  }catch(e){
    error=String(e?.message??e);
    if(error==='breadth_checkpoint_not_acknowledged')throw e;
  }
  await checkpoint(true);
  return {top:top.size,replies:replies.size,queued:queue.length,
    retry:[...lanes.values()].filter(x=>x.state==='retry').length,unresolved,
    scrolls,opens,elapsedMs:now()-begin,mainStop,replyStop,error,coverage:'partial_preview',
    readyForExecution:false,accountWrites:0};

  async function wait(n){
    try{
      await tab.playwright.locator('[data-e2e="comment-list"],.comment-mainContent').filter({visible:true})
        .locator('[data-e2e="comment-item"],.comment-item').nth(n).waitFor({state:'attached',timeout:4000});
      return true;
    }catch{return false;}
  }
  async function openReply(s){
    const control=tab.playwright.locator(s.control).filter({visible:true,
      hasText:/^\s*(展开\s*\d+\s*条回复|查看更多回复|展开更多回复|展开更多)\s*$/});
    if(await control.count()!==1)throw Error('reply_control_changed');
    await control.click({timeout:6000});
    try{await tab.playwright.locator(s.ownerPath).locator('[data-e2e="comment-item"],.comment-item')
      .nth(s.rendered).waitFor({state:'attached',timeout:3800});}catch{}
  }
  function sample(thread){
    return tab.playwright.evaluate(thread=>{
      const item='[data-e2e="comment-item"],.comment-item',root='[data-e2e="comment-list"],.comment-mainContent';
      const vis=e=>e?.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(e).visibility==='visible';
      const gate=document.title.includes('验证码')||[...document.querySelectorAll('[role="alert"],[role="dialog"],dialog,iframe[title]')]
        .some(e=>vis(e)&&/安全验证|验证码|操作频繁|访问过于频繁|请先登录|访问受限|拒绝访问|请求被拒绝/.test(e.innerText||e.title||''));
      if(gate)return {gate};
      const roots=[...document.querySelectorAll(root)].filter(vis);
      const leaf=roots.filter(a=>!roots.some(b=>a!==b&&a.contains(b)));
      const au=[...new Set([...document.querySelectorAll('[data-e2e*="video-author"],[data-e2e*="note-author"],[data-e2e="video-detail-author"],[data-e2e="video-info-author"],[data-e2e="user-info"],.user-info')]
        .filter(e=>vis(e)&&!e.closest(root)).flatMap(e=>[e.closest('a[href]'),...e.querySelectorAll('a[href]')])
        .filter(e=>vis(e)&&e.pathname.startsWith('/user/')).map(e=>e.origin+e.pathname))];
      if(leaf.length!==1||au.length!==1)return {target:location.href};
      const r=leaf[0],items=[...r.querySelectorAll(item)].filter(e=>vis(e)&&!e.parentElement.closest(item));
      const own=(e,s)=>[...e.querySelectorAll(s)].filter(n=>n.closest(item)===e&&vis(n));
      const id=e=>{
        const keys=own(e,'[id^="tooltip_"]').filter(n=>n.closest('[data-e2e="video-comment-more"]')?.closest(item)===e);
        return e.getAttribute('data-comment-id')||(keys.length===1?keys[0].id:null);
      };
      const controls=e=>own(e,'button,[role="button"],.comment-reply-expand-btn')
        .filter(n=>/^(展开\s*\d+\s*条回复|查看更多回复|展开更多回复|展开更多)$/.test(n.innerText.trim()));
      const record=e=>{
        const content=own(e,'.FduGc_lz,[data-e2e="comment-content"],[data-e2e="comment-text"]')[0];
        const links=own(e,'a[href*="/user/"]').filter(n=>!content?.contains(n));
        const title=links.filter(n=>n.querySelector('[data-click-from="title"]'));
        const avatar=links.filter(n=>n.closest('.comment-item-avatar')&&n.querySelector('img'));
        const url=a=>a.origin+a.pathname, all=[...new Set(links.map(url))];
        const pair=title.filter(e=>e.nextElementSibling?.matches('div.ym1IYI4C')&&title.includes(e.nextElementSibling.nextElementSibling));
        const sender=all.length===1?all[0]:pair.length===1&&(!avatar.length||avatar.length===1&&url(avatar[0])===url(pair[0]))?url(pair[0]):
          avatar.length===1&&title.some(a=>url(a)===url(avatar[0]))?url(avatar[0]):null;
        const t=(content?.innerText??'').trim().replace(/\s*(作者赞过|作者回复过)\s*$/u,'')+
          (content?[...content.querySelectorAll('img')].map(n=>n.getAttribute('alt')||'').join(''):'');
        return {id:id(e),sender,body:t.slice(0,5000),truncated:t.length>5000};
      };
      const path=e=>{
        const p=[];
        for (let n=e;n&&n!==document.documentElement;n=n.parentElement)p.unshift(':nth-child('+([...n.parentElement.children].indexOf(n)+1)+')');
        return 'html > '+p.join(' > ');
      };
      const base={target:location.href,author:au[0]};
      if(thread!==null){
        const p=items.filter(e=>id(e)===thread);
        if(p.length!==1)return {...base,rows:[],ambiguous:p.length>1};
        const owner=p[0],btn=controls(owner), kids=[...owner.querySelectorAll(item)].filter(vis);
        const rows=kids.slice(0,1200).map(record);
        return {...base,owner:record(owner),rows,rendered:kids.length,ownerPath:path(owner),
          control:btn.length===1?path(btn[0]):null,ambiguous:btn.length>1||kids.length>1200,
          unresolved:rows.filter(x=>!x.id||!x.sender||!x.body||x.truncated).length};
      }
      let scroll=r;
      while(scroll&&scroll!==document.body&&!(scroll.scrollHeight>scroll.clientHeight+1&&/auto|scroll/.test(getComputedStyle(scroll).overflowY)))scroll=scroll.parentElement;
      const b=scroll&&scroll!==document.body?scroll.getBoundingClientRect():null;
      const point=b?[Math.floor((Math.max(0,b.left)+Math.min(innerWidth,b.right))/2),Math.floor((Math.max(0,b.top)+Math.min(innerHeight,b.bottom))/2)]:null;
      const rows=items.slice(0,1200).map(e=>({...record(e),pending:controls(e).length>0}));
      const labels=[...r.querySelectorAll('span,div')].filter(e=>!e.children.length&&!e.closest(item)&&vis(e));
      return {...base,rows,rendered:items.length,point:point&&scroll.contains(document.elementFromPoint(...point))?point:null,
        position:scroll?[scroll.scrollTop,scroll.scrollHeight]:null,loading:labels.some(e=>/^\s*(加载中|正在加载)\s*$/.test(e.innerText)),
        end:labels.some(e=>e.innerText.trim()==='暂时没有更多评论'),
        unresolved:rows.filter(x=>!x.id||!x.sender||!x.body||x.truncated).length};
    },thread);
  }
}
