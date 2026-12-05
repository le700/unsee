/* Paste this entire function into the authorized hosted browser JS tool.
 * Then call: await unseePreview(tab, {target: 'https://www.douyin.com/note/123', includeAuthor: false})
 * No SDK import, CDP, browser creation, credential access or account mutations.
 */
async function unseePreview(tab, request) {
  const ORIGIN = 'https://www.douyin.com';
  const POST = /^\/(?:note|video)\/[0-9]+\/?$/;
  const PROFILE = /^\/user\/[A-Za-z0-9_-]+\/?$/;
  const canonical = (raw, pattern) => {
    if (typeof raw !== 'string' || raw !== raw.trim() || /[\x00-\x20\x7f]/.test(raw)) return null;
    try {
      const u = new URL(raw);
      if (u.origin !== ORIGIN || u.username || u.password || !pattern.test(u.pathname) || u.pathname.replace(/\/$/, '') === '/user/self') return null;
      return ORIGIN + u.pathname.replace(/\/$/, '');
    } catch (_) { return null; }
  };
  // The path alone is insufficient: a different work may be open as a modal.
  const modalMatches = (raw, expected) => {
    try {
      const ids = new URL(raw).searchParams.getAll('modal_id');
      return ids.length === 0 || (ids.length === 1 && ids[0] === expected.split('/').pop());
    } catch (_) { return false; }
  };
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      Object.keys(request).some(k => !['target', 'includeAuthor', 'protectProfiles'].includes(k))) throw new Error('invalid_request');
  const target = canonical(request.target, POST);
  const includeAuthor = request.includeAuthor === undefined ? false : request.includeAuthor;
  const rawProtected = request.protectProfiles === undefined ? [] : request.protectProfiles;
  if (!target || typeof includeAuthor !== 'boolean' || !Array.isArray(rawProtected)) throw new Error('invalid_arguments');
  const protectedProfiles = new Set(rawProtected.map(x => canonical(x, PROFILE)));
  if (protectedProfiles.has(null)) throw new Error('invalid_protected_profile');
  if (!tab || !tab.playwright || typeof tab.playwright.evaluate !== 'function' || typeof tab.playwright.locator !== 'function') throw new Error('unsupported_host');
  const pw = tab.playwright;
  const seen = new Set();
  let author = null, unresolved = 0, uiClicks = 0, sampleCount = 0, last = null;
  let signature = null, stable = 0, rowsRemoved = false, previousRows = [], listSeen = false;
  let commentOpenMethod = null;
  // DOM reads only. No click(), scroll mutation, fetch(), storage or session access here.
  const snapshot = () => pw.evaluate(() => {
    const ITEM = '[data-e2e="comment-item"], .comment-item';
    const ROOT = '[data-e2e="comment-list"], .comment-mainContent';
    const AUTHOR = '[data-e2e="video-author"], [data-e2e="video-author-name"], [data-e2e="feed-video-author"], [data-e2e="video-detail-author"], [data-e2e="video-info-author"], [data-e2e="note-author"], [data-e2e="note-author-name"], [data-e2e="user-info"], .user-info';
    const RECOMMEND = '[data-e2e="recommend-list"], [data-e2e="recommend-item"]';
    const visible = e => !!e && !e.closest('[hidden], [aria-hidden="true"]') && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible';
    const all = (scope, selector) => Array.from(scope.querySelectorAll(selector)).filter(visible);
    const text = e => (e.innerText || '').trim();
    const rowsOf = root => all(root, ITEM).filter(e => { const rec = e.closest(RECOMMEND); return !rec || !root.contains(rec); });
    const roots = all(document, ROOT).filter(e => !e.closest(RECOMMEND));
    const candidates = roots;
    let root = null;
    // Nested aliases of the same list are acceptable only if they cover identical rows.
    if (candidates.length) {
      const firstRows = rowsOf(candidates[0]);
      const equivalent = candidates.every(e => rowsOf(e).length === firstRows.length && rowsOf(e).every(r => firstRows.includes(r)));
      const innermost = candidates.filter(e => !candidates.some(other => other !== e && e.contains(other)));
      if (equivalent && innermost.length === 1) root = innermost[0];
    }
    const authors = new Set(), authorNodes = [];
    for (const e of all(document, AUTHOR)) {
      if (e.closest(ROOT + ', ' + ITEM + ', ' + RECOMMEND)) continue;
      for (const a of [e.closest('a[href]'), ...all(e, 'a[href]')]) {
        if (visible(a) && a.href && a.pathname.startsWith('/user/')) { authors.add(a.href); authorNodes.push(a); }
      }
    }
    // On notes, do not guess from the feed icon. A recognized detail region
    // must contain the author and exactly one exact comment-count control.
    const note = /^\/note\//.test(new URL(location.href).pathname);
    let noteOpenerCount = 0, noteOpenerSelector = null, noteDetailConfirmed = false;
    if (note && !roots.length && authorNodes.length) {
      const DETAIL = '[data-e2e="note-detail"], [data-e2e="note-detail-container"], [data-e2e="video-detail"], [data-e2e="feed-active-video"], main, [role="main"]';
      const excluded = ROOT + ', ' + ITEM + ', ' + RECOMMEND + ', nav, aside, footer, [role="navigation"], [role="dialog"]';
      const details = all(document, DETAIL).filter(e => !e.closest(excluded) && authorNodes.every(a => e.contains(a)));
      const inner = details.filter(e => !details.some(other => other !== e && e.contains(other)));
      if (inner.length === 1) {
        noteDetailConfirmed = true;
        const scope = inner[0];
        const exactCount = e => /^评论(?:\([0-9]+\)|（[0-9]+）)$/.test(text(e));
        const matches = all(scope, '*').filter(e => !e.closest(excluded) && !e.closest('a[href]') && exactCount(e));
        const smallest = matches.filter(e => !matches.some(other => other !== e && e.contains(other)));
        noteOpenerCount = smallest.length;
        if (smallest.length === 1) {
          const el = smallest[0], parts = [];
          for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
            parts.unshift('*:nth-child(' + (Array.from(e.parentElement.children).indexOf(e) + 1) + ')');
          }
          noteOpenerSelector = 'html > ' + parts.join(' > ') + ':text-is(' + JSON.stringify(text(el)) + '):visible';
        }
      }
    }
    // Resolve only links owned by this row; never borrow a nested reply's avatar.
    const resolveRowAccount = row => {
      const owned = e => e.closest(ITEM) === row && !e.closest(RECOMMEND);
      const links = all(row, 'a[href]').filter(a => owned(a) && a.pathname.startsWith('/user/'));
      const account = a => {
        try {
          const u = new URL(a.href);
          return u.origin === 'https://www.douyin.com' && !u.username && !u.password && /^\/user\/[A-Za-z0-9_-]+\/?$/.test(u.pathname) && u.pathname.replace(/\/$/, '') !== '/user/self' ? u.origin + u.pathname.replace(/\/$/, '') : null;
        } catch (_) { return null; }
      };
      const identities = list => new Set(list.map(account));
      const one = ids => ids.size === 1 && !ids.has(null) ? [...ids][0] : null;
      const names = all(row, '[data-e2e="comment-username"], [data-e2e="comment-user-name"], .comment-username').filter(owned);
      const named = links.filter(a => names.some(n => a.contains(n) || n.contains(a)));
      const inAvatar = a => { const box = a.closest('.comment-item-avatar'); return !!box && owned(box); };
      const avatars = links.filter(a => inAvatar(a) && all(a, 'img').some(img => owned(img) && img.closest('a[href]') === a));
      const avatar = avatars.length === 1 ? account(avatars[0]) : null;
      const result = value => ({urls: value ? [value] : [], hasLinks: links.length > 0});
      if (avatars.length > 1 || (avatars.length === 1 && !avatar)) return result(null);
      if (named.length) {
        const known = one(identities(named));
        return result(known && (!avatar || avatar === known) ? known : null);
      }
      const single = one(identities(links));
      if (single) return result(single);
      // This native nested-reply layout uses two title links separated by
      // a right-pointing reply icon. A visible avatar, if present, must agree.
      if (row.parentElement?.closest(ITEM)) {
        const titleLinks = links.filter(a => all(a, '[data-click-from="title"]').some(owned));
        const senders = titleLinks.filter(a => {
          const arrow = a.nextElementSibling, recipient = arrow?.nextElementSibling;
          return visible(arrow) && arrow.matches('div.ym1IYI4C') &&
            getComputedStyle(arrow).borderLeftStyle === 'solid' &&
            titleLinks.includes(recipient) && account(recipient) && account(a) !== account(recipient);
        });
        if (titleLinks.length === 2 && senders.length === 1) {
          const sender = account(senders[0]);
          return result(sender && (!avatar || avatar === sender) ? sender : null);
        }
      }
      // Multiple accounts: a distinct visible text link must corroborate the sole avatar.
      // Neither the DOM order nor a mentioned/replied-to account proves authorship.
      if (avatar && links.some(a => a !== avatars[0] && !inAvatar(a) && text(a) && account(a) === avatar)) return result(avatar);
      return result(null);
    };
    const rows = root ? rowsOf(root).map(row => {
      const {urls} = resolveRowAccount(row);
      // An observed row key is for disappearance detection only, not proof of total coverage.
      const ownText = Array.from(row.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ');
      const key = row.getAttribute('data-comment-id') || row.getAttribute('data-cid') || JSON.stringify([urls, ownText]);
      return {urls, key};
    }) : [];
    const leaves = root ? all(root, '*').filter(e => !e.children.length) : [];
    const controls = root ? all(root, 'button, [role="button"]').filter(e => /^(?:展开\s*(?:\d+\s*条)?\s*(?:回复|评论)|展开更多|查看更多回复|查看\s*\d+\s*条回复|展开更多回复)$/.test(text(e)) && e.closest(ITEM) && root.contains(e.closest(ITEM)) && (!e.closest(RECOMMEND) || !root.contains(e.closest(RECOMMEND))) && (text(e) !== '展开更多' || (e.tagName === 'BUTTON' && e.closest('.replyContainer') && e.closest('.replyContainer').closest(ITEM) === e.closest(ITEM)))) : [];
    // A plain tail label clipped below the scrollable list is not evidence
    // that the currently loaded sample is busy. Explicit busy/progress and
    // loading inside a comment/reply remain blocking, wherever positioned.
    const loadingLabels = leaves.filter(e => /^(?:加载中|正在加载|加载更多中)[…。\.\s]*$/.test(text(e)));
    let offscreenLoadingMarkers = 0, activeLoadingMarkers = 0;
    for (const e of loadingLabels) {
      let clippedBelow = false;
      if (!e.closest(ITEM + ', .replyContainer')) {
        const box = e.getBoundingClientRect();
        for (let list = root; list && list !== document.body; list = list.parentElement) {
          if (list.contains(e) && list.clientHeight > 0 && list.scrollHeight > list.clientHeight + 1 && /^(auto|scroll|overlay|hidden)$/.test(getComputedStyle(list).overflowY)) {
            const view = list.getBoundingClientRect();
            if (box.height > 0 && box.top >= view.top + list.clientTop + list.clientHeight) clippedBelow = true;
          }
        }
      }
      if (clippedBelow) offscreenLoadingMarkers++; else activeLoadingMarkers++;
    }
    const busy = !!root && (roots.some(e => e.getAttribute('aria-busy') === 'true') || all(root, '[aria-busy="true"], [role="progressbar"]').length > 0 || activeLoadingMarkers > 0);
    const risk = all(document, '[role="alert"], [role="dialog"], [role="status"], dialog, .modal-pannel').some(e => /验证码|安全验证|操作频繁|操作受限|请先登录|登录后操作/.test(text(e)));
    return {href: location.href, rootCount: roots.length, ambiguousRoot: candidates.length > 0 && !root, authorUrls: [...authors], rows,
      openers: all(document, '[data-e2e="feed-comment-icon"]').length,
      noteDetailConfirmed, noteOpenerCount, noteOpenerSelector, offscreenLoadingMarkers, activeLoadingMarkers,
      busy, pendingReplies: controls.length, endMarker: leaves.some(e => text(e) === '暂时没有更多评论'), risk};
  });
  const finish = (reason, status = 'incomplete') => {
    const candidates = author ? [...seen].filter(v => v !== author && !protectedProfiles.has(v)) : [];
    return {target, includeAuthor, mode: 'read_only_preview', scanStatus: status, stopReason: reason,
      coverage: 'unknown_loaded_sample_only', complete: false, executionAvailable: false, accountWrites: 0,
      uiClicks, commentOpenMethod, sampleCount, observedUnique: seen.size, unresolvedRowsMax: unresolved, rowsRemovedObserved: rowsRemoved,
      author, authorStatus: !author ? 'unknown' : protectedProfiles.has(author) ? 'protected' : includeAuthor ? 'deferred_coverage_unknown' : 'excluded',
      authorCandidate: author && includeAuthor && !protectedProfiles.has(author) ? author : null,
      authorWouldBeLast: includeAuthor, protectedSkipped: [...seen].filter(v => protectedProfiles.has(v) || (!includeAuthor && v === author)).length,
      commentCandidates: candidates, pendingReplyControls: last ? last.pendingReplies : null,
      offscreenLoadingMarkers: last ? last.offscreenLoadingMarkers ?? null : null, activeLoadingMarkers: last ? last.activeLoadingMarkers ?? null : null,
      activeLoadingNow: !!(last && last.busy),
      endMarkerObserved: !!(last && last.endMarker), automaticPagination: false, automaticScrolling: false};
  };
  if (!modalMatches(request.target, target)) return finish('modal_id_mismatch');
  // The host must already be on the requested post. Never navigate or guess a short URL.
  for (let attempt = 0; attempt < 20; attempt++) {
    let s;
    try { s = await snapshot(); } catch (_) { return finish('host_dom_query_failed'); }
    sampleCount++;
    if (!s || canonical(s.href, POST) !== target) { author = null; return finish('target_mismatch'); }
    if (!modalMatches(s.href, target)) { author = null; return finish('modal_id_mismatch'); }
    if (s.risk) return finish('platform_or_login_guard');
    if (s.ambiguousRoot) return finish('ambiguous_comment_list');
    if (!Array.isArray(s.authorUrls) || !Array.isArray(s.rows)) return finish('invalid_host_snapshot');
    const ids = new Set(s.authorUrls.map(x => canonical(x, PROFILE)));
    if (ids.has(null) || ids.size > 1 || (author && ids.size === 1 && !ids.has(author))) {
      author = null;
      return finish('author_ambiguous_or_changed');
    }
    if (ids.size === 1) author = [...ids][0];
    else if (author) { author = null; return finish('author_disappeared'); }
    last = s;
    if (s.rootCount > 0) listSeen = true;
    if (s.rootCount === 0 && uiClicks === 0 && !listSeen) {
      let opener;
      if (target.startsWith(ORIGIN + '/note/')) {
        if (!author || !s.noteDetailConfirmed) return finish('note_detail_not_confirmed');
        if (s.noteOpenerCount !== 1 || typeof s.noteOpenerSelector !== 'string') return finish('comment_opener_not_unique');
        opener = s.noteOpenerSelector;
      } else {
        if (s.openers !== 1) return finish('comment_opener_not_unique');
        opener = '[data-e2e="feed-comment-icon"]:visible';
      }
      try {
        await pw.locator(opener).click();
        uiClicks++;
        commentOpenMethod = target.startsWith(ORIGIN + '/note/') ? 'note_exact_count' : 'video_feed_icon';
      } catch (_) { return finish('comment_open_failed'); }
      stable = 0; signature = null;
    } else {
      let bad = 0;
      const current = [];
      for (const row of s.rows) {
        if (!row || !Array.isArray(row.urls)) { bad++; continue; }
        const urls = new Set(row.urls.map(x => canonical(x, PROFILE)));
        if (urls.has(null) || urls.size !== 1) { bad++; continue; }
        const profile = [...urls][0]; seen.add(profile); current.push(JSON.stringify([profile, row.key]));
      }
      unresolved = Math.max(unresolved, bad);
      const remaining = current.slice();
      for (const row of previousRows) { const at = remaining.indexOf(row); if (at < 0) rowsRemoved = true; else remaining.splice(at, 1); }
      previousRows = current;
      const next = JSON.stringify([author, current, bad, s.pendingReplies, s.endMarker, s.busy]);
      stable = !s.busy && s.rootCount > 0 && s.rows.length > 0 && next === signature ? stable + 1 : 0;
      signature = next;
      if (stable >= 2 && author) {
        if (unresolved) return finish('unresolved_comment_rows');
        if (rowsRemoved) return finish('rows_changed_or_removed');
        return finish('loaded_sample_only', 'observed_loaded');
      }
    }
    if (typeof setTimeout !== 'function') return finish('host_wait_unavailable');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return finish(!author ? 'author_not_identified' : !last || !last.rows.length ? 'no_loaded_rows' : 'loading_or_sample_unsettled');
}
