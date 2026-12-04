"""Offline reproduction of the reported live DOM; no real account navigation."""
import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch
from playwright.sync_api import sync_playwright
import unsee as u

NOTE = u.ORIGIN + '/note/456'
AUTHOR = u.ORIGIN + '/user/fixture-author'
ALLOWED = u.ORIGIN + '/user/fixture-allowed'
PROTECTED = u.ORIGIN + '/user/fixture-protected'
OTHER = u.ORIGIN + '/user/fixture-other'
DOTS = '<svg width="24" height="20"><path d="M2 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M10 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z M18 8 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z"/></svg>'
NOTE_HTML = '''<div data-e2e="user-info"><a href="/user/fixture-author">Author</a></div>
<button data-e2e="feed-comment-icon" onclick="document.getElementById('comments').hidden=false">评论</button>
<div data-e2e="comment-list" id="comments" hidden>
<div data-e2e="comment-item"><a href="/user/fixture-author">Author</a></div>
<div data-e2e="comment-item"><a href="/user/fixture-allowed">Allowed</a></div>
<div data-e2e="comment-item"><a href="/user/fixture-protected">Protected</a></div>
<div data-e2e="comment-item"><a href="/user/fixture-allowed?from=reply">Allowed again</a></div>
<div data-e2e="comment-item"><a href="/user/fixture-other">Other</a></div></div>'''


def profile_html(explanation='拉黑后，对方将无法查看你的作品', cancel=True, duplicate=False):
    panel = f'''<div class="modal-pannel" id="confirm" hidden><p>{explanation}</p>
    {'<button>取消</button>' if cancel else ''}<button onclick="document.getElementById('confirm').hidden=true;document.getElementById('status').textContent='你已经拉黑对方，无法查看其作品';window.confirmed=(window.confirmed||0)+1">确认拉黑</button></div>'''
    if duplicate:
        panel += panel.replace('id="confirm" hidden', 'id="duplicate"')
    return f'''<nav><button aria-label="更多">Unrelated</button></nav>
    <div id="user_detail_element"><button onclick="document.getElementById('menu').hidden=false">{DOTS}</button></div>
    <div id="menu" hidden><div role="menuitem" onclick="document.getElementById('menu').hidden=true;document.getElementById('confirm').hidden=false">拉黑</div></div>
    {panel}<main id="status"></main>'''


class Round2BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        try:
            cls.browser = cls.pw.chromium.launch(headless=True, executable_path=shutil.which('chromium'))
        except Exception:
            cls.pw.stop()
            raise

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.ctx = self.browser.new_context(offline=True)
        self.inner = self.ctx.new_page()
        self.ctx.route('**/*', lambda route: route.abort())
        self.pages = {NOTE: NOTE_HTML, ALLOWED: profile_html()}
        self.visits = []
        owner = self

        class FixturePage:
            url = 'about:blank'

            def goto(self, url, **kwargs):
                if url not in owner.pages:
                    raise AssertionError('Unexpected fixture target: ' + url)
                owner.visits.append(url)
                self.url = url
                owner.inner.set_content('<base href="' + url + '">' + owner.pages[url])

            def reload(self, **kwargs):
                self.goto(self.url)

            def __getattr__(self, name):
                return getattr(owner.inner, name)

        self.page = FixturePage()

    def tearDown(self):
        self.ctx.close()

    def test_hidden_note_to_single_confirmed_result(self):
        self.page.goto(NOTE)
        self.assertFalse(self.page.locator('#comments').is_visible())
        with redirect_stdout(io.StringIO()):
            observed, meta = u.scan(self.page, NOTE, 20, 10)
        self.assertTrue(self.page.locator('#comments').is_visible())
        self.assertEqual(meta['author'], AUTHOR)
        self.assertEqual(set(observed), {AUTHOR, ALLOWED, PROTECTED, OTHER})
        targets, guarded = u.prepare_targets(observed, meta['author'], must_order=True,
                                             exclude_author=True, protected={PROTECTED})
        self.assertEqual(targets, [ALLOWED, OTHER])
        self.assertEqual(guarded, {AUTHOR, PROTECTED})
        self.assertEqual(self.visits, [NOTE])  # scan made no profile visits
        chosen = u.select_only_profile(targets, observed, guarded, ALLOWED)
        with tempfile.TemporaryFile(mode='w+', encoding='utf-8') as f, redirect_stdout(io.StringIO()):
            counts, halted = u.run_queue(self.page, chosen, f, 50, guarded)
            f.seek(0)
            rows = [json.loads(line) for line in f]
        self.assertEqual(counts, {'blocked': 1})
        self.assertFalse(halted)
        self.assertEqual(self.visits, [NOTE, ALLOWED])
        self.assertEqual([(r['url'], r['status']) for r in rows], [(ALLOWED, 'blocked')])
        self.assertEqual(self.page.evaluate('window.confirmed'), 1)

    def test_roleless_missing_explanation_stops_without_confirmation(self):
        self.pages[ALLOWED] = profile_html(explanation='不明确的提示')
        self.assertEqual(u.block_one(self.page, ALLOWED, 50)['status'], 'halt')
        self.assertIsNone(self.page.evaluate('window.confirmed'))

    def test_duplicate_roleless_panels_stop_without_confirmation(self):
        self.pages[ALLOWED] = profile_html(duplicate=True)
        self.assertEqual(u.block_one(self.page, ALLOWED, 50)['status'], 'halt')
        self.assertIsNone(self.page.evaluate('window.confirmed'))

    def test_known_container_never_falls_back_to_unrelated_more(self):
        self.pages[ALLOWED] = '<button aria-label="更多">Unrelated</button><div id="user_detail_element"></div>'
        self.page.goto(ALLOWED)
        with self.assertRaises(u.Stop):
            u.find_more(self.page)


class Round2CoreTests(unittest.TestCase):
    def test_single_target_requires_fresh_unprotected_observation(self):
        self.assertEqual(u.select_only_profile([ALLOWED, OTHER], [ALLOWED, OTHER], {AUTHOR}, ALLOWED+'/?q=1'), [ALLOWED])
        for bad in (AUTHOR, PROTECTED, OTHER, 'https://example.invalid/user/x'):
            with self.assertRaises(u.Stop):
                u.select_only_profile([ALLOWED], [ALLOWED, PROTECTED], {AUTHOR, PROTECTED}, bad)

    def test_invalid_later_target_stops_before_first_action(self):
        with tempfile.TemporaryFile(mode='w+', encoding='utf-8') as f, patch('unsee.block_one') as block:
            with self.assertRaises(u.Stop):
                u.run_queue(None, [ALLOWED, 'https://example.invalid/user/x'], f, 0)
            block.assert_not_called()
