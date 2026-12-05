"""Offline DOM regressions of the real preview and bounded-scan identity readers."""
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = (ROOT / 'cloud_native_preview.js').read_text(encoding='utf-8')
SCAN = (ROOT / 'cloud_native_scan.js').read_text(encoding='utf-8')
POST = 'https://www.douyin.com/note/456'
ORIGIN = 'https://www.douyin.com'
HEADER = '<div data-e2e="user-info"><a href="/user/author">Author</a></div>'
HARNESS = r'''async ({preview,scan,target}) => {
  const location={href:target}, tick=fn=>fn();
  const previewFn=new Function('location','setTimeout',preview+'\nreturn unseePreview;')(location,tick);
  // Independent initial report so the bounded reader is tested even when the
  // actual preview correctly stops on the same negative fixture.
  const initial=async()=>({target,scanStatus:'observed_loaded',author:'https://www.douyin.com/user/author',authorStatus:'excluded',commentCandidates:[],observedUnique:0,uiClicks:0,unresolvedRowsMax:0});
  const scanFn=new Function('location','setTimeout','unseePreview',scan+'\nreturn unseeCuaScan;')(location,tick,initial);
  const tab={playwright:{evaluate:async fn=>fn(),locator:()=>{throw Error('unexpected UI action');}}};
  const request={target,includeAuthor:false};
  return {preview:await previewFn(tab,request),scan:await scanFn(tab,request)};
}'''

def link(user, text='Name', attrs='', origin=''):
    return f'<a href="{origin}/user/{user}" {attrs}>{text}</a>'

def avatar(user):
    return '<div class="comment-item-avatar">'+link(user,'<img width="16" height="16" alt="">')+'</div>'

def row(html):
    return '<div data-e2e="comment-item">'+html+'</div>'

def main():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=shutil.which('chromium'))
        try:
            ctx=browser.new_context(offline=True)
            ctx.route('**/*',lambda route:route.abort())
            page=ctx.new_page()
            def check(name, html, expected, incomplete=False):
                page.set_content('<base href="'+POST+'">'+HEADER+'<div data-e2e="comment-list">'+html+'<p>暂时没有更多评论</p></div>')
                out=page.evaluate(HARNESS,{'preview':PREVIEW,'scan':SCAN,'target':POST})
                for mode,r in out.items():
                    assert r['commentCandidates']==[ORIGIN+'/user/'+u for u in expected], (name,mode,r)
                    assert r['stopReason']==('unresolved_comment_rows' if incomplete else ('loaded_sample_only' if mode=='preview' else 'observed_end_marker')), (name,mode,r)
                    assert r['accountWrites']==0 and r['uiClicks']==0 and not r['complete'] and not r['executionAvailable'],(name,mode,r)
                print('PASS',name,flush=True)
            check('avatar and text corroborate, mentioned account first',row(link('mentioned')+avatar('actual')+link('actual?source=reply')),['actual'])
            check('no avatar and two users is unresolved',row(link('actual')+link('mentioned')),[],True)
            check('two distinct avatars fail closed',row(avatar('actual')+avatar('mentioned')+link('actual')+link('mentioned')),[],True)
            check('two avatar anchors for same account fail closed',row(avatar('actual')+avatar('actual')+link('actual')+link('mentioned')),[],True)
            check('known username disagrees with corroborated avatar',row(avatar('actual')+link('actual')+link('mentioned',attrs='class="comment-username"')),[],True)
            check('two known username aliases conflict despite avatar evidence',row(avatar('actual')+link('actual',attrs='class="comment-username"')+link('mentioned',attrs='data-e2e="comment-user-name"')),[],True)
            check('avatar without same-account text is unresolved',row(avatar('actual')+link('mentioned')),[],True)
            check('external origin, recommendation and outside-row mentions excluded',row(avatar('actual')+link('actual')+link('other',origin='https://example.invalid')+'<div data-e2e="recommend-list">'+avatar('recommend')+link('recommend')+'</div>')+link('outside'),['actual'])
            check('nested reply cannot borrow parent avatar or vice versa',row(avatar('parent')+link('parent')+'<div class="replyContainer">'+row(avatar('child')+link('child')+link('parent'))+'</div>'),['parent','child'])
            check('unowned nested avatar cannot resolve ambiguous parent',row(link('parent')+link('other')+'<div class="replyContainer">'+row(avatar('parent')+link('parent'))+'</div>'),['parent'],True)
            check('known username without avatar retains existing behavior',row(link('actual',attrs='data-e2e="comment-username"')+link('mentioned')),['actual'])
            check('single account without avatar retains existing behavior',row(link('actual')),['actual'])
            ctx.close()
        finally:
            browser.close()

if __name__=='__main__':
    main()
