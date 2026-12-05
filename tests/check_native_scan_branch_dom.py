"""Offline Chromium fixture: exercise production branch extraction, not a hosted session."""
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright

SOURCE = (Path(__file__).resolve().parents[1] / 'cloud_native_scan.js').read_text(encoding='utf-8')
POST = 'https://www.douyin.com/note/456'
O = 'https://www.douyin.com'
HARNESS = r'''async ({source,target}) => {
  const author='https://www.douyin.com/user/author';
  const preview=async()=>({target,scanStatus:'observed_loaded',author,authorStatus:'excluded',authorCandidate:null,commentCandidates:['https://www.douyin.com/user/b','https://www.douyin.com/user/c'],observedUnique:3,uiClicks:0,unresolvedRowsMax:0});
  const scan=new Function('location','unseePreview',source+'\nreturn unseeCuaScan;')({href:target},preview);
  let clicks=0;
  const tab={playwright:{evaluate:async fn=>fn(),locator:sel=>({click:async()=>{
    if(sel.includes(':text-is')||sel.includes(':visible'))throw Error('unexpected pseudo selector');
    const nodes=document.querySelectorAll(sel),el=nodes[0];
    if(nodes.length!==1||!el||el.tagName!=='BUTTON'||!el.closest('[data-e2e="comment-list"]'))throw Error('wrong locator');
    clicks++;el.click();
  }})}};
  const result=await scan(tab,{target,includeAuthor:false});
  return {result,clicks};
}'''
HEADER='<div data-e2e="user-info"><a href="/user/author">Author</a></div>'
BASE=HEADER+'''<div data-e2e="comment-list">
<div data-e2e="comment-item"><a href="/user/author">Author</a><button id="expand">展开5条回复</button><div class="replyContainer" id="branch"></div></div>
<div data-e2e="comment-item"><a href="/user/b">B</a></div>
<div data-e2e="comment-item" id="reply"><a href="/user/c">C</a></div>
<p>暂时没有更多评论</p></div>'''


def main():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=shutil.which('chromium'))
        try:
            ctx=browser.new_context(offline=True)
            ctx.route('**/*',lambda route:route.abort())
            page=ctx.new_page()
            def check(action):
                page.set_content('<base href="'+POST+'">'+BASE+'<script>document.getElementById("expand").onclick=function(){'+action+';this.remove()}</script>')
                return page.evaluate(HARNESS,{'source':SOURCE,'target':POST})
            out=check('document.getElementById("branch").append(document.getElementById("reply"))')
            r=out['result']
            assert out['clicks']==1 and r['stopReason']=='observed_end_marker' and r['events'][0]['branchAddedRows']==1 and r['events'][0]['addedRows']==0 and r['events'][0]['newCandidates']==0 and not r['complete'],out
            print('PASS real DOM scoped branch gains a reply with unchanged global rows and accounts')
            out=check('document.getElementById("reply").insertAdjacentHTML("afterend",\'<div data-e2e="comment-item"><a href="/user/d">D</a></div>\')')
            r=out['result']
            assert out['clicks']==1 and r['stopReason']=='reply_no_progress' and r['events'][0]['branchAddedRows']==0 and r['events'][0]['addedRows']==1 and not r['executionAvailable'],out
            print('PASS real DOM unrelated new row does not confirm scoped branch expansion')
            out=check('document.getElementById("branch").innerHTML=\'<div data-e2e="comment-item" aria-busy="true"><span>加载中</span></div>\';setTimeout(()=>{document.getElementById("branch").innerHTML=\'<div data-e2e="comment-item"><a href="/user/d">D</a></div>\'},450)')
            r=out['result']
            assert out['clicks']==1 and r['stopReason']=='observed_end_marker' and r['transientEmptyRowsMax']==1 and r['unresolvedRowsCurrent']==0 and O+'/user/d' in r['commentCandidates'],out
            print('PASS DOM loading placeholder resolves within polling budget')
            out=check('document.getElementById("branch").innerHTML=\'<div data-e2e="comment-item"><span>missing account</span></div>\'')
            r=out['result']
            assert out['clicks']==1 and r['stopReason']=='unresolved_comment_rows' and r['transientEmptyRowsMax']==0 and r['unresolvedRowsCurrent']==1,out
            print('PASS DOM empty row without loading evidence stops')
            ctx.close()
        finally:
            browser.close()

if __name__=='__main__':
    main()
