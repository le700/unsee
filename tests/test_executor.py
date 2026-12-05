"""Synthetic offline browser only. Never navigates to a real Douyin account."""
import json, sys, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
SOURCE='\n'.join((ROOT/f'cloud_native_{name}.js').read_text() for name in ('preview','scan','execute'))
HARNESS=r'''async ({source,scenario})=>{
 const O='https://www.douyin.com',target=O+'/note/456',author=O+'/user/fixture-author',a=O+'/user/fixture-a',b=O+'/user/fixture-b',c=O+'/user/fixture-c';
 const actions=[],writes=[],journalRecords=[];let saved=null,current=target,blocked=new Set([b]),phase=scenario,failSave=false;
 const profileHtml=()=>`<main id="user_detail_element"><div data-e2e="user-header"><a data-e2e="user-profile-link" href="${current}">Fixture</a></div>${blocked.has(current)?'<p data-e2e="user-block-status">你已经拉黑对方，无法查看其作品</p>':'<button id="more">更多</button><div id="menu" role="menu" hidden><button id="block">拉黑</button></div>'}</main>`;
 const postHtml=`<main><div data-e2e="user-info"><a href="${author}">Author</a></div><div data-e2e="comment-list"><div data-e2e="comment-item" data-comment-id="1"><a href="${a}">A</a><button id="reply">展开1条回复</button><div class="replyContainer" id="branch"></div></div><div data-e2e="comment-item" data-comment-id="2"><a href="${b}">B</a></div><div data-e2e="comment-item" data-comment-id="4"><a href="${author}">Author</a></div><p>暂时没有更多评论</p></div></main>`;
 document.body.innerHTML=postHtml;
 if(scenario==='unresolved_scan')document.querySelector('[data-comment-id="2"]').innerHTML='<span>未识别</span>';
 const tab={playwright:{evaluate:async fn=>fn(),locator:css=>({click:async()=>{
   const nodes=document.querySelectorAll(css),e=nodes[0];if(nodes.length!==1||!e)throw Error('fixture selector');actions.push({url:current,control:e.id});
   if(e.id==='reply'){document.querySelector('#branch').innerHTML=`<div data-e2e="comment-item" data-comment-id="3"><a href="${c}">C</a></div>`;e.remove();}
   else if(e.id==='more')document.querySelector('#menu').hidden=false;
   else if(e.id==='block'){document.querySelector('#menu').hidden=true;if(phase==='wrong_confirm'&&current===a)document.body.insertAdjacentHTML('beforeend','<div role="dialog">删除后无法恢复<button id="confirm">确认删除</button><button>取消</button></div>');else if(phase!=='missing_confirm'||current!==a)document.body.insertAdjacentHTML('beforeend','<div class="modal-pannel" role="dialog">拉黑后，你将无法查看对方作品<button id="confirm">确认拉黑</button><button id="cancel">取消</button></div>');}
   else if(e.id==='confirm'){if(saved.entries.find(x=>x.url===current)?.status!=='intent')throw Error('no durable intent');writes.push(current);blocked.add(current);document.body.innerHTML=profileHtml();if(phase==='uncertain'&&current===a){document.querySelector('[data-e2e="user-block-status"]').textContent='处理中';throw Error('synthetic transport loss');}if(phase==='checkpoint_loss'&&current===a)failSave=true;}
   else throw Error('unexpected fixture control');
 }})}};
 const host={navigateProfile:async url=>{current=phase==='wrong_profile'&&url===a?c:url;actions.push({navigate:current});document.body.innerHTML=profileHtml();if(phase==='spoof'&&url===a)document.querySelector('[data-e2e="user-header"]').insertAdjacentHTML('beforeend','<span>你已经拉黑对方，无法查看其作品</span>');if(phase==='risk'&&url===a)document.body.insertAdjacentHTML('beforeend','<div role="alert">操作频繁</div>');},journal:{load:async()=>saved?JSON.parse(JSON.stringify(saved)):null,create:async r=>{if(saved)return false;saved=r;journalRecords.push(JSON.parse(JSON.stringify(r)));return true;},save:async r=>{if(failSave){failSave=false;return false;}saved=r;journalRecords.push(JSON.parse(JSON.stringify(r)));return true;}}};
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const run=await new AsyncFunction('tab','location','host','source',source+'\nreturn unseeRun;')(tab,{get href(){return current;}},host,source);
 const req={mode:'execute',target,runId:'fixture-'+scenario,includeAuthor:scenario!=='default'};
 if(scenario==='no_explicit')delete req.mode;if(scenario==='no_journal')delete host.journal;if(scenario==='protected')req.protectProfiles=[author,b];
 const first=await run(tab,req,host);let resumed=null,duplicate=null;
 if(['uncertain','checkpoint_loss','missing_confirm'].includes(scenario)){duplicate=await run(tab,req,host);phase='resume';resumed=await run(tab,{...req,mode:'resume'},host);}
 return {scenario,first,resumed,duplicate,actions,writes,journalRecords,finalJournal:saved};
}'''
def main():
    reports=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,executable_path=shutil.which('chromium'))
        try:
            ctx=browser.new_context(offline=True)
            ctx.route('**/*',lambda route:route.abort())
            page=ctx.new_page()
            for scenario in ('success','default','missing_confirm','uncertain','checkpoint_loss','wrong_profile','risk','wrong_confirm','spoof','unresolved_scan','no_explicit','no_journal','protected'):
                page.set_content('<base href="https://www.douyin.com/note/456"><style>body{font:16px sans-serif}button{margin:4px;padding:4px}.modal-pannel{position:fixed;top:200px;left:20px;background:white;border:1px solid black;padding:10px}</style>')
                result=page.evaluate(HARNESS,dict(source=SOURCE,scenario=scenario));r=result['first'];writes=result['writes'];suffix=lambda url:url.rsplit('/',1)[1];w=[suffix(x) for x in writes]
                if scenario=='success':assert r['counts']==dict(blocked=3,already=1,unknown=0,unprocessed=0) and w==['fixture-a','fixture-c','fixture-author'],result
                elif scenario=='default':assert r['counts']==dict(blocked=2,already=1,unknown=0,unprocessed=0) and w==['fixture-a','fixture-c'],result
                elif scenario=='missing_confirm':assert r['stopReason']=='confirmation_missing' and r['counts']['unknown']==1 and result['resumed']['counts']['unknown']==1 and not w,result
                elif scenario in ('uncertain','checkpoint_loss'):assert r['counts']['unknown']==1 and r['counts']['unprocessed']==3 and result['resumed']['counts']==dict(blocked=3,already=1,unknown=0,unprocessed=0) and w==['fixture-a','fixture-c','fixture-author'],result
                elif scenario=='wrong_profile':assert r['stopReason']=='profile_url_mismatch' and not w,result
                elif scenario=='risk':assert r['stopReason']=='platform_or_login_guard' and not w,result
                elif scenario=='wrong_confirm':assert r['stopReason']=='confirmation_mismatch' and r['counts']['unknown']==1 and not w,result
                elif scenario=='spoof':assert r['counts']==dict(blocked=3,already=1,unknown=0,unprocessed=0) and w==['fixture-a','fixture-c','fixture-author'],result
                elif scenario=='unresolved_scan':assert r['stopReason']=='scan_not_safely_settled' and not w and not result['journalRecords'],result
                elif scenario=='no_explicit':assert r['stopReason']=='explicit_valid_request_required' and not result['actions'],result
                elif scenario=='no_journal':assert r['stopReason']=='host_navigation_or_durable_journal_unavailable' and not result['actions'],result
                elif scenario=='protected':assert r['counts']==dict(blocked=2,already=0,unknown=0,unprocessed=0) and w==['fixture-a','fixture-c'],result
                if result['duplicate']:assert result['duplicate']['stopReason']=='run_id_exists_use_resume',result
                print('PASS',scenario,r['stopReason'],r['counts'],flush=True);reports.append(result)
            ctx.close()
        finally:browser.close()
    if len(sys.argv)>1:Path(sys.argv[1]).write_text(json.dumps({'environment':'offline synthetic Chromium, no real accounts','cases':reports},ensure_ascii=False,indent=2))
if __name__=='__main__':main()
