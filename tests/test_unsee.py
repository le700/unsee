import io, json, os, shutil, tempfile, unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import MagicMock, patch
from playwright.sync_api import sync_playwright
from unsee import *
import unsee

V=ORIGIN+'/video/123'
A=ORIGIN+'/user/alice'; B=ORIGIN+'/user/bob'; C=ORIGIN+'/user/carol'
HTML='''<div data-e2e="comment-list" style="height:180px;overflow:auto">
<div data-e2e="comment-item"><a href="/user/alice" data-e2e="comment-username">Alice</a><a href="/user/other">@other</a><button onclick="this.outerHTML='<div data-e2e=comment-item><a href=/user/bob>Bob</a></div>'">展开 1 条回复</button></div>
<div data-e2e="comment-item"><a href="/user/alice?x=1">Alice</a></div>
<div data-e2e="comment-item"><a href="/user/carol">Carol</a></div>
<div data-e2e="comment-item"><a href="/user/ambiguous">A</a><a href="/user/mention">B</a></div>
<div style="height:400px"></div></div>'''

def profile_html(already=False, risk=False, unknown=False):
    if risk:return '<div role="alert">操作频繁</div>'
    label='解除拉黑' if already else '拉黑'
    return f'''<button aria-label="更多" onclick="document.getElementById('menu').hidden=false">...</button>
    <div id="menu" hidden><button onclick="document.getElementById('menu').hidden=true;document.getElementById('confirm').hidden=false">{label}</button></div>
    <div role="dialog" id="confirm" hidden>是否拉黑？<button onclick="document.getElementById('confirm').hidden=true;{'void(0)' if unknown else "document.getElementById('status').textContent='拉黑成功'"}">确定</button></div><div role="status" id="status"></div>'''

class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start(); cls.browser=cls.pw.chromium.launch(headless=True,executable_path=shutil.which('chromium'))
    @classmethod
    def tearDownClass(cls): cls.browser.close(); cls.pw.stop()
    def setUp(self):
        self.ctx=self.browser.new_context(); inner=self.ctx.new_page()
        self.pages={V:HTML,A:profile_html(),B:profile_html(already=True),C:profile_html(risk=True)}
        parent=self
        class FixturePage:
            url='about:blank'
            def goto(self,url,**kwargs):
                self.url=url
                # No navigation or network access: synthetic HTML and a fixture URL.
                inner.set_content('<base href="'+url+'">'+parent.pages.get(url,'<h1>Unknown</h1>'))
            def reload(self,**kwargs): self.goto(self.url)
            def __getattr__(self,name): return getattr(inner,name)
        self.page=FixturePage()
    def tearDown(self):self.ctx.close()
    def test_scan_nested_dedupe_and_mentions(self):
        self.page.goto(V)
        with redirect_stdout(io.StringIO()): urls,meta=scan(self.page,V,20,10)
        self.assertEqual(set(urls),{A,B,C});self.assertEqual(meta['max_visible_unresolved_rows'],1)
    def test_real_shape_roleless_confirmation(self):
        self.pages[A] = (profile_html()
            .replace('role="dialog" id="confirm"', 'class="modal-pannel" id="confirm"')
            .replace('是否拉黑？', '<div>拉黑后，对方将无法搜索到你，也不能给你发私信</div><button>取消</button>')
            .replace('>确定</button>', '>确认拉黑</button>'))
        self.assertEqual(block_one(self.page, A, 50)['status'], 'blocked')

    def test_roleless_confirmation_missing_cancel_stops(self):
        self.pages[A] = (profile_html()
            .replace('role="dialog" id="confirm"', 'class="modal-pannel" id="confirm"')
            .replace('是否拉黑？', '拉黑后，对方将无法搜索到你')
            .replace('>确定</button>', '>确认拉黑</button>'))
        self.assertEqual(block_one(self.page, A, 50)['status'], 'halt')
        self.assertFalse(blocked_state(self.page))

    def test_success(self): self.assertEqual(block_one(self.page,A,50)['status'],'blocked')
    def test_already(self): self.assertEqual(block_one(self.page,B,50)['status'],'already')
    def test_platform_rejection(self): self.assertEqual(block_one(self.page,C,50)['status'],'halt')
    def test_unknown(self):
        self.pages[A]=profile_html(unknown=True); self.assertEqual(block_one(self.page,A,50)['status'],'unknown')
    def test_queue_stops_and_records(self):
        with tempfile.TemporaryFile(mode='w+',encoding='utf-8') as f,redirect_stdout(io.StringIO()):
            counts,halted=run_queue(self.page,[A,A,B,C,ORIGIN+'/user/next'],f,50); f.seek(0); rows=[json.loads(s) for s in f]
        self.assertTrue(halted);self.assertEqual(counts,{'blocked':1,'already':1,'halt':1});self.assertEqual(len(rows),3)
    def test_ambiguous_menu(self):
        self.pages[A]=profile_html()+'<button aria-label="更多">...</button>'; self.assertEqual(block_one(self.page,A,50)['status'],'halt')
    def test_unlabelled_more_icon(self):
        self.pages[A]=profile_html().replace('aria-label="更多"','').replace('>...</button>', '><svg width="20" height="20"><circle cx="4" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="16" cy="10" r="1"/></svg></button>',1)
        self.pages[A]='<div data-e2e="profile-header">'+self.pages[A]+'</div>'
        self.assertEqual(block_one(self.page,A,50)['status'],'blocked')
    def test_plain_blocked_status(self):
        self.pages[A]=profile_html().replace('role="status"','').replace('拉黑成功','你已经拉黑对方')
        self.pages[A]='<div data-e2e="profile-header">'+self.pages[A]+'</div>'
        self.assertEqual(block_one(self.page,A,50)['status'],'blocked')
    def test_already_without_menu(self):
        self.pages[A]='<div data-e2e="profile-header"><span>你已经拉黑对方</span></div>'
        self.assertEqual(block_one(self.page,A,50)['status'],'already')
    def test_author_detected_and_last(self):
        self.pages[V]='<div data-e2e="video-author"><a href="/user/alice">Alice</a></div>'+HTML
        self.page.goto(V)
        with redirect_stdout(io.StringIO()): urls,meta=scan(self.page,V,20,10)
        self.assertEqual(meta['author'],A);self.assertEqual(order_targets(urls,meta['author']),[C,B,A])
        with tempfile.TemporaryFile(mode='w+',encoding='utf-8') as f,patch('unsee.block_one',return_value={'status':'blocked'}) as mocked,redirect_stdout(io.StringIO()):
            run_queue(None,order_targets(urls,meta['author']),f,0)
        self.assertEqual([call.args[1] for call in mocked.call_args_list],[C,B,A])
    def test_author_missing_or_ambiguous(self):
        self.page.goto(V); self.assertIsNone(find_author(self.page))
        with self.assertRaises(Stop):order_targets([A,B],None)
        self.pages[V]='<div data-e2e="video-author"><a href="/user/alice">A</a><a href="/user/bob">B</a></div>'+HTML
        self.page.goto(V);self.assertIsNone(find_author(self.page))
    def test_author_not_in_comments(self):
        self.assertEqual(order_targets([B,C,B],A),[B,C,A])
    def test_single_path_menu(self):
        dots='M2 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M10 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M18 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z'
        icon=f'<svg width="24" height="20"><path d="{dots}"/></svg>'
        self.pages[A]='<main>'+profile_html().replace('aria-label="更多"','').replace('>...</button>','>'+icon+'</button>',1)+'</main>'
        self.assertEqual(block_one(self.page,A,50)['status'],'blocked')
    def test_single_path_not_dots(self):
        self.pages[A]='<main><button><svg width="24" height="20"><path d="M1 1 H20 V18 H1 Z"/></svg></button></main>'
        self.page.goto(A)
        with self.assertRaises(Stop):find_more(self.page)
    def test_full_status_in_body(self):
        self.pages[A]=profile_html().replace('role="status"','').replace('拉黑成功','你已经拉黑对方，无法查看其作品')
        self.assertEqual(block_one(self.page,A,50)['status'],'blocked')
    def test_full_status_already(self):
        self.pages[A]='<main><div>你已经拉黑对方，无法查看其作品</div></main>'
        self.assertEqual(block_one(self.page,A,50)['status'],'already')
    def test_full_status_in_bio_ignored(self):
        self.pages[A]='<main><div data-e2e="user-bio">你已经拉黑对方，无法查看其作品</div></main>'
        self.page.goto(A);self.assertFalse(blocked_state(self.page))
    def test_note_scan_and_author(self):
        n=ORIGIN+'/note/456';self.pages[n]='<div data-e2e="note-author"><a href="/user/alice">A</a></div>'+HTML
        self.page.goto(n)
        with redirect_stdout(io.StringIO()): urls,meta=scan(self.page,n,20,10)
        self.assertEqual(order_targets(urls,meta['author']),[C,B,A])
    def test_menu_outside_header(self):
        dots='M2 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M10 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M18 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z'
        icon=f'<svg width="24" height="20"><path d="{dots}"/></svg>'
        self.pages[A]='<div data-e2e="user-info">Alice</div><section>'+profile_html().replace('aria-label="更多"','').replace('>...</button>','>'+icon+'</button>',1)+'</section>'
        self.assertEqual(block_one(self.page,A,50)['status'],'blocked')
    def test_menu_unrelated_region_excluded(self):
        icon='<svg width="20" height="20"><circle cx="4" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="16" cy="10" r="1"/></svg>'
        self.pages[A]=f'<nav><button>{icon}</button></nav><div data-e2e="video-item"><button>{icon}</button></div>'
        self.page.goto(A)
        with self.assertRaises(Stop):find_more(self.page)
    def test_user_info_author(self):
        n=ORIGIN+'/note/456';self.pages[n]='<div data-e2e="user-info"><a href="/user/alice">A</a></div>'+HTML
        self.page.goto(n)
        with redirect_stdout(io.StringIO()): urls,meta=scan(self.page,n,20,10)
        self.assertEqual(meta['author'],A);self.assertEqual(order_targets(urls,A,True),[C,B])
    def test_user_info_conflict(self):
        self.pages[V]='<div data-e2e="user-info"><a href="/user/alice">A</a><a href="/user/bob">B</a></div>'+HTML
        self.page.goto(V);self.assertIsNone(find_author(self.page))
    def test_two_comment_lists(self):
        self.pages[V]=HTML+HTML;self.page.goto(V)
        with self.assertRaises(Stop): root_for(self.page)

class CoreTests(unittest.TestCase):
    def test_protected_profiles_normalize_and_reject_unknown_scope(self):
        self.assertEqual(protected_profiles([A+'/?from=comment', A]), {A})
        with self.assertRaises(Stop):
            protected_profiles([A, 'https://example.com/user/alice'])

    def test_author_and_explicit_protection_precede_queue(self):
        self.assertEqual(prepare_targets([A, B, C], A, must_order=True,
                                         exclude_author=True, protected={B}), ([C], {A, B}))
        self.assertEqual(prepare_targets([B, C], A, must_order=True, protected={A}), ([B, C], {A}))

    def test_protection_in_queue_stops_before_first_write(self):
        with tempfile.TemporaryFile(mode='w+', encoding='utf-8') as f, patch('unsee.block_one') as block:
            with self.assertRaisesRegex(Stop, 'no blocks executed'):
                run_queue(None, [B, A], f, 0, protected={A})
            block.assert_not_called()

    def test_roleless_confirmation_guard(self):
        page, panel, confirm, cancel = (MagicMock() for _ in range(4))
        panel.inner_text.return_value = '拉黑后，对方将无法搜索到你 取消 确认拉黑'
        panel.evaluate.return_value = False
        confirm.inner_text.return_value = '确认拉黑'
        with patch('unsee.visible', return_value=[panel]), patch('unsee.exact', side_effect=[[confirm], [cancel]]):
            self.assertIs(find_block_confirmation(page), confirm)
        with patch('unsee.visible', return_value=[panel]), patch('unsee.exact', side_effect=[[confirm], []]):
            with self.assertRaisesRegex(Stop, 'Cannot verify'):
                find_block_confirmation(page)
        with patch('unsee.visible', return_value=[panel, panel]):
            with self.assertRaisesRegex(Stop, 'Ambiguous'):
                find_block_confirmation(page)

    def test_target_validation(self):
        self.assertEqual(canonical(A+'?x=1',PROFILE),A)
        for x in ['https://evil.test/user/alice','https://www.douyin.com.evil.test/user/a',ORIGIN+'/user/self',ORIGIN+'/video/123',ORIGIN+'/user/a/extra']:
            self.assertIsNone(canonical(x,PROFILE))
    def test_note_url(self):
        self.assertEqual(canonical(ORIGIN+'/note/456?x=1',VIDEO),ORIGIN+'/note/456')
        self.assertIsNone(canonical(ORIGIN+'/note/abc',VIDEO))
    def test_author_order_without_browser(self):
        self.assertEqual(order_targets([A,B,A,C],A),[B,C,A])
        with self.assertRaises(Stop):order_targets([A,B],None)
    def test_exclude_author(self):
        self.assertEqual(order_targets([A,B,A,C],A,True),[B,C])
        self.assertEqual(order_targets([B,C],A,True),[B,C])
        self.assertEqual(order_targets([A],A,True),[])
        with self.assertRaises(Stop):order_targets([A,B],None,True)
    def test_no_5000_cap(self):
        with tempfile.TemporaryFile(mode='w+',encoding='utf-8') as f,patch('unsee.block_one',return_value={'status':'blocked'}),redirect_stdout(io.StringIO()):
            counts,halted=run_queue(None,[ORIGIN+f'/user/u{i}' for i in range(5002)],f,0)
        self.assertEqual(counts,{'blocked':5002});self.assertFalse(halted)

if __name__=='__main__':unittest.main()
