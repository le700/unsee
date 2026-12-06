"""Offline, synthetic DOM regressions for nested reply pagination and coverage."""
import io,json,shutil,tempfile,unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import MagicMock,patch
from playwright.sync_api import ElementHandle, Locator, TimeoutError as PWTimeout, sync_playwright
import unsee as u

NOTE=u.ORIGIN+'/note/456'
AUTHOR=u.ORIGIN+'/user/fixture-author'
A=u.ORIGIN+'/user/fixture-a'
B=u.ORIGIN+'/user/fixture-b'
C=u.ORIGIN+'/user/fixture-c'
HEADER='<div data-e2e="user-info"><a href="/user/fixture-author">Author</a></div>'
def row(user,text):
    return f'<div data-e2e="comment-item"><a href="/user/{user}">{user}</a><span>{text}</span></div>'

class Round3BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start()
        try:cls.browser=cls.pw.chromium.launch(headless=True,executable_path=shutil.which('chromium'))
        except Exception:cls.pw.stop();raise
    @classmethod
    def tearDownClass(cls):cls.browser.close();cls.pw.stop()
    def setUp(self):
        self.ctx=self.browser.new_context(offline=True)
        self.ctx.route('**/*',lambda r:r.abort())
        inner=self.ctx.new_page()
        class FixturePage:
            url=NOTE
            def __getattr__(self,name):return getattr(inner,name)
        self.page=FixturePage()
    def tearDown(self):self.ctx.close()
    def scan_html(self,html,timeout=5,progress_timeout=2):
        self.page.set_content('<base href="'+NOTE+'">'+HEADER+html)
        with redirect_stdout(io.StringIO()):return u.scan(self.page,NOTE,40,timeout,progress_timeout=progress_timeout)
    def test_delayed_nested_more_and_unrelated_controls(self):
        html='''<button onclick="window.bad=1">展开更多</button>
        <div data-e2e="comment-list"><div data-e2e="comment-item"><a href="/user/fixture-author">Author</a>
        <button onclick="window.bad=1">展开更多</button><div class="replyContainer">
        <button onclick="window.clicks=(window.clicks||0)+1;this.disabled=true;this.parentElement.setAttribute('aria-busy','true');setTimeout(()=>{this.insertAdjacentHTML('beforebegin', window.newRow);this.parentElement.removeAttribute('aria-busy');this.remove()},150)">展开更多</button>
        <button onclick="window.bad=1">收起</button></div></div>
        <div data-e2e="recommend-list"><div data-e2e="comment-item"><a href="/user/fixture-b">B</a><div class="replyContainer"><button onclick="window.bad=1">展开更多</button></div></div></div></div>
        <script>window.newRow='''+json.dumps(row('fixture-a','reply'))+''';</script>'''
        observed,meta=self.scan_html(html)
        self.assertIn(A,observed);self.assertEqual(meta['reply_clicks'],1)
        self.assertEqual(meta['scan_status'],'observed_end');self.assertIsNone(self.page.evaluate('window.bad'))
        self.assertEqual(self.page.evaluate('window.clicks'),1);self.assertEqual(meta['author'],AUTHOR)
        targets,protected=u.prepare_targets(observed,AUTHOR,must_order=True,exclude_author=True,protected={B})
        self.assertEqual(targets,[A]);self.assertEqual(protected,{AUTHOR,B})
    def test_reply_completion_during_control_observation(self):
        # Deliver the DOM update at a fixed point in the read. The old indexed
        # locator would wait for a vanished button until Playwright timed out.
        html = '''<div data-e2e="comment-list"><div data-e2e="comment-item">
        <a href="/user/fixture-b">B</a><div class="replyContainer">
        <button id="more" onclick="this.disabled=true">展开更多</button>
        <button id="trailer">收起</button></div></div></div>'''
        self.page.set_default_timeout(500)
        reply = row('fixture-a', 'reply')
        def deliver():
            self.page.evaluate("""html => {
                const button = document.querySelector('#more:disabled');
                if (!button) return;
                button.parentElement.innerHTML = html;
            }""", reply)

        read_label, loading = Locator.inner_text, u.scan_loading
        waits = []
        def label(locator, **options):
            if locator.evaluate_all("els => els.some(e => e.id === 'trailer')"):
                deliver()
            try:
                return read_label(locator, **options)
            except PWTimeout:
                waits.append('removed button')
                raise
        def after_observation(*args):
            deliver()
            return loading(*args)

        with patch.object(Locator, 'inner_text', label), patch.object(u, 'scan_loading', after_observation):
            observed, meta = self.scan_html(html)
        self.assertEqual(waits, [])
        self.assertEqual(set(observed), {A, B})
        self.assertEqual((meta['scan_status'], meta['reply_clicks']), ('observed_end', 1))

    def test_new_sibling_cannot_receive_verified_reply_click(self):
        html = '''<div data-e2e="comment-list"><div data-e2e="comment-item">
        <a href="/user/fixture-b">B</a><div class="replyContainer">
        <button id="more" onclick="this.parentElement.innerHTML=window.reply">展开更多</button>
        </div></div></div><script>window.reply=''' + json.dumps(row('fixture-a', 'reply')) + ';</script>'
        def insert_before_click(click):
            def click_with_new_sibling(target, **options):
                self.page.evaluate("""() => {
                    const button = document.createElement('button');
                    button.textContent = '无关操作';
                    button.onclick = () => { window.wrongClick = true; };
                    document.querySelector('#more').before(button);
                }""")
                return click(target, **options)
            return click_with_new_sibling
        with patch.object(Locator, 'click', insert_before_click(Locator.click)), \
             patch.object(ElementHandle, 'click', insert_before_click(ElementHandle.click)):
            observed, meta = self.scan_html(html)
        self.assertIsNone(self.page.evaluate('window.wrongClick'))
        self.assertEqual(set(observed), {A, B})
        self.assertEqual((meta['scan_status'], meta['reply_clicks']), ('observed_end', 1))

    def test_same_author_new_rows_are_progress(self):
        html='''<div data-e2e="comment-list"><div data-e2e="comment-item"><a href="/user/fixture-author">Author</a><div class="replyContainer">
        <button onclick="this.insertAdjacentHTML('beforebegin',window.newRow);window.clicks=(window.clicks||0)+1;if(window.clicks===2)this.remove()">展开更多</button></div></div></div>
        <script>window.newRow='''+json.dumps(row('fixture-author','same reply'))+''';</script>'''
        observed,meta=self.scan_html(html)
        self.assertEqual(observed,[AUTHOR]);self.assertEqual(meta['reply_clicks'],2);self.assertEqual(meta['scan_status'],'observed_end')
    def test_no_progress_clicks_once_and_stops(self):
        html='''<div data-e2e="comment-list"><div data-e2e="comment-item"><a href="/user/fixture-a">A</a><div class="replyContainer"><button onclick="window.clicks=(window.clicks||0)+1">展开更多</button></div></div></div>'''
        observed,meta=self.scan_html(html)
        self.assertEqual(observed,[A]);self.assertEqual(meta['scan_stop_reason'],'reply_no_progress');self.assertEqual(self.page.evaluate('window.clicks'),1);self.assertFalse(u.scan_execution_allowed(meta))
    def test_nested_body_button_not_owned_by_reply_container(self):
        html='''<div data-e2e="comment-list"><div data-e2e="comment-item"><a href="/user/fixture-author">Author</a><div class="replyContainer"><div data-e2e="comment-item"><a href="/user/fixture-a">A</a><button onclick="window.bad=1">展开更多</button></div><div role="button" onclick="window.bad=1">展开更多</div></div></div></div>'''
        _,meta=self.scan_html(html)
        self.assertEqual(meta['reply_clicks'],0);self.assertIsNone(self.page.evaluate('window.bad'))
    def test_virtualized_list_keeps_union_but_is_incomplete(self):
        html='''<div data-e2e="comment-list" style="height:100px;overflow:auto" onscroll="if(this.scrollTop>0){this.querySelector('#rows').innerHTML=window.newRows}"><div id="rows">'''+row('fixture-a','first')+'''</div><div style="height:250px"></div></div><script>window.newRows='''+json.dumps(row('fixture-b','second')+row('fixture-c','third'))+''';</script>'''
        observed,meta=self.scan_html(html)
        self.assertEqual(set(observed),{A,B,C});self.assertTrue(meta['virtualized_or_removed_rows']);self.assertEqual(meta['scan_stop_reason'],'virtualized_coverage_unverified');self.assertFalse(u.scan_execution_allowed(meta))
    def test_unsettled_loading_and_deadline(self):
        html='<div data-e2e="comment-list" aria-busy="true">'+row('fixture-a','first')+'</div>'
        _,meta=self.scan_html(html,timeout=.25,progress_timeout=2)
        self.assertEqual(meta['scan_stop_reason'],'scan_timeout');self.assertFalse(u.scan_execution_allowed(meta))
    def test_unresolved_row_marks_incomplete(self):
        html='<div data-e2e="comment-list">'+row('fixture-a','first')+'<div data-e2e="comment-item">No link</div></div>'
        observed,meta=self.scan_html(html)
        self.assertEqual(observed,[A]);self.assertEqual(meta['max_visible_unresolved_rows'],1);self.assertEqual(meta['scan_stop_reason'],'unresolved_comment_rows')
    def test_initial_short_loading_then_rows(self):
        html='<div data-e2e="comment-list" style="min-height:20px" id="list"></div><script>setTimeout(()=>document.getElementById("list").innerHTML='+json.dumps(row('fixture-a','first'))+',150)</script>'
        observed,meta=self.scan_html(html)
        self.assertEqual(observed,[A]);self.assertEqual(meta['scan_status'],'observed_end')

class Round3CoreTests(unittest.TestCase):
    def test_incomplete_never_allows_execution(self):
        self.assertFalse(u.scan_execution_allowed({'scan_status':'incomplete','max_visible_unresolved_rows':0}))
        self.assertFalse(u.scan_execution_allowed({'scan_status':'observed_end','max_visible_unresolved_rows':1}))
        self.assertFalse(u.scan_execution_allowed({}))
        self.assertTrue(u.scan_execution_allowed({'scan_status':'observed_end','max_visible_unresolved_rows':0}))
    def test_cli_reports_partial_without_running_queue(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'report.jsonl'
            ctx=MagicMock();ctx.pages=[]
            pw=MagicMock();pw.__enter__.return_value.chromium.launch_persistent_context.return_value=ctx
            meta={'author':AUTHOR,'scan_status':'incomplete','scan_stop_reason':'reply_no_progress','max_visible_unresolved_rows':0,'coverage':'observed only'}
            argv=['unsee.py','--profile',d,'block',NOTE,'--exclude-author','--protect-profile',AUTHOR,'--only-profile',A,'--report',str(p)]
            with patch('sys.argv',argv),patch('unsee.sync_playwright',return_value=pw),patch('unsee.scan',return_value=([AUTHOR,A],meta)),patch('unsee.run_queue') as queue,redirect_stdout(io.StringIO()):
                self.assertEqual(u.main(),2);queue.assert_not_called()
            rows=[json.loads(line) for line in p.read_text().splitlines()]
            self.assertEqual(rows[0]['event'],'scan_incomplete');self.assertEqual(rows[0]['targets'],[]);self.assertEqual(rows[0]['observed_unique'],2);self.assertEqual(rows[0]['protected_skipped'],1);self.assertEqual(rows[-1]['halted'],True)
