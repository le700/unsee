"""Runner protocol and real offline Chromium fixture; never contact Douyin."""
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import runner as r

A=r.FIXTURE_AUTHOR
B=r.FIXTURE_PROTECTED
C=r.u.ORIGIN+'/user/fixture-a'
POST=r.FIXTURE_POST
META={'author':A,'scan_status':'observed_end','scan_stop_reason':None,'max_visible_unresolved_rows':0,'reply_clicks':1}

class RunnerCoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        p=patch('runner.data_dir',return_value=self.root);p.start();self.addCleanup(p.stop)
    def test_whitelist_and_arguments(self):
        for req in [{'op':'block','args':{}},{'op':'shell','args':{'cmd':'whoami'}},
                    {'op':'doctor','args':{'path':'x'}},{'op':'doctor','args':{},'extra':1},
                    {'op':'scan','args':{'url':POST,'expected_author':A,'browser':'x'}},
                    {'op':'scan','args':{'url':'https://example.invalid/note/456','expected_author':A}},
                    {'op':'scan','args':{'url':POST,'expected_author':A,'timeout_s':True}},
                    {'op':'scan','args':{'url':POST,'expected_author':A,'protect_profiles':'x'}},
                    {'op':'report','args':{'id':'../../browser/Cookies'}}]:
            with self.subTest(req=req),patch('runner.collect_live') as live:
                self.assertFalse(r.dispatch(req)['ok']);live.assert_not_called()
    def test_framing_and_duplicate_keys(self):
        for raw in [b'',b'{}',b'x\n',b'{"op":"doctor","op":"scan","args":{}}\n',b'x'*(r.MAX_REQUEST+1)+b'\n']:
            self.assertFalse(r.stdio_request(io.BytesIO(raw))['ok'])
    def test_author_mismatch_no_eligible(self):
        doc=r.make_report('live',POST,A,[B],[A,B,C],dict(META,author=C))
        self.assertFalse(doc['summary']['author_verified']);self.assertEqual(doc['summary']['scan_status'],'incomplete')
        self.assertEqual(doc['observed_eligible_profiles'],[])
    def test_protection_and_partial_report(self):
        doc=r.make_report('live',POST,A,[B],[A,B,C,C],dict(META,scan_status='incomplete',scan_stop_reason='reply_no_progress'))
        self.assertEqual(doc['observed_eligible_profiles'],[C]);self.assertEqual(doc['summary']['protected_skipped'],2)
        saved=r.save_report(doc);self.assertEqual(saved['scan_status'],'incomplete');self.assertFalse(saved['execution_available'])
        self.assertNotIn(A,json.dumps(saved));self.assertEqual(saved,r.load_report(saved['report_id']))
        self.assertEqual(json.loads((self.root/'reports'/(saved['report_id']+'.json')).read_text()),doc)
    def test_live_ci_refused_before_browser(self):
        with patch.dict('os.environ',{'CI':'true'}),patch('unsee.sync_playwright') as pw:
            result=r.dispatch({'op':'scan','args':{'url':POST,'expected_author':A}})
            self.assertEqual(result,{'ok':False,'error':'live_scan_disabled_in_ci'});pw.assert_not_called()
    def test_no_login_profile_refused(self):
        with patch.dict('os.environ',{},clear=True),patch('unsee.sync_playwright') as pw:
            result=r.dispatch({'op':'scan','args':{'url':POST,'expected_author':A}})
            self.assertEqual(result,{'ok':False,'error':'native_login_required'});pw.assert_not_called()
    def test_scan_dispatch_does_not_call_block(self):
        with patch('runner.collect_live',return_value=([A,B,C],META)),patch('unsee.block_one') as block,patch('unsee.run_queue') as queue:
            result=r.dispatch({'op':'scan','args':{'url':POST,'expected_author':A,'protect_profiles':[B]}})
            self.assertTrue(result['ok']);self.assertEqual(result['result']['observed_eligible'],1)
            block.assert_not_called();queue.assert_not_called()
    def test_stdio_subprocess_single_response(self):
        cp=subprocess.run([sys.executable,str(Path(r.__file__)),'stdio'],input=b'{"op":"shell","args":{}}\n',capture_output=True,timeout=20)
        self.assertEqual(cp.returncode,2);self.assertEqual(len(cp.stdout.splitlines()),1)
        self.assertEqual(json.loads(cp.stdout),{'ok':False,'error':'unsupported_operation'})

class RunnerBrowserTests(unittest.TestCase):
    def test_fixture_through_stdio_and_report(self):
        with tempfile.TemporaryDirectory() as d,patch('runner.data_dir',return_value=Path(d)),patch('unsee.block_one') as block,patch('unsee.run_queue') as queue:
            res=r.stdio_request(io.BytesIO(b'{"op":"fixture-scan","args":{}}\n'))
            self.assertTrue(res['ok'],res);s=res['result']
            self.assertEqual((s['mode'],s['scan_status'],s['observed_unique'],s['protected_skipped'],s['observed_eligible'],s['reply_clicks']),('fixture','observed_end',4,2,2,1))
            self.assertTrue(s['author_verified']);self.assertTrue(s['read_only']);self.assertFalse(s['execution_available'])
            self.assertEqual(r.dispatch({'op':'report','args':{'id':s['report_id']}}),res)
            block.assert_not_called();queue.assert_not_called()
