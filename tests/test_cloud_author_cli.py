"""CLI author policy regression; mocked browser and synthetic profiles only."""
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest.mock import MagicMock, patch

import unsee as u

POST=u.ORIGIN+'/note/456'
AUTHOR=u.ORIGIN+'/user/fixture-author'
A=u.ORIGIN+'/user/fixture-a'
B=u.ORIGIN+'/user/fixture-b'

class CloudAuthorCliCoreTests(unittest.TestCase):
    def invoke(self, flags=(), unresolved=0, outcome='blocked'):
        with tempfile.TemporaryDirectory() as folder:
            report=Path(folder)/'report.jsonl'
            argv=['unsee.py','--profile',folder,'block',POST,'--report',str(report),*flags]
            pw=MagicMock()
            meta={'author':AUTHOR,'scan_status':'observed_end' if not unresolved else 'incomplete',
                  'max_visible_unresolved_rows':unresolved,'scan_stop_reason':'unresolved_comment_rows' if unresolved else None}
            with patch('sys.argv',argv), patch('unsee.sync_playwright',return_value=pw), patch('unsee.scan',return_value=([AUTHOR,A,B,AUTHOR],meta)), patch('unsee.block_one',return_value={'status':outcome}) as block, redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                code=u.main()
            return code,[call.args[1] for call in block.call_args_list], [json.loads(line) for line in report.read_text().splitlines()]

    def test_default_author_excluded(self):
        code, calls, rows=self.invoke()
        self.assertEqual((code,calls),(0,[A,B]))
        self.assertTrue(rows[0]['exclude_author'])

    def test_explicit_author_last(self):
        code,calls,_=self.invoke(['--include-author'])
        self.assertEqual((code,calls),(0,[A,B,AUTHOR]))

    def test_failure_and_unresolved_stop_before_author(self):
        for unresolved,outcome,expected in [(0,'halt',[A]),(0,'unexpected',[A]),(1,'blocked',[])]:
            with self.subTest(unresolved=unresolved,outcome=outcome):
                code,calls,_=self.invoke(['--include-author'],unresolved,outcome)
                self.assertEqual((code,calls),(2,expected))

    def test_protected_author_overrides_inclusion(self):
        code,calls,_=self.invoke(['--include-author','--protect-profile',AUTHOR])
        self.assertEqual((code,calls),(0,[A,B]))

    def test_conflicting_author_options_fail_before_launch(self):
        for flags in [['--include-author','--exclude-author'],['--include-author','--only-profile',A]]:
            with self.subTest(flags=flags), patch('sys.argv',['unsee.py','block',POST,*flags]), patch('unsee.sync_playwright') as pw, redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as error:
                    u.main()
                self.assertEqual(error.exception.code,2)
                pw.assert_not_called()
