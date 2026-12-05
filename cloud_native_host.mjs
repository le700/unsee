import { mkdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createContext, runInContext } from 'node:vm';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';

const ORIGIN = 'https://www.douyin.com';
const workURL = /^https:\/\/www\.douyin\.com\/(?:note|video)\/\d+$/;
const profileURL = /^https:\/\/www\.douyin\.com\/user\/[A-Za-z0-9_-]+$/;
const profile = x => typeof x === 'string' && profileURL.test(x) && x !== ORIGIN + '/user/self';
const runID = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(x);
const here = fileURLToPath(new URL('.', import.meta.url));

/** One OS-released account lock, separate from atomically committed checkpoints. */
export function openJournal(directory, viewer) {
  if (!profile(viewer)) throw new Error('viewer_profile_required');
  const folder = resolve(directory);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const gate = new DatabaseSync(join(folder, '.unsee-exclusive.sqlite'));
  let db, closed = false;
  try {
    gate.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
    db = new DatabaseSync(join(folder, 'unsee-runs.sqlite'));
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, viewer TEXT NOT NULL, record TEXT NOT NULL) STRICT');
    const find = db.prepare('SELECT viewer, record FROM runs WHERE id=?');
    const insert = db.prepare('INSERT INTO runs (id, viewer, record) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING');
    const save = db.prepare('UPDATE runs SET record=? WHERE id=? AND viewer=?');
    function assertOpen() { if (closed) throw new Error('journal_closed'); }
    function check(record) {
      assertOpen();
      if (!record || !runID(record.runId)) throw new Error('invalid_checkpoint');
    }
    return {
      load(id) {
        assertOpen();
        if (!runID(id)) throw new Error('invalid_run_id');
        const saved = find.get(id);
        if (saved === undefined) return null;
        if (saved.viewer !== viewer) throw new Error('checkpoint_viewer_mismatch');
        return JSON.parse(saved.record);
      },
      create(record) {
        check(record);
        return insert.run(record.runId, viewer, JSON.stringify(record)).changes === 1;
      },
      save(record) {
        check(record);
        return save.run(JSON.stringify(record), record.runId, viewer).changes === 1;
      },
      close() {
        if (closed) return;
        closed = true;
        try { db.close(); }
        finally { try { gate.exec('ROLLBACK'); } finally { gate.close(); } }
      }
    };
  } catch (e) {
    try { db?.close(); } finally { gate.close(); }
    if (String(e?.message).includes('locked')) throw new Error('another_unsee_run_active', { cause: e });
    throw e;
  }
}

function productionFunction(kind) {
  // Read only the versioned local source shipped with this program.
  const source = ['preview', 'scan', 'execute']
    .map(name => readFileSync(join(here,`cloud_native_${name}.js`), 'utf8')).join('\n');
  const sandbox = createContext({ URL, setTimeout });
  return runInContext(source + (kind==='collect'?'\nunseeCollectComments;':'\nunseeRun;'), sandbox, { filename: 'unsee-versioned-executor.js', timeout: 3000 });
}

async function exactNavigation(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 12000 });
  if (page.url() !== url) throw new Error('navigation_identity_mismatch');
}
async function verifyViewer(page, viewer, viewerHandle) {
  await page.goto(ORIGIN + '/user/self', { waitUntil: 'domcontentloaded', timeout: 12000 });
  if (viewerHandle !== undefined) {
    if (!/^[\p{L}\p{N}_.-]{1,48}$/u.test(viewerHandle)) throw new Error('invalid_viewer_handle');
    const info = '[data-e2e="user-info"]';
    const readOwnHandle = async () => {
      const row = page.locator(`${info} span`).filter({ hasText: /^\s*抖音号\s*[:：]\s*\S+\s*$/u });
      await row.first().waitFor({ state: 'visible', timeout: 9000 });
      if (await row.count() !== 1) throw new Error('viewer_handle_ambiguous');
      return (await row.innerText()).match(/^\s*抖音号\s*[:：]\s*(\S+)\s*$/u)?.[1];
    };
    const ownRoute = () => page.url() === ORIGIN + '/user/self' || page.url() === viewer;
    if (!ownRoute() || await readOwnHandle() !== viewerHandle || !ownRoute()) throw new Error('viewer_identity_mismatch');
    // Bind the route used for self-exclusion to the independently pinned account.
    await exactNavigation(page, viewer);
    if (await readOwnHandle() !== viewerHandle || page.url() !== viewer) throw new Error('viewer_profile_handle_mismatch');
    return;
  }
  // Preserve support for deployments where the platform redirects to the exact canonical URL.
  await page.waitForURL(viewer, { waitUntil: 'domcontentloaded', timeout: 9000 });
  if (page.url() !== viewer) throw new Error('viewer_identity_mismatch');
}

export async function runOnPage(page, request, { journal, viewer, viewerHandle }) {
  if (!profile(viewer) || !workURL.test(request?.target ?? '') || !runID(request?.runId) || !['collect','execute','resume'].includes(request?.mode)) throw new Error('explicit_valid_request_required');
  if (!journal) throw new Error('durable_journal_required');
  // The same browser context and process-wide journal lock are held for the entire run.
  await verifyViewer(page, viewer, viewerHandle);
  if (request.mode !== 'resume') await exactNavigation(page, request.target);
  const tab = {
    playwright: {
      evaluate: (...a) => page.evaluate(...a),
      locator: selector => page.locator(selector),
      getByText: (...a) => page.getByText(...a),
      getByRole: (...a) => page.getByRole(...a),
      domSnapshot: () => page.locator('body').ariaSnapshot()
    },
    async scroll([x,y], direction, pages) {
      if (direction !== 'down' || !Number.isInteger(x) || !Number.isInteger(y) || typeof pages !== 'number' || pages <= 0 || pages > 1) throw new Error('invalid_scroll');
      const viewport = page.viewportSize();
      if (!viewport || x < 0 || y < 0 || x >= viewport.width || y >= viewport.height) throw new Error('scroll_point_outside_viewport');
      await page.mouse.move(x,y);
      await page.mouse.wheel(0, Math.floor(viewport.height * pages));
    },
    url: () => page.url()
  };
  if(request.mode==='collect'){
    const {target,includeAuthor=false,protectProfiles=[]}=request;
    const result=await productionFunction('collect')(tab,{target,includeAuthor,protectProfiles});
    return JSON.parse(JSON.stringify(result));
  }
  const result = await productionFunction('execute')(tab, request, {
    journal,
    async navigateProfile(u) {
      if (!profile(u) || u === viewer) throw new Error('unsafe_or_self_profile');
      await exactNavigation(page, u);
      await page.locator('#user_detail_element, [data-e2e="user-header"], [data-e2e="user-info"], [data-e2e="profile-header"], [data-e2e="user-profile-header"], .user-header, .profile-header').first().waitFor({ state:'visible', timeout:6500 });
      if (page.url() !== u) throw new Error('navigation_identity_mismatch');
    }
  });
  return JSON.parse(JSON.stringify(result));
}

const isCLI = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCLI) {
  process.umask(0o077);
  try {
    const { values, positionals } = parseArgs({ allowPositionals:true, options:{
      state:{type:'string'}, target:{type:'string'}, viewer:{type:'string'}, run:{type:'string'},
      'include-author':{type:'boolean'}, protect:{type:'string', multiple:true}, selection:{type:'string'}, 'viewer-handle':{type:'string'}
    }});
    const mode = positionals[0];
    if (positionals.length!==1 || !values.state || !profile(values.viewer) ||
        !['sign-in','collect','execute','resume'].includes(mode) ||
        mode!=='sign-in'&&(!workURL.test(values.target??'')||!runID(values.run))) {
      throw new Error('usage: node cloud_native_host.mjs sign-in|collect|execute|resume --state DIR --viewer CANONICAL_PROFILE_URL [--viewer-handle DOUYIN_ID --target CANONICAL_POST_URL --run ID --include-author --protect PROFILE_URL --selection PATH]');
    }
    const { chromium } = createRequire(import.meta.url)('playwright');
    const state = resolve(values.state);
    const journal = openJournal(state, values.viewer);
    let context;
    try {
      context = await chromium.launchPersistentContext(join(state,'browser'), {
        headless:false, viewport:{width:1320,height:900}
      });
      const page = context.pages()[0] ?? await context.newPage();
      if (mode === 'sign-in') {
        await page.goto(ORIGIN + '/user/self', { waitUntil:'domcontentloaded' });
        if (values['viewer-handle'] !== undefined) {
          await page.locator('[data-e2e="user-info"] span').filter({hasText:/^\s*抖音号\s*[:：]\s*\S+\s*$/u}).first().waitFor({timeout:180000});
          await verifyViewer(page, values.viewer, values['viewer-handle']);
        } else await page.waitForURL(values.viewer, { timeout:180000 });
        console.log('Dedicated browser signed in; no account changes made.');
      } else {
        const data = await runOnPage(page, { mode, target:values.target, runId:values.run,
          includeAuthor:values['include-author']===true, protectProfiles:values.protect??[],
          ...(values.selection?{selection:JSON.parse(readFileSync(resolve(values.selection),'utf8'))}: {}) }, { journal, viewer:values.viewer, viewerHandle:values['viewer-handle'] });
        console.log(JSON.stringify(data,null,2));
        if (data.stopReason !== (mode==='collect'?'observed_end_marker':'frozen_roster_finished')) process.exitCode=2;
      }
    } finally { try { await context?.close(); } finally { journal.close(); } }
  } catch (error) { console.error(error?.message); process.exitCode=1; }
}
