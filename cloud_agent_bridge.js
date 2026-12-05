/* Agent-managed cloud-browser bridge. Pass the existing documented CUA tab handles.
 * This file runs in the browser tool's JS session, never in a page, and owns no auth state. */
async function unseeAgentPreflight(workTab, viewerTab, request) {
  const origin = 'https://www.douyin.com';
  const post = /^https:\/\/www\.douyin\.com\/(?:note|video)\/\d+$/;
  if (!workTab || !viewerTab || workTab === viewerTab || !post.test(request?.target ?? '') ||
      await workTab.url() !== request.target) throw Error('wrong_source_tab');
  const own = await viewerTab.playwright.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-e2e="user-info"] span')].filter(e =>
      e.children.length === 0 && e.getClientRects().length &&
      !e.closest('[aria-hidden="true"],[hidden]') && getComputedStyle(e).visibility === 'visible' &&
      /^\s*抖音号\s*[:：]\s*\S+\s*$/u.test(e.innerText ?? ''));
    return { path: location.origin + location.pathname, handles: rows.map(e => e.innerText.match(/[:：]\s*(\S+)\s*$/u)?.[1]) };
  });
  if (own.path !== origin + '/user/self' || own.handles?.length !== 1) throw Error('signed_in_viewer_unconfirmed');
  if (request.viewerHandle !== undefined && own.handles[0] !== request.viewerHandle) throw Error('signed_in_viewer_mismatch');
  return { target: request.target, signedIn: true, viewerPinned: typeof request.viewerHandle === 'string', writes: 0 };
}

/** Keep reads and changes on the already signed-in managed browser, in distinct tabs.
 * journal is trusted host storage; never replace it with an in-memory stub for writes.
 * Without a durable-journal bridge, validate the session and collect comments only. */
async function unseeAgentManagedRun({workTab, viewerTab, profileTab, journal, expectedViewerProfile}, request) {
  const check = await unseeAgentPreflight(workTab, viewerTab, request);
  const profileURL = /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/;
  if (request.mode === 'preflight') return check;
  if (request.mode === 'collect') return unseeCollectComments(workTab, request, workTab);
  if (!['execute','resume'].includes(request.mode) || !check.viewerPinned || !profileURL.test(expectedViewerProfile ?? '')) {
    throw Error('explicit_verified_viewer_required');
  }
  if (!profileTab || profileTab === workTab || profileTab === viewerTab ||
      !journal || !['create','load','save'].every(key => typeof journal[key] === 'function')) {
    throw Error('distinct_profile_tab_and_durable_journal_required');
  }
  // The same signed-in viewer must match an independently pinned canonical profile.
  await profileTab.goto(expectedViewerProfile);
  if (await profileTab.url() !== expectedViewerProfile) throw Error('viewer_canonical_url_mismatch');
  const ownHandle = profileTab.playwright.locator('[data-e2e="user-info"] span').filter({hasText:/^\s*抖音号\s*[:：]\s*\S+\s*$/u});
  if (await ownHandle.count() !== 1 || (await ownHandle.innerText()).match(/[:：]\s*(\S+)\s*$/u)?.[1] !== request.viewerHandle) {
    throw Error('viewer_canonical_handle_mismatch');
  }
  // unseeRun initially evaluates the work tab; switch the delegated facade only
  // after the executor has frozen and persisted the roster and requests a profile.
  let activeTab = workTab;
  const facade = {
    url: () => activeTab.url(),
    get playwright() { return activeTab.playwright; },
    scroll: (pt, direction, pages) => activeTab.scroll(pt, direction, pages)
  };
  const protectProfiles = [...new Set([...request.protectProfiles ?? [], expectedViewerProfile])];
  return unseeRun(facade, {...request, protectProfiles}, {
    journal, cuaTab: workTab,
    async navigateProfile(url) {
      if (!profileURL.test(url) || url === expectedViewerProfile) throw Error('unsafe_or_self_profile');
      await unseeAgentPreflight(workTab, viewerTab, request);
      await profileTab.goto(url);
      if (await profileTab.url() !== url) throw Error('profile_url_mismatch');
      activeTab = profileTab;
    }
  });
}
