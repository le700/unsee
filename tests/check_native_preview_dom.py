"""Optional local synthetic DOM check; never connects to a real hosted session."""
import json
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

SOURCE = (Path(__file__).resolve().parents[1] / 'cloud_native_preview.js').read_text(encoding='utf-8')
POST = 'https://www.douyin.com/note/456'
ORIGIN = 'https://www.douyin.com'

# The fixture harness emulates the hosted JS calls. Only the harness clicks
# synthetic elements; the production source uses the host locator exclusively.
HARNESS = '''async ({source,target,includeAuthor}) => {
 const preview = new Function('location', source + '\\nreturn unseePreview;')({href: target});
 const calls = [];
 const tab = {playwright: {
   evaluate: async fn => {calls.push('read'); return fn();},
   locator: selector => ({click: async () => {
     if(selector !== '[data-e2e="feed-comment-icon"]:visible') throw Error('unexpected locator');
     const nodes = [...document.querySelectorAll('[data-e2e="feed-comment-icon"]')].filter(e => e.getClientRects().length);
     if(nodes.length !== 1) throw Error('ambiguous fixture locator');
     calls.push('open'); nodes[0].click();
   }})
 }};
 const result = await preview(tab, {target,includeAuthor});
 return {result,calls,unexpected:window.unexpected||0};
}'''

HEADER = '<div data-e2e="user-info"><a href="/user/fixture-author">Author</a></div>'
ITEM = '<div data-e2e="comment-item"><a data-e2e="comment-username" href="/user/fixture-a">A</a><a href="/user/mention">@mention</a></div>'
AUTHOR = '<div data-e2e="comment-item"><a href="/user/fixture-author">Author</a></div>'
NESTED = '<div data-e2e="comment-item"><a href="/user/fixture-b">B</a></div>'

def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=shutil.which('chromium'))
        try:
            ctx = browser.new_context(offline=True)
            ctx.route('**/*', lambda route: route.abort())
            page = ctx.new_page()
            def check(html, include=False):
                page.set_content('<base href="'+POST+'">'+html)
                return page.evaluate(HARNESS, {'source':SOURCE,'target':POST,'includeAuthor':include})
            html = HEADER + '''<button data-e2e="feed-comment-icon" onclick="document.getElementById('list').hidden=false;setTimeout(()=>{document.getElementById('late').hidden=false},150)">评论</button>
            <div data-e2e="comment-list" id="list" hidden><div class="comment-mainContent">''' + ITEM + AUTHOR + '<div id="late" hidden>'+NESTED+'</div>' + '''<div data-e2e="comment-item" hidden><a href="/user/hidden">Hidden</a></div>
            <div data-e2e="recommend-list"><div data-e2e="comment-item"><a href="/user/recommend">Recommended</a></div></div>
            <div data-e2e="comment-item"><a href="/user/fixture-a?duplicate=1">A again</a><div class="replyContainer"><button onclick="window.unexpected=1">展开更多</button><button onclick="window.unexpected=1">收起</button></div></div>
            <p>暂时没有更多评论</p></div></div>'''
            out = check(html, True); r = out['result']
            assert r['commentCandidates'] == [ORIGIN+'/user/fixture-a', ORIGIN+'/user/fixture-b'], out
            assert r['authorCandidate'] == ORIGIN+'/user/fixture-author' and r['authorStatus']=='deferred_coverage_unknown', out
            assert r['scanStatus']=='observed_loaded' and r['pendingReplyControls']==1 and r['endMarkerObserved'] and not r['complete'], out
            assert out['calls'].count('open')==1 and out['unexpected']==0 and r['accountWrites']==0, out
            print('PASS hidden list, delayed nested rows, author, mentions, duplicates, recommendations and untouched reply controls')
            out=check(HEADER+'<div data-e2e="comment-list">'+ITEM+'</div><div data-e2e="comment-list">'+NESTED+'</div>')
            assert out['result']['stopReason']=='ambiguous_comment_list' and 'open' not in out['calls'], out
            print('PASS disjoint comment lists stop')
            out=check(HEADER+'<div data-e2e="comment-list">'+ITEM+'<div data-e2e="comment-item"><a href="/user/fixture-b">B</a><a href="/user/mention">mention</a></div></div>')
            assert out['result']['stopReason']=='unresolved_comment_rows' and out['result']['unresolvedRowsMax']==1, out
            print('PASS ambiguous commenter row marks incomplete')
            out=check(HEADER+'<div data-e2e="user-info"><a href="/user/another-author">Another</a></div><div data-e2e="comment-list">'+ITEM+'</div>')
            assert out['result']['stopReason']=='author_ambiguous_or_changed' and not out['result']['commentCandidates'], out
            print('PASS ambiguous author fails closed')
            ctx.close()
        finally:
            browser.close()

if __name__ == '__main__':
    main()
