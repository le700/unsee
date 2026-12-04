import io, json, os, shutil, tempfile, unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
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
    def test_two_comment_lists(self):
        self.pages[V]=HTML+HTML;self.page.goto(V)
        with self.assertRaises(Stop): root_for(self.page)

class CoreTests(unittest.TestCase):
    def test_target_validation(self):
        self.assertEqual(canonical(A+'?x=1',PROFILE),A)
        for x in ['https://evil.test/user/alice','https://www.douyin.com.evil.test/user/a',ORIGIN+'/user/self',ORIGIN+'/video/123',ORIGIN+'/user/a/extra']:
            self.assertIsNone(canonical(x,PROFILE))
    def test_no_5000_cap(self):
        with tempfile.TemporaryFile(mode='w+',encoding='utf-8') as f,patch('unsee.block_one',return_value={'status':'blocked'}),redirect_stdout(io.StringIO()):
            counts,halted=run_queue(None,[ORIGIN+f'/user/u{i}' for i in range(5002)],f,0)
        self.assertEqual(counts,{'blocked':5002});self.assertFalse(halted)

if __name__=='__main__':unittest.main()
