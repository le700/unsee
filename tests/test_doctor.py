"""Driver-free doctor regression tests, including subprocess stderr."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import runner as r
import runner_doctor as d


class DoctorCoreTests(unittest.TestCase):
    def test_cli_and_stdio_clean_stderr(self):
        for mode in ('doctor', 'stdio'):
            with self.subTest(mode=mode):
                p = subprocess.run([sys.executable, str(Path(r.__file__)), mode],
                                   input=b'{"op":"doctor","args":{}}\n' if mode == 'stdio' else None,
                                   capture_output=True, timeout=20)
                self.assertEqual(p.returncode, 0, p.stderr)
                self.assertEqual(p.stderr, b'')
                self.assertEqual(len(p.stdout.splitlines()), 1)
                result = json.loads(p.stdout)['result']
                for key in ('driver_started', 'browser_launch_tested', 'login_verified', 'remote_control'):
                    self.assertIs(result[key], False)
                self.assertEqual(result['probe_mode'], 'static')

    def test_doctor_never_starts_driver(self):
        with patch('unsee.sync_playwright', side_effect=AssertionError('driver started')) as driver:
            self.assertTrue(r.dispatch({'op':'doctor','args':{}})['ok'])
            driver.assert_not_called()

    def test_missing_dependency_diagnostic(self):
        p = subprocess.run([sys.executable, '-S', str(Path(r.__file__)), 'doctor'], capture_output=True, timeout=20)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stderr, b'')
        result = json.loads(p.stdout)['result']
        self.assertIsNone(result['playwright'])
        self.assertFalse(result['playwright_importable'])
        self.assertFalse(result['playwright_version_pinned'])

    def test_windows_layout_and_overrides(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp); package=base/'pkg';package.mkdir()
            (package/'browsers.json').write_text(json.dumps({'browsers':[{'name':'chromium','revision':'1200'}]}))
            for env, cache in [({'LOCALAPPDATA':str(base/'local')},base/'local/ms-playwright'),
                               ({'PLAYWRIGHT_BROWSERS_PATH':'0'},package/'.local-browsers'),
                               ({'PLAYWRIGHT_BROWSERS_PATH':'relative','INIT_CWD':str(base)},base/'relative')]:
                with self.subTest(env=env):
                    path=d.managed_browser_file(package,'Windows','AMD64',env,base,base)
                    self.assertEqual(path,cache/'chromium-1200/chrome-win64/chrome.exe')
            self.assertIsNone(d.managed_browser_file(package,'Other','AMD64',{},base,base))

    def test_unpinned_layout_is_unknown(self):
        with patch('runner_doctor.importlib.metadata.distribution') as dist:
            dist.return_value.version='1.62.0'
            dist.return_value.locate_file.return_value='/unused'
            result=d.probe(None,backend_importable=True,protocol_version='0.1')
        self.assertIsNone(result['browser_installed'])
        self.assertEqual(result['browser_probe_source'],'unpinned_version_layout_not_checked')
        self.assertFalse(result['playwright_version_pinned'])

    def test_missing_browser_and_manifest_are_distinct(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp); package=base/'pkg';package.mkdir()
            with patch('runner_doctor.importlib.metadata.distribution') as dist, patch('runner_doctor.platform.system',return_value='Windows'), patch('runner_doctor.platform.machine',return_value='AMD64'), patch.dict('os.environ',{'PLAYWRIGHT_BROWSERS_PATH':str(base/'cache')},clear=True):
                dist.return_value.version='1.57.0';dist.return_value.locate_file.return_value=package
                result=d.probe(None,backend_importable=True,protocol_version='0.1')
                self.assertIsNone(result['browser_installed'])
                (package/'browsers.json').write_text(json.dumps({'browsers':[{'name':'chromium','revision':'1200'}]}))
                result=d.probe(None,backend_importable=True,protocol_version='0.1')
                self.assertIs(result['browser_installed'],False)
                path=base/'cache/chromium-1200/chrome-win64/chrome.exe';path.parent.mkdir(parents=True);path.touch()
                result=d.probe(None,backend_importable=True,protocol_version='0.1')
                self.assertIs(result['browser_installed'],True)
                self.assertEqual(result['browser_probe_source'],'managed_cache')
