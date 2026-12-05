import unittest
from cloud_session import FixtureDriver, run_session, ORIGIN

POST = ORIGIN + '/note/456'


class CloudSessionCoreTests(unittest.TestCase):
    def setUp(self):
        self.d = FixtureDriver()

    def run_job(self, include=False, execute=True, **kwargs):
        return run_session(self.d, {'target': POST, 'includeAuthor': include, **kwargs}, execute=execute)

    def test_default_excludes_author_even_if_commenter(self):
        result = run_session(self.d, {'target': POST}, execute=True)
        self.assertEqual(self.d.actions, [self.d.a, self.d.b])
        self.assertEqual(result['authorStatus'], 'not_selected')

    def test_explicit_author_last_and_deduped(self):
        self.d.outcomes[self.d.a] = {'profile': self.d.a, 'status': 'already', 'visible_verified': True}
        result = self.run_job(True)
        self.assertEqual(self.d.actions, [self.d.a, self.d.b, self.d.author])
        self.assertEqual(result['authorStatus'], 'blocked')

    def test_unverified_comment_stops_before_author(self):
        for outcome in [{'status': 'halt'}, {'status': 'blocked', 'visible_verified': False}, {'profile': self.d.b, 'status': 'blocked', 'visible_verified': True}]:
            with self.subTest(outcome=outcome):
                self.d.actions.clear(); self.d.outcomes[self.d.a] = outcome
                result = self.run_job(True)
                self.assertEqual(self.d.actions, [self.d.a])
                self.assertEqual(result['authorStatus'], 'deferred')

    def test_unresolved_or_virtualized_scan_no_actions(self):
        for change in [{'max_visible_unresolved_rows': 1}, {'virtualized_or_removed_rows': True}, {'scan_status': 'incomplete'}, {'max_visible_unresolved_rows': None}]:
            with self.subTest(change=change):
                self.d.scans = [{**self.d.scan_post(POST), **change}]
                result = self.run_job(True)
                self.assertEqual(result['stopReason'], 'scan_incomplete')
                self.assertEqual(self.d.actions, [])

    def test_missing_end_marker_defers_author(self):
        self.d.scans = [{**self.d.scan_post(POST), 'end_marker': False}]
        result = self.run_job(True)
        self.assertEqual(self.d.actions, [self.d.a, self.d.b])
        self.assertEqual(result['stopReason'], 'author_end_marker_missing')

    def test_author_recheck_defers_on_new_or_unresolved_comments(self):
        for change in [{'profiles': [self.d.a, ORIGIN+'/user/new']}, {'max_visible_unresolved_rows': 1}, {'author': self.d.b}, {'end_marker': False}]:
            with self.subTest(change=change):
                self.d.actions.clear()
                initial = self.d.scan_post(POST)
                self.d.scans = [initial, {**initial, **change}]
                result = self.run_job(True)
                self.assertEqual(self.d.actions, [self.d.a, self.d.b])
                self.assertEqual(result['authorStatus'], 'deferred')

    def test_protection_wins_over_explicit_author(self):
        result = self.run_job(True, protectProfiles=[self.d.author, self.d.a])
        self.assertEqual(self.d.actions, [self.d.b])
        self.assertEqual(result['authorStatus'], 'protected')

    def test_preview_no_actions(self):
        result = run_session(self.d, {'target': POST, 'includeAuthor': True})
        self.assertEqual(self.d.actions, [])
        self.assertEqual(result['authorStatus'], 'planned_last')

    def test_bad_requests_before_driver(self):
        for req in [{'target': 'https://evil.test/note/456'}, {'target': POST, 'includeAuthor': 'false'}, {'target': POST, 'execute': True}, {'target': POST, 'protectProfiles': ['bad']}]:
            with self.subTest(req=req), self.assertRaises(ValueError):
                run_session(self.d, req)
        self.assertEqual(self.d.actions, [])

    def test_wrong_target_or_missing_author_never_operates(self):
        for change in [{'target': ORIGIN+'/note/999'}, {'author': None}]:
            self.d.scans = [{**self.d.scan_post(POST), **change}]
            self.assertEqual(self.run_job(True)['stopReason'], 'scan_failed')
        self.assertEqual(self.d.actions, [])


if __name__ == '__main__':
    unittest.main()
