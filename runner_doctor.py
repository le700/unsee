"""Static, standard-library-only diagnostic; never starts a driver or browser."""
import importlib.metadata
import json
import os
import platform
import re
from pathlib import Path

PINNED_PLAYWRIGHT = '1.57.0'


def managed_browser_file(package, system, machine, env, home, cwd):
    """Resolve the full Chromium executable layout used by Playwright 1.57.

    Unknown platforms/layouts are reported as unknown, not absent.
    Only package metadata and executable existence are inspected.
    """
    machine = machine.lower()
    x64 = machine in {'x86_64', 'amd64', 'x64'}
    arm64 = machine in {'arm64', 'aarch64'}
    if system == 'Windows' and (x64 or arm64):
        # Playwright 1.57 maps Windows to the win-x64 registry layout.
        relative = Path('chrome-win64/chrome.exe')
        cache = Path(env.get('LOCALAPPDATA') or home / 'AppData' / 'Local')
    elif system == 'Linux' and (x64 or arm64):
        relative = Path('chrome-linux64/chrome' if x64 else 'chrome-linux/chrome')
        cache = Path(env.get('XDG_CACHE_HOME') or home / '.cache')
    elif system == 'Darwin' and (x64 or arm64):
        relative = Path('chrome-mac-x64' if x64 else 'chrome-mac-arm64') / 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
        cache = home / 'Library' / 'Caches'
    else:
        return None
    manifest = json.loads((package / 'browsers.json').read_text(encoding='utf-8'))
    entries = [b for b in manifest['browsers'] if b['name'] == 'chromium']
    if len(entries) != 1 or entries[0].get('revisionOverrides'):
        return None
    revision = entries[0]['revision']
    if not isinstance(revision, str) or not re.fullmatch(r'[0-9]+', revision):
        return None
    override = env.get('PLAYWRIGHT_BROWSERS_PATH')
    # npm config variants are resolved by the driver as well; avoid claiming
    # absence when a nonstandard override might change the location.
    if not override and any(env.get(k) for k in ('npm_config_playwright_browsers_path', 'npm_package_config_playwright_browsers_path')):
        return None
    base = package / '.local-browsers' if override == '0' else Path(override) if override else cache / 'ms-playwright'
    if not base.is_absolute():
        base = Path(env.get('INIT_CWD') or cwd) / base
    return base / ('chromium-' + revision) / relative


def probe(system_browser, *, backend_importable, protocol_version):
    version = None
    package = None
    try:
        dist = importlib.metadata.distribution('playwright')
        version = dist.version
        package = Path(dist.locate_file('playwright/driver/package'))
    except importlib.metadata.PackageNotFoundError:
        pass
    installed = None
    source = 'unknown_layout'
    if system_browser and Path(system_browser).is_file():
        installed, source = True, 'system_path'
    elif version is None:
        source = 'playwright_missing'
    elif version != PINNED_PLAYWRIGHT:
        source = 'unpinned_version_layout_not_checked'
    elif package is not None:
        try:
            executable = managed_browser_file(package, platform.system(), platform.machine(), os.environ, Path.home(), Path.cwd())
            if executable is not None:
                installed = executable.is_file()
                source = 'managed_cache' if installed else 'managed_cache_not_found'
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            source = 'manifest_or_cache_unreadable'
    return {'platform': platform.system(), 'python': platform.python_version(),
            'playwright': version, 'playwright_importable': backend_importable,
            'playwright_version_pinned': version == PINNED_PLAYWRIGHT,
            'supported_playwright': PINNED_PLAYWRIGHT,
            'browser_installed': installed, 'browser_probe_source': source,
            'probe_mode': 'static', 'driver_started': False,
            'browser_launch_tested': False, 'login_verified': False,
            'remote_control': False, 'protocol_version': protocol_version}
