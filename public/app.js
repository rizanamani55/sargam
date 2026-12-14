const LOGO_URLS = {
  fest: '/main%20arts%20fest%20logo.png',
  union: '/union%20logo.png',
  college: '/college%20logo.png',
  kalolstav: '/kalolstav%20logo.png',
};

function renderAuthAside(captionText) {
  return `<div class="login-aside">
    <div class="aside-main-wrap">
      <img src="${LOGO_URLS.fest}" alt="Sargam Chitram Thalam official logo" class="logo-fest aside-fest-logo">
      <p class="aside-signin-note">${esc(captionText)}</p>
    </div>
    <div class="aside-trio-row" aria-label="Festival and institutional emblems">
      <img src="${LOGO_URLS.college}" alt="Sree Chitra Thirunal College of Engineering" class="logo-ivory aside-trio-logo">
      <span class="crest-divider" aria-hidden="true"></span>
      <img src="${LOGO_URLS.union}" alt="SCT Students Union 2026-27" class="logo-union aside-trio-logo aside-trio-union">
      <span class="crest-divider" aria-hidden="true"></span>
      <img src="${LOGO_URLS.kalolstav}" alt="College Union Kalolsavam 2027" class="logo-ivory aside-trio-logo">
    </div>
  </div>`;
}

const state = {
  events: [],
  depts: [],
  results: [],
  announcements: [],
  registrations: [],
  profile: { id: null, chessNumber: null, name: '', department: '', semester: '', admission: '', contact: '', status: '' },
  students: [],
  importBatches: [],
  lastImport: null,
  adminRegistrations: {
    summary: { totalIndividual: 0, totalGroupRegistrations: 0, totalRegisteredStudents: 0, totalRegisteredTeams: 0 },
    eventCounts: [],
    filterOptions: { events: [], departments: [], semesters: [] },
    individual: { items: [], total: 0, page: 1, pageSize: 25, totalPages: 1 },
    groups: { items: [], total: 0, page: 1, pageSize: 25, totalPages: 1 },
    regHistory: [],
  },
  adminRegFilters: {
    q: '',
    eventId: '',
    department: '',
    semester: '',
    status: '',
    multiGroupOnly: false,
    indPage: 1,
    grpPage: 1,
    pageSize: 25,
  },
  exportFilters: { scope: 'all', eventId: '', department: '', semester: '', status: '' },
  exportPreview: { individualCount: 0, groupTeamsCount: 0, teamMembersCount: 0, eventSummaryCount: 0, totalRecords: 0 },
  expandedTeamIds: new Set(),
  expandedDeptCodes: new Set(),
  adminResults: [],
  resultHistory: [],
  adminAnnouncements: [],
  groupScoringPolicy: 'split_equally',
  audit: [],
  admins: [],
  activeEvent: null,
  studentFilter: '',
  studentStatusFilter: '',
  studentLimitFilter: '',
  regTab: 'All',
  adminRegTab: 'individual',
  serverOnline: false,
  dirtyModal: false,
  navDepth: 0,
  routeHistory: [],
  live: {
    status: 'connecting',
    updatedAt: null,
    version: 0,
    departments: [],
    results: [],
    announcements: [],
    readIds: new Set(),
    dismissedIds: new Set(),
    sessionDismissedIds: new Set(),
    knownResultIds: null,
    newResultIds: new Set(),
    previousScores: new Map(),
    previousRanks: new Map(),
    previousDrawScores: new Map(),
    animatedDepts: new Set(),
    rankChanges: new Map(),
    stats: { totalEvents: 0, publishedResults: 0, publishedAnnouncements: 0, leadingDepartment: null },
    filterDept: '',
    filterType: '',
    resultSearch: '',
    deptSearch: '',
    metricFilter: 'all',
    sortBy: 'total',
    viewMode: 'standings',
    latestOnly: false,
    focusDept: (() => {
      try {
        return localStorage.getItem('sargam_focus_dept') || '';
      } catch {
        return '';
      }
    })(),
    recentActivity: [],
    fullscreen: false,
    deptOnly: false,
    drawerOpen: false,
    stream: null,
    fallbackTimer: null,
    popupQueue: [],
    activePopup: null,
    enqueuedAnnIds: new Set(),
    knownAnnVersions: null,
    enqueuedResultKeys: new Set(),
  },
};

let revealAudioEl = null;
let revealAudioUnlocked = false;

function getRevealAudio() {
  if (!revealAudioEl) {
    revealAudioEl = new Audio('/reveal.mp3');
    revealAudioEl.preload = 'auto';
  }
  return revealAudioEl;
}

function unlockRevealAudio() {
  if (revealAudioUnlocked) return;
  const audio = getRevealAudio();
  revealAudioUnlocked = true;
  try {
    const prevMuted = audio.muted;
    audio.muted = true;
    const p = audio.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = prevMuted;
      }).catch(() => {
        audio.muted = prevMuted;
        revealAudioUnlocked = false;
      });
    }
  } catch {
    revealAudioUnlocked = false;
  }
}

document.addEventListener('pointerdown', unlockRevealAudio, { capture: true, passive: true });
document.addEventListener('keydown', unlockRevealAudio, { capture: true, passive: true });

function playRevealSound() {
  try {
    const audio = getRevealAudio();
    audio.muted = false;
    audio.currentTime = 0;
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

function generateClientId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatIsoDayShort(iso) {
  const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const idx = Number(m[2]) - 1;
  if (idx < 0 || idx > 11) return '';
  return `${m[3]} ${months[idx]}`;
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

let currentSession = { role: 'guest' };
let revealObserver = null;
let scrollParallaxRaf = 0;
let scrollParallaxBound = false;

function cleanupMotionListeners() {
  if (revealObserver) {
    revealObserver.disconnect();
    revealObserver = null;
  }
  if (scrollParallaxRaf) {
    cancelAnimationFrame(scrollParallaxRaf);
    scrollParallaxRaf = 0;
  }
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const app = document.getElementById('app');

function toast(t) {
  const x = document.getElementById('toast');
  x.textContent = t;
  x.classList.add('show');
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => x.classList.remove('show'), 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body && typeof options.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = Error(data.error || 'The request could not be completed.');
    err.data = data;
    throw err;
  }
  return data;
}

function regQueryString() {
  const f = state.adminRegFilters;
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.eventId) p.set('eventId', f.eventId);
  if (f.department) p.set('department', f.department);
  if (f.semester) p.set('semester', f.semester);
  if (f.status) p.set('status', f.status);
  if (f.multiGroupOnly) p.set('multiGroupOnly', '1');
  p.set('indPage', String(f.indPage || 1));
  p.set('grpPage', String(f.grpPage || 1));
  p.set('pageSize', String(f.pageSize || 25));
  return p.toString();
}

function exportQueryString(overrideScope = null) {
  const f = state.exportFilters;
  const p = new URLSearchParams();
  p.set('scope', overrideScope || f.scope || 'all');
  if (f.eventId) p.set('eventId', f.eventId);
  if (f.department) p.set('department', f.department);
  if (f.semester) p.set('semester', f.semester);
  if (f.status) p.set('status', f.status);
  return p.toString();
}

async function fetchAdminRegistrations(redraw = true) {
  if (currentSession.role !== 'admin') return;
  const [adminRegs, preview] = await Promise.all([
    api(`/api/admin/registrations?${regQueryString()}`),
    api(`/api/admin/export/preview?${exportQueryString()}`),
  ]);
  state.adminRegistrations = adminRegs;
  state.exportPreview = preview;
  if (redraw) render();
}

async function fetchExportPreview(redraw = true) {
  if (currentSession.role !== 'admin') return;
  state.exportPreview = await api(`/api/admin/export/preview?${exportQueryString()}`);
  if (redraw) render();
}

async function refreshLive(redraw = false) {
  try {
    const [data, session] = await Promise.all([api('/api/state'), api('/api/session')]);
    state.events = data.events || [];
    state.depts = data.depts || [];
    state.results = data.results || [];
    state.announcements = data.announcements || [];
    state.groupScoringPolicy = data.groupScoringPolicy || 'split_equally';
    state.serverOnline = true;
    currentSession = session;

    const badge = document.querySelector('.preview-pill');
    if (badge) {
      badge.innerHTML = '<i></i> LIVE DATA';
      badge.classList.add('connected');
    }

    if (session.role === 'student') {
      state.profile = session.profile;
      state.registrations = await api('/api/student/registrations');
    } else if (session.role === 'admin') {
      const [students, adminRegs, exportPreview, adminResData, adminAnns, settingsData, batches, auditRows, admins] =
        await Promise.all([
          api('/api/admin/students'),
          api(`/api/admin/registrations?${regQueryString()}`),
          api(`/api/admin/export/preview?${exportQueryString()}`),
          api('/api/admin/results'),
          api('/api/admin/announcements'),
          api('/api/admin/settings'),
          api('/api/admin/import-batches'),
          api('/api/admin/audit'),
          api('/api/admin/admins'),
        ]);
      state.students = students;
      state.adminRegistrations = adminRegs;
      state.exportPreview = exportPreview;
      state.adminResults = adminResData.results || [];
      state.resultHistory = adminResData.history || [];
      state.adminAnnouncements = adminAnns || [];
      state.groupScoringPolicy = settingsData?.groupScoringPolicy || state.groupScoringPolicy;
      state.importBatches = batches;
      state.audit = auditRows;
      state.admins = admins;
    }

    await fetchLiveDashboard(false);
    updateTopActions();
    if (redraw) render();
  } catch (error) {
    state.serverOnline = false;
    console.warn('Festival data API unavailable:', error.message);
    const badge = document.querySelector('.preview-pill');
    if (badge) {
      badge.innerHTML = '<i></i> SERVER OFFLINE';
      badge.classList.remove('connected');
    }
  }
}

function formatDateTimeShort(iso) {
  if (!iso) return 'Just now';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  return dt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLiveUnreadCount() {
  return (state.live.announcements || []).filter((a) => !state.live.readIds.has(a.id)).length;
}

function getOrCreateAnnounceHost() {
  let host = document.getElementById('liveAnnounceHost');
  if (!host) {
    host = document.createElement('aside');
    host.id = 'liveAnnounceHost';
    host.className = 'announce-popup-stack';
    host.setAttribute('aria-label', 'Live announcements');
    document.body.appendChild(host);
  }
  return host;
}

function stopActiveAnnouncementTimers() {
  const cur = state.live.activePopup;
  if (!cur) return;
  if (cur.timerId) {
    clearTimeout(cur.timerId);
    cur.timerId = null;
  }
  if (cur.tickId) {
    clearInterval(cur.tickId);
    cur.tickId = null;
  }
}

function clearLivePopupPresentation() {
  stopActiveAnnouncementTimers();
  state.live.activePopup = null;
  const host = document.getElementById('liveAnnounceHost');
  if (host) host.innerHTML = '';
}

function dismissActivePopup(manual = false) {
  const cur = state.live.activePopup;
  if (!cur || cur.exiting) return;
  cur.exiting = true;
  stopActiveAnnouncementTimers();

  const itemId = cur.item.id;
  const isResult = cur.item.popKind === 'result';
  state.live.sessionDismissedIds.add(itemId);
  if (manual && !isResult) {
    persistAnnouncementState(itemId, true);
  }

  const popupEl = document.querySelector(`#liveAnnounceHost .announce-popup[data-announce-id="${CSS.escape(String(itemId))}"]`);
  const finish = () => {
    state.live.activePopup = null;
    const host = document.getElementById('liveAnnounceHost');
    if (host) host.innerHTML = '';
    if (getCurrentRoute().route !== 'admin') {
      advanceAnnouncementQueue();
    }
    const bellBtn = document.getElementById('openAnnounceDrawerBtn');
    if (bellBtn) {
      const unread = getLiveUnreadCount();
      bellBtn.innerHTML = `🔔 Announcements ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}`;
    }
  };

  if (popupEl && !prefersReducedMotion()) {
    popupEl.classList.add('is-exiting');
    setTimeout(finish, 340);
  } else {
    finish();
  }
}

function startActivePopupTimers() {
  const cur = state.live.activePopup;
  if (!cur || cur.exiting || document.visibilityState === 'hidden') return;
  stopActiveAnnouncementTimers();
  cur.startedAt = Date.now();

  cur.timerId = setTimeout(() => {
    dismissActivePopup(false);
  }, Math.max(100, cur.remainingMs));

  cur.tickId = setInterval(() => {
    if (!state.live.activePopup || state.live.activePopup.exiting) return;
    const elapsed = Date.now() - state.live.activePopup.startedAt;
    const left = Math.max(0, state.live.activePopup.remainingMs - elapsed);
    const bar = document.querySelector('#liveAnnounceHost .announce-timer-bar > i');
    if (bar) bar.style.width = `${Math.max(0, (left / 15000) * 100)}%`;
  }, 150);
}

function pauseActivePopupTimers() {
  const cur = state.live.activePopup;
  if (!cur || !cur.startedAt || cur.exiting) return;
  const elapsed = Date.now() - cur.startedAt;
  cur.remainingMs = Math.max(0, cur.remainingMs - elapsed);
  cur.startedAt = 0;
  stopActiveAnnouncementTimers();
}

function advanceAnnouncementQueue() {
  const curRoute = getCurrentRoute().route;
  if (curRoute === 'admin') {
    clearLivePopupPresentation();
    return;
  }
  if (state.live.activePopup || !state.live.popupQueue.length) return;

  let next = null;
  while (state.live.popupQueue.length) {
    const candidate = state.live.popupQueue.shift();
    if (!candidate) continue;
    if (curRoute !== 'live' && !candidate.freshPublish) {
      if (candidate.popKind !== 'result') {
        // Defer non-fresh unread announcements until user opens /live
        state.live.enqueuedAnnIds.delete(candidate.id);
      }
      continue;
    }
    if (state.live.dismissedIds.has(candidate.id) || state.live.sessionDismissedIds.has(candidate.id)) continue;
    next = candidate;
    break;
  }
  if (!next) return;

  state.live.activePopup = {
    item: next,
    remainingMs: 15000,
    startedAt: 0,
    timerId: null,
    tickId: null,
    exiting: false,
  };

  const host = getOrCreateAnnounceHost();

  if (next.popKind === 'result') {
    const res = next.result || {};
    const placements = (res.placements || []).slice().sort((a, b) => Number(a.position) - Number(b.position));
    const winnerRows = placements.slice(0, 4).map((p) => {
      const who =
        p.registrationKind === 'team'
          ? `${p.teamName || 'Team'}`
          : `${p.studentName || 'Student'}${p.chessNumber ? ` (#${p.chessNumber})` : ''}`;
      const dept = p.department || (Array.isArray(p.departments) ? p.departments.join('/') : '') || '';
      return `<div class="result-popup-row">
        <span class="result-popup-pos">${esc(p.label || `${p.position}`)}</span>
        <span class="result-popup-who">${esc(who)}${dept ? ` <small>· ${esc(dept)}</small>` : ''}</span>
        <strong class="result-popup-pts">+${Number(p.points || 0)}</strong>
      </div>`;
    }).join('');
    const allocs = (res.departmentAllocations || [])
      .map((a) => `${esc(a.department)} +${a.points}`)
      .join(' · ');

    host.innerHTML = `<div class="announce-popup priority-result" data-announce-id="${esc(next.id)}" role="status" aria-live="polite">
      <div class="announce-popup-head">
        <div class="inline-actions" style="gap:6px">
          <span class="priority-badge result">🏆 RESULT PUBLISHED</span>
          <span class="priority-badge">${esc((res.eventType || 'Event').toUpperCase())}</span>
        </div>
        <button type="button" class="button-text" data-dismiss-popup="${esc(next.id)}" aria-label="Dismiss result notification" style="padding:2px 6px;font-size:14px">✕</button>
      </div>
      <h4>${esc(res.event || 'Event Results')}</h4>
      ${winnerRows ? `<div class="result-popup-winners">${winnerRows}</div>` : '<p>Results have been officially published.</p>'}
      ${allocs ? `<p class="result-popup-allocs">${allocs}</p>` : ''}
      <div class="announce-popup-foot">
        <span>${esc(formatDateTimeShort(res.publishedAt))}</span>
        <a class="text-link" href="/live" data-route="live">Live Standings →</a>
      </div>
      <div class="announce-timer-bar" aria-hidden="true"><i style="width:100%"></i></div>
    </div>`;
  } else {
    const safeUrl = next.attachmentUrl && /^https?:\/\/|^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(next.attachmentUrl) ? next.attachmentUrl : '';
    const isImg =
      safeUrl &&
      (/\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(safeUrl) || /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(safeUrl));

    host.innerHTML = `<div class="announce-popup priority-${esc(next.priority || 'general')}" data-announce-id="${esc(next.id)}" role="status" aria-live="polite">
      <div class="announce-popup-head">
        <span class="priority-badge ${esc(next.priority || 'general')}">${esc((next.priority || 'general').toUpperCase())}</span>
        <button type="button" class="button-text" data-dismiss-popup="${esc(next.id)}" aria-label="Dismiss announcement" style="padding:2px 6px;font-size:14px">✕</button>
      </div>
      <h4>${esc(next.title)}</h4>
      <p>${esc(next.content)}</p>
      ${
        safeUrl
          ? isImg
            ? `<img class="announce-img" src="${esc(safeUrl)}" alt="${esc(next.title)}" loading="lazy">`
            : `<a class="text-link" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Open attachment ↗</a>`
          : ''
      }
      <div class="announce-popup-foot">
        <span>${esc(formatDateTimeShort(next.publishedAt || next.createdAt))}</span>
        <button type="button" class="button-text" data-read-popup="${esc(next.id)}">${state.live.readIds.has(next.id) ? 'Read ✓' : 'Mark read'}</button>
      </div>
      <div class="announce-timer-bar" aria-hidden="true"><i style="width:100%"></i></div>
    </div>`;
  }

  playRevealSound();
  startActivePopupTimers();
}

function enqueueLiveAnnouncements(announcements, prioritizeNewId = null, newlyPublishedIds = new Set()) {
  const curRoute = getCurrentRoute().route;
  if (curRoute === 'admin') return;
  for (const a of announcements || []) {
    if (!a) continue;
    const isFresh = a.id === prioritizeNewId || newlyPublishedIds.has(a.id);
    if (curRoute !== 'live' && !isFresh) continue;
    if (state.live.dismissedIds.has(a.id) || state.live.sessionDismissedIds.has(a.id)) continue;
    if (state.live.activePopup?.item?.id === a.id) continue;
    if (state.live.enqueuedAnnIds.has(a.id) && !isFresh) continue;
    state.live.enqueuedAnnIds.add(a.id);
    const entry = { ...a, popKind: 'announcement', freshPublish: isFresh };
    if (isFresh) {
      state.live.popupQueue.unshift(entry);
    } else {
      state.live.popupQueue.push(entry);
    }
  }
  advanceAnnouncementQueue();
}

function enqueueLiveResults(resultsList = []) {
  if (getCurrentRoute().route === 'admin') return;
  for (const r of resultsList) {
    if (!r) continue;
    const resKey = `res:${r.eventId || r.id}:${r.publishedAt || ''}`;
    if (state.live.sessionDismissedIds.has(resKey) || state.live.enqueuedResultKeys.has(resKey)) continue;
    if (state.live.activePopup?.item?.id === resKey) continue;
    state.live.enqueuedResultKeys.add(resKey);
    state.live.popupQueue.unshift({
      id: resKey,
      popKind: 'result',
      freshPublish: true,
      result: r,
    });
  }
  advanceAnnouncementQueue();
}

async function persistAnnouncementState(id, dismissed = false) {
  state.live.readIds.add(id);
  if (dismissed) state.live.sessionDismissedIds.add(id);
  try {
    await api(`/api/announcements/${encodeURIComponent(id)}/state`, {
      method: 'POST',
      body: JSON.stringify({ dismissed }),
    });
    if (dismissed && currentSession.role === 'student') state.live.dismissedIds.add(id);
  } catch {}
}

async function fetchLiveDashboard(redrawIfOnLive = true, highlightNew = false, meta = {}) {
  try {
    const payload = await api('/api/live');
    const prevKnown = state.live.knownResultIds;
    const prevResVersions = state.live.knownResultVersions;
    const nextResultIds = new Set((payload.results || []).map((r) => String(r.eventId || r.id)));
    const nextResVersions = new Map(
      (payload.results || []).map((r) => [String(r.eventId || r.id), String(r.publishedAt || r.id)])
    );
    const freshResultsToPop = [];
    if (prevKnown instanceof Set) {
      for (const r of payload.results || []) {
        const key = String(r.eventId || r.id);
        const ver = String(r.publishedAt || r.id);
        const isNew = !prevKnown.has(key);
        const isUpdated =
          meta.type === 'results_updated' &&
          ((meta.eventId && String(meta.eventId) === String(r.eventId)) ||
            (prevResVersions instanceof Map && prevResVersions.get(key) !== ver));
        if (isNew || isUpdated) {
          if (highlightNew || isNew) state.live.newResultIds.add(key);
          freshResultsToPop.push(r);
        }
      }
    }
    state.live.knownResultIds = nextResultIds;
    state.live.knownResultVersions = nextResVersions;

    const animSet = new Set();
    const shiftMap = new Map();
    const drawPrevMap = new Map();
    for (const d of payload.departments || []) {
      const prevScore = state.live.previousScores.get(d.code);
      const prevRank = state.live.previousRanks.get(d.code);
      if (prevScore !== undefined && Number(prevScore) !== Number(d.totalPoints)) {
        animSet.add(d.code);
        drawPrevMap.set(d.code, Number(prevScore));
      }
      if (prevRank !== undefined && prevRank !== d.rank) {
        shiftMap.set(d.code, prevRank - d.rank);
      }
      state.live.previousScores.set(d.code, Number(d.totalPoints));
      state.live.previousRanks.set(d.code, d.rank);
    }
    if (animSet.size) {
      state.live.animatedDepts = animSet;
      state.live.previousDrawScores = drawPrevMap;
    }
    if (shiftMap.size) state.live.rankChanges = shiftMap;

    state.live.version = payload.version || state.live.version;
    state.live.updatedAt = payload.updatedAt || new Date().toISOString();
    state.live.departments = payload.departments || [];
    state.live.results = payload.results || [];
    state.live.recentActivity = payload.recentActivity || [];
    state.live.announcements = payload.announcements || [];
    state.live.stats = payload.stats || state.live.stats;
    state.groupScoringPolicy = payload.groupScoringPolicy || state.groupScoringPolicy;
    state.depts = payload.departments || state.depts;
    state.results = payload.results || state.results;
    state.announcements = payload.announcements || state.announcements;

    if (currentSession.role === 'student') {
      state.live.readIds = new Set(payload.readAnnouncementIds || []);
      state.live.dismissedIds = new Set(payload.dismissedAnnouncementIds || []);
    }

    const prevAnnVersions = state.live.knownAnnVersions;
    const nextAnnVersions = new Map(
      (state.live.announcements || []).map((a) => [a.id, String(a.publishedAt || a.createdAt || a.id)])
    );
    const newlyPublishedAnnIds = new Set();
    if (prevAnnVersions instanceof Map) {
      for (const a of state.live.announcements || []) {
        if (!prevAnnVersions.has(a.id) || prevAnnVersions.get(a.id) !== String(a.publishedAt || a.createdAt || a.id)) {
          newlyPublishedAnnIds.add(a.id);
          state.live.sessionDismissedIds.delete(a.id);
          state.live.enqueuedAnnIds.delete(a.id);
        }
      }
    }
    state.live.knownAnnVersions = nextAnnVersions;

    if (meta.type === 'announcement_published' && meta.announcementId) {
      state.live.sessionDismissedIds.delete(meta.announcementId);
      state.live.enqueuedAnnIds.delete(meta.announcementId);
      newlyPublishedAnnIds.add(meta.announcementId);
    }
    if (meta.type === 'announcement_deleted' && meta.announcementId) {
      state.live.popupQueue = state.live.popupQueue.filter((a) => a.id !== meta.announcementId);
      if (state.live.activePopup?.item?.id === meta.announcementId) dismissActivePopup(false);
    }
    if (freshResultsToPop.length) {
      enqueueLiveResults(freshResultsToPop);
    }
    enqueueLiveAnnouncements(state.live.announcements, meta.announcementId || null, newlyPublishedAnnIds);

    if (redrawIfOnLive) render();
  } catch (err) {
    console.warn('Live dashboard fetch failed:', err.message);
  }
}

function connectLiveStream() {
  if (typeof EventSource === 'undefined') {
    state.live.status = 'reconnecting';
    return;
  }
  if (state.live.stream) {
    try {
      state.live.stream.close();
    } catch {}
  }
  const setLiveStatus = (status) => {
    state.live.status = status;
    const pill = document.getElementById('liveStatusPill');
    if (pill) {
      pill.className = `live-status-pill ${status === 'connected' ? 'connected' : status === 'offline' ? 'offline' : 'reconnecting'}`;
      pill.innerHTML = `<i></i> ${status === 'connected' ? 'LIVE STREAM' : status === 'offline' ? 'OFFLINE' : 'RECONNECTING'}`;
    }
  };

  setLiveStatus(navigator.onLine ? 'connecting' : 'offline');
  const es = new EventSource('/api/live/stream');
  state.live.stream = es;

  es.addEventListener('connected', (ev) => {
    let info = {};
    try {
      info = JSON.parse(ev.data || '{}');
    } catch {}
    setLiveStatus('connected');
    if (state.live.fallbackTimer) {
      clearInterval(state.live.fallbackTimer);
      state.live.fallbackTimer = null;
    }
    if (info.mode === 'poll') {
      state.live.pollOnly = true;
      try {
        es.close();
      } catch {}
      state.live.stream = null;
      state.live.fallbackTimer = setInterval(() => {
        if (navigator.onLine && document.visibilityState === 'visible') {
          fetchLiveDashboard(getCurrentRoute().route === 'live', true);
        }
      }, 12000);
    }
  });

  es.addEventListener('live_update', async (ev) => {
    setLiveStatus('connected');
    let meta = {};
    try {
      meta = JSON.parse(ev.data || '{}');
    } catch {}
    await fetchLiveDashboard(true, meta.type === 'results_updated', meta);
  });

  es.onerror = () => {
    if (state.live.pollOnly) return;
    setLiveStatus(navigator.onLine ? 'reconnecting' : 'offline');
    if (!state.live.fallbackTimer) {
      state.live.fallbackTimer = setInterval(() => {
        if (navigator.onLine && document.visibilityState === 'visible') {
          fetchLiveDashboard(getCurrentRoute().route === 'live', true);
        }
      }, 15000);
    }
  };
}

function getCurrentRoute() {
  const cleanPath = location.pathname.replace(/\/+$/, '') || '/';
  if (cleanPath === '/live' && (!location.hash || location.hash === '#live')) {
    return { route: 'live', parts: ['live'] };
  }
  const hash = location.hash.slice(1) || 'home';
  const parts = hash.split('/');
  return { route: parts[0] || 'home', parts };
}

function navigateTo(target) {
  if (target === '/live' || target === '#live') {
    state.navDepth += 1;
    history.pushState({ sargam: true, depth: state.navDepth }, '', '/live#live');
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const cleanHash = target.startsWith('#') ? target : `#${target}`;
  state.navDepth += 1;
  if (location.pathname !== '/') {
    history.pushState({ sargam: true, depth: state.navDepth }, '', `/${cleanHash}`);
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  location.hash = cleanHash;
}

function confirmDiscardIfDirty() {
  if (!state.dirtyModal) return true;
  return window.confirm('You have unsaved changes in this form. Discard them and continue?');
}

function backNavBar(label = 'Back', fallback = '#home') {
  return `<div class="back-nav-bar">
    <button type="button" class="back-btn" data-back-nav="${esc(fallback)}" aria-label="${esc(label)}">
      <span aria-hidden="true">←</span><span>${esc(label)}</span>
    </button>
  </div>`;
}

function goBack(fallback = '#home') {
  if (!confirmDiscardIfDirty()) return;
  closeModal(true);
  if (state.navDepth > 0 && window.history.length > 1) {
    state.navDepth = Math.max(0, state.navDepth - 1);
    window.history.back();
    return;
  }
  navigateTo(fallback);
}

function updateTopActions() {
  const cta = document.querySelector('.top-actions a.button');
  if (!cta) return;
  if (currentSession.role === 'student' && state.profile?.chessNumber) {
    cta.href = '#dashboard';
    cta.innerHTML = `Chess #${esc(state.profile.chessNumber)} · ${esc(state.profile.name.split(' ')[0])} <span>↗</span>`;
  } else if (currentSession.role === 'admin') {
    cta.href = '#admin';
    cta.innerHTML = 'Admin workspace <span>↗</span>';
  } else {
    cta.href = '#login';
    cta.innerHTML = 'Student sign in <span>↗</span>';
  }
}

const MAX_IND_ONSTAGE = 3;
const MAX_GROUP_PARTICIPATION = 2;
const IND_ONSTAGE_LIMIT_MSG =
  'Participation limit reached! Each student can register for a maximum of 3 individual on-stage events.';
const GROUP_LIMIT_MSG =
  'Group participation limit reached! Each student can participate in a maximum of 2 group events.';

function getStudentParticipationStats() {
  const active = state.registrations.filter((r) => r.status === 'Confirmed');
  const indOnStage = active.filter((r) => r.type === 'Individual' && r.mode === 'On-Stage').length;
  const indOffStage = active.filter((r) => r.type === 'Individual' && r.mode === 'Off-Stage').length;
  const groups = active.filter((r) => r.type === 'Group').length;
  return {
    indOnStage,
    indOffStage,
    groups,
    activeCount: active.length,
    remIndOnStage: Math.max(0, MAX_IND_ONSTAGE - indOnStage),
    remGroup: Math.max(0, MAX_GROUP_PARTICIPATION - groups),
    indOnStageLimitReached: indOnStage >= MAX_IND_ONSTAGE,
    groupLimitReached: groups >= MAX_GROUP_PARTICIPATION,
  };
}

function eventCard(e) {
  let quotaBadge = '';
  if (currentSession.role === 'student') {
    const stats = getStudentParticipationStats();
    const alreadyReg = state.registrations.some((r) => r.eventId === e.id && r.status === 'Confirmed');
    if (alreadyReg) {
      quotaBadge = '<span class="status" style="font-size:9px">Registered</span>';
    } else if (e.type === 'Individual' && e.mode === 'On-Stage') {
      quotaBadge = stats.indOnStageLimitReached
        ? '<span class="status cancelled" style="font-size:9px">Limit reached (3/3)</span>'
        : `<span class="tag gray" style="font-size:9px">${stats.remIndOnStage} of 3 left</span>`;
    } else if (e.type === 'Individual' && e.mode === 'Off-Stage') {
      quotaBadge = '<span class="tag gold" style="font-size:9px">Unlimited</span>';
    } else if (e.type === 'Group') {
      quotaBadge = stats.groupLimitReached
        ? '<span class="status cancelled" style="font-size:9px">Group limit reached (2/2)</span>'
        : `<span class="tag gray" style="font-size:9px">${stats.remGroup} of 2 group slots</span>`;
    }
  }
  return `<article class="event-card">
    <div class="event-top">
      <span class="tag ${e.mode === 'Off-Stage' ? 'gold' : ''}">${esc(e.type)}</span>
      <span class="tag gray">${esc(e.mode)}</span>
      ${quotaBadge}
      <span class="event-icon">${esc(e.icon || '✳')}</span>
    </div>
    <h3>${esc(e.name)}</h3>
    <p>${esc(e.desc)}</p>
    <div class="event-bottom">
      <span>${esc(e.date)} · ${esc(e.venue)}</span>
      <a href="#event/${esc(e.id)}" class="text-link">Details ↗</a>
    </div>
  </article>`;
}

function rankedDepartments(list = state.depts) {
  let rank = 0;
  let last = null;
  return (list || [])
    .slice()
    .map((d) => {
      const individualPoints = Number(d.individualPoints ?? 0);
      const groupPoints = Number(d.groupPoints ?? 0);
      const totalPoints = Number(d.totalPoints ?? d.points ?? individualPoints + groupPoints);
      return { ...d, individualPoints, groupPoints, totalPoints, points: totalPoints };
    })
    .sort(
      (a, b) =>
        b.totalPoints - a.totalPoints ||
        b.individualPoints - a.individualPoints ||
        b.groupPoints - a.groupPoints ||
        String(a.code).localeCompare(String(b.code))
    )
    .map((d, i) => {
      if (i === 0 || d.totalPoints !== last) rank = i + 1;
      last = d.totalPoints;
      return { ...d, rank };
    });
}

function leaderboard() {
  const depts = rankedDepartments();
  const topScore = Math.max(1, ...depts.map((d) => Number(d.totalPoints || 0)));
  return `<div class="leaderboard-preview scoreboard-preview leaderboard-flow-surface">
    <div class="scoreboard-preview-top">
      <span class="section-kicker" style="margin:0">DEPARTMENT LEADERBOARD</span>
      <span class="tag ${state.results.length ? 'gold' : 'gray'}">${state.results.length ? 'LIVE STANDINGS' : 'AWAITING RESULTS'}</span>
    </div>
    <header><span>Pos</span><span>Department</span><span>Ind</span><span>Grp</span><span>Pts</span></header>
    ${
      depts.length
        ? depts
            .map((d) => {
              const hasPts = Number(d.totalPoints || 0) > 0;
              const pct = hasPts ? Math.max(8, Math.round((d.totalPoints / topScore) * 100)) : 0;
              const rankClass = hasPts
                ? d.rank === 1
                  ? 'first'
                  : d.rank === 2
                    ? 'second'
                    : d.rank === 3
                      ? 'third'
                      : ''
                : '';
              return `<div class="leader-row leader-anim-row ${d.rank === 1 && hasPts ? 'leader-top-row' : ''}" data-dept-row="${esc(d.code)}">
                <span class="rank ${rankClass}">${String(d.rank).padStart(2, '0')}</span>
                <span class="dept-name">${esc(d.name)}<small>${esc(d.code)}</small>
                  ${
                    pct > 0
                      ? `<span class="dept-progress-track" style="display:block"><span class="dept-progress-fill" style="display:block;width:${pct}%"></span></span>`
                      : ''
                  }
                </span>
                <span class="points score-sub">${d.individualPoints}</span>
                <span class="points score-sub">${d.groupPoints}</span>
                <span class="points score-total" data-anim-dept="${esc(d.code)}" data-anim-score="${d.totalPoints}">${d.totalPoints}</span>
              </div>`;
            })
            .join('')
        : '<div class="place-note" style="padding:20px 0">No departments configured yet.</div>'
    }
    <div class="place-note">${state.results.length ? 'Published festival scores (Ind + Grp = Total)' : 'All departments stand ready for first published results'}</div>
  </div>`;
}

function home() {
  const announcementsMarkup = state.announcements.length
    ? state.announcements
        .slice(0, 3)
        .map(
          (a) => `<div class="announce-card">
            <div class="announce-date">${esc((a.created_at || '').slice(0, 10))}</div>
            <div><h3>${esc(a.title)}</h3><p>${esc(a.content)}</p></div>
          </div>`
        )
        .join('')
    : '<div class="announce-card"><div class="announce-date">FESTIVAL</div><div><h3>Announcements</h3><p>Updates from the coordination team will appear here.</p></div></div>';

  return `<section class="hero">
    <div class="hero-heritage-layer" aria-hidden="true"></div>
    <div class="hero-grain-layer" aria-hidden="true"></div>
    <div class="hero-particles" aria-hidden="true">
      <span class="hero-mote" style="--mx:14%;--my:24%;--md:21s;--mdelay:-4s"></span>
      <span class="hero-mote" style="--mx:42%;--my:78%;--md:25s;--mdelay:-11s"></span>
      <span class="hero-mote" style="--mx:61%;--my:18%;--md:19s;--mdelay:-7s"></span>
      <span class="hero-mote" style="--mx:84%;--my:64%;--md:24s;--mdelay:-2s"></span>
      <span class="hero-mote" style="--mx:31%;--my:52%;--md:27s;--mdelay:-15s"></span>
    </div>
    <div class="hero-copy">
      <div class="hero-org-strip" aria-label="Hosted by SCTCE, SCT Students Union and College Union Kalolsavam">
        <img src="${LOGO_URLS.college}" alt="Sree Chitra Thirunal College of Engineering" class="logo-ivory hero-college-logo">
        <span class="crest-divider" aria-hidden="true"></span>
        <img src="${LOGO_URLS.union}" alt="SCT Students Union 2026-27" class="logo-union hero-union-logo">
        <span class="crest-divider" aria-hidden="true"></span>
        <img src="${LOGO_URLS.kalolstav}" alt="College Union Kalolsavam 2027" class="logo-ivory hero-kalolstav-logo">
      </div>
      <h1><span class="word-mask"><span class="word-reveal" style="--wi:0">Where</span></span> <span class="word-mask"><span class="word-reveal" style="--wi:1">art</span></span> <span class="word-mask"><span class="word-reveal" style="--wi:2">finds</span></span><br><span class="word-mask"><span class="word-reveal" style="--wi:3">its</span></span> <span class="word-mask"><span class="word-reveal" style="--wi:4"><em>rhythm.</em></span></span></h1>
      <p class="hero-sub-reveal">Five days of music, movement and imagination. Come share what you make — and discover what others create.</p>
      <div class="hero-cta">
        <a class="button" href="#events">Explore events <span>→</span></a>
        <a class="button button-outline" href="${currentSession.role === 'student' ? '#dashboard' : '#login'}">Student portal <span>↗</span></a>
      </div>
      <div class="hero-meta">
        <div><strong>28 NOV — 02 DEC</strong>Five days of expression</div>
        <div><strong>SCTCE CAMPUS</strong>Pappanamcode, Trivandrum</div>
      </div>
    </div>
    <div class="hero-art">
      <div class="art-orbit-outer" aria-hidden="true"></div>
      <div class="hero-stamp">ARTS<br>FESTIVAL<br>2026</div>
      <div class="art-halo"><img src="${LOGO_URLS.fest}" alt="Sargam Chitram Thalam official logo" class="art-flower hero-fest-emblem"></div>
      <span class="art-caption">SARGAM · CHITRAM · THALAM</span>
    </div>
  </section>
  <div class="ticker"><span>Music</span><b>✳</b><span>Movement</span><b>✳</b><span>Stories</span><b>✳</b><span>Expression</span><b>✳</b><span>Community</span></div>
  <section class="section">
    <div class="section-head">
      <div><div class="section-kicker">MAKE YOUR MOMENT</div><h2>Find your stage.</h2></div>
      <a href="#events" class="text-link">All events <span>↗</span></a>
    </div>
    <div class="events-grid">${
      state.events.length
        ? state.events.slice(0, 3).map(eventCard).join('')
        : '<div class="empty-state">No events have been published yet. Administrators can create events from the admin portal.</div>'
    }</div>
  </section>
  <section class="split-section">
    <div class="split-inner">
      <div>
        <div class="section-kicker">THE FESTIVAL BOARD</div>
        <h2 style="font:500 38px var(--serif);margin:11px 0">Every point tells a story.</h2>
        <p style="font-size:12px;line-height:1.8;color:var(--muted);max-width:360px">Follow the department leaderboard as results are reviewed and published by the festival team.</p>
        <a href="#leaderboard" class="text-link">See the leaderboard <span>↗</span></a>
        <div style="margin-top:24px">${announcementsMarkup}</div>
      </div>
      <div>${leaderboard()}</div>
    </div>
  </section>`;
}

function eventsPage() {
  return `<div class="page-wrap">
    ${backNavBar('Back', '#home')}
    <div class="page-title">
      <div>
        <div class="section-kicker">THE FESTIVAL PROGRAMME</div>
        <h1>Explore events</h1>
        <p>Find your kind of stage. Registration dates, team size limits, and eligibility are on each page.</p>
      </div>
      <span class="tag gold">${state.events.length} EVENTS</span>
    </div>
    <div class="filters">
      <input id="eventSearch" class="search" placeholder="Search events…" aria-label="Search events">
      <select id="typeFilter" class="select-filter" aria-label="Filter by event type">
        <option value="">All event types</option>
        <option>Individual</option>
        <option>Group</option>
      </select>
      <select id="modeFilter" class="select-filter" aria-label="Filter by mode">
        <option value="">On-stage & off-stage</option>
        <option>On-Stage</option>
        <option>Off-Stage</option>
      </select>
      <select id="statusFilter" class="select-filter" aria-label="Filter by registration status">
        <option value="">All registration</option>
        <option>Open</option>
        <option>Closed</option>
        <option>Completed</option>
      </select>
      <span class="filter-count" id="filterCount"></span>
    </div>
    <div class="event-list" id="eventList">${
      state.events.length
        ? state.events.map(eventCard).join('')
        : '<div class="empty-state">No events available right now.</div>'
    }</div>
  </div>`;
}

function eventDetail(id) {
  const e = state.events.find((x) => x.id === id);
  if (!e) {
    return `<div class="page-wrap"><div class="empty-state">This event could not be found. <a class="text-link" href="#events">Browse all events</a></div></div>`;
  }
  state.activeEvent = id;
  const stats = currentSession.role === 'student' ? getStudentParticipationStats() : null;
  const existingReg =
    currentSession.role === 'student'
      ? state.registrations.find((r) => r.eventId === e.id && r.status === 'Confirmed')
      : null;

  let limitText = 'Sign in with your college record to check your Chess Number and participation quota.';
  let blockedReason = '';
  if (stats) {
    if (e.type === 'Individual' && e.mode === 'On-Stage') {
      if (stats.indOnStageLimitReached && !existingReg) {
        blockedReason = IND_ONSTAGE_LIMIT_MSG;
        limitText = `<strong style="color:var(--danger)">${esc(IND_ONSTAGE_LIMIT_MSG)}</strong> (Registered: ${stats.indOnStage} / 3)`;
      } else {
        limitText = `<strong>Individual On-Stage quota:</strong> ${stats.indOnStage} / 3 registered (${stats.remIndOnStage} remaining).`;
      }
    } else if (e.type === 'Individual' && e.mode === 'Off-Stage') {
      limitText = `<strong>Individual Off-Stage event:</strong> Unlimited registrations allowed (${stats.indOffStage} currently registered). Your Chess No.: <strong>#${esc(state.profile.chessNumber)}</strong>.`;
    } else if (e.type === 'Group') {
      if (stats.groupLimitReached && !existingReg) {
        blockedReason = GROUP_LIMIT_MSG;
        limitText = `<strong style="color:var(--danger)">${esc(GROUP_LIMIT_MSG)}</strong> (Registered as leader or member: ${stats.groups} / 2)`;
      } else {
        limitText = `<strong>Group Event quota:</strong> ${stats.groups} / 2 registered (${stats.remGroup} remaining, counted across all teams as leader or member).`;
      }
    }
  }

  const disableReg = e.status !== 'Open' || Boolean(blockedReason);

  return `<div class="page-wrap">
    ${backNavBar('Back to Events', '#events')}
    <div class="section-kicker"><a href="#events">EVENTS</a> &nbsp; / &nbsp; EVENT DETAILS</div>
    <div class="event-detail" style="margin-top:18px">
      <article class="detail-main">
        <div class="event-top">
          <span class="tag">${esc(e.type)}</span>
          <span class="tag gold">${esc(e.mode)}</span>
        </div>
        <h2>${esc(e.name)}</h2>
        <p>${esc(e.desc)}</p>
        <div class="detail-facts">
          <div class="fact">DATE<strong>${esc(e.date)}</strong></div>
          <div class="fact">VENUE<strong>${esc(e.venue)}</strong></div>
          <div class="fact">ELIGIBILITY<strong>${esc(e.eligible)}</strong></div>
          <div class="fact">REGISTRATION<strong>${esc(e.status)}</strong></div>
        </div>
        <h3 style="font:500 21px var(--serif)">Event rules</h3>
        ${(e.rules || []).map((r, i) => `<div class="rule-line"><span style="color:var(--gold);margin-right:10px">0${i + 1}</span>${esc(r)}</div>`).join('')}
      </article>
      <aside class="detail-side">
        <div class="section-kicker">TAKE PART</div>
        <h3>Save your place.</h3>
        <div class="rule-line">Category <strong style="float:right;color:var(--text)">${esc(e.type)} · ${esc(e.mode)}</strong></div>
        <div class="rule-line">Registration deadline <strong style="float:right;color:var(--text)">${esc(e.deadline || 'Open until event')}</strong></div>
        ${
          e.type === 'Group'
            ? `<div class="rule-line">Team size <strong style="float:right;color:var(--text)">${esc(e.minTeamSize)}–${esc(e.maxTeamSize)} members</strong></div>`
            : ''
        }
        <div class="rule-line">Cancellation <strong style="float:right;color:var(--text)">${e.allowCancel ? 'Permitted while open' : 'Not permitted'}</strong></div>
        <div class="limit-note">${limitText}</div>
        ${
          existingReg
            ? `<div class="demo-warning" style="margin-top:13px">You are already registered (${esc(existingReg.id)}). <a class="text-link" href="#registrations">Manage registrations ↗</a></div>`
            : `<button class="button" data-register="${esc(e.id)}" ${disableReg ? 'disabled style="opacity:.5;cursor:not-allowed"' : ''}>
                ${blockedReason ? 'Category limit reached' : e.status !== 'Open' ? 'Registration closed' : e.type === 'Group' ? 'Create team with Chess Numbers' : 'Register individually'} <span>→</span>
               </button>`
        }
        <p class="help-note" style="color:var(--muted)">${blockedReason ? esc(blockedReason) : 'Validated live against your student record and festival limits.'}</p>
      </aside>
    </div>
  </div>`;
}

function policyLabelText(policy) {
  if (policy === 'each_represented_department') return 'Full placement points credited to every represented department in winning teams.';
  if (policy === 'team_leader_department') return "Full placement points credited to each winning team leader's department.";
  return 'Group placement points are split equally across participating departments.';
}

function rankMovementBadgeHtml(d, liveShift = 0) {
  if (liveShift > 0) return `<span class="move-pill up">↑ ${liveShift} position${liveShift > 1 ? 's' : ''}</span>`;
  if (liveShift < 0) return `<span class="move-pill down">↓ ${Math.abs(liveShift)} position${Math.abs(liveShift) > 1 ? 's' : ''}</span>`;
  if (d.rankMovement === 'up' && d.rankDelta > 0) {
    return `<span class="move-pill up">↑ ${d.rankDelta} position${d.rankDelta > 1 ? 's' : ''}</span>`;
  }
  if (d.rankMovement === 'down' && d.rankDelta < 0) {
    return `<span class="move-pill down">↓ ${Math.abs(d.rankDelta)} position${Math.abs(d.rankDelta) > 1 ? 's' : ''}</span>`;
  }
  if (d.rankMovement === 'new') return '<span class="move-pill new">NEW RANK</span>';
  if (d.rankMovement === 'same') return '<span class="move-pill">— No change</span>';
  return '';
}

function leaderboardRowsWithBreakdown(depts, options = {}) {
  const { animate = false, showArenaDetails = false, maxMetricValue = null } = options;
  const colSpan = showArenaDetails ? 7 : 6;
  if (!depts.length) {
    return `<tr><td colspan="${colSpan}" style="text-align:center;padding:30px;color:var(--muted)">No departments match these filters yet.</td></tr>`;
  }
  const topScore = Math.max(1, maxMetricValue ?? Math.max(...depts.map((d) => Number(d.totalPoints || 0))));
  const pinnedCode = (state.live.focusDept || '').toUpperCase();

  return depts
    .map((d) => {
      const expanded = state.expandedDeptCodes.has(d.code);
      const contribs = d.contributions || [];
      const rankHistory = d.rankHistory || [];
      const liveShift = state.live.rankChanges.get(d.code) || 0;
      const movePill = showArenaDetails ? rankMovementBadgeHtml(d, liveShift) : '';
      const shiftHtml =
        !showArenaDetails && animate && liveShift !== 0
          ? `<span class="rank-shift ${liveShift > 0 ? 'up' : 'down'}">${liveShift > 0 ? `▲${liveShift}` : `▼${Math.abs(liveShift)}`}</span>`
          : '';
      const changed = animate && state.live.animatedDepts.has(d.code);
      const scoreClass = changed ? 'live-score-pop' : '';
      const pct = d.totalPoints > 0 ? Math.max(6, Math.round((d.totalPoints / topScore) * 100)) : 0;
      const tierClass =
        d.totalPoints > 0
          ? d.rank === 1
            ? 'tier-gold leader-top-row'
            : d.rank === 2
              ? 'tier-silver'
              : d.rank === 3
                ? 'tier-bronze'
                : ''
          : '';
      const crestClass =
        showArenaDetails && d.totalPoints > 0
          ? d.rank === 1
            ? 'gold-crest'
            : d.rank === 2
              ? 'silver-crest'
              : d.rank === 3
                ? 'bronze-crest'
                : ''
          : d.rank === 1
            ? 'first'
            : d.rank === 2
              ? 'second'
              : d.rank === 3
                ? 'third'
                : '';
      const isPinned = pinnedCode && pinnedCode === String(d.code).toUpperCase();

      const isZero = Number(d.totalPoints || 0) <= 0;
      return `<tr class="leader-anim-row ${showArenaDetails ? 'leaderboard-row-clickable' : ''} ${isZero ? 'row-zero-pts' : 'row-has-pts'} ${tierClass} ${isPinned ? 'row-pinned' : ''} ${changed ? 'row-score-changed' : ''}" data-dept-row="${esc(d.code)}" ${showArenaDetails ? `data-toggle-dept-row="${esc(d.code)}"` : ''}>
        <td class="col-rank-cell">
          <div class="rank-cell-inner">
            <span class="rank ${crestClass}">${String(d.rank).padStart(2, '0')}</span>
            ${shiftHtml}${movePill}
          </div>
        </td>
        <td class="col-dept-cell">
          <div class="dept-cell-stack">
            <div class="dept-title-line">
              <span class="dept-primary-name" title="${esc(d.name)}">${esc(d.name)}</span>
              ${showArenaDetails ? `<span class="mobile-total-inline"><strong data-anim-dept="${esc(d.code)}" data-anim-score="${d.totalPoints}">${d.totalPoints}</strong> <small>pts</small></span>` : ''}
            </div>
            <div class="dept-abbr-line">
              <span class="dept-abbr-code">${esc(d.code)}</span>
              ${
                showArenaDetails
                  ? `<button type="button" class="dept-pin-btn ${isPinned ? 'pinned' : ''}" data-pin-dept="${esc(d.code)}" title="${isPinned ? 'Pinned department' : 'Focus / Pin department'}" aria-label="Pin ${esc(d.code)}">${isPinned ? '★' : '☆'}</button>`
                  : ''
              }
            </div>
            ${
              pct > 0
                ? `<div class="dept-progress-track arena-progress-track"><div class="dept-progress-fill" style="width:${pct}%"></div></div>`
                : '<div class="dept-progress-track arena-progress-track is-empty"><div class="dept-progress-fill" style="width:0%"></div></div>'
            }
            <button type="button" class="button-text dept-details-btn" data-toggle-dept="${esc(d.code)}">${expanded ? '▾ Hide details' : `▸ Details (${contribs.length})`}</button>
          </div>
        </td>
        <td class="col-num-cell col-support-num">${d.individualPoints}</td>
        <td class="col-num-cell col-support-num">${d.groupPoints}</td>
        <td class="col-num-cell col-total-cell"><strong class="total-score-val ${scoreClass}" data-anim-dept="${esc(d.code)}" data-anim-score="${d.totalPoints}">${d.totalPoints}</strong></td>
        <td class="col-num-cell col-tertiary-num">${d.first} / ${d.second} / ${d.third}</td>
        ${showArenaDetails ? `<td class="col-num-cell col-tertiary-num">${d.placementsCount ?? contribs.length}</td>` : ''}
      </tr>
      ${
        expanded
          ? `<tr class="dept-expand-row"><td colspan="${colSpan}" style="background:rgba(141,23,56,0.12);padding:16px 20px">
              <div class="mobile-expand-summary">
                <span>Individual: <strong>${d.individualPoints} pts</strong></span>
                <span>Group: <strong>${d.groupPoints} pts</strong></span>
                <span>1st / 2nd / 3rd: <strong>${d.first} / ${d.second} / ${d.third}</strong></span>
                <span>Placements: <strong>${d.placementsCount ?? contribs.length}</strong></span>
              </div>
              <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:10px">
                <div>
                  <div style="font-size:10px;letter-spacing:1.2px;color:var(--muted)">DEPARTMENT PERFORMANCE · ${esc(d.code)} (${esc(d.name)})</div>
                  <div style="margin-top:6px;font-size:12px">
                    Individual: <strong>${d.individualPoints} pts</strong> ·
                    Group: <strong>${d.groupPoints} pts</strong> ·
                    1st: <strong>${d.first}</strong> · 2nd: <strong>${d.second}</strong> · 3rd: <strong>${d.third}</strong>
                    ${d.recentScoringAt ? ` · Last scored: <strong>${esc(formatDateTimeShort(d.recentScoringAt))}</strong>` : ''}
                  </div>
                </div>
              </div>
              ${
                rankHistory.length
                  ? `<div style="margin-bottom:10px">
                      <div style="font-size:10px;letter-spacing:1px;color:var(--muted)">RANK MOVEMENT HISTORY ACROSS PUBLISHED EVENTS</div>
                      <div class="rank-timeline-row">
                        ${rankHistory
                          .map(
                            (h) =>
                              `<span class="rank-step-pill">#${h.rank} after <strong>${esc(h.eventName)}</strong> (${h.totalPoints} pts)</span>`
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }
              <div style="font-size:10px;letter-spacing:1.2px;color:var(--muted);margin-bottom:6px">PUBLISHED WINNING EVENTS & RECENT ACTIVITY</div>
              ${
                contribs.length
                  ? `<div class="winner-pills">
                      ${contribs
                        .map(
                          (c) => `<span><b>${esc(c.label)}</b> · ${esc(c.eventName)} (${esc(c.eventType)}) — ${esc(c.winnerLabel)} · <b>+${c.points} pts</b></span>`
                        )
                        .join('')}
                    </div>`
                  : '<p class="help-note" style="margin:4px 0 0">No published event placements recorded for this department yet.</p>'
              }
            </td></tr>`
          : ''
      }`;
    })
    .join('');
}

function leaderboardPage() {
  const depts = rankedDepartments();
  const topScore = Math.max(1, ...depts.map((d) => Number(d.totalPoints || 0)));

  return `<div class="page-wrap">
    ${backNavBar('Back', '#home')}
    <div class="page-title">
      <div>
        <div class="section-kicker">THE FESTIVAL BOARD</div>
        <h1>DEPARTMENT LEADERBOARD</h1>
        <p>Official department standings calculated from published Individual &amp; Group festival results.</p>
      </div>
      <div class="inline-actions">
        <a class="button button-secondary button-small" href="/live" data-route="live">Open Live Dashboard <span>↗</span></a>
        <span class="tag ${state.results.length ? 'gold' : 'gray'}">${state.results.length ? '● LIVE SCORES' : 'AWAITING RESULTS'}</span>
      </div>
    </div>

    <div class="scoreboard-wrap leaderboard-flow-surface">
      <div class="scoreboard-header" aria-hidden="true">
        <span>Position</span>
        <span>Department</span>
        <span class="num-col">Individual</span>
        <span class="num-col">Group</span>
        <span class="num-col">1st / 2nd / 3rd</span>
        <span class="num-col">Points</span>
      </div>
      <div class="scoreboard-list" role="list">
        ${
          depts.length
            ? depts
                .map((d) => {
                  const hasPts = Number(d.totalPoints || 0) > 0;
                  const pct = hasPts ? Math.max(6, Math.round((d.totalPoints / topScore) * 100)) : 0;
                  const expanded = state.expandedDeptCodes.has(d.code);
                  const contribs = d.contributions || [];
                  const liveShift = state.live.rankChanges.get(d.code) || 0;
                  const changed = state.live.animatedDepts.has(d.code);
                  const tierClass = hasPts
                    ? d.rank === 1
                      ? 'sb-tier-gold leader-top-row'
                      : d.rank === 2
                        ? 'sb-tier-silver'
                        : d.rank === 3
                          ? 'sb-tier-bronze'
                          : ''
                    : '';
                  const rankBadgeClass = hasPts
                    ? d.rank === 1
                      ? 'first'
                      : d.rank === 2
                        ? 'second'
                        : d.rank === 3
                          ? 'third'
                          : ''
                    : '';
                  const shiftHtml =
                    liveShift !== 0
                      ? `<span class="rank-shift ${liveShift > 0 ? 'up' : 'down'}">${liveShift > 0 ? `▲${liveShift}` : `▼${Math.abs(liveShift)}`}</span>`
                      : '';
                  return `<div class="scoreboard-item" role="listitem">
                    <div class="scoreboard-row leader-anim-row ${tierClass} ${changed ? 'row-score-changed' : ''}" data-dept-row="${esc(d.code)}" data-toggle-dept-row="${esc(d.code)}" tabindex="0" aria-expanded="${expanded ? 'true' : 'false'}">
                      <div class="scoreboard-rank-area">
                        <span class="rank ${rankBadgeClass}">${String(d.rank).padStart(2, '0')}</span>
                        ${shiftHtml}
                      </div>
                      <div class="scoreboard-dept-area">
                        <div class="scoreboard-dept-top">
                          <div>
                            <div class="scoreboard-dept-name">${esc(d.name)}</div>
                            <div class="scoreboard-dept-code">${esc(d.code)}</div>
                          </div>
                          <div class="scoreboard-mobile-pts">
                            <strong data-anim-dept="${esc(d.code)}" data-anim-score="${d.totalPoints}">${d.totalPoints}</strong>
                            <span>PTS</span>
                          </div>
                        </div>
                        <div class="dept-progress-track arena-progress-track ${pct === 0 ? 'is-empty' : ''}">
                          <div class="dept-progress-fill" style="width:${pct}%"></div>
                        </div>
                        <button type="button" class="button-text dept-details-btn" data-toggle-dept="${esc(d.code)}">${expanded ? '▾ Hide details' : `▸ Details (${contribs.length})`}</button>
                      </div>
                      <div class="scoreboard-metric-cell" data-label="Individual">${d.individualPoints}</div>
                      <div class="scoreboard-metric-cell" data-label="Group">${d.groupPoints}</div>
                      <div class="scoreboard-metric-cell scoreboard-podium-cell" data-label="1st / 2nd / 3rd">${d.first} / ${d.second} / ${d.third}</div>
                      <div class="scoreboard-pts-area">
                        <strong class="scoreboard-total-num ${changed ? 'live-score-pop' : ''}" data-anim-dept="${esc(d.code)}" data-anim-score="${d.totalPoints}">${d.totalPoints}</strong>
                        <small>PTS</small>
                      </div>
                    </div>
                    ${
                      expanded
                        ? `<div class="scoreboard-expand">
                            <div class="scoreboard-expand-meta">
                              <span>Individual: <strong>${d.individualPoints} pts</strong></span>
                              <span>Group: <strong>${d.groupPoints} pts</strong></span>
                              <span>1st / 2nd / 3rd: <strong>${d.first} / ${d.second} / ${d.third}</strong></span>
                              <span>Placements: <strong>${d.placementsCount ?? contribs.length}</strong></span>
                            </div>
                            ${
                              contribs.length
                                ? `<div class="winner-pills">
                                    ${contribs
                                      .map(
                                        (c) => `<span><b>${esc(c.label)}</b> · ${esc(c.eventName)} (${esc(c.eventType)}) — ${esc(c.winnerLabel)} · <b>+${c.points} pts</b></span>`
                                      )
                                      .join('')}
                                  </div>`
                                : '<p class="help-note" style="margin:6px 0 0">No published event placements recorded for this department yet.</p>'
                            }
                          </div>`
                        : ''
                    }
                  </div>`;
                })
                .join('')
            : '<div class="empty-state">No departments configured yet.</div>'
        }
      </div>
    </div>
  </div>`;
}

function resultsPage() {
  return `<div class="page-wrap">
    ${backNavBar('Back', '#home')}
    <div class="page-title">
      <div>
        <div class="section-kicker">CELEBRATING THE WORK</div>
        <h1>Published results</h1>
        <p>Winners and placements from completed festival events, including joint placements and team honours.</p>
      </div>
      <div class="inline-actions">
        <a class="button button-secondary button-small" href="/live" data-route="live">Live Dashboard ↗</a>
        <span class="tag gold">${state.results.length} RESULTS</span>
      </div>
    </div>
    <div class="filters">
      <input id="resultSearch" class="search" placeholder="Search event, winner, Chess No., or dept…" aria-label="Search results">
      <span class="tag gray">${state.results.length ? 'PUBLISHED RESULTS' : 'AWAITING RESULTS'}</span>
    </div>
    <div id="resultsList" class="result-list">${
      state.results.length ? state.results.map((r) => resultCard(r)).join('') : '<div class="empty-state">No results have been published yet.</div>'
    }</div>
  </div>`;
}

function resultCard(r, isNew = false) {
  const placements = Array.isArray(r.placements) ? r.placements : [];
  const isGroup = r.eventType === 'Group';
  let bodyHtml = '';

  if (placements.length) {
    const groupsByPos = [1, 2, 3]
      .map((pos) => ({
        pos,
        label: pos === 1 ? '1st Place' : pos === 2 ? '2nd Place' : '3rd Place',
        items: placements.filter((p) => Number(p.position) === pos),
      }))
      .filter((g) => g.items.length > 0);

    bodyHtml = `<div class="winner-pills">
      ${groupsByPos
        .map((g) =>
          g.items
            .map((p) => {
              if (p.registrationKind === 'team' || isGroup) {
                const depts = (p.departments || []).map(esc).join(' / ') || esc(p.scoringDepartment || '');
                const members = (p.members || [])
                  .map((m) => `#${esc(m.chessNumber)} ${esc(m.name)} (${esc(m.department)})`)
                  .join(' · ');
                return `<span style="display:block;width:100%;line-height:1.5">
                  <b>${esc(g.label)}</b> · <strong>${esc(p.teamName || 'Winning Team')}</strong> · ${depts} · <b>${esc(p.points)} pts</b>
                  <br><small style="color:var(--muted)">Leader: ${esc(p.leaderName || '')} (#${esc(p.leaderChessNumber || '')})${members ? ` · ${members}` : ''}</small>
                </span>`;
              }
              return `<span><b>${esc(g.label)}</b> · #${esc(p.chessNumber)} <strong>${esc(p.studentName)}</strong> · ${esc(p.department)} · <b>${esc(p.points)} pts</b></span>`;
            })
            .join('')
        )
        .join('')}
    </div>`;
  } else {
    bodyHtml = `<div class="winner-pills">${(r.winners || [])
      .map((w) => `<span><b>${esc(w[0])}</b> &nbsp;${esc(w[1])} · ${esc(w[2])} &nbsp; ${esc(w[3])} pts</span>`)
      .join('')}</div>`;
  }

  return `<article class="result-card">
    <div>
      <div class="inline-actions" style="margin-bottom:4px">
        <span class="tag ${isGroup ? 'gold' : ''}">${esc(r.eventType || 'Individual')}</span>
        ${isNew ? '<span class="new-result-tag">NEW</span>' : ''}
      </div>
      <h3>${esc(r.event)}</h3>
      <p>Festival 2026 · Published ${esc(r.publishedAt ? formatDateTimeShort(r.publishedAt) : 'result')}</p>
    </div>
    ${bodyHtml}
  </article>`;
}

function renderAnnouncementsDrawer() {
  if (!state.live.drawerOpen) return '';
  const list = state.live.announcements || [];
  return `<div class="announce-drawer-backdrop" id="announceDrawerBackdrop">
    <aside class="announce-drawer" role="dialog" aria-label="Festival announcements history">
      <div class="announce-drawer-head">
        <div>
          <div class="section-kicker">ANNOUNCEMENT CENTRE</div>
          <h3 style="margin:4px 0 0;font:500 22px var(--serif)">All updates (${list.length})</h3>
        </div>
        <button type="button" class="button button-secondary button-small" id="closeAnnounceDrawerBtn">Close ✕</button>
      </div>
      <div style="margin-top:14px">
        ${
          list.length
            ? list
                .map((a) => {
                  const isRead = state.live.readIds.has(a.id);
                  return `<article class="panel" style="padding:14px;margin-bottom:12px;border-left:3px solid ${
                    a.priority === 'urgent' ? 'var(--crimson)' : a.priority === 'important' ? 'var(--wine)' : 'var(--border)'
                  }">
                    <div class="announce-popup-head">
                      <span class="priority-badge ${esc(a.priority || 'general')}">${esc((a.priority || 'general').toUpperCase())}</span>
                      <small style="color:var(--muted)">${esc(formatDateTimeShort(a.publishedAt || a.createdAt))}</small>
                    </div>
                    <h4 style="margin:8px 0 6px;font:600 15px var(--sans)">${esc(a.title)}</h4>
                    <p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:var(--muted)">${esc(a.content)}</p>
                    ${
                      a.attachmentUrl && /^https?:\/\/|^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(a.attachmentUrl)
                        ? /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(a.attachmentUrl) || /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(a.attachmentUrl)
                          ? `<img class="announce-img" src="${esc(a.attachmentUrl)}" alt="${esc(a.title)}" loading="lazy">`
                          : `<a class="text-link" href="${esc(a.attachmentUrl)}" target="_blank" rel="noopener noreferrer">View attachment ↗</a>`
                        : ''
                    }
                    <div style="margin-top:8px;display:flex;justify-content:flex-end">
                      <button type="button" class="button-text" data-read-popup="${esc(a.id)}">${isRead ? 'Marked read ✓' : 'Mark as read'}</button>
                    </div>
                  </article>`;
                })
                .join('')
            : '<p class="help-note">No published announcements yet.</p>'
        }
      </div>
    </aside>
  </div>`;
}

function renderDepartmentCompetitionMode(allDepts) {
  if (!allDepts.length) return '';
  const defaultCode =
    state.live.focusDept ||
    (currentSession.role === 'student' ? String(state.profile?.department || '').toUpperCase() : '') ||
    allDepts[0]?.code ||
    '';
  const focus = allDepts.find((d) => String(d.code).toUpperCase() === defaultCode.toUpperCase()) || allDepts[0];
  if (!focus) return '';

  const focusIdx = allDepts.findIndex((d) => d.code === focus.code);
  const above = focusIdx > 0 ? allDepts.find((d) => d.rank < focus.rank) || allDepts[focusIdx - 1] : null;
  const below = focusIdx >= 0 && focusIdx < allDepts.length - 1 ? allDepts.find((d) => d.rank > focus.rank) : null;
  const tiedFirst = allDepts.filter((d) => d.rank === 1 && d.code !== focus.code && d.totalPoints > 0);
  const anyScores = allDepts.some((d) => d.totalPoints > 0);

  let gapHtml = '';
  if (!anyScores) {
    gapHtml = 'Competition awaiting first published event results. Points update live as events conclude.';
  } else if (focus.rank === 1) {
    if (tiedFirst.length) {
      gapHtml = `Tied for <strong>#1</strong> with <strong>${tiedFirst.map((t) => esc(t.code)).join(', ')}</strong> at <strong>${focus.totalPoints} pts</strong>.`;
    } else if (below) {
      const lead = Math.round((focus.totalPoints - below.totalPoints) * 100) / 100;
      gapHtml = `Leading the festival! <strong>+${lead} pts</strong> ahead of <strong>${esc(below.code)}</strong> (#${below.rank}, ${below.totalPoints} pts).`;
    } else {
      gapHtml = `Currently ranked <strong>#1</strong> with <strong>${focus.totalPoints} pts</strong>.`;
    }
  } else if (above) {
    const gap = Math.round((above.totalPoints - focus.totalPoints) * 100) / 100;
    gapHtml = `Department ahead: <strong>${esc(above.code)}</strong> (${above.totalPoints} pts) · Points difference: <strong>${gap} pts</strong> needed to tie.`;
  }

  return `<section class="dept-focus-panel" aria-label="Department Competition Mode">
    <div class="arena-top-bar" style="align-items:center">
      <div>
        <div class="section-kicker">DEPARTMENT COMPETITION MODE</div>
        <h3 style="margin:4px 0 0;font:500 24px var(--serif)">YOUR DEPARTMENT: ${esc(focus.code)} — ${esc(focus.name)}</h3>
      </div>
      <div class="inline-actions">
        <select id="liveFocusDept" class="select-filter" aria-label="Choose department focus">
          ${allDepts.map((d) => `<option value="${esc(d.code)}" ${d.code === focus.code ? 'selected' : ''}>${esc(d.code)} — #${d.rank} (${d.totalPoints} pts)</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="dept-focus-grid">
      <div class="live-metrics-strip" style="margin:0">
        <div class="stat-card"><span>CURRENT RANK</span><strong>#${focus.rank}</strong></div>
        <div class="stat-card"><span>TOTAL POINTS</span><strong>${focus.totalPoints}</strong></div>
        <div class="stat-card"><span>INDIVIDUAL</span><strong>${focus.individualPoints}</strong></div>
        <div class="stat-card"><span>GROUP</span><strong>${focus.groupPoints}</strong></div>
      </div>
      <div class="gap-callout">
        <div style="font-size:10px;letter-spacing:1.2px;color:var(--muted);margin-bottom:4px">STANDINGS MARGIN & RECENT RECORDS</div>
        <div>${gapHtml}</div>
        <div style="margin-top:8px;font-size:11px;color:var(--muted)">
          ${
            focus.contributions?.length
              ? `Recent achievements: ${focus.contributions
                  .slice(0, 3)
                  .map((c) => `<strong>${esc(c.label)} ${esc(c.eventName)}</strong> (+${c.points})`)
                  .join(' · ')}`
              : 'No published winning records for this department yet.'
          }
        </div>
      </div>
    </div>
  </section>`;
}

function liveDashboardPage() {
  const allDepts = rankedDepartments(state.live.departments.length ? state.live.departments : state.depts);
  const filterDept = state.live.filterDept || '';
  const filterType = state.live.filterType || '';
  const resSearch = (state.live.resultSearch || '').trim().toLowerCase();
  const deptSearch = (state.live.deptSearch || '').trim().toLowerCase();
  const metricFilter = state.live.metricFilter || 'all';
  const sortBy = state.live.sortBy || 'total';
  const deptOnly = Boolean(state.live.deptOnly);
  const viewMode = deptOnly ? 'standings' : state.live.viewMode || 'standings';

  let visibleDepts = allDepts.filter((d) => {
    if (filterDept && d.code !== filterDept) return false;
    if (deptSearch && !`${d.code} ${d.name}`.toLowerCase().includes(deptSearch)) return false;
    if (metricFilter === 'individual' && d.individualPoints === 0 && allDepts.some((x) => x.individualPoints > 0)) return false;
    if (metricFilter === 'group' && d.groupPoints === 0 && allDepts.some((x) => x.groupPoints > 0)) return false;
    return true;
  });

  visibleDepts = visibleDepts.slice().sort((a, b) => {
    if (sortBy === 'individual') return b.individualPoints - a.individualPoints || b.totalPoints - a.totalPoints;
    if (sortBy === 'group') return b.groupPoints - a.groupPoints || b.totalPoints - a.totalPoints;
    if (sortBy === 'first') return b.first - a.first || b.totalPoints - a.totalPoints;
    if (sortBy === 'recent') {
      const ta = a.recentScoringAt || '';
      const tb = b.recentScoringAt || '';
      return tb.localeCompare(ta) || b.totalPoints - a.totalPoints;
    }
    return a.rank - b.rank || a.code.localeCompare(b.code);
  });

  const maxSortVal = Math.max(
    1,
    ...visibleDepts.map((d) =>
      metricFilter === 'individual' ? d.individualPoints : metricFilter === 'group' ? d.groupPoints : d.totalPoints
    )
  );

  const leading = allDepts.find((d) => d.totalPoints > 0) || null;
  const allResults = state.live.results.length ? state.live.results : state.results;
  let filteredResults = allResults.filter((r) => {
    if (filterType && r.eventType !== filterType) return false;
    if (filterDept) {
      const allocMatch = (r.departmentAllocations || []).some((a) => a.department === filterDept);
      const textMatch = JSON.stringify(r.placements || r.winners || []).toUpperCase().includes(filterDept);
      if (!allocMatch && !textMatch) return false;
    }
    if (resSearch) {
      const hay = `${r.event} ${r.eventType} ${JSON.stringify(r.placements || r.winners || [])}`.toLowerCase();
      if (!hay.includes(resSearch)) return false;
    }
    return true;
  });
  if (state.live.latestOnly) filteredResults = filteredResults.slice(0, 5);

  const unreadCount = getLiveUnreadCount();
  const status = state.live.status || 'connected';

  return `<div class="page-wrap arena-shell ${state.live.fullscreen ? 'live-is-fullscreen' : ''} ${deptOnly ? 'live-dept-only' : ''}" id="liveArenaRoot">
    ${backNavBar('Back', '#home')}
    <section class="arena-hero">
      <div class="arena-top-bar">
        <div class="arena-top-left">
          <div class="inline-actions arena-brand-lockup" style="margin-bottom:14px">
            <img src="${LOGO_URLS.college}" alt="Sree Chitra Thirunal College of Engineering" class="logo-ivory arena-college-logo">
            <span class="crest-divider" aria-hidden="true"></span>
            <img src="${LOGO_URLS.union}" alt="SCT Students Union 2026-27" class="logo-union arena-union-logo">
            <span class="crest-divider" aria-hidden="true"></span>
            <img src="${LOGO_URLS.kalolstav}" alt="College Union Kalolsavam 2027" class="logo-ivory arena-kalolstav-logo">
          </div>
          <div class="inline-actions" style="margin-bottom:8px">
            <span class="live-now-badge"><i></i> LIVE NOW</span>
            <span class="section-kicker" style="margin:0">SARGAM CHITHRAM THALAM · COMPETITION ARENA</span>
          </div>
          <h1 style="margin:4px 0 6px;font:500 40px var(--serif)">Live Competition Leaderboard</h1>
          <p style="margin:0 0 16px;color:var(--muted);font-size:12px">
            Published events: <strong style="color:var(--text)">${allResults.length}</strong> / ${state.live.stats?.totalEvents ?? state.events.length} ·
            Departments competing: <strong style="color:var(--text)">${allDepts.length}</strong> ·
            Last updated <strong style="color:var(--text)">${esc(formatDateTimeShort(state.live.updatedAt))}</strong>
          </p>
          <div class="inline-actions">
            <span id="liveStatusPill" class="live-status-pill ${status === 'connected' ? 'connected' : status === 'offline' ? 'offline' : 'reconnecting'}">
              <i></i> ${status === 'connected' ? 'LIVE STREAM' : status === 'offline' ? 'OFFLINE' : 'RECONNECTING'}
            </span>
            <button type="button" class="live-bell-btn" id="openAnnounceDrawerBtn">
              🔔 Announcements ${unreadCount > 0 ? `<span class="unread-badge">${unreadCount}</span>` : ''}
            </button>
            <button type="button" class="button ${deptOnly ? 'button-crimson-active' : 'button-secondary'} button-small" id="liveDeptOnlyBtn" aria-pressed="${deptOnly ? 'true' : 'false'}">
              ${deptOnly ? '⊞ Full Live View' : '🏛 Dept Scores Only'}
            </button>
            <button type="button" class="button button-secondary button-small" id="liveShareBtn">Share URL ↗</button>
            <button type="button" class="button button-secondary button-small" id="liveFullscreenBtn">${state.live.fullscreen ? 'Exit Fullscreen' : '⛶ Fullscreen'}</button>
            <button type="button" class="button button-secondary button-small" id="liveRefreshBtn">Sync ↻</button>
          </div>
        </div>
        <div class="arena-hero-emblem-wrap">
          <img src="${LOGO_URLS.fest}" alt="Sargam Chitram Thalam official logo" class="logo-fest arena-fest-hero-logo">
        </div>
      </div>

      ${
        leading
          ? `<div class="arena-leader-banner">
              <div>
                <div class="section-kicker" style="color:#E8BC6B">LEADING DEPARTMENT · RANK #${String(leading.rank).padStart(2, '0')}</div>
                <h2 style="margin:6px 0 4px;font:500 30px var(--serif)">${esc(leading.code)} — ${esc(leading.name)}</h2>
                <p style="margin:0;color:var(--muted);font-size:12px">
                  ${leading.first} First · ${leading.second} Second · ${leading.third} Third (${leading.placementsCount ?? 0} placements) ·
                  ${esc(policyLabelText(state.groupScoringPolicy))}
                </p>
              </div>
              <div class="arena-leader-stats">
                <div class="arena-stat-chip"><span>INDIVIDUAL</span><strong>${leading.individualPoints}</strong></div>
                <div class="arena-stat-chip"><span>GROUP</span><strong>${leading.groupPoints}</strong></div>
                <div class="arena-stat-chip total"><span>TOTAL SCORE</span><strong data-anim-dept="${esc(leading.code)}" data-anim-score="${leading.totalPoints}">${leading.totalPoints}</strong></div>
              </div>
            </div>`
          : `<div class="arena-leader-banner">
              <div>
                <div class="section-kicker" style="color:#E8BC6B">COMPETITION ARENA READY</div>
                <h2 style="margin:6px 0 4px;font:500 26px var(--serif)">Awaiting First Published Event Results</h2>
                <p style="margin:0;color:var(--muted);font-size:12px">All ${allDepts.length} departments stand at 0 points. Live animations and rankings activate automatically as results publish.</p>
              </div>
              <div class="arena-leader-stats">
                <div class="arena-stat-chip total"><span>PUBLISHED</span><strong>0</strong></div>
              </div>
            </div>`
      }
    </section>

    <section class="arena-controls" aria-label="Leaderboard Controls">
      <div class="arena-control-row" style="justify-content:space-between">
        <div class="arena-mode-tabs">
          <button type="button" class="arena-mode-btn ${viewMode === 'standings' ? 'active' : ''}" data-live-view="standings">${deptOnly ? 'Department-Wise Scores Only' : 'Standings'}</button>
          ${deptOnly ? '' : `<button type="button" class="arena-mode-btn ${viewMode === 'recent' ? 'active' : ''}" data-live-view="recent">Recent Scoring Activity (${state.live.recentActivity.length})</button>`}
        </div>
        <div class="inline-actions">
          <button type="button" class="button button-secondary button-small" id="liveResetFiltersBtn">Reset Filters</button>
        </div>
      </div>
      <div class="arena-control-row">
        <input id="liveDeptSearch" class="search" value="${esc(state.live.deptSearch)}" placeholder="Search department (e.g. CSA, MECHA)…" style="flex:1;min-width:190px">
        <select id="liveDeptFilter" class="select-filter" aria-label="Filter by department">
          <option value="">All departments (${allDepts.length})</option>
          ${allDepts.map((d) => `<option value="${esc(d.code)}" ${filterDept === d.code ? 'selected' : ''}>${esc(d.code)} — ${esc(d.name)}</option>`).join('')}
        </select>
        <select id="liveMetricFilter" class="select-filter" aria-label="Points view filter">
          <option value="all" ${metricFilter === 'all' ? 'selected' : ''}>All points (Total)</option>
          <option value="individual" ${metricFilter === 'individual' ? 'selected' : ''}>Individual points</option>
          <option value="group" ${metricFilter === 'group' ? 'selected' : ''}>Group points</option>
        </select>
        <select id="liveSortBy" class="select-filter" aria-label="Sort leaderboard">
          <option value="total" ${sortBy === 'total' ? 'selected' : ''}>Sort: Overall points</option>
          <option value="individual" ${sortBy === 'individual' ? 'selected' : ''}>Sort: Individual points</option>
          <option value="group" ${sortBy === 'group' ? 'selected' : ''}>Sort: Group points</option>
          <option value="first" ${sortBy === 'first' ? 'selected' : ''}>Sort: 1st place finishes</option>
          <option value="recent" ${sortBy === 'recent' ? 'selected' : ''}>Sort: Recent scoring activity</option>
        </select>
      </div>
    </section>

    ${deptOnly ? '' : renderDepartmentCompetitionMode(allDepts)}

    <div class="live-main-stack">
      ${
        viewMode === 'recent'
          ? `<section class="panel" style="padding:20px 22px">
              <div class="panel-header" style="margin-bottom:12px">
                <div>
                  <div class="section-kicker">CHRONOLOGICAL STREAM</div>
                  <h2 style="margin:4px 0 0;font:500 26px var(--serif)">Recent Scoring Activity</h2>
                </div>
                <span class="tag gold">${state.live.recentActivity.length} EVENTS</span>
              </div>
              ${
                state.live.recentActivity.length
                  ? state.live.recentActivity
                      .map(
                        (act) => `<div class="mini-item result-enter">
                          <span>
                            <strong>${esc(act.eventName)}</strong> <span class="tag ${act.eventType === 'Group' ? 'gold' : ''}" style="margin-left:6px">${esc(act.eventType)}</span>
                            <small>${(act.departmentAllocations || []).map((a) => `${esc(a.department)} +${a.points} pts`).join(' · ')}${act.topWinners?.length ? ` · 1st: ${act.topWinners.map(esc).join(', ')}` : ''}</small>
                          </span>
                          <small style="color:var(--muted)">${esc(formatDateTimeShort(act.publishedAt))}</small>
                        </div>`
                      )
                      .join('')
                  : '<p class="help-note">No scoring activity recorded yet. Activity appears automatically when results are published.</p>'
              }
            </section>`
          : `<section>
              <div class="panel-header" style="margin-bottom:12px">
                <div>
                  <div class="section-kicker">ALL ${allDepts.length} DEPARTMENTS · CLICK ANY ROW TO EXPAND</div>
                  <h2 style="margin:4px 0 0;font:500 26px var(--serif)">Interactive Department Standings</h2>
                </div>
                <span class="tag">${visibleDepts.length} SHOWN</span>
              </div>
              <div class="table-wrap leaderboard-flow-surface">
                <table class="data-table arena-leaderboard-table">
                  <colgroup>
                    <col style="width:17%">
                    <col style="width:18%">
                    <col style="width:14%">
                    <col style="width:13%">
                    <col style="width:14%">
                    <col style="width:12%">
                    <col style="width:12%">
                  </colgroup>
                  <thead><tr><th class="col-rank-head">Rank & Movement</th><th class="col-dept-head">Department</th><th class="col-num-head">Individual Points</th><th class="col-num-head">Group Points</th><th class="col-num-head">Total Points</th><th class="col-num-head">1st / 2nd / 3rd</th><th class="col-num-head">Placements</th></tr></thead>
                  <tbody>${leaderboardRowsWithBreakdown(visibleDepts, { animate: true, showArenaDetails: true, maxMetricValue: maxSortVal })}</tbody>
                </table>
              </div>
            </section>`
      }

      ${
        deptOnly
          ? ''
          : `<section>
        <div class="panel-header" style="margin-bottom:12px">
          <div>
            <div class="section-kicker">FESTIVAL FEED</div>
            <h2 style="margin:4px 0 0;font:500 26px var(--serif)">LIVE RESULTS & RECENT ACHIEVEMENTS</h2>
          </div>
          <span class="tag gold">${filteredResults.length} SHOWN</span>
        </div>
        <div class="filters" style="margin:0 0 14px">
          <select id="liveTypeFilter" class="select-filter" aria-label="Filter results by event type">
            <option value="">All events</option>
            <option value="Individual" ${filterType === 'Individual' ? 'selected' : ''}>Individual events</option>
            <option value="Group" ${filterType === 'Group' ? 'selected' : ''}>Group events</option>
          </select>
          <label class="inline-actions" style="font-size:11px;color:var(--muted);cursor:pointer">
            <input type="checkbox" id="liveLatestOnly" ${state.live.latestOnly ? 'checked' : ''}> Latest 5 results only
          </label>
          <input id="liveResultSearch" class="search" value="${esc(state.live.resultSearch)}" placeholder="Search event, winner name, Chess No., or team…">
        </div>
        <div class="result-list">
          ${
            filteredResults.length
              ? filteredResults
                  .map((r) => resultCard(r, state.live.newResultIds.has(String(r.eventId || r.id))))
                  .join('')
              : '<div class="empty-state">No published results match the current filters yet.</div>'
          }
        </div>
      </section>`
      }
    </div>
    ${renderAnnouncementsDrawer()}
  </div>`;
}

function loginPage() {
  return `<div class="login-wrap">
    <div style="width:100%;max-width:740px">
      ${backNavBar('Back', '#home')}
      <div class="login-card">
      ${renderAuthAside('Sign in to view your assigned Chess Number, register individually, or build a team with your classmates.')}
      <form class="login-form" id="loginForm">
        <div class="section-kicker">STUDENT PORTAL</div>
        <h2>Welcome to the festival.</h2>
        <p>Use the admission number and date of birth listed with your college record.</p>
        <label class="field-label" for="admission">ADMISSION NUMBER</label>
        <input id="admission" class="text-input" required placeholder="e.g. 23CS041" autocomplete="username">
        <label class="field-label" for="dob">DATE OF BIRTH</label>
        <input id="dob" class="text-input" type="date" required autocomplete="bday">
        <p id="loginError" class="help-note" role="alert">Date of birth is checked against the protected college roster.</p>
        <button class="button button-dark" type="submit">Sign in <span>→</span></button>
        <p class="help-note">Need help? Contact your department festival coordinator.</p>
        <a class="button-text" style="margin-top:17px;text-align:left" href="#admin">Administrator sign in ↗</a>
      </form>
      </div>
    </div>
  </div>`;
}

function adminLoginPage() {
  return `<div class="login-wrap">
    <div style="width:100%;max-width:740px">
      ${backNavBar('Back', '#home')}
      <div class="login-card">
      ${renderAuthAside('Secure access for the festival coordination team.')}
      <form class="login-form" id="adminLoginForm">
        <div class="section-kicker">ADMINISTRATOR PORTAL</div>
        <h2>Sign in to manage.</h2>
        <p>Use your administrator username and password (leave username blank for server admin password).</p>
        <label class="field-label" for="adminUsername">USERNAME <span class="optional">OPTIONAL FOR SERVER ADMIN</span></label>
        <input id="adminUsername" class="text-input" autocomplete="username">
        <label class="field-label" for="adminPassword">ADMINISTRATOR PASSWORD</label>
        <input id="adminPassword" class="text-input" type="password" required autocomplete="current-password">
        <p id="adminLoginError" class="help-note" role="alert">Administrator access is restricted.</p>
        <button class="button button-dark" type="submit">Sign in <span>→</span></button>
        <a class="button-text" style="margin-top:17px;text-align:left" href="#login">← Student sign in</a>
      </form>
      </div>
    </div>
  </div>`;
}

function dashPage() {
  const stats = getStudentParticipationStats();
  const p = state.profile;
  const activeRegs = state.registrations.filter((r) => r.status === 'Confirmed');

  return `<div class="page-wrap">
    ${backNavBar('Back', '#home')}
    <div class="dashboard-layout">
      <nav class="side-nav">
        <a class="active" href="#dashboard">◫ &nbsp; Dashboard</a>
        <a href="#events">◷ &nbsp; Explore events</a>
        <a href="#registrations">▤ &nbsp; My registrations</a>
        <a href="#results">✳ &nbsp; Results</a>
        <a href="#leaderboard">↗ &nbsp; Leaderboard</a>
        <a href="/live" data-route="live">● &nbsp; Live dashboard</a>
        <a href="#home" data-logout="true">↩ &nbsp; Sign out</a>
      </nav>
      <section class="dash-main">
        <div class="dash-welcome">
          <div>
            <div class="inline-actions" style="margin-bottom:8px">
              <div class="section-kicker">STUDENT PORTAL</div>
              <span class="chess-badge">CHESS NO. #${esc(p.chessNumber)}</span>
            </div>
            <h1>Welcome back, ${esc((p.name || 'Student').split(' ')[0])}.</h1>
            <p>${esc(p.department)} · Sem ${esc(p.semester)} · Admission ${esc(p.admission)}${p.contact ? ' · ' + esc(p.contact) : ''}</p>
          </div>
          <a href="#events" class="button">Explore events <span>→</span></a>
        </div>
        <div class="stat-grid">
          <div class="stat-card"><span>CHESS NUMBER</span><strong>#${esc(p.chessNumber)}</strong><small>Team lookup ID (${esc(p.department)})</small></div>
          <div class="stat-card">
            <span>INDIVIDUAL ON-STAGE</span>
            <strong>${stats.indOnStage} <small>/ 3</small></strong>
            <small>${stats.indOnStageLimitReached ? '<span class="status cancelled">Limit reached</span>' : `<span class="status">${stats.remIndOnStage} available</span>`}</small>
          </div>
          <div class="stat-card">
            <span>GROUP EVENTS</span>
            <strong>${stats.groups} <small>/ 2</small></strong>
            <small>${stats.groupLimitReached ? '<span class="status cancelled">Group limit reached</span>' : `<span class="status">${stats.remGroup} available</span>`}</small>
          </div>
          <div class="stat-card">
            <span>INDIVIDUAL OFF-STAGE</span>
            <strong>${stats.indOffStage} <small>/ Unlimited</small></strong>
            <small><span class="status">No participation cap</span></small>
          </div>
        </div>
        <div class="dash-grid">
          <div class="panel">
            <div class="panel-header"><h3>Active registrations (${activeRegs.length})</h3><a href="#registrations" class="text-link">Manage all ↗</a></div>
            ${
              activeRegs.length
                ? activeRegs
                    .slice(0, 5)
                    .map(
                      (r) => `<div class="mini-item">
                        <span>
                          <strong>${esc(r.event)}</strong>
                          <small>${esc(r.type)}${r.team ? ` · ${esc(r.team)}` : ` · Chess #${esc(r.chessNumber)}`} · ${esc(r.date)}</small>
                          ${
                            r.members?.length
                              ? `<small>Team: ${r.members.map((m) => `#${esc(m.chessNumber)} ${esc(m.name)}`).join(', ')}</small>`
                              : ''
                          }
                        </span>
                        <span class="status">${esc(r.status)}</span>
                      </div>`
                    )
                    .join('')
                : '<p class="help-note">No active registrations yet. Browse open events to participate.</p>'
            }
          </div>
          <div class="panel">
            <div class="panel-header"><h3>Open events</h3><a href="#events" class="text-link">All ↗</a></div>
            ${
              state.events
                .filter((e) => e.status === 'Open')
                .slice(0, 4)
                .map(
                  (e) => `<div class="mini-item">
                    <span><strong>${esc(e.name)}</strong><small>${esc(e.type)} · ${esc(e.mode)} · ${esc(e.date)}</small></span>
                    <a href="#event/${esc(e.id)}" class="text-link">↗</a>
                  </div>`
                )
                .join('') || '<p class="help-note">No open events right now.</p>'
            }
          </div>
        </div>
      </section>
    </div>
  </div>`;
}

function registrationsPage() {
  const tab = state.regTab || 'All';
  const rows = state.registrations.filter((r) => {
    if (tab === 'Individual') return r.type === 'Individual';
    if (tab === 'Group') return r.type === 'Group';
    if (tab === 'Confirmed') return r.status === 'Confirmed';
    if (tab === 'Cancelled') return r.status === 'Cancelled';
    return true;
  });

  return `<div class="page-wrap">
    ${backNavBar('Back to Dashboard', '#dashboard')}
    <div class="page-title">
      <div>
        <div class="section-kicker">YOUR FESTIVAL PROGRAMME · CHESS NO. #${esc(state.profile.chessNumber)}</div>
        <h1>My registrations</h1>
        <p>Track your individual and team entries, edit team members if you are the leader, or cancel when permitted.</p>
      </div>
      <div class="inline-actions">
        <a class="button" href="#events">Explore events <span>→</span></a>
      </div>
    </div>
    <div class="tabs">
      ${['All', 'Individual', 'Group', 'Confirmed', 'Cancelled']
        .map((t) => `<button class="tab ${tab === t ? 'active' : ''}" data-reg-tab="${t}">${t}</button>`)
        .join('')}
    </div>
    <div class="table-wrap" style="margin-top:16px">
      <table class="data-table">
        <thead>
          <tr><th>Event</th><th>Registration ID</th><th>Type & Chess Details</th><th>Schedule</th><th>Status</th><th>Result</th><th>Actions</th></tr>
        </thead>
        <tbody id="registrationRows">
          ${
            rows.length
              ? rows
                  .map(
                    (r) => `<tr data-reg-type="${esc(r.type)}" data-reg-status="${esc(r.status)}">
                      <td><strong>${esc(r.event)}</strong>${r.team ? `<br><small>Team: ${esc(r.team)} · Dept: <strong>${esc(r.teamDepartment || r.members?.[0]?.department || '')}</strong></small>` : ''}</td>
                      <td>${esc(r.id)}</td>
                      <td>
                        ${esc(r.type)} · ${esc(r.mode)}
                        ${
                          r.kind === 'individual'
                            ? `<br><span class="chess-pill">Chess #${esc(r.chessNumber)}</span>`
                            : `<br><small>Leader #${esc(r.leaderChessNumber)} · Members: ${(r.members || [])
                                .map((m) => `#${esc(m.chessNumber)} ${esc(m.name)} (${esc(m.department)})`)
                                .join(', ')}</small>${
                                r.hasDepartmentMismatch
                                  ? '<br><span class="status cancelled" style="margin-top:4px;display:inline-block">Mixed-dept review needed</span>'
                                  : ''
                              }`
                        }
                      </td>
                      <td>${esc(r.date)}<br><small>${esc(r.venue)}</small></td>
                      <td><span class="status ${r.status === 'Cancelled' ? 'cancelled' : ''}">${esc(r.status)}</span></td>
                      <td>${esc(r.result || 'Pending')}</td>
                      <td>
                        <div class="inline-actions">
                          ${r.canEditMembers ? `<button class="button-text" data-edit-team="${esc(r.id)}">Edit team</button>` : ''}
                          ${
                            r.allowCancel
                              ? `<button class="button-text" style="color:var(--danger)" data-cancel-reg="${esc(r.id)}" data-reg-kind="${esc(r.kind)}">Cancel</button>`
                              : '<span style="color:var(--muted);font-size:10px">—</span>'
                          }
                        </div>
                      </td>
                    </tr>`
                  )
                  .join('')
              : '<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--muted)">No registrations match this filter.</td></tr>'
          }
        </tbody>
      </table>
    </div>
  </div>`;
}

const adminLinks = [
  ['Overview', 'overview'],
  ['Students', 'students'],
  ['Departments', 'departments'],
  ['Events', 'events'],
  ['Registrations', 'registrations'],
  ['Results', 'results'],
  ['Leaderboard', 'leaderboard'],
  ['Announcements', 'announcements'],
  ['Admin accounts', 'admins'],
  ['Audit logs', 'audit'],
  ['Settings', 'settings'],
];

function adminPage(tab = 'overview') {
  const nav = adminLinks
    .map(([label, key]) => `<a class="${key === tab ? 'active' : ''}" href="#admin/${key}">${label}</a>`)
    .join('');
  return `<div class="page-wrap">
    ${tab !== 'overview' ? backNavBar('Back to Overview', '#admin/overview') : backNavBar('Back to Home', '#home')}
    <div class="page-title">
      <div>
        <div class="section-kicker">FESTIVAL OPERATIONS</div>
        <h1>Admin workspace</h1>
        <p>Manage students, Chess Numbers, events, registrations, and results.</p>
      </div>
      <div class="inline-actions">
        <span class="tag">LIVE WORKSPACE</span>
        <button class="button button-dark" data-logout="true">Sign out</button>
      </div>
    </div>
    <div class="admin-layout">
      <nav class="admin-nav"><div class="section-kicker">WORKSPACE</div>${nav}</nav>
      <div class="admin-content">${adminContent(tab)}</div>
    </div>
  </div>`;
}

function adminContent(tab) {
  const regPayload = state.adminRegistrations || {};
  const summary = regPayload.summary || {
    totalIndividual: 0,
    totalGroupRegistrations: 0,
    totalRegisteredStudents: 0,
    totalRegisteredTeams: 0,
  };
  const eventCounts = regPayload.eventCounts || [];
  const filterOptions = regPayload.filterOptions || { events: [], departments: [], semesters: [] };
  const indPageData = regPayload.individual || { items: [], total: 0, page: 1, pageSize: 25, totalPages: 1 };
  const grpPageData = regPayload.groups || { items: [], total: 0, page: 1, pageSize: 25, totalPages: 1 };
  const regAudit = regPayload.regHistory || [];

  if (tab === 'overview') {
    const activeStudents = state.students.filter((s) => s.status === 'active').length;
    const remainingChess = Math.max(0, 9000 - state.students.length);
    const activeInd = summary.totalIndividual || 0;
    const activeGrp = summary.totalGroupRegistrations || 0;

    return `<div class="dash-welcome">
        <div><h2 style="font:500 25px var(--serif);margin:0">Festival overview</h2><p>Live operational snapshot.</p></div>
        <div class="inline-actions">
          <a class="button button-secondary" href="/api/admin/export/registrations.xlsx">Export Excel <span>↓</span></a>
          <button class="button" data-admin="event-new">+ Create event</button>
        </div>
      </div>
      <div class="admin-stats">
        ${[
          ['Active students', activeStudents],
          ['Chess slots left', `${remainingChess} / 9000`],
          ['Total events', state.events.length],
          ['Open events', state.events.filter((e) => e.status === 'Open').length],
          ['Individual regs', activeInd],
          ['Group teams', activeGrp],
        ]
          .map((x) => `<div class="stat-card"><span>${x[0].toUpperCase()}</span><strong>${x[1]}</strong></div>`)
          .join('')}
      </div>
      <div class="panel">
        <div class="panel-header"><h3>Upcoming events</h3><a href="#admin/events" class="text-link">Manage events ↗</a></div>
        ${
          state.events.length
            ? state.events
                .slice(0, 5)
                .map(
                  (e) => `<div class="mini-item">
                    <span><strong>${esc(e.name)}</strong><small>${esc(e.type)} · ${esc(e.mode)} · ${esc(e.date)} · ${esc(e.venue)}</small></span>
                    <span class="status ${e.status === 'Draft' ? 'draft' : ''}">${esc(e.status)}</span>
                  </div>`
                )
                .join('')
            : '<p class="help-note">No events created yet.</p>'
        }
      </div>`;
  }

  if (tab === 'students') {
    const q = (state.studentFilter || '').toLowerCase();
    const sf = state.studentStatusFilter || '';
    const lf = state.studentLimitFilter || '';
    const filtered = state.students.filter((s) => {
      const indOn = Number(s.indOnStageCount ?? 0);
      const grp = Number(s.groupCount ?? 0);
      if (sf && s.status !== sf) return false;
      if (lf === 'ind_onstage' && indOn < MAX_IND_ONSTAGE) return false;
      if (lf === 'group' && grp < MAX_GROUP_PARTICIPATION) return false;
      if (lf === 'any_limit' && indOn < MAX_IND_ONSTAGE && grp < MAX_GROUP_PARTICIPATION) return false;
      if (!q) return true;
      return (
        String(s.chessNumber).includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.admission.toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q)
      );
    });
    const remainingChess = Math.max(0, 9000 - state.students.length);

    const lastSummary = state.lastImport
      ? `<div class="import-summary">
          <div class="panel-header">
            <h3>Latest import summary · ${esc(state.lastImport.filename)}</h3>
            <span class="tag ${state.lastImport.capacityExhausted ? 'gold' : ''}">Batch #${esc(state.lastImport.batchId)}</span>
          </div>
          <div class="import-summary-grid">
            <div class="import-metric"><span>Total rows</span><strong>${state.lastImport.totalRows}</strong></div>
            <div class="import-metric"><span>Successful</span><strong style="color:var(--success)">${state.lastImport.successful}</strong></div>
            <div class="import-metric"><span>Duplicates</span><strong style="color:var(--warn)">${state.lastImport.duplicates}</strong></div>
            <div class="import-metric"><span>Invalid</span><strong style="color:var(--danger)">${state.lastImport.invalid}</strong></div>
            <div class="import-metric"><span>Failed</span><strong style="color:var(--danger)">${state.lastImport.failed}</strong></div>
          </div>
          ${
            state.lastImport.capacityExhausted
              ? '<div class="demo-warning" style="margin-top:12px">Chess Number capacity (1000–9999, max 9000 students) has been exhausted. No further numbers were assigned.</div>'
              : ''
          }
          ${
            state.lastImport.errors?.length
              ? `<div class="batch-errors">${state.lastImport.errors.map((err) => `<div>${esc(err)}</div>`).join('')}</div>`
              : ''
          }
        </div>`
      : '';

    return `<div class="toolbar">
        <div>
          <h2>Students & Chess Numbers</h2>
          <p style="font-size:10px;color:var(--muted)">${state.students.length} students registered · ${remainingChess} Chess Numbers (1000–9999) available</p>
        </div>
        <div class="inline-actions">
          <button class="button button-secondary" data-admin="student-new">+ Add student</button>
          <label class="button" for="rosterFile">Import Excel (.xlsx/.xls/.csv) <span>↑</span></label>
          <input id="rosterFile" type="file" accept=".xlsx,.xls,.csv" hidden>
        </div>
      </div>
      ${lastSummary}
      <div class="filters" style="margin-top:0">
        <input id="adminStudentSearch" class="search" value="${esc(state.studentFilter)}" placeholder="Search Chess No., admission, name, dept…">
        <select id="adminStudentStatus" class="select-filter">
          <option value="">All statuses</option>
          <option value="active" ${sf === 'active' ? 'selected' : ''}>active</option>
          <option value="inactive" ${sf === 'inactive' ? 'selected' : ''}>inactive</option>
          <option value="suspended" ${sf === 'suspended' ? 'selected' : ''}>suspended</option>
        </select>
        <select id="adminStudentLimitFilter" class="select-filter" aria-label="Filter by participation limit">
          <option value="">All participation levels</option>
          <option value="ind_onstage" ${lf === 'ind_onstage' ? 'selected' : ''}>Ind On-Stage Limit Reached (3/3)</option>
          <option value="group" ${lf === 'group' ? 'selected' : ''}>Group Limit Reached (2/2)</option>
          <option value="any_limit" ${lf === 'any_limit' ? 'selected' : ''}>Any Limit Reached</option>
        </select>
        <span class="filter-count">${filtered.length} shown</span>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Chess No.</th><th>Student</th><th>Dept & Sem</th><th>Ind On-Stage (3)</th><th>Ind Off-Stage</th><th>Group (2)</th><th>Registered Events</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${
              filtered.length
                ? filtered
                    .map((s) => {
                      const indOn = Number(s.indOnStageCount ?? 0);
                      const indOff = Number(s.indOffStageCount ?? 0);
                      const grp = Number(s.groupCount ?? 0);
                      const regList = s.registeredEvents || [];
                      return `<tr>
                        <td><span class="chess-pill">#${esc(s.chessNumber)}</span></td>
                        <td><strong>${esc(s.name)}</strong><br><small style="color:var(--muted)">Adm: ${esc(s.admission)}</small></td>
                        <td><strong>${esc(s.department)}</strong><br><small style="color:var(--muted)">Sem ${esc(s.semester)}</small></td>
                        <td>
                          <strong>${indOn} / 3</strong>
                          ${indOn >= MAX_IND_ONSTAGE ? '<br><span class="status cancelled">Limit reached</span>' : ''}
                        </td>
                        <td><strong>${indOff}</strong> <small style="color:var(--muted)">(Unlimited)</small></td>
                        <td>
                          <strong>${grp} / 2</strong>
                          ${grp >= MAX_GROUP_PARTICIPATION ? '<br><span class="status cancelled">Limit reached</span>' : ''}
                        </td>
                        <td>
                          ${
                            regList.length
                              ? regList
                                  .map(
                                    (ev) =>
                                      `<div style="margin-bottom:4px;font-size:10px"><strong>${esc(ev.eventName)}</strong> <small style="color:var(--muted)">(${esc(ev.type)} · ${esc(ev.mode)}${ev.teamName ? ` · ${esc(ev.teamName)}` : ''})</small></div>`
                                  )
                                  .join('')
                              : '<span style="color:var(--muted);font-size:10px">—</span>'
                          }
                        </td>
                        <td><span class="status ${s.status !== 'active' ? 'cancelled' : ''}">${esc(s.status)}</span></td>
                        <td><button class="button-text" data-edit-student="${esc(s.id)}">Manage</button></td>
                      </tr>`;
                    })
                    .join('')
                : '<tr><td colspan="9" style="text-align:center;padding:30px;color:var(--muted)">No students found. Import an Excel roster (.xlsx / .xls) to assign Chess Numbers.</td></tr>'
            }
          </tbody>
        </table>
      </div>
      ${
        state.importBatches.length
          ? `<div class="toolbar" style="margin-top:28px"><h2>Import batch history</h2></div>
             <div class="table-wrap"><table class="data-table">
               <thead><tr><th>Batch</th><th>File</th><th>Total</th><th>Success</th><th>Duplicates</th><th>Invalid</th><th>Failed</th><th>Date</th></tr></thead>
               <tbody>${state.importBatches
                 .map(
                   (b) => `<tr>
                     <td>#${esc(b.id)}</td>
                     <td>${esc(b.filename)} (${esc(b.fileType)})</td>
                     <td>${esc(b.totalRows)}</td>
                     <td><strong>${esc(b.successful)}</strong></td>
                     <td>${esc(b.duplicates)}</td>
                     <td>${esc(b.invalid)}</td>
                     <td>${esc(b.failed)}</td>
                     <td>${esc((b.createdAt || '').slice(0, 16).replace('T', ' '))}</td>
                   </tr>`
                 )
                 .join('')}</tbody>
             </table></div>`
          : ''
      }`;
  }

  if (tab === 'events') {
    return `<div class="toolbar">
        <h2>Events <small style="font:10px var(--sans);color:var(--muted)">${state.events.length} total</small></h2>
        <button class="button" data-admin="event-new">+ Create event</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Event</th><th>Type & Team Size</th><th>Mode</th><th>Date & Eligibility</th><th>Registration</th><th>Actions</th></tr></thead>
          <tbody>
            ${
              state.events.length
                ? state.events
                    .map(
                      (e) => `<tr>
                        <td><strong>${esc(e.name)}</strong><br><small style="color:var(--muted)">${esc(e.venue)}</small></td>
                        <td>${esc(e.type)}${e.type === 'Group' ? ` (${esc(e.minTeamSize)}–${esc(e.maxTeamSize)})` : ''}</td>
                        <td>${esc(e.mode)}</td>
                        <td>${esc(e.date)}<br><small style="color:var(--muted)">${esc(e.eligible)}</small></td>
                        <td><span class="status ${e.status === 'Draft' ? 'draft' : ''}">${esc(e.status)}</span></td>
                        <td>
                          <button class="button-text" data-edit-event="${esc(e.id)}">Edit</button> ·
                          <button class="button-text" data-toggle-event="${esc(e.id)}">${e.status === 'Open' ? 'Close' : 'Open'}</button>
                        </td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="6" style="text-align:center;padding:30px;color:var(--muted)">No events yet.</td></tr>'
            }
          </tbody>
        </table>
      </div>`;
  }

  if (tab === 'registrations') {
    const sub = state.adminRegTab || 'individual';
    const rf = state.adminRegFilters;
    const ef = state.exportFilters;
    const ep = state.exportPreview || {
      individualCount: 0,
      groupTeamsCount: 0,
      teamMembersCount: 0,
      eventSummaryCount: 0,
      totalRecords: 0,
    };

    const eventOptionsHtml = (selectedVal) =>
      `<option value="">All events</option>` +
      (filterOptions.events || [])
        .map((ev) => `<option value="${esc(ev.id)}" ${selectedVal === ev.id ? 'selected' : ''}>${esc(ev.name)} (${esc(ev.type)})</option>`)
        .join('');
    const deptOptionsHtml = (selectedVal) =>
      `<option value="">All departments</option>` +
      (filterOptions.departments || [])
        .map((d) => `<option value="${esc(d)}" ${selectedVal === d ? 'selected' : ''}>${esc(d)}</option>`)
        .join('');
    const semOptionsHtml = (selectedVal) =>
      `<option value="">All semesters</option>` +
      (filterOptions.semesters || [])
        .map((sem) => `<option value="${esc(sem)}" ${selectedVal === sem ? 'selected' : ''}>Sem ${esc(sem)}</option>`)
        .join('');

    const paginationBar = (pageObj, which) =>
      pageObj.total > 0
        ? `<div class="pagination-bar">
            <span>Showing ${((pageObj.page - 1) * pageObj.pageSize) + 1}–${Math.min(pageObj.total, pageObj.page * pageObj.pageSize)} of <strong>${pageObj.total}</strong> records</span>
            <div class="inline-actions">
              <button type="button" class="button button-small button-secondary" data-reg-page="${which}:${pageObj.page - 1}" ${pageObj.page <= 1 ? 'disabled style="opacity:.45"' : ''}>← Prev</button>
              <span>Page ${pageObj.page} of ${pageObj.totalPages}</span>
              <button type="button" class="button button-small button-secondary" data-reg-page="${which}:${pageObj.page + 1}" ${pageObj.page >= pageObj.totalPages ? 'disabled style="opacity:.45"' : ''}>Next →</button>
            </div>
          </div>`
        : '';

    return `<div class="toolbar">
        <div>
          <h2>Registration management & export centre</h2>
          <p style="font-size:10px;color:var(--muted)">Inspect, filter, identify multi-group participants, and export genuine .xlsx reports.</p>
        </div>
      </div>

      <div class="reg-summary-grid">
        <div class="stat-card"><span>INDIVIDUAL REGISTRATIONS</span><strong>${summary.totalIndividual}</strong><small>${summary.allIndividualRows ?? summary.totalIndividual} total records</small></div>
        <div class="stat-card"><span>GROUP REGISTRATIONS</span><strong>${summary.totalGroupRegistrations}</strong><small>${summary.allGroupRows ?? summary.totalGroupRegistrations} total team records</small></div>
        <div class="stat-card"><span>REGISTERED STUDENTS</span><strong>${summary.totalRegisteredStudents}</strong><small>Unique active participants</small></div>
        <div class="stat-card"><span>REGISTERED TEAMS</span><strong>${summary.totalRegisteredTeams}</strong><small>${summary.mixedDepartmentTeamsCount > 0 ? `${summary.mixedDepartmentTeamsCount} mixed-dept flagged` : 'All teams single-dept'}</small></div>
      </div>

      ${
        summary.mixedDepartmentTeamsCount > 0
          ? `<div class="demo-warning" style="margin-bottom:16px">
              <strong>Historical Mixed-Department Team Review:</strong>
              ${summary.mixedDepartmentTeamsCount} existing group team(s) registered before the same-department restriction contain members from different departments. Existing registrations and published results are preserved below and flagged for administrator review.
            </div>`
          : ''
      }

      ${
        eventCounts.length
          ? `<div class="event-counts-strip">${eventCounts
              .map(
                (ev) => `<div class="event-count-chip">
                  <strong>${esc(ev.name)}</strong>
                  <span>${
                    ev.type === 'Individual'
                      ? `${ev.individualCount} individual`
                      : `${ev.groupTeamsCount} teams · ${ev.totalParticipants} members`
                  } · ${esc(ev.mode)}</span>
                </div>`
              )
              .join('')}</div>`
          : ''
      }

      <section class="export-centre">
        <div class="panel-header" style="margin-bottom:0">
          <div>
            <div class="section-kicker">EXCEL EXPORT CENTRE (.XLSX)</div>
            <h3 style="margin:4px 0 0">Export filtered registrations</h3>
          </div>
          <div class="inline-actions">
            <a class="button button-small button-secondary" href="/api/admin/export/registrations.xlsx?${exportQueryString('individual')}">All Individual</a>
            <a class="button button-small button-secondary" href="/api/admin/export/registrations.xlsx?${exportQueryString('groups')}">All Group</a>
            <a class="button button-small button-secondary" href="/api/admin/export/registrations.xlsx?scope=all">All Festival</a>
          </div>
        </div>
        <div class="export-grid">
          <div>
            <label class="field-label" for="expScope">EXPORT TYPE</label>
            <select id="expScope" class="text-input">
              <option value="all" ${ef.scope === 'all' ? 'selected' : ''}>All (4 worksheets)</option>
              <option value="individual" ${ef.scope === 'individual' ? 'selected' : ''}>Individual only</option>
              <option value="groups" ${ef.scope === 'groups' ? 'selected' : ''}>Group only (Teams + Members)</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="expEvent">EVENT</label>
            <select id="expEvent" class="text-input">${eventOptionsHtml(ef.eventId)}</select>
          </div>
          <div>
            <label class="field-label" for="expDept">DEPARTMENT</label>
            <select id="expDept" class="text-input">${deptOptionsHtml(ef.department)}</select>
          </div>
          <div>
            <label class="field-label" for="expSem">SEMESTER</label>
            <select id="expSem" class="text-input">${semOptionsHtml(ef.semester)}</select>
          </div>
          <div>
            <label class="field-label" for="expStatus">STATUS</label>
            <select id="expStatus" class="text-input">
              <option value="" ${!ef.status ? 'selected' : ''}>All statuses</option>
              <option value="Confirmed" ${ef.status === 'Confirmed' ? 'selected' : ''}>Confirmed</option>
              <option value="Cancelled" ${ef.status === 'Cancelled' ? 'selected' : ''}>Cancelled</option>
            </select>
          </div>
        </div>
        <div class="export-footer">
          <div style="font-size:11px;color:var(--muted)">
            Records included in export:
            <strong>${ep.totalRecords}</strong> primary (${ep.individualCount} individual, ${ep.groupTeamsCount} teams, ${ep.teamMembersCount} team members${ef.scope === 'all' ? `, ${ep.eventSummaryCount} events summary` : ''}) · Chess Numbers formatted as text.
          </div>
          <a class="button" href="/api/admin/export/registrations.xlsx?${exportQueryString()}">Download .xlsx (${ep.totalRecords}) <span>↓</span></a>
        </div>
      </section>

      <div class="tabs" style="margin-bottom:16px">
        <button class="tab ${sub === 'individual' ? 'active' : ''}" data-admin-reg-tab="individual">A. Individual Registrations (${indPageData.total})</button>
        <button class="tab ${sub === 'groups' ? 'active' : ''}" data-admin-reg-tab="groups">B. Group Registrations (${grpPageData.total})</button>
        <button class="tab ${sub === 'history' ? 'active' : ''}" data-admin-reg-tab="history">Audit History (${regAudit.length})</button>
      </div>

      ${
        sub !== 'history'
          ? `<div class="filters" style="margin-top:0">
              <input id="adminRegSearch" class="search" value="${esc(rf.q)}" placeholder="Search Chess No., name, admission, team, event…">
              <select id="adminRegEvent" class="select-filter">${eventOptionsHtml(rf.eventId)}</select>
              <select id="adminRegDept" class="select-filter">${deptOptionsHtml(rf.department)}</select>
              <select id="adminRegSem" class="select-filter">${semOptionsHtml(rf.semester)}</select>
              <select id="adminRegStatus" class="select-filter">
                <option value="" ${!rf.status ? 'selected' : ''}>All statuses</option>
                <option value="Confirmed" ${rf.status === 'Confirmed' ? 'selected' : ''}>Confirmed</option>
                <option value="Cancelled" ${rf.status === 'Cancelled' ? 'selected' : ''}>Cancelled</option>
              </select>
              ${
                sub === 'groups'
                  ? `<label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;cursor:pointer">
                      <input type="checkbox" id="adminRegMultiGroup" ${rf.multiGroupOnly ? 'checked' : ''}> Multi-group members only
                     </label>`
                  : ''
              }
              <button type="button" class="button-text" id="clearRegFiltersBtn">Reset</button>
            </div>`
          : ''
      }

      ${
        sub === 'individual'
          ? `<div class="table-wrap"><table class="data-table">
              <thead><tr><th>Chess No.</th><th>Student Name</th><th>Admission No.</th><th>Department</th><th>Semester</th><th>Event Name</th><th>Registration Date</th><th>Status</th></tr></thead>
              <tbody>${
                indPageData.items.length
                  ? indPageData.items
                      .map(
                        (r) => `<tr>
                          <td><span class="chess-pill">#${esc(r.chessNumber)}</span></td>
                          <td><strong>${esc(r.studentName)}</strong><br><small style="color:var(--muted)">${esc(r.id)}</small></td>
                          <td>${esc(r.admission)}</td>
                          <td>${esc(r.department)}</td>
                          <td>${esc(r.semester)}</td>
                          <td>${esc(r.eventName)}<br><small style="color:var(--muted)">${esc(r.mode)}</small></td>
                          <td>${esc((r.registeredAt || '').slice(0, 10))}</td>
                          <td><span class="status ${r.status === 'Cancelled' ? 'cancelled' : ''}">${esc(r.status)}</span></td>
                        </tr>`
                      )
                      .join('')
                  : '<tr><td colspan="8" style="text-align:center;padding:30px;color:var(--muted)">No individual registrations match these filters.</td></tr>'
              }</tbody>
            </table></div>
            ${paginationBar(indPageData, 'ind')}`
          : sub === 'groups'
            ? `<div class="table-wrap"><table class="data-table">
                <thead><tr><th>Event Name</th><th>Team & Dept</th><th>Team Leader</th><th>Members & Depts</th><th>Size</th><th>Date</th><th>Status</th><th>Details</th></tr></thead>
                <tbody>${
                  grpPageData.items.length
                    ? grpPageData.items
                        .map((g) => {
                          const expanded = state.expandedTeamIds.has(g.id);
                          const teamDept = g.teamDepartment || g.leaderDepartment;
                          return `<tr class="${g.hasDepartmentMismatch ? 'selected' : ''}">
                            <td><strong>${esc(g.eventName)}</strong><br><small style="color:var(--muted)">${esc(g.mode)}</small></td>
                            <td>
                              <strong>${esc(g.teamName)}</strong>
                              <span class="tag gold" style="margin-left:4px">${esc(teamDept)}</span>
                              <br><small style="color:var(--muted)">${esc(g.id)}</small>
                              ${
                                g.hasDepartmentMismatch
                                  ? `<br><span class="status cancelled" style="margin-top:4px;display:inline-block">⚠ Historical Mixed-Dept</span>`
                                  : ''
                              }
                            </td>
                            <td><span class="chess-pill">#${esc(g.leaderChessNumber)}</span> ${esc(g.leaderName)}<br><small>Dept: <strong>${esc(g.leaderDepartment)}</strong></small></td>
                            <td>
                              ${(g.members || []).map((m) => `<span class="chess-pill" style="margin:1px 2px">#${esc(m.chessNumber)} ${esc(m.department)}</span>`).join('')}
                              <br><small>All member depts: ${(g.departments || []).map(esc).join(', ')}</small>
                              ${g.multiGroupMemberCount > 0 ? `<span class="multi-group-pill">${g.multiGroupMemberCount} multi-group</span>` : ''}
                            </td>
                            <td>${g.teamSize}</td>
                            <td>${esc((g.registeredAt || '').slice(0, 10))}</td>
                            <td><span class="status ${g.status === 'Cancelled' ? 'cancelled' : ''}">${esc(g.status)}</span></td>
                            <td>
                              <button type="button" class="button-text" data-toggle-team="${esc(g.id)}">${expanded ? 'Hide ▲' : 'Expand ▼'}</button>
                              ${
                                g.status === 'Confirmed'
                                  ? `<br><button type="button" class="button-text" data-admin-edit-team="${esc(g.id)}">Review / Edit</button>`
                                  : ''
                              }
                            </td>
                          </tr>
                          ${
                            expanded
                              ? `<tr class="expanded-row"><td colspan="8">
                                  <div class="expanded-team-box">
                                    <strong>Team members (${g.teamSize}) · ${esc(g.teamName)} · Team Department: ${esc(teamDept)}</strong>
                                    ${
                                      g.hasDepartmentMismatch
                                        ? `<div class="demo-warning" style="margin-top:8px">
                                            Flagged for review: Leader department is <strong>${esc(g.leaderDepartment)}</strong>, while member department(s) include <strong>${(g.departments || []).map(esc).join(', ')}</strong>.
                                            Mismatched member(s): ${(g.mismatchedMembers || []).map((m) => `#${esc(m.chessNumber)} ${esc(m.name)} (${esc(m.department)})`).join(', ')}.
                                          </div>`
                                        : ''
                                    }
                                    <div class="team-roster" style="margin-top:8px">
                                      ${(g.members || [])
                                        .map((m) => {
                                          const isMismatch =
                                            String(m.department || '').trim().toUpperCase() !==
                                            String(g.leaderDepartment || '').trim().toUpperCase();
                                          return `<div class="team-member-row">
                                            <span>
                                              <span class="chess-pill">#${esc(m.chessNumber)}</span>
                                              <strong style="margin-left:6px">${esc(m.name)}</strong> · ${esc(m.admission)} · <strong>${esc(m.department)}</strong> (Sem ${esc(m.semester)})
                                              ${isMismatch ? '<span class="status cancelled" style="margin-left:6px">Dept mismatch</span>' : ''}
                                              ${
                                                m.isMultiGroup
                                                  ? `<span class="multi-group-pill">In ${m.groupEventCount} group events: ${esc((m.groupEvents || []).join(', '))}</span>`
                                                  : ''
                                              }
                                            </span>
                                            <span class="tag ${m.role === 'leader' ? '' : 'gray'}">${esc(m.role)}</span>
                                          </div>`;
                                        })
                                        .join('')}
                                    </div>
                                  </div>
                                </td></tr>`
                              : ''
                          }`;
                        })
                        .join('')
                    : '<tr><td colspan="8" style="text-align:center;padding:30px;color:var(--muted)">No group registrations match these filters.</td></tr>'
                }</tbody>
              </table></div>
              ${paginationBar(grpPageData, 'grp')}`
            : `<div class="table-wrap"><table class="data-table">
                <thead><tr><th>Time</th><th>Kind</th><th>Reg/Team ID</th><th>Action</th><th>Actor</th><th>Details</th></tr></thead>
                <tbody>${
                  regAudit.length
                    ? regAudit
                        .map(
                          (a) => `<tr>
                            <td>${esc((a.createdAt || '').slice(0, 19).replace('T', ' '))}</td>
                            <td>${esc(a.kind)}</td>
                            <td>${esc(a.registrationId)}</td>
                            <td><strong>${esc(a.action)}</strong></td>
                            <td>${esc(a.actorRole)} #${esc(a.actorId)}</td>
                            <td><small>${esc(a.details)}</small></td>
                          </tr>`
                        )
                        .join('')
                    : '<tr><td colspan="6" style="text-align:center;padding:30px;color:var(--muted)">No registration audit events yet.</td></tr>'
                }</tbody>
              </table></div>`
      }`;
  }

  if (tab === 'results') {
    const rows = state.adminResults || [];
    const history = state.resultHistory || [];
    const formatPlacementCell = (placements, pos) => {
      const matches = (placements || []).filter((x) => Number(x.position) === pos);
      if (!matches.length) return '<span style="color:var(--muted)">—</span>';
      return matches
        .map((p) => {
          if (p.registrationKind === 'team') {
            return `<div style="margin-bottom:6px"><strong>${esc(p.teamName)}</strong><br><small>Leader #${esc(p.leaderChessNumber)} · ${(p.departments || []).map(esc).join('/')} · ${esc(p.points)} pts</small></div>`;
          }
          return `<div style="margin-bottom:6px"><strong>${esc(p.studentName)}</strong> <span class="chess-pill">#${esc(p.chessNumber)}</span><br><small>${esc(p.department)} · ${esc(p.points)} pts</small></div>`;
        })
        .join('');
    };

    return `<div class="toolbar">
        <div>
          <h2>Results & scoring</h2>
          <p style="font-size:10px;color:var(--muted)">Multi-winner dynamic selection · Individual (5 / 3 / 1) & Group (10 / 6 / 2)</p>
        </div>
        <button class="button" data-admin="result-new">+ Enter results</button>
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Event</th><th>1st place</th><th>2nd place</th><th>3rd place</th><th>Status</th><th>Updated by</th><th>Action</th></tr></thead>
        <tbody>${
          rows.length
            ? rows
                .map(
                  (r) => `<tr>
                    <td><strong>${esc(r.event)}</strong><br><small style="color:var(--muted)">${esc(r.eventType)}</small></td>
                    <td>${formatPlacementCell(r.placements, 1)}</td>
                    <td>${formatPlacementCell(r.placements, 2)}</td>
                    <td>${formatPlacementCell(r.placements, 3)}</td>
                    <td><span class="status ${r.status === 'Draft' ? 'draft' : ''}">${esc(r.status)}</span></td>
                    <td><small>${esc(r.updatedBy || 'admin')}<br>${esc((r.updatedAt || '').slice(0, 10))}</small></td>
                    <td><button class="button-text" data-edit-result="${esc(r.eventId)}">${r.status === 'Draft' ? 'Edit / Publish' : 'Edit / Correct'}</button></td>
                  </tr>`
                )
                .join('')
            : '<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--muted)">No results saved or published yet.</td></tr>'
        }</tbody>
      </table></div>
      ${
        history.length
          ? `<div class="toolbar" style="margin-top:28px"><h2>Result change history</h2></div>
             <div class="table-wrap"><table class="data-table">
               <thead><tr><th>Time</th><th>Event</th><th>Action</th><th>Administrator</th><th>Status</th><th>Reason</th></tr></thead>
               <tbody>${history
                 .map(
                   (h) => `<tr>
                     <td>${esc((h.createdAt || '').slice(0, 19).replace('T', ' '))}</td>
                     <td><strong>${esc(h.eventName)}</strong></td>
                     <td>${esc(h.action)}</td>
                     <td>${esc(h.adminActor)}</td>
                     <td><span class="status ${h.status === 'Draft' ? 'draft' : ''}">${esc(h.status)}</span></td>
                     <td><small>${esc(h.reason || '—')}</small></td>
                   </tr>`
                 )
                 .join('')}</tbody>
             </table></div>`
          : ''
      }`;
  }

  if (tab === 'departments') {
    return `<div class="toolbar"><h2>Departments</h2><button class="button" data-admin="dept-new">+ Add department</button></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Abbreviation</th><th>Department</th><th>Students</th><th>Individual</th><th>Group</th><th>Total Points</th><th>Status</th></tr></thead>
        <tbody>${
          state.depts.length
            ? rankedDepartments()
                .map(
                  (d) => `<tr><td><strong>${esc(d.code)}</strong></td><td>${esc(d.name)}</td><td>${d.students ?? 0}</td><td>${d.individualPoints}</td><td>${d.groupPoints}</td><td><strong>${d.totalPoints}</strong></td><td><span class="status">Active</span></td></tr>`
                )
                .join('')
            : '<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--muted)">No departments yet.</td></tr>'
        }</tbody>
      </table></div>`;
  }

  if (tab === 'leaderboard') {
    return `<div class="toolbar"><h2>Leaderboard</h2><div class="inline-actions"><a class="text-link" href="/live" data-route="live">Live Dashboard ↗</a> &nbsp; <a class="text-link" href="#leaderboard">Public view ↗</a></div></div>${leaderboard()}`;
  }

  if (tab === 'announcements') {
    const allAnns = state.adminAnnouncements || [];
    return `<div class="toolbar">
        <div>
          <h2>Announcements</h2>
          <p style="font-size:10px;color:var(--muted)">Draft, publish, edit, and broadcast live popup updates to students and guests.</p>
        </div>
        <button class="button" data-admin="announcement-new">+ New announcement</button>
      </div>
      <div class="panel">${
        allAnns.length
          ? allAnns
              .map(
                (a) => `<div class="mini-item" style="align-items:flex-start">
                  <div style="flex:1;padding-right:12px">
                    <div class="inline-actions" style="margin-bottom:4px">
                      <span class="priority-badge ${esc(a.priority || 'general')}">${esc((a.priority || 'general').toUpperCase())}</span>
                      <span class="status ${a.status === 'Draft' ? 'draft' : ''}">${esc(a.status)}</span>
                      <small style="color:var(--muted)">Updated ${esc(formatDateTimeShort(a.updatedAt || a.createdAt))}${a.publishedAt ? ` · Published ${esc(formatDateTimeShort(a.publishedAt))}` : ''}</small>
                    </div>
                    <strong>${esc(a.title)}</strong>
                    <small style="display:block;margin-top:4px;color:var(--muted)">${esc(a.content)}</small>
                    ${a.attachmentUrl ? `<small style="display:block;margin-top:4px"><a class="text-link" href="${esc(a.attachmentUrl)}" target="_blank" rel="noopener noreferrer">Attachment ↗</a></small>` : ''}
                  </div>
                  <div class="inline-actions">
                    ${
                      a.status === 'Draft'
                        ? `<button type="button" class="button button-small" data-publish-announcement="${esc(a.id)}">Publish</button>`
                        : ''
                    }
                    <button type="button" class="button-text" data-edit-announcement="${esc(a.id)}">Edit</button>
                    <button type="button" class="button-text" style="color:var(--danger)" data-delete-announcement="${esc(a.id)}">Delete</button>
                  </div>
                </div>`
              )
              .join('')
          : '<p class="help-note">No announcements created yet.</p>'
      }</div>`;
  }

  if (tab === 'admins') {
    return `<div class="toolbar"><h2>Administrator accounts</h2><button class="button" data-admin="admin-new">+ Add administrator</button></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th></tr></thead>
        <tbody>
          <tr><td>Festival Administrator</td><td>Server password</td><td>Super admin</td><td><span class="status">Active</span></td></tr>
          ${state.admins.map((a) => `<tr><td>${esc(a.name)}</td><td>${esc(a.username)}</td><td>Administrator</td><td><span class="status">Active</span></td></tr>`).join('')}
        </tbody>
      </table></div>
      <p class="help-note">Only the server administrator can add delegated administrator accounts.</p>`;
  }

  if (tab === 'audit') {
    return `<div class="toolbar"><h2>Audit log</h2><span class="tag gray">${state.audit.length} RECORDS</span></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Action</th><th>Entity</th><th>Time</th></tr></thead>
        <tbody>${state.audit.map((r) => `<tr><td>${esc(r.action)}</td><td>${esc(r.entity)}</td><td>${esc(r.at)}</td></tr>`).join('')}</tbody>
      </table></div>`;
  }

  return `<div class="panel">
    <div class="panel-header"><h3>Festival settings</h3></div>
    <div class="rule-line">Chess Number range <strong style="float:right">1000 – 9999 (9000 max)</strong></div>
    <div class="rule-line">Individual On-Stage limit <strong style="float:right">3 events</strong></div>
    <div class="rule-line">Individual Off-Stage limit <strong style="float:right">Unlimited</strong></div>
    <div class="rule-line">Group event limit (leader or member) <strong style="float:right">2 events</strong></div>
    <div class="rule-line">Tie handling <strong style="float:right">Full placement points to each tied winner; shared rank on equal total</strong></div>
    <form id="settingsPolicyForm" style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
      <label class="field-label" for="groupScoringPolicySelect">MULTI-DEPARTMENT GROUP RESULT ATTRIBUTION</label>
      <p style="font-size:11px;color:var(--muted);margin:4px 0 10px">Choose how Group event placement points (10 / 6 / 2) are credited when a winning team includes members from multiple departments.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <select id="groupScoringPolicySelect" class="text-input" name="groupScoringPolicy" style="max-width:420px;margin:0">
          <option value="split_equally" ${state.groupScoringPolicy === 'split_equally' ? 'selected' : ''}>Split points equally across participating departments (Recommended)</option>
          <option value="each_represented_department" ${state.groupScoringPolicy === 'each_represented_department' ? 'selected' : ''}>Award full placement points to each represented department</option>
          <option value="team_leader_department" ${state.groupScoringPolicy === 'team_leader_department' ? 'selected' : ''}>Award full placement points to team leader's department</option>
        </select>
        <button class="button" type="submit">Save & recalculate</button>
      </div>
    </form>
  </div>`;
}

function captureLeaderboardRowPositions() {
  const map = new Map();
  document.querySelectorAll('[data-dept-row]').forEach((el) => {
    const key = el.dataset.deptRow;
    if (key) map.set(key, el.getBoundingClientRect().top);
  });
  return map;
}

function runLeaderboardAnimations(prevPositions) {
  const reduce = prefersReducedMotion();
  if (!reduce && prevPositions.size) {
    document.querySelectorAll('[data-dept-row]').forEach((el) => {
      const code = el.dataset.deptRow;
      const oldTop = prevPositions.get(code);
      if (oldTop === undefined) return;
      const newTop = el.getBoundingClientRect().top;
      const delta = oldTop - newTop;
      if (Math.abs(delta) > 2 && Math.abs(delta) < 600) {
        el.style.transition = 'none';
        el.style.transform = `translateY(${delta}px)`;
        requestAnimationFrame(() => {
          el.style.transition = '';
          el.style.transform = '';
        });
      }
    });
  }

  if (!reduce && state.live.animatedDepts.size) {
    document.querySelectorAll('[data-anim-dept]').forEach((el) => {
      const code = el.dataset.animDept;
      if (!state.live.animatedDepts.has(code)) return;
      const targetVal = Number(el.dataset.animScore || 0);
      const startVal = Number(state.live.previousDrawScores.get(code) ?? targetVal);
      if (startVal === targetVal) return;
      const duration = 600;
      const startTs = performance.now();
      const step = (now) => {
        const progress = Math.min(1, (now - startTs) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        const cur = Math.round((startVal + (targetVal - startVal) * eased) * 100) / 100;
        el.textContent = Number.isInteger(targetVal) && progress === 1 ? String(targetVal) : String(Math.round(cur * 10) / 10);
        if (progress < 1) requestAnimationFrame(step);
        else el.textContent = String(targetVal);
      };
      requestAnimationFrame(step);
    });
  }

  state.live.animatedDepts.clear();
  state.live.rankChanges.clear();
  state.live.previousDrawScores.clear();
}

function render() {
  const { route, parts } = getCurrentRoute();
  const prevRowPositions = captureLeaderboardRowPositions();

  document.querySelectorAll('.main-nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === route));
  document.getElementById('mainNav').classList.remove('open');

  if (route === 'home') app.innerHTML = home();
  else if (route === 'live') {
    app.innerHTML = liveDashboardPage();
    if (!state.live.departments.length) fetchLiveDashboard(true, false);
  } else if (route === 'events') app.innerHTML = eventsPage();
  else if (route === 'event') app.innerHTML = eventDetail(parts[1]);
  else if (route === 'leaderboard') app.innerHTML = leaderboardPage();
  else if (route === 'results') app.innerHTML = resultsPage();
  else if (route === 'login') app.innerHTML = currentSession.role === 'student' ? dashPage() : loginPage();
  else if (route === 'dashboard' || route === 'profile') app.innerHTML = currentSession.role === 'student' ? dashPage() : loginPage();
  else if (route === 'registrations') app.innerHTML = currentSession.role === 'student' ? registrationsPage() : loginPage();
  else if (route === 'admin') app.innerHTML = currentSession.role === 'admin' ? adminPage(parts[1] || 'overview') : adminLoginPage();
  else app.innerHTML = home();

  if (route === 'events') filterEvents();

  if (route === 'admin') {
    clearLivePopupPresentation();
  } else if (route === 'live') {
    enqueueLiveAnnouncements(state.live.announcements);
  } else {
    advanceAnnouncementQueue();
  }

  const portalHref =
    currentSession.role === 'student' ? '#dashboard' : currentSession.role === 'admin' ? '#admin' : '#login';
  document.querySelector('.mobile-bottom')?.remove();
  app.insertAdjacentHTML(
    'afterend',
    `<nav class="mobile-bottom" aria-label="Quick navigation">
      <a href="#home"><span>⌂</span>Home</a>
      <a href="/live" data-route="live"><span>●</span>Live</a>
      <a href="#events"><span>◷</span>Events</a>
      <a href="#results"><span>✳</span>Results</a>
      <a href="${portalHref}"><span>◎</span>Portal</a>
    </nav>`
  );

  updateTopActions();
  activateInteractions();
  runLeaderboardAnimations(prevRowPositions);
}

function ensureRevealObserver() {
  if (prefersReducedMotion() || !('IntersectionObserver' in window)) return null;
  if (!revealObserver) {
    revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((item) => {
          if (item.isIntersecting) {
            item.target.classList.add('is-visible');
            revealObserver?.unobserve(item.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );
  }
  return revealObserver;
}

function updateScrollParallax() {
  scrollParallaxRaf = 0;
  if (prefersReducedMotion()) return;
  const scrollY = window.scrollY || window.pageYOffset || 0;
  const hero = app.querySelector('.hero');
  if (hero) {
    const heroRect = hero.getBoundingClientRect();
    const progress = Math.max(-0.5, Math.min(1, -heroRect.top / Math.max(1, heroRect.height)));
    hero.style.setProperty('--hero-scroll-y', `${(progress * 26).toFixed(1)}px`);
  }
  document.documentElement.style.setProperty('--page-scroll', String(Math.round(scrollY)));
}

function bindScrollParallax() {
  if (scrollParallaxBound || prefersReducedMotion()) return;
  scrollParallaxBound = true;
  window.addEventListener(
    'scroll',
    () => {
      if (!scrollParallaxRaf) {
        scrollParallaxRaf = requestAnimationFrame(updateScrollParallax);
      }
    },
    { passive: true }
  );
  updateScrollParallax();
}

function bindCardEffects(rootEl, { resetObserver = false } = {}) {
  if (resetObserver && revealObserver) {
    revealObserver.disconnect();
    revealObserver = null;
  }
  const targets = rootEl.querySelectorAll(
    '.hero-copy,.hero-art,.section-head,.event-card,.split-inner>div,.scoreboard-row,.page-title,.detail-main,.detail-side,.result-card,.panel,.stat-card,.login-card,.table-wrap'
  );
  const footer = document.querySelector('footer.footer');
  const allTargets = footer && rootEl === app ? [...targets, footer] : [...targets];
  const obs = ensureRevealObserver();

  allTargets.forEach((el, i) => {
    el.classList.add('reveal');
    if (el.classList.contains('event-card') || el.classList.contains('result-card')) {
      const siblingIdx = el.parentElement ? [...el.parentElement.children].indexOf(el) : i;
      el.style.setProperty('--stagger', `${Math.min(6, Math.max(0, siblingIdx % 6)) * 65}ms`);
    } else if (el.classList.contains('scoreboard-row')) {
      const item = el.parentElement;
      const list = item?.parentElement;
      const siblingIdx = list ? [...list.children].indexOf(item) : i;
      el.style.setProperty('--stagger', `${Math.min(8, Math.max(0, siblingIdx % 8)) * 55}ms`);
    } else if (i % 4) {
      el.classList.add(`reveal-delay-${i % 4}`);
    }
    if (obs) {
      obs.observe(el);
    } else {
      el.classList.add('is-visible');
    }
  });

  rootEl.querySelectorAll('.event-card').forEach((card) => {
    if (card.dataset.motionBound) return;
    card.dataset.motionBound = 'true';
    card.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch' || prefersReducedMotion()) return;
      const r = card.getBoundingClientRect();
      const x = (ev.clientX - r.left) / r.width;
      const y = (ev.clientY - r.top) / r.height;
      card.style.setProperty('--card-x', `${x * 100}%`);
      card.style.setProperty('--card-y', `${y * 100}%`);
      card.style.setProperty('--tilt-x', `${(x - 0.5) * 2.6}deg`);
      card.style.setProperty('--tilt-y', `${(0.5 - y) * 2.6}deg`);
    });
    card.addEventListener('pointerleave', () => {
      card.style.setProperty('--tilt-x', '0deg');
      card.style.setProperty('--tilt-y', '0deg');
    });
  });
}

function activateInteractions() {
  cleanupMotionListeners();
  bindCardEffects(app, { resetObserver: true });
  bindScrollParallax();

  const hero = app.querySelector('.hero');
  if (hero) {
    hero.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch' || prefersReducedMotion()) return;
      const r = hero.getBoundingClientRect();
      const nx = (ev.clientX - r.left) / Math.max(1, r.width) - 0.5;
      const ny = (ev.clientY - r.top) / Math.max(1, r.height) - 0.5;
      hero.style.setProperty('--pointer-x', `${ev.clientX - r.left}px`);
      hero.style.setProperty('--pointer-y', `${ev.clientY - r.top}px`);
      hero.style.setProperty('--hero-px', `${(-nx * 16).toFixed(1)}px`);
      hero.style.setProperty('--hero-py', `${(-ny * 12).toFixed(1)}px`);
      hero.style.setProperty('--emblem-px', `${(nx * 10).toFixed(1)}px`);
      hero.style.setProperty('--emblem-py', `${(ny * 8).toFixed(1)}px`);
    });
    hero.addEventListener('pointerleave', () => {
      hero.style.setProperty('--hero-px', '0px');
      hero.style.setProperty('--hero-py', '0px');
      hero.style.setProperty('--emblem-px', '0px');
      hero.style.setProperty('--emblem-py', '0px');
    });
  }
  const flower = app.querySelector('.art-flower');
  if (flower) {
    flower.addEventListener('click', () => {
      flower.classList.remove('flower-pop');
      void flower.offsetWidth;
      flower.classList.add('flower-pop');
    });
  }
}

function filterEvents() {
  const q = (document.getElementById('eventSearch')?.value || '').toLowerCase();
  const t = document.getElementById('typeFilter')?.value || '';
  const m = document.getElementById('modeFilter')?.value || '';
  const s = document.getElementById('statusFilter')?.value || '';
  const items = state.events.filter(
    (e) =>
      (!q || (e.name + ' ' + e.desc).toLowerCase().includes(q)) &&
      (!t || e.type === t) &&
      (!m || e.mode === m) &&
      (!s || e.status === s)
  );
  const list = document.getElementById('eventList');
  if (list) {
    list.innerHTML = items.length
      ? items.map(eventCard).join('')
      : '<div class="empty-state">No events match those filters. Try another search.</div>';
    bindCardEffects(list);
  }
  const count = document.getElementById('filterCount');
  if (count) count.textContent = `${items.length} events`;
}

function modal(html, wide = false) {
  state.dirtyModal = false;
  document.querySelector('.modal-backdrop')?.remove();
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="modal-backdrop"><section class="modal ${wide ? 'modal-wide' : ''}">${html}</section></div>`
  );
  const backdrop = document.querySelector('.modal-backdrop');
  backdrop?.addEventListener('input', () => {
    state.dirtyModal = true;
  });
  backdrop?.addEventListener('change', () => {
    state.dirtyModal = true;
  });
}

function closeModal(force = false) {
  if (!force && !confirmDiscardIfDirty()) return false;
  state.dirtyModal = false;
  document.querySelector('.modal-backdrop')?.remove();
  return true;
}
window.closeModal = closeModal;

function openEventModal(ev) {
  let selectedType = ev?.type === 'Group' ? 'Group' : 'Individual';
  let savedMinTeamSize = ev?.type === 'Group' && Number.isInteger(ev?.minTeamSize) && ev.minTeamSize >= 2 ? String(ev.minTeamSize) : '2';
  let savedMaxTeamSize = ev?.type === 'Group' && Number.isInteger(ev?.maxTeamSize) && ev.maxTeamSize >= 2 ? String(ev.maxTeamSize) : '8';
  let collapseTimer = null;

  modal(
    `<h2>${ev ? 'Edit event' : 'Create an event'}</h2>
    <p>Configure event details, eligibility, and team size constraints.</p>
    <form id="eventForm" data-id="${ev ? esc(ev.id) : ''}">
      <label class="field-label">EVENT NAME</label>
      <input class="text-input" required name="name" value="${esc(ev?.name || '')}" placeholder="e.g. Classical Vocal">
      <label class="field-label">DESCRIPTION</label>
      <input class="text-input" name="desc" value="${esc(ev?.desc || '')}" placeholder="Short event description">
      <div class="event-two-col">
        <div>
          <label class="field-label" for="eventTypeSelect">EVENT TYPE</label>
          <select id="eventTypeSelect" class="text-input" name="type">
            <option value="Individual" ${selectedType === 'Individual' ? 'selected' : ''}>Individual</option>
            <option value="Group" ${selectedType === 'Group' ? 'selected' : ''}>Group</option>
          </select>
        </div>
        <div>
          <label class="field-label">FORMAT</label>
          <select class="text-input" name="mode">
            <option ${ev?.mode === 'On-Stage' ? 'selected' : ''}>On-Stage</option>
            <option ${ev?.mode === 'Off-Stage' ? 'selected' : ''}>Off-Stage</option>
          </select>
        </div>
      </div>
      <div id="groupTeamFieldsSlot"></div>
      <div class="event-two-col">
        <div>
          <label class="field-label">EVENT DATE</label>
          <input class="text-input" type="date" name="date" value="${esc(ev?.day || '')}">
        </div>
        <div>
          <label class="field-label">REGISTRATION DEADLINE</label>
          <input class="text-input" type="date" name="deadline" value="${esc(ev?.deadline && /^\d{4}-\d{2}-\d{2}$/.test(ev.deadline) ? ev.deadline : '')}">
        </div>
      </div>
      <div class="event-two-col">
        <div>
          <label class="field-label">VENUE</label>
          <input class="text-input" name="venue" value="${esc(ev?.venue || '')}">
        </div>
        <div>
          <label class="field-label">ALLOW CANCELLATION</label>
          <select class="text-input" name="allowCancel">
            <option value="true" ${ev?.allowCancel !== false ? 'selected' : ''}>Yes, while open</option>
            <option value="false" ${ev?.allowCancel === false ? 'selected' : ''}>No</option>
          </select>
        </div>
      </div>
      <div class="event-two-col">
        <div>
          <label class="field-label">ELIGIBLE DEPARTMENTS</label>
          <input class="text-input" name="eligible" value="${esc(ev?.eligible || 'All departments')}" placeholder="All departments or CSA, CSB">
        </div>
        <div>
          <label class="field-label">REGISTRATION STATUS</label>
          <select class="text-input" name="status">
            <option ${ev?.status === 'Draft' ? 'selected' : ''}>Draft</option>
            <option ${!ev || ev.status === 'Open' ? 'selected' : ''}>Open</option>
            <option ${ev?.status === 'Closed' ? 'selected' : ''}>Closed</option>
            <option ${ev?.status === 'Completed' ? 'selected' : ''}>Completed</option>
          </select>
        </div>
      </div>
      <label class="field-label">EVENT RULES (ONE PER LINE)</label>
      <textarea class="text-input" name="rules" rows="3" style="height:82px;padding:10px 12px;resize:vertical">${esc((ev?.rules || []).join('\n'))}</textarea>
      <p id="eventFormError" class="help-note" role="alert"></p>
      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button class="button" type="submit">Save event</button>
      </div>
    </form>`,
    true
  );

  const typeSelect = document.getElementById('eventTypeSelect');
  const slot = document.getElementById('groupTeamFieldsSlot');
  const errEl = document.getElementById('eventFormError');

  function captureTeamFieldValues() {
    const minInput = document.getElementById('minTeamSizeInput');
    const maxInput = document.getElementById('maxTeamSizeInput');
    if (minInput) savedMinTeamSize = minInput.value;
    if (maxInput) savedMaxTeamSize = maxInput.value;
  }

  function clearFormError() {
    if (errEl) {
      errEl.textContent = '';
      errEl.style.color = '';
    }
  }

  function renderConditionalGroupFields(immediate = false) {
    if (!slot) return;
    clearTimeout(collapseTimer);
    clearFormError();

    if (selectedType === 'Group') {
      if (!savedMinTeamSize || Number(savedMinTeamSize) < 2) savedMinTeamSize = '2';
      if (!savedMaxTeamSize || Number(savedMaxTeamSize) < Number(savedMinTeamSize)) {
        savedMaxTeamSize = String(Math.max(Number(savedMinTeamSize) || 2, 8));
      }
      slot.innerHTML = `<div class="conditional-fields-inner">
        <div class="event-two-col">
          <div>
            <label class="field-label" for="minTeamSizeInput">MIN TEAM SIZE (GROUP)</label>
            <input id="minTeamSizeInput" class="text-input" type="number" min="2" max="50" required name="minTeamSize" value="${esc(savedMinTeamSize)}" placeholder="Min 2">
          </div>
          <div>
            <label class="field-label" for="maxTeamSizeInput">MAX TEAM SIZE (GROUP)</label>
            <input id="maxTeamSizeInput" class="text-input" type="number" min="2" max="50" required name="maxTeamSize" value="${esc(savedMaxTeamSize)}" placeholder="e.g. 8">
          </div>
        </div>
      </div>`;
      const minInput = document.getElementById('minTeamSizeInput');
      const maxInput = document.getElementById('maxTeamSizeInput');
      minInput?.addEventListener('input', () => {
        savedMinTeamSize = minInput.value;
        clearFormError();
      });
      maxInput?.addEventListener('input', () => {
        savedMaxTeamSize = maxInput.value;
        clearFormError();
      });
    } else {
      captureTeamFieldValues();
      const inner = slot.querySelector('.conditional-fields-inner');
      if (!inner || immediate) {
        slot.innerHTML = '';
        return;
      }
      slot.querySelectorAll('input').forEach((inp) => {
        inp.required = false;
        inp.disabled = true;
      });
      inner.classList.add('is-leaving');
      collapseTimer = setTimeout(() => {
        if (selectedType === 'Individual') slot.innerHTML = '';
      }, 210);
    }
  }

  renderConditionalGroupFields(true);

  typeSelect?.addEventListener('change', () => {
    selectedType = typeSelect.value === 'Group' ? 'Group' : 'Individual';
    renderConditionalGroupFields(false);
  });
}

function openResultModal(existingResult = null, draftState = null) {
  if (!state.events.length) {
    toast('Create an event before entering results.');
    return;
  }

  const isEdit = Boolean(existingResult);
  const initialEventId = draftState?.eventId || existingResult?.eventId || state.events[0]?.id || '';
  let currentEventId = initialEventId;
  let loadedData = null;

  const initPosList = (pos) => {
    if (draftState?.selectedByPos && Array.isArray(draftState.selectedByPos[pos])) {
      return [...draftState.selectedByPos[pos]];
    }
    if (existingResult?.placements) {
      return existingResult.placements.filter((p) => Number(p.position) === pos).map((p) => p.registrationId);
    }
    return [];
  };

  let selectedByPos = {
    1: initPosList(1),
    2: initPosList(2),
    3: initPosList(3),
  };
  let pickerOpen = {
    1: selectedByPos[1].length === 0,
    2: selectedByPos[2].length === 0,
    3: selectedByPos[3].length === 0,
  };
  let searchByPos = { 1: '', 2: '', 3: '' };
  let reasonText = draftState?.reason || '';

  modal(
    `<h2>${isEdit ? 'Edit / correct event results' : 'Enter event results'}</h2>
    <p>Assign one or more confirmed participants or teams per placement (1st, 2nd, 3rd).</p>
    <form id="resultForm">
      <label class="field-label" for="resultEventSelect">EVENT</label>
      <select id="resultEventSelect" class="text-input" name="eventId" ${isEdit ? 'disabled' : ''}>
        ${state.events
          .map(
            (e) =>
              `<option value="${esc(e.id)}" ${e.id === currentEventId ? 'selected' : ''}>${esc(e.name)} (${esc(e.type)} · ${esc(e.mode)})</option>`
          )
          .join('')}
      </select>
      <div id="resultDynamicBody" style="margin-top:12px">
        <div class="lookup-preview">Loading registered participants…</div>
      </div>
      <p id="resultFormError" class="help-note" role="alert"></p>
      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button class="button" type="submit" id="reviewResultBtn">Review & publish</button>
      </div>
    </form>`,
    true
  );

  if (draftState) state.dirtyModal = true;

  const eventSelect = document.getElementById('resultEventSelect');
  const dynamicBody = document.getElementById('resultDynamicBody');
  const errEl = document.getElementById('resultFormError');
  const reviewBtn = document.getElementById('reviewResultBtn');

  function formatOptionLabel(item, eventType) {
    if (eventType === 'Individual') {
      return `#${item.chessNumber} · ${item.name} · ${item.department} (Sem ${item.semester})`;
    }
    const membersShort = (item.members || []).map((m) => `#${m.chessNumber} ${m.name}`).join(', ');
    return `${item.teamName} · Leader: ${item.leaderName} (#${item.leaderChessNumber}) · Depts: ${(item.departments || []).join('/')} · Members: ${membersShort}`;
  }

  function itemMatchesSearch(item, eventType, query) {
    if (!query) return true;
    const q = query.toLowerCase();
    if (eventType === 'Individual') {
      return `${item.chessNumber} ${item.name} ${item.department} ${item.admission}`.toLowerCase().includes(q);
    }
    const memberHay = (item.members || []).map((m) => `${m.chessNumber} ${m.name} ${m.department}`).join(' ');
    return `${item.teamName} ${item.leaderName} ${item.leaderChessNumber} ${(item.departments || []).join(' ')} ${memberHay}`
      .toLowerCase()
      .includes(q);
  }

  function renderSelectedWinnerRow(item, eventType, pos) {
    if (!item) return '';
    if (eventType === 'Individual') {
      return `<div class="winner-selected-row">
        <div>
          <span class="chess-pill">#${esc(item.chessNumber)}</span>
          <strong style="margin-left:6px">${esc(item.name)}</strong> · ${esc(item.department)} (Sem ${esc(item.semester)})
          <br><small style="color:var(--muted)">Admission: ${esc(item.admission)} · Reg ID: ${esc(item.registrationId)}</small>
        </div>
        <button type="button" class="button-text" style="color:var(--danger)" data-remove-winner="${pos}:${esc(item.registrationId)}">Remove ✕</button>
      </div>`;
    }
    return `<div class="winner-selected-row">
      <div>
        <strong>${esc(item.teamName)}</strong> · <small>Team Dept: <strong>${esc(item.teamDepartment || (item.departments || []).join(', '))}</strong></small>
        ${item.hasDepartmentMismatch ? '<span class="status cancelled" style="margin-left:6px">Historical Mixed-Dept</span>' : ''}
        <br><small style="color:var(--muted)">Leader: <strong>${esc(item.leaderName)}</strong> <span class="chess-pill">#${esc(item.leaderChessNumber)}</span></small>
        <div style="margin-top:4px;font-size:10px;color:var(--muted)">
          Members: ${(item.members || []).map((m) => `#${esc(m.chessNumber)} ${esc(m.name)} (${esc(m.department)})`).join(' · ')}
        </div>
      </div>
      <button type="button" class="button-text" style="color:var(--danger)" data-remove-winner="${pos}:${esc(item.registrationId)}">Remove ✕</button>
    </div>`;
  }

  function computeDeptPreview() {
    if (!loadedData) return [];
    const scale = loadedData.eventType === 'Group' ? [10, 6, 2] : [5, 3, 1];
    const pMap = new Map((loadedData.participants || []).map((p) => [p.registrationId, p]));
    const policy = state.groupScoringPolicy || 'split_equally';
    const totals = new Map();
    const credit = (dept, pts) => {
      const code = String(dept || '').trim().toUpperCase();
      if (!code) return;
      totals.set(code, Math.round(((totals.get(code) || 0) + pts) * 100) / 100);
    };

    for (const pos of [1, 2, 3]) {
      const pts = scale[pos - 1];
      for (const regId of selectedByPos[pos] || []) {
        const item = pMap.get(regId);
        if (!item) continue;
        if (loadedData.eventType === 'Individual') {
          credit(item.department, pts);
        } else {
          const depts = (item.departments || [item.scoringDepartment]).filter(Boolean);
          if (depts.length === 1) credit(item.teamDepartment || item.scoringDepartment || depts[0], pts);
          else if (policy === 'team_leader_department') credit(item.scoringDepartment || depts[0], pts);
          else if (policy === 'each_represented_department') depts.forEach((d) => credit(d, pts));
          else {
            const share = Math.round((pts / Math.max(1, depts.length)) * 100) / 100;
            depts.forEach((d) => credit(d, share));
          }
        }
      }
    }
    return [...totals.entries()].map(([department, points]) => ({ department, points }));
  }

  function renderDynamicBody() {
    if (!dynamicBody || !loadedData) return;
    if (errEl) {
      errEl.textContent = '';
      errEl.style.color = '';
    }

    const { event: ev, eventType, participants } = loadedData;
    const duplicateExisting = !isEdit ? (state.adminResults || []).find((r) => r.eventId === ev.id) : null;
    const scale = eventType === 'Group' ? [10, 6, 2] : [5, 3, 1];
    const posTitles = ['FIRST PLACE', 'SECOND PLACE', 'THIRD PLACE'];
    const pMap = new Map(participants.map((p) => [p.registrationId, p]));

    if (duplicateExisting) {
      if (reviewBtn) reviewBtn.disabled = true;
      dynamicBody.innerHTML = `<div class="demo-warning">
        Results already exist for <strong>${esc(ev.name)}</strong> (${esc(duplicateExisting.status)}).
        Duplicate submissions are blocked — use <strong>Edit / Correct</strong> instead.
        <div style="margin-top:10px">
          <button type="button" class="button button-small" id="switchToEditResultBtn">Edit existing result →</button>
        </div>
      </div>`;
      document.getElementById('switchToEditResultBtn')?.addEventListener('click', () => {
        openResultModal(duplicateExisting);
      });
      return;
    }

    if (!participants.length) {
      if (reviewBtn) reviewBtn.disabled = true;
      dynamicBody.innerHTML = `<div class="demo-warning">
        No confirmed ${eventType === 'Group' ? 'teams' : 'individual registrations'} found for <strong>${esc(ev.name)}</strong>.
        Register eligible participants before entering results.
      </div>`;
      return;
    }

    if (reviewBtn) reviewBtn.disabled = false;
    const allChosen = new Set([...selectedByPos[1], ...selectedByPos[2], ...selectedByPos[3]]);
    const fewWarning =
      participants.length < 3
        ? `<div class="demo-warning" style="margin:8px 0">Only <strong>${participants.length}</strong> eligible ${eventType === 'Group' ? 'team(s)' : 'participant(s)'} registered — remaining placement(s) may stay unassigned.</div>`
        : '';

    const placementCards = [1, 2, 3]
      .map((pos) => {
        const chosenIds = selectedByPos[pos] || [];
        const filtered = participants.filter((item) => itemMatchesSearch(item, eventType, searchByPos[pos]));
        const isRequired = pos === 1 || (participants.length >= pos && allChosen.size < participants.length);
        const showPicker = pickerOpen[pos] || chosenIds.length === 0;
        const canAddMore = allChosen.size < participants.length;

        return `<div class="placement-card">
          <div class="placement-head">
            <label class="field-label" for="placementSelect${pos}">${posTitles[pos - 1]} ${chosenIds.length > 1 ? `<span class="tag">${chosenIds.length} TIED WINNERS</span>` : isRequired ? '' : '<span class="optional">OPTIONAL</span>'}</label>
            <span class="tag gold">${scale[pos - 1]} PTS EACH</span>
          </div>
          ${
            chosenIds.length
              ? `<div class="winner-list-box">${chosenIds
                  .map((id) => renderSelectedWinnerRow(pMap.get(id), eventType, pos))
                  .join('')}</div>`
              : ''
          }
          ${
            showPicker && canAddMore
              ? `<div style="margin-top:8px">
                  <input class="text-input placement-search" type="search" data-pos-search="${pos}" value="${esc(searchByPos[pos])}" placeholder="Search ${eventType === 'Group' ? 'team, leader, Chess No., or dept' : 'student name, 4-digit Chess No., or dept'}…">
                  <select id="placementSelect${pos}" class="text-input" data-pos-select="${pos}">
                    <option value="">${chosenIds.length ? `— Select additional ${posTitles[pos - 1].toLowerCase()} winner —` : `— Select ${posTitles[pos - 1].toLowerCase()} —`}</option>
                    ${filtered
                      .map((item) => {
                        const taken = allChosen.has(item.registrationId);
                        return `<option value="${esc(item.registrationId)}" ${taken ? 'disabled' : ''}>${esc(formatOptionLabel(item, eventType))}${taken ? ' [Already selected]' : ''}</option>`;
                      })
                      .join('')}
                  </select>
                </div>`
              : ''
          }
          ${
            chosenIds.length > 0 && canAddMore
              ? `<div class="winner-add-row">
                  <button type="button" class="button button-secondary button-small" data-toggle-add-winner="${pos}">
                    ${pickerOpen[pos] ? 'Hide selector' : '+ Add another winner'}
                  </button>
                </div>`
              : ''
          }
        </div>`;
      })
      .join('');

    const deptPreview = computeDeptPreview();
    const deptBox = `<div class="dept-points-box">
      <strong>Department-wise points preview</strong> <small style="color:var(--muted)">(${esc(policyLabelText(state.groupScoringPolicy))})</small>
      <div class="dept-points-pills">
        ${
          deptPreview.length
            ? deptPreview.map((d) => `<span><strong>${esc(d.department)}</strong>: +${esc(d.points)} pts</span>`).join('')
            : '<span style="color:var(--muted)">Select placements above to preview department points.</span>'
        }
      </div>
    </div>`;

    const reasonField =
      isEdit && existingResult?.status === 'Published'
        ? `<label class="field-label" for="resultCorrectionReason">CORRECTION REASON (REQUIRED FOR PUBLISHED RESULTS)</label>
           <input id="resultCorrectionReason" class="text-input" value="${esc(reasonText)}" placeholder="State why this published result is being updated">`
        : '';

    dynamicBody.innerHTML = `
      <div class="inline-actions" style="margin-bottom:6px">
        <span class="tag">${esc(eventType)}</span>
        <span class="tag gray">${participants.length} eligible ${eventType === 'Group' ? 'teams' : 'participants'}</span>
        <span class="tag gold">Scale: ${scale.join(' / ')} pts (same points per tied winner)</span>
      </div>
      ${fewWarning}
      ${placementCards}
      ${deptBox}
      ${reasonField}
    `;

    dynamicBody.querySelectorAll('[data-pos-search]').forEach((input) => {
      input.addEventListener('input', () => {
        const pos = Number(input.dataset.posSearch);
        searchByPos[pos] = input.value;
        const cursor = input.selectionStart;
        renderDynamicBody();
        const nextInp = dynamicBody.querySelector(`[data-pos-search="${pos}"]`);
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(cursor, cursor);
        }
      });
    });

    dynamicBody.querySelectorAll('[data-pos-select]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const pos = Number(sel.dataset.posSelect);
        const val = sel.value;
        if (!val) return;
        if (allChosen.has(val)) {
          toast('That participant or team is already selected.');
          return;
        }
        selectedByPos[pos].push(val);
        searchByPos[pos] = '';
        pickerOpen[pos] = false;
        state.dirtyModal = true;
        renderDynamicBody();
      });
    });

    dynamicBody.querySelectorAll('[data-remove-winner]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [posStr, regId] = btn.dataset.removeWinner.split(':');
        const pos = Number(posStr);
        selectedByPos[pos] = selectedByPos[pos].filter((id) => id !== regId);
        if (selectedByPos[pos].length === 0) pickerOpen[pos] = true;
        state.dirtyModal = true;
        renderDynamicBody();
      });
    });

    dynamicBody.querySelectorAll('[data-toggle-add-winner]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pos = Number(btn.dataset.toggleAddWinner);
        pickerOpen[pos] = !pickerOpen[pos];
        renderDynamicBody();
        if (pickerOpen[pos]) dynamicBody.querySelector(`[data-pos-search="${pos}"]`)?.focus();
      });
    });

    document.getElementById('resultCorrectionReason')?.addEventListener('input', (ev) => {
      reasonText = ev.target.value;
      state.dirtyModal = true;
    });
  }

  async function loadParticipantsForEvent(eventId) {
    currentEventId = eventId;
    if (dynamicBody) dynamicBody.innerHTML = '<div class="lookup-preview">Loading registered participants…</div>';
    try {
      loadedData = await api(`/api/admin/events/${encodeURIComponent(eventId)}/participants`);
      renderDynamicBody();
    } catch (err) {
      if (dynamicBody) dynamicBody.innerHTML = `<div class="lookup-preview error">${esc(err.message)}</div>`;
    }
  }

  eventSelect?.addEventListener('change', () => {
    selectedByPos = { 1: [], 2: [], 3: [] };
    pickerOpen = { 1: true, 2: true, 3: true };
    searchByPos = { 1: '', 2: '', 3: '' };
    state.dirtyModal = true;
    loadParticipantsForEvent(eventSelect.value);
  });

  document.getElementById('resultForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!loadedData) return;
    const { event: ev, eventType, participants } = loadedData;
    const pMap = new Map(participants.map((p) => [p.registrationId, p]));
    const placements = [];
    for (const pos of [1, 2, 3]) {
      for (const regId of selectedByPos[pos] || []) {
        placements.push({ position: pos, registrationId: regId, item: pMap.get(regId) });
      }
    }
    const posSet = new Set(placements.map((p) => p.position));
    if (!posSet.has(1)) {
      if (errEl) {
        errEl.textContent = 'Select at least one First Place winner before reviewing results.';
        errEl.style.color = 'var(--danger)';
      }
      return;
    }
    if (posSet.has(3) && !posSet.has(2)) {
      if (errEl) {
        errEl.textContent = 'Assign Second Place before assigning Third Place.';
        errEl.style.color = 'var(--danger)';
      }
      return;
    }
    if (participants.length >= 3 && placements.length < participants.length && posSet.size < 3) {
      if (errEl) {
        errEl.textContent = 'Assign winners for First, Second, and Third place while eligible participants remain.';
        errEl.style.color = 'var(--danger)';
      }
      return;
    }
    if (isEdit && existingResult?.status === 'Published' && !reasonText.trim()) {
      if (errEl) {
        errEl.textContent = 'Enter a correction reason before updating published results.';
        errEl.style.color = 'var(--danger)';
      }
      return;
    }

    openPublishConfirmation({
      event: ev,
      eventType,
      placements,
      deptPreview: computeDeptPreview(),
      existingResult,
      selectedByPos,
      reason: reasonText.trim(),
    });
  });

  loadParticipantsForEvent(currentEventId);
}

function openPublishConfirmation(review) {
  const scale = review.eventType === 'Group' ? [10, 6, 2] : [5, 3, 1];
  const labels = ['1st Place', '2nd Place', '3rd Place'];
  const summaryRows = review.placements
    .map((p) => {
      const pts = scale[p.position - 1];
      if (review.eventType === 'Individual') {
        return `<div class="mini-item">
          <span>
            <strong>${labels[p.position - 1]}</strong> · <span class="chess-pill">#${esc(p.item.chessNumber)}</span> <strong>${esc(p.item.name)}</strong>
            <small>${esc(p.item.department)} · Admission: ${esc(p.item.admission)}</small>
          </span>
          <span class="tag gold">${pts} pts</span>
        </div>`;
      }
      return `<div class="mini-item">
        <span>
          <strong>${labels[p.position - 1]}</strong> · <strong>${esc(p.item.teamName)}</strong>
          <small>Leader: ${esc(p.item.leaderName)} (#${esc(p.item.leaderChessNumber)}) · Depts: ${(p.item.departments || []).map(esc).join(', ')}</small>
          <small>Members: ${(p.item.members || []).map((m) => `#${esc(m.chessNumber)} ${esc(m.name)} (${esc(m.department)})`).join(', ')}</small>
        </span>
        <span class="tag gold">${pts} pts</span>
      </div>`;
    })
    .join('');

  const deptHtml = review.deptPreview
    .map((d) => `<span><strong>${esc(d.department)}</strong>: +${esc(d.points)} pts</span>`)
    .join('');

  closeModal(true);
  modal(
    `<div class="section-kicker">REVIEW & CONFIRMATION</div>
    <h2>${esc(review.event.name)}</h2>
    <p>${esc(review.eventType)} event · ${review.existingResult ? 'Updating existing results' : 'New result entry'} · ${review.placements.length} winner(s)</p>
    <div class="panel" style="padding:14px">${summaryRows}</div>
    <div class="dept-points-box">
      <strong>Department-wise points awarded</strong>
      <div class="dept-points-pills">${deptHtml}</div>
    </div>
    ${
      review.reason
        ? `<p class="help-note" style="margin-top:12px">Correction reason: <strong>${esc(review.reason)}</strong></p>`
        : ''
    }
    <p id="confirmResultError" class="help-note" role="alert"></p>
    <div class="modal-actions">
      <button type="button" class="button-text" id="backToResultFormBtn">← Back to form</button>
      <button type="button" class="button button-secondary" id="saveDraftResultBtn">Save Draft</button>
      <button type="button" class="button" id="confirmPublishResultBtn">Publish Results</button>
    </div>`,
    true
  );
  state.dirtyModal = true;

  document.getElementById('backToResultFormBtn')?.addEventListener('click', () => {
    openResultModal(review.existingResult, {
      eventId: review.event.id,
      selectedByPos: review.selectedByPos,
      reason: review.reason,
    });
  });

  async function submitAction(action) {
    const errEl = document.getElementById('confirmResultError');
    const payload = {
      eventId: review.event.id,
      placements: review.placements.map((p) => ({ position: p.position, registrationId: p.registrationId })),
      action,
      reason: review.reason,
    };
    try {
      if (review.existingResult) {
        await api(`/api/admin/results/${encodeURIComponent(review.event.id)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await api('/api/admin/results', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      closeModal(true);
      await refreshLive(true);
      toast(action === 'draft' ? 'Results saved as draft.' : 'Results published and leaderboard updated.');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.style.color = 'var(--danger)';
      } else toast(err.message);
    }
  }

  document.getElementById('saveDraftResultBtn')?.addEventListener('click', () => submitAction('draft'));
  document.getElementById('confirmPublishResultBtn')?.addEventListener('click', () => submitAction('publish'));
}

function openAnnouncementModal(existing = null) {
  modal(
    `<h2>${existing ? 'Edit announcement' : 'New announcement'}</h2>
    <p>Draft updates or publish immediately to broadcast a live side popup across the Live Festival Dashboard.</p>
    <form id="announcementForm" data-id="${existing ? esc(existing.id) : ''}">
      <label class="field-label" for="annTitleInput">TITLE</label>
      <input id="annTitleInput" class="text-input" name="title" required maxlength="140" value="${esc(existing?.title || '')}" placeholder="e.g. Classical Vocal reporting at Main Auditorium">
      <div class="event-two-col">
        <div>
          <label class="field-label" for="annPrioritySelect">PRIORITY</label>
          <select id="annPrioritySelect" class="text-input" name="priority">
            <option value="general" ${!existing || existing.priority === 'general' ? 'selected' : ''}>General</option>
            <option value="important" ${existing?.priority === 'important' ? 'selected' : ''}>Important</option>
            <option value="urgent" ${existing?.priority === 'urgent' ? 'selected' : ''}>Urgent</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="annAttachmentInput">IMAGE OR ATTACHMENT URL <span class="optional">OPTIONAL</span></label>
          <input id="annAttachmentInput" class="text-input" name="attachmentUrl" value="${esc(existing?.attachmentUrl || '')}" placeholder="https://…">
        </div>
      </div>
      <label class="field-label" for="annContentInput">ANNOUNCEMENT TEXT</label>
      <textarea id="annContentInput" class="text-input" name="content" rows="4" required placeholder="Write the full festival update…" style="height:110px;padding:12px;resize:vertical">${esc(existing?.content || '')}</textarea>
      <p id="annFormError" class="help-note" role="alert"></p>
      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button type="button" class="button button-secondary" id="saveDraftAnnBtn">Save Draft</button>
        <button type="button" class="button" id="publishAnnBtn">${existing?.status === 'Published' ? 'Save & Republish' : 'Publish Live'}</button>
      </div>
    </form>`,
    true
  );

  async function submitAnnouncement(status) {
    const errEl = document.getElementById('annFormError');
    const title = String(document.getElementById('annTitleInput')?.value || '').trim();
    const content = String(document.getElementById('annContentInput')?.value || '').trim();
    const priority = document.getElementById('annPrioritySelect')?.value || 'general';
    const attachmentUrl = String(document.getElementById('annAttachmentInput')?.value || '').trim();
    if (!title || !content) {
      if (errEl) {
        errEl.textContent = 'Title and announcement text are required.';
        errEl.style.color = 'var(--danger)';
      }
      return;
    }
    try {
      const payload = { title, content, priority, attachmentUrl, status };
      if (existing) {
        await api(`/api/admin/announcements/${encodeURIComponent(existing.id)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await api('/api/admin/announcements', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      closeModal(true);
      await refreshLive(true);
      toast(status === 'Draft' ? 'Announcement saved as draft.' : 'Announcement published live.');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.style.color = 'var(--danger)';
      } else toast(err.message);
    }
  }

  document.getElementById('saveDraftAnnBtn')?.addEventListener('click', () => submitAnnouncement('Draft'));
  document.getElementById('publishAnnBtn')?.addEventListener('click', () => submitAnnouncement('Published'));
}

function openSimpleModal(title, label, type) {
  modal(
    `<h2>${esc(title)}</h2>
    <form id="simpleForm" data-kind="${esc(type)}">
      <label class="field-label">${esc(label.toUpperCase())}</label>
      <input class="text-input" name="title" required placeholder="${esc(label)}">
      ${
        type === 'announcement'
          ? '<label class="field-label">ANNOUNCEMENT</label><textarea class="text-input" name="content" rows="4" required placeholder="Write your announcement" style="height:100px;padding:12px;resize:vertical"></textarea>'
          : ''
      }
      ${type === 'dept' ? '<label class="field-label">ABBREVIATION</label><input class="text-input" name="code" required maxlength="8" placeholder="e.g. CSE">' : ''}
      ${
        type === 'admin'
          ? '<label class="field-label">USERNAME</label><input class="text-input" name="username" required pattern="[a-zA-Z0-9._-]{3,40}"><label class="field-label">TEMPORARY PASSWORD</label><input class="text-input" name="password" type="password" minlength="12" required autocomplete="new-password">'
          : ''
      }
      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button class="button">Save</button>
      </div>
    </form>`
  );
}

function openAddStudentModal() {
  modal(
    `<h2>Add student</h2>
    <p>A unique 4-digit Chess Number (1000–9999) is assigned automatically on the server.</p>
    <form id="addStudentForm">
      <label class="field-label">FULL NAME</label>
      <input class="text-input" name="name" required placeholder="Student full name">
      <label class="field-label">ADMISSION NUMBER</label>
      <input class="text-input" name="admission" required placeholder="e.g. 23CS041">
      <label class="field-label">DATE OF BIRTH</label>
      <input class="text-input" type="date" name="dob" required>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div><label class="field-label">DEPARTMENT</label><input class="text-input" name="department" required placeholder="e.g. CSA"></div>
        <div><label class="field-label">SEMESTER</label><input class="text-input" name="semester" required placeholder="e.g. 5"></div>
      </div>
      <label class="field-label">CONTACT DETAILS <span class="optional">OPTIONAL</span></label>
      <input class="text-input" name="contact" placeholder="Phone or email">
      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button class="button" type="submit">Add & assign Chess No.</button>
      </div>
    </form>`
  );
}

function openEditStudentModal(studentId) {
  const s = state.students.find((x) => x.id === Number(studentId));
  if (!s) return;
  modal(
    `<h2>Manage student · <span class="chess-pill">#${esc(s.chessNumber)}</span></h2>
    <p>Admission: <strong>${esc(s.admission)}</strong> · Chess Number is permanent and cannot be reassigned.</p>
    <form id="editStudentForm" data-student-id="${esc(s.id)}">
      <label class="field-label">FULL NAME</label>
      <input class="text-input" name="name" required value="${esc(s.name)}">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div><label class="field-label">DEPARTMENT</label><input class="text-input" name="department" required value="${esc(s.department)}"></div>
        <div><label class="field-label">SEMESTER</label><input class="text-input" name="semester" required value="${esc(s.semester)}"></div>
      </div>
      <label class="field-label">CONTACT</label>
      <input class="text-input" name="contact" value="${esc(s.contact || '')}">
      <label class="field-label">ACCOUNT STATUS</label>
      <select class="text-input" name="status">
        <option value="active" ${s.status === 'active' ? 'selected' : ''}>active</option>
        <option value="inactive" ${s.status === 'inactive' ? 'selected' : ''}>inactive</option>
        <option value="suspended" ${s.status === 'suspended' ? 'selected' : ''}>suspended</option>
      </select>
      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button class="button" type="submit">Save changes</button>
      </div>
    </form>`
  );
}

const TEAM_DEPT_MISMATCH_MSG =
  'Department mismatch! All members of a group must belong to the same department as the team leader.';

function openTeamModal({ event, existingTeam = null, isAdminEdit = false }) {
  const leaderMember = existingTeam
    ? (existingTeam.members || []).find((m) => m.role === 'leader')
    : null;
  const leader = isAdminEdit && existingTeam
    ? {
        id: existingTeam.leaderStudentId,
        chessNumber: existingTeam.leaderChessNumber,
        name: existingTeam.leaderName,
        department: existingTeam.leaderDepartment || leaderMember?.department || '',
        semester: leaderMember?.semester || '',
      }
    : state.profile;

  const leaderDept = String(leader?.department || '').trim().toUpperCase();
  const initialMembers = existingTeam
    ? (existingTeam.members || [])
        .filter((m) => m.role !== 'leader')
        .map((m) => ({
          id: m.studentId,
          chessNumber: m.chessNumber,
          name: m.name,
          department: String(m.department || '').trim().toUpperCase(),
          semester: m.semester,
        }))
    : [];

  let teammates = [...initialMembers];
  let matchedCandidate = null;

  modal(
    `<h2>${isAdminEdit ? 'Review / edit team registration' : existingTeam ? 'Edit team membership' : 'Register a team'}</h2>
    <p><strong>${esc(event.name)}</strong> · Allowed team size: <strong>${esc(event.minTeamSize)}–${esc(event.maxTeamSize)}</strong> members · Eligibility: ${esc(event.eligible)}</p>
    <div class="limit-note" style="margin-top:8px;margin-bottom:14px">
      <strong>TEAM DEPARTMENT: <span class="tag gold" style="margin-left:4px">${esc(leaderDept)}</span></strong>
      <br>Locked to Team Leader's department. All team members must belong to <strong>${esc(leaderDept)}</strong>.
    </div>
    <form id="teamChessForm" data-event-id="${esc(event.id)}" data-team-id="${esc(existingTeam?.id || '')}">
      <label class="field-label">TEAM NAME</label>
      <input class="text-input" id="teamNameInput" name="teamName" required maxlength="80" value="${esc(existingTeam?.team || existingTeam?.teamName || '')}" placeholder="Give your team a name">

      <label class="field-label">ADD TEAMMATE BY CHESS NUMBER (1000–9999 · ${esc(leaderDept)} ONLY)</label>
      <div class="lookup-row">
        <input class="text-input" id="chessLookupInput" inputmode="numeric" maxlength="4" placeholder="Enter 4-digit Chess No. (e.g. 1250)">
        <button type="button" class="button button-dark button-small" id="chessLookupBtn">Look up</button>
      </div>
      <div id="lookupResultBox"></div>

      <label class="field-label" style="margin-top:18px">TEAM ROSTER (<span id="teamCountLabel">${1 + teammates.length}</span> / ${esc(event.minTeamSize)}–${esc(event.maxTeamSize)} MEMBERS · ${esc(leaderDept)})</label>
      <div class="team-roster" id="teamRosterList"></div>
      <p id="teamFormError" class="help-note" role="alert"></p>

      <div class="modal-actions">
        <button type="button" class="button-text" onclick="closeModal()">Cancel</button>
        <button class="button" type="submit" id="submitTeamBtn">${isAdminEdit ? 'Save reviewed team' : existingTeam ? 'Save team changes' : 'Submit team registration'}</button>
      </div>
    </form>`,
    true
  );

  function renderTeamRoster() {
    const countLabel = document.getElementById('teamCountLabel');
    if (countLabel) countLabel.textContent = String(1 + teammates.length);
    const listEl = document.getElementById('teamRosterList');
    if (!listEl) return;
    const leaderRow = `<div class="team-member-row">
      <span><span class="chess-pill">#${esc(leader.chessNumber)}</span> <strong>${esc(leader.name)}</strong> · <strong>${esc(leaderDept)}</strong>${leader.semester ? ` (Sem ${esc(leader.semester)})` : ''}</span>
      <span class="tag">Team Leader</span>
    </div>`;
    const memberRows = teammates
      .map((m) => {
        const mDept = String(m.department || '').trim().toUpperCase();
        const mismatch = mDept !== leaderDept;
        return `<div class="team-member-row">
          <span>
            <span class="chess-pill">#${esc(m.chessNumber)}</span>
            <strong>${esc(m.name)}</strong> · <strong>${esc(mDept)}</strong>${m.semester ? ` (Sem ${esc(m.semester)})` : ''}
            ${mismatch ? '<span class="status cancelled" style="margin-left:6px">Dept mismatch</span>' : ''}
          </span>
          <button type="button" class="button-text" style="color:var(--danger)" data-remove-chess="${esc(m.chessNumber)}">Remove</button>
        </div>`;
      })
      .join('');
    listEl.innerHTML = leaderRow + memberRows;
  }

  function renderLookupBox(html = '') {
    const box = document.getElementById('lookupResultBox');
    if (box) box.innerHTML = html;
  }

  renderTeamRoster();

  const lookupBtn = document.getElementById('chessLookupBtn');
  const lookupInput = document.getElementById('chessLookupInput');
  const rosterBox = document.getElementById('teamRosterList');
  const form = document.getElementById('teamChessForm');

  async function runLookup() {
    const raw = (lookupInput.value || '').trim();
    matchedCandidate = null;
    if (!/^[1-9][0-9]{3}$/.test(raw)) {
      renderLookupBox('<div class="lookup-preview error">Enter a valid 4-digit Chess Number from 1000 to 9999 (cannot start with 0).</div>');
      return;
    }
    const cn = Number(raw);
    if (cn === Number(leader.chessNumber)) {
      renderLookupBox('<div class="lookup-preview error">The Team Leader is already included automatically.</div>');
      return;
    }
    if (teammates.some((m) => Number(m.chessNumber) === cn)) {
      renderLookupBox(`<div class="lookup-preview error">Student with Chess #${cn} is already in this team roster.</div>`);
      return;
    }
    renderLookupBox('<div class="lookup-preview">Looking up student…</div>');
    try {
      const qs = new URLSearchParams({ chessNumber: String(cn), leaderChessNumber: String(leader.chessNumber) });
      const { student, sameDepartment, groupLimitMessage } = await api(`/api/student/lookup?${qs.toString()}`);
      const studentDept = String(student.department || '').trim().toUpperCase();
      const deptMatches = Boolean(sameDepartment && studentDept && studentDept === leaderDept);

      if (!deptMatches) {
        matchedCandidate = null;
        renderLookupBox(
          `<div class="lookup-preview error" style="flex-direction:column;align-items:flex-start;gap:6px">
            <div>
              <span class="chess-pill">#${esc(student.chessNumber)}</span>
              <strong style="margin-left:6px">${esc(student.name)}</strong> · Department: <strong>${esc(studentDept || 'Unknown')}</strong>
              <small style="margin-left:6px;color:var(--muted)">(Leader Dept: <strong>${esc(leaderDept)}</strong>)</small>
            </div>
            <strong>${esc(TEAM_DEPT_MISMATCH_MSG)}</strong>
          </div>`
        );
        return;
      }

      if (student.groupLimitReached && !initialMembers.some((im) => Number(im.chessNumber) === Number(student.chessNumber))) {
        matchedCandidate = null;
        renderLookupBox(
          `<div class="lookup-preview error" style="flex-direction:column;align-items:flex-start;gap:6px">
            <div>
              <span class="chess-pill">#${esc(student.chessNumber)}</span>
              <strong style="margin-left:6px">${esc(student.name)}</strong> · Group Events: <strong>${esc(student.groupCount)} / ${esc(student.maxGroupEvents || 2)}</strong>
            </div>
            <strong>${esc(groupLimitMessage || GROUP_LIMIT_MSG)}</strong>
          </div>`
        );
        return;
      }

      matchedCandidate = { ...student, department: studentDept };
      renderLookupBox(
        `<div class="lookup-preview">
          <div>
            <span class="chess-pill">#${esc(student.chessNumber)}</span>
            <strong style="margin-left:6px">${esc(student.name)}</strong><br>
            <small style="color:var(--muted)">Department: <strong>${esc(studentDept)}</strong> · Sem ${esc(student.semester)} · Group Events: ${esc(student.groupCount ?? 0)} / ${esc(student.maxGroupEvents || 2)}</small>
          </div>
          <button type="button" class="button button-small" id="confirmAddMemberBtn">+ Add to team</button>
        </div>`
      );
      document.getElementById('confirmAddMemberBtn')?.addEventListener('click', () => {
        if (!matchedCandidate) return;
        if (String(matchedCandidate.department || '').trim().toUpperCase() !== leaderDept) {
          renderLookupBox(`<div class="lookup-preview error">${esc(TEAM_DEPT_MISMATCH_MSG)}</div>`);
          return;
        }
        if (1 + teammates.length >= event.maxTeamSize) {
          renderLookupBox(`<div class="lookup-preview error">Maximum team size (${event.maxTeamSize}) reached.</div>`);
          return;
        }
        teammates.push(matchedCandidate);
        matchedCandidate = null;
        lookupInput.value = '';
        state.dirtyModal = true;
        renderLookupBox('');
        renderTeamRoster();
      });
    } catch (err) {
      renderLookupBox(`<div class="lookup-preview error">${esc(err.message)}</div>`);
    }
  }

  lookupBtn?.addEventListener('click', runLookup);
  lookupInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runLookup();
    }
  });

  rosterBox?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-chess]');
    if (!btn) return;
    const cn = Number(btn.dataset.removeChess);
    teammates = teammates.filter((m) => Number(m.chessNumber) !== cn);
    state.dirtyModal = true;
    renderTeamRoster();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (form.dataset.submitting === '1') return;
    const errEl = document.getElementById('teamFormError');
    const submitBtn = document.getElementById('submitTeamBtn');
    const origBtnText = submitBtn ? submitBtn.textContent : 'Submit';
    const setErr = (msg) => {
      if (errEl) {
        errEl.textContent = msg;
        errEl.style.color = 'var(--danger)';
      } else toast(msg);
    };
    if (errEl) errEl.textContent = '';

    const teamName = (document.getElementById('teamNameInput')?.value || '').trim();
    if (!teamName) {
      setErr('Enter a valid team name.');
      return;
    }

    // Revalidate entire team roster before final submission
    const totalCount = 1 + teammates.length;
    if (totalCount < event.minTeamSize || totalCount > event.maxTeamSize) {
      setErr(`Team size must be between ${event.minTeamSize} and ${event.maxTeamSize} members (currently ${totalCount}).`);
      return;
    }
    const seenCn = new Set([Number(leader.chessNumber)]);
    for (const m of teammates) {
      const cn = Number(m.chessNumber);
      if (!/^[1-9][0-9]{3}$/.test(String(cn)) || seenCn.has(cn)) {
        setErr(`Duplicate or invalid Chess Number (#${cn}) found in team roster.`);
        return;
      }
      seenCn.add(cn);
      if (String(m.department || '').trim().toUpperCase() !== leaderDept) {
        setErr(TEAM_DEPT_MISMATCH_MSG);
        return;
      }
    }

    const memberChessNumbers = teammates.map((m) => m.chessNumber);
    form.dataset.submitting = '1';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving team…';
    }
    try {
      if (isAdminEdit && existingTeam) {
        await api(`/api/admin/teams/${encodeURIComponent(existingTeam.id)}/members`, {
          method: 'PUT',
          body: JSON.stringify({ teamName, memberChessNumbers }),
        });
        toast('Team updated and verified.');
        closeModal(true);
        await refreshLive(true);
      } else if (existingTeam) {
        await api(`/api/student/teams/${encodeURIComponent(existingTeam.id)}/members`, {
          method: 'PUT',
          body: JSON.stringify({ teamName, memberChessNumbers }),
        });
        toast('Team membership updated.');
        closeModal(true);
        await refreshLive(true);
        location.hash = '#registrations';
      } else {
        const res = await api('/api/student/teams', {
          method: 'POST',
          body: JSON.stringify({ eventId: event.id, teamName, memberChessNumbers }),
        });
        toast(`Team registered (${leaderDept}) · ${res.id}`);
        closeModal(true);
        await refreshLive(true);
        location.hash = '#registrations';
      }
    } catch (err) {
      setErr(err.message);
    } finally {
      delete form.dataset.submitting;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origBtnText;
      }
    }
  });
}

// Event delegation
document.addEventListener('click', async (e) => {
  const reg = e.target.closest('[data-register]');
  if (reg) {
    e.preventDefault();
    if (currentSession.role !== 'student') {
      location.hash = '#login';
      toast('Sign in with your admission number and date of birth to register.');
      return;
    }
    const event = state.events.find((x) => x.id === reg.dataset.register);
    if (!event) return;
    const stats = getStudentParticipationStats();
    if (event.type === 'Group') {
      if (stats.groupLimitReached) {
        toast(GROUP_LIMIT_MSG);
        return;
      }
      openTeamModal({ event });
      return;
    }
    if (event.mode === 'On-Stage' && stats.indOnStageLimitReached) {
      toast(IND_ONSTAGE_LIMIT_MSG);
      return;
    }
    try {
      const created = await api('/api/student/registrations/individual', {
        method: 'POST',
        body: JSON.stringify({ eventId: event.id }),
      });
      await refreshLive();
      toast(`Registered · ${created.id} (Chess #${created.chessNumber})`);
      location.hash = '#registrations';
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  const editTeam = e.target.closest('[data-edit-team]');
  if (editTeam) {
    const team = state.registrations.find((r) => r.id === editTeam.dataset.editTeam);
    const event = team ? state.events.find((x) => x.id === team.eventId) : null;
    if (team && event) openTeamModal({ event, existingTeam: team });
    return;
  }

  const adminEditTeam = e.target.closest('[data-admin-edit-team]');
  if (adminEditTeam) {
    const grp = (state.adminRegistrations?.groups?.items || []).find((g) => g.id === adminEditTeam.dataset.adminEditTeam);
    const event = grp ? state.events.find((x) => x.id === grp.eventId) : null;
    if (grp && event) openTeamModal({ event, existingTeam: grp, isAdminEdit: true });
    return;
  }

  const cancelReg = e.target.closest('[data-cancel-reg]');
  if (cancelReg) {
    const id = cancelReg.dataset.cancelReg;
    const kind = cancelReg.dataset.regKind;
    if (!confirm('Cancel this registration? This will free your slot if allowed by event rules.')) return;
    try {
      const endpoint =
        kind === 'team'
          ? `/api/student/teams/${encodeURIComponent(id)}/cancel`
          : `/api/student/registrations/individual/${encodeURIComponent(id)}/cancel`;
      await api(endpoint, { method: 'POST', body: '{}' });
      await refreshLive(true);
      toast('Registration cancelled.');
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  const regTab = e.target.closest('[data-reg-tab]');
  if (regTab) {
    state.regTab = regTab.dataset.regTab;
    render();
    return;
  }

  const adminRegTab = e.target.closest('[data-admin-reg-tab]');
  if (adminRegTab) {
    state.adminRegTab = adminRegTab.dataset.adminRegTab;
    render();
    return;
  }

  const toggleTeam = e.target.closest('[data-toggle-team]');
  if (toggleTeam) {
    const id = toggleTeam.dataset.toggleTeam;
    if (state.expandedTeamIds.has(id)) state.expandedTeamIds.delete(id);
    else state.expandedTeamIds.add(id);
    render();
    return;
  }

  const regPage = e.target.closest('[data-reg-page]');
  if (regPage) {
    const [which, num] = regPage.dataset.regPage.split(':');
    const targetPage = Math.max(1, Number(num) || 1);
    if (which === 'ind') state.adminRegFilters.indPage = targetPage;
    else state.adminRegFilters.grpPage = targetPage;
    await fetchAdminRegistrations(true);
    return;
  }

  if (e.target.id === 'clearRegFiltersBtn') {
    state.adminRegFilters = {
      q: '',
      eventId: '',
      department: '',
      semester: '',
      status: '',
      multiGroupOnly: false,
      indPage: 1,
      grpPage: 1,
      pageSize: 25,
    };
    await fetchAdminRegistrations(true);
    return;
  }

  const toggle = e.target.closest('[data-toggle-event]');
  if (toggle) {
    if (currentSession.role !== 'admin') {
      location.hash = '#admin';
      return;
    }
    const ev = state.events.find((x) => x.id === toggle.dataset.toggleEvent);
    if (!ev) return;
    const next = { ...ev, status: ev.status === 'Open' ? 'Closed' : 'Open' };
    try {
      await api('/api/admin/events', { method: 'POST', body: JSON.stringify(next) });
      await refreshLive(true);
      toast(`Registration ${next.status.toLowerCase()}.`);
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  const editEv = e.target.closest('[data-edit-event]');
  if (editEv) {
    openEventModal(state.events.find((x) => x.id === editEv.dataset.editEvent));
    return;
  }

  const editStudent = e.target.closest('[data-edit-student]');
  if (editStudent) {
    openEditStudentModal(editStudent.dataset.editStudent);
    return;
  }

  const editResult = e.target.closest('[data-edit-result]');
  if (editResult) {
    const resObj = (state.adminResults || []).find((r) => r.eventId === editResult.dataset.editResult);
    if (resObj) openResultModal(resObj);
    return;
  }

  const liveLink = e.target.closest('a[data-route="live"], a[href="/live"]');
  if (liveLink) {
    e.preventDefault();
    navigateTo('/live');
    return;
  }

  const hashLink = e.target.closest('a[href^="#"]');
  if (hashLink && !hashLink.hasAttribute('data-logout')) {
    const targetHash = hashLink.getAttribute('href');
    if (location.pathname !== '/' && targetHash) {
      e.preventDefault();
      navigateTo(targetHash);
      return;
    }
    state.navDepth += 1;
  }

  const backBtn = e.target.closest('[data-back-nav]');
  if (backBtn) {
    e.preventDefault();
    goBack(backBtn.dataset.backNav || '#home');
    return;
  }

  const pinDept = e.target.closest('[data-pin-dept]');
  if (pinDept) {
    e.stopPropagation();
    const code = pinDept.dataset.pinDept;
    state.live.focusDept = state.live.focusDept === code ? '' : code;
    try {
      localStorage.setItem('sargam_focus_dept', state.live.focusDept);
    } catch {}
    toast(state.live.focusDept ? `Focused department: ${state.live.focusDept}` : 'Department focus cleared.');
    render();
    return;
  }

  const toggleDept = e.target.closest('[data-toggle-dept]');
  if (toggleDept) {
    e.stopPropagation();
    const code = toggleDept.dataset.toggleDept;
    if (state.expandedDeptCodes.has(code)) state.expandedDeptCodes.delete(code);
    else state.expandedDeptCodes.add(code);
    render();
    return;
  }

  const toggleDeptRow = e.target.closest('[data-toggle-dept-row]');
  if (toggleDeptRow && !e.target.closest('button, a, input, select')) {
    const code = toggleDeptRow.dataset.toggleDeptRow;
    if (state.expandedDeptCodes.has(code)) state.expandedDeptCodes.delete(code);
    else state.expandedDeptCodes.add(code);
    render();
    return;
  }

  const liveViewBtn = e.target.closest('[data-live-view]');
  if (liveViewBtn) {
    state.live.viewMode = liveViewBtn.dataset.liveView === 'recent' ? 'recent' : 'standings';
    render();
    return;
  }

  if (e.target.closest('#liveDeptOnlyBtn')) {
    state.live.deptOnly = !state.live.deptOnly;
    if (state.live.deptOnly) state.live.viewMode = 'standings';
    render();
    return;
  }

  if (e.target.closest('#liveResetFiltersBtn')) {
    state.live.filterDept = '';
    state.live.filterType = '';
    state.live.resultSearch = '';
    state.live.deptSearch = '';
    state.live.metricFilter = 'all';
    state.live.sortBy = 'total';
    state.live.latestOnly = false;
    render();
    return;
  }

  if (e.target.closest('#liveShareBtn')) {
    const shareUrl = `${location.origin}/live`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast(`Live leaderboard URL copied: ${shareUrl}`);
    } catch {
      toast(`Share URL: ${shareUrl}`);
    }
    return;
  }

  if (e.target.closest('#liveFullscreenBtn')) {
    const rootEl = document.getElementById('liveArenaRoot');
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      state.live.fullscreen = false;
    } else if (rootEl?.requestFullscreen) {
      await rootEl.requestFullscreen().catch(() => {
        state.live.fullscreen = !state.live.fullscreen;
      });
      state.live.fullscreen = Boolean(document.fullscreenElement) || !state.live.fullscreen;
    } else {
      state.live.fullscreen = !state.live.fullscreen;
    }
    render();
    return;
  }

  const dismissPopup = e.target.closest('[data-dismiss-popup]');
  if (dismissPopup) {
    dismissActivePopup(true);
    return;
  }

  const readPopup = e.target.closest('[data-read-popup]');
  if (readPopup) {
    const annId = Number(readPopup.dataset.readPopup);
    await persistAnnouncementState(annId, false);
    const btn = document.querySelector(`#liveAnnounceHost [data-read-popup="${annId}"]`);
    if (btn) btn.textContent = 'Read ✓';
    const bellBtn = document.getElementById('openAnnounceDrawerBtn');
    if (bellBtn) {
      const unread = getLiveUnreadCount();
      bellBtn.innerHTML = `🔔 Announcements ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}`;
    }
    if (state.live.drawerOpen) render();
    return;
  }

  if (e.target.closest('#openAnnounceDrawerBtn')) {
    state.live.drawerOpen = true;
    render();
    return;
  }

  if (e.target.closest('#closeAnnounceDrawerBtn') || e.target.id === 'announceDrawerBackdrop') {
    state.live.drawerOpen = false;
    render();
    return;
  }

  if (e.target.closest('#liveRefreshBtn')) {
    await fetchLiveDashboard(true, true);
    toast('Live dashboard synced.');
    return;
  }

  const editAnn = e.target.closest('[data-edit-announcement]');
  if (editAnn) {
    const ann = (state.adminAnnouncements || []).find((a) => a.id === Number(editAnn.dataset.editAnnouncement));
    if (ann) openAnnouncementModal(ann);
    return;
  }

  const pubAnn = e.target.closest('[data-publish-announcement]');
  if (pubAnn) {
    const id = Number(pubAnn.dataset.publishAnnouncement);
    const ann = (state.adminAnnouncements || []).find((a) => a.id === id);
    if (!ann) return;
    try {
      await api(`/api/admin/announcements/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...ann, status: 'Published' }),
      });
      await refreshLive(true);
      toast('Announcement published live.');
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  const delAnn = e.target.closest('[data-delete-announcement]');
  if (delAnn) {
    const id = Number(delAnn.dataset.deleteAnnouncement);
    if (!confirm('Delete this announcement? It will also be removed from the Live Dashboard.')) return;
    try {
      await api(`/api/admin/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refreshLive(true);
      toast('Announcement deleted.');
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  if (e.target.classList?.contains('modal-backdrop')) {
    closeModal();
    return;
  }

  const act = e.target.closest('[data-admin]');
  if (act) {
    const kind = act.dataset.admin;
    if (kind === 'event-new') openEventModal();
    else if (kind === 'result-new') openResultModal();
    else if (kind === 'student-new') openAddStudentModal();
    else if (kind === 'dept-new') openSimpleModal('Add department', 'Department name', 'dept');
    else if (kind === 'announcement-new') openAnnouncementModal();
    else if (kind === 'admin-new') openSimpleModal('Add administrator', 'Administrator name', 'admin');
    return;
  }

  const logout = e.target.closest('[data-logout]');
  if (logout) {
    e.preventDefault();
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    currentSession = { role: 'guest' };
    state.registrations = [];
    location.hash = '#home';
    render();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'eventSearch') filterEvents();
  if (e.target.id === 'resultSearch') {
    const q = e.target.value.toLowerCase();
    document.querySelectorAll('#resultsList .result-card').forEach((x) => {
      x.hidden = !x.textContent.toLowerCase().includes(q);
    });
  }
  if (e.target.id === 'liveDeptSearch') {
    state.live.deptSearch = e.target.value;
    const cursor = e.target.selectionStart;
    render();
    const input = document.getElementById('liveDeptSearch');
    if (input) {
      input.focus();
      input.setSelectionRange(cursor, cursor);
    }
  }
  if (e.target.id === 'liveResultSearch') {
    state.live.resultSearch = e.target.value;
    const cursor = e.target.selectionStart;
    render();
    const input = document.getElementById('liveResultSearch');
    if (input) {
      input.focus();
      input.setSelectionRange(cursor, cursor);
    }
  }
  if (e.target.id === 'adminStudentSearch') {
    state.studentFilter = e.target.value;
    const cursor = e.target.selectionStart;
    render();
    const input = document.getElementById('adminStudentSearch');
    if (input) {
      input.focus();
      input.setSelectionRange(cursor, cursor);
    }
  }
  if (e.target.id === 'adminRegSearch') {
    state.adminRegFilters.q = e.target.value;
    state.adminRegFilters.indPage = 1;
    state.adminRegFilters.grpPage = 1;
    clearTimeout(window.adminRegSearchTimer);
    window.adminRegSearchTimer = setTimeout(async () => {
      const active = document.activeElement?.id === 'adminRegSearch';
      const cursor = e.target.selectionStart;
      await fetchAdminRegistrations(true);
      if (active) {
        const nextInput = document.getElementById('adminRegSearch');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(cursor, cursor);
        }
      }
    }, 220);
  }
});

document.addEventListener('fullscreenchange', () => {
  const isFs = Boolean(document.fullscreenElement);
  if (state.live.fullscreen !== isFs) {
    state.live.fullscreen = isFs;
    render();
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'liveDeptFilter') {
    state.live.filterDept = e.target.value;
    render();
    return;
  }
  if (e.target.id === 'liveMetricFilter') {
    state.live.metricFilter = e.target.value;
    render();
    return;
  }
  if (e.target.id === 'liveSortBy') {
    state.live.sortBy = e.target.value;
    render();
    return;
  }
  if (e.target.id === 'liveFocusDept') {
    state.live.focusDept = e.target.value;
    try {
      localStorage.setItem('sargam_focus_dept', state.live.focusDept);
    } catch {}
    render();
    return;
  }
  if (e.target.id === 'liveLatestOnly') {
    state.live.latestOnly = e.target.checked;
    render();
    return;
  }
  if (e.target.id === 'liveTypeFilter') {
    state.live.filterType = e.target.value;
    render();
    return;
  }
  if (['typeFilter', 'modeFilter', 'statusFilter'].includes(e.target.id)) {
    filterEvents();
    return;
  }
  if (e.target.id === 'adminStudentStatus') {
    state.studentStatusFilter = e.target.value;
    render();
    return;
  }
  if (e.target.id === 'adminStudentLimitFilter') {
    state.studentLimitFilter = e.target.value;
    render();
    return;
  }
  if (['adminRegEvent', 'adminRegDept', 'adminRegSem', 'adminRegStatus', 'adminRegMultiGroup'].includes(e.target.id)) {
    if (e.target.id === 'adminRegEvent') state.adminRegFilters.eventId = e.target.value;
    if (e.target.id === 'adminRegDept') state.adminRegFilters.department = e.target.value;
    if (e.target.id === 'adminRegSem') state.adminRegFilters.semester = e.target.value;
    if (e.target.id === 'adminRegStatus') state.adminRegFilters.status = e.target.value;
    if (e.target.id === 'adminRegMultiGroup') state.adminRegFilters.multiGroupOnly = e.target.checked;
    state.adminRegFilters.indPage = 1;
    state.adminRegFilters.grpPage = 1;
    await fetchAdminRegistrations(true);
    return;
  }
  if (['expScope', 'expEvent', 'expDept', 'expSem', 'expStatus'].includes(e.target.id)) {
    if (e.target.id === 'expScope') state.exportFilters.scope = e.target.value;
    if (e.target.id === 'expEvent') state.exportFilters.eventId = e.target.value;
    if (e.target.id === 'expDept') state.exportFilters.department = e.target.value;
    if (e.target.id === 'expSem') state.exportFilters.semester = e.target.value;
    if (e.target.id === 'expStatus') state.exportFilters.status = e.target.value;
    await fetchExportPreview(true);
    return;
  }
  if (e.target.id === 'rosterFile' && e.target.files?.length) {
    const file = e.target.files[0];
    try {
      const lower = file.name.toLowerCase();
      const contentType = lower.endsWith('.csv')
        ? 'text/csv'
        : lower.endsWith('.xls')
          ? 'application/vnd.ms-excel'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const result = await api('/api/admin/roster/import', {
        method: 'POST',
        headers: {
          'content-type': contentType,
          'x-file-name': encodeURIComponent(file.name),
        },
        body: await file.arrayBuffer(),
      });
      state.lastImport = result;
      toast(`${result.successful} imported · ${result.duplicates} duplicates · ${result.invalid} invalid · ${result.failed} failed`);
      await refreshLive(true);
    } catch (err) {
      if (err.data?.batchId) {
        state.lastImport = err.data;
        await refreshLive(true);
      }
      toast(err.message);
    }
    e.target.value = '';
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (form.id === 'loginForm') {
    e.preventDefault();
    const errEl = document.getElementById('loginError');
    try {
      const data = await api('/api/auth/student', {
        method: 'POST',
        body: JSON.stringify({
          admission: document.getElementById('admission').value,
          dob: document.getElementById('dob').value,
        }),
      });
      currentSession = { role: 'student', profile: data.profile };
      await refreshLive();
      location.hash = '#dashboard';
      render();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.style.color = 'var(--danger)';
      } else toast(err.message);
    }
    return;
  }

  if (form.id === 'adminLoginForm') {
    e.preventDefault();
    const errEl = document.getElementById('adminLoginError');
    try {
      await api('/api/auth/admin', {
        method: 'POST',
        body: JSON.stringify({
          username: document.getElementById('adminUsername').value,
          password: document.getElementById('adminPassword').value,
        }),
      });
      await refreshLive();
      location.hash = '#admin';
      render();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.style.color = 'var(--danger)';
      } else toast(err.message);
    }
    return;
  }

  if (form.id === 'eventForm') {
    e.preventDefault();
    if (form.dataset.submitting === '1') return;

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalBtnText = submitBtn ? submitBtn.textContent : 'Save event';
    const errEl = document.getElementById('eventFormError');
    const setErr = (msg) => {
      if (errEl) {
        errEl.textContent = msg;
        errEl.style.color = 'var(--danger)';
        errEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else toast(msg);
    };
    if (errEl) {
      errEl.textContent = '';
      errEl.style.color = '';
    }

    const f = new FormData(form);
    const isEditing = Boolean(form.dataset.id);
    const existing = isEditing ? state.events.find((x) => x.id === form.dataset.id) : null;
    const nameVal = String(f.get('name') || '').trim();
    if (!nameVal) {
      setErr('Event name is required.');
      form.querySelector('[name="name"]')?.focus();
      return;
    }

    const type = f.get('type') === 'Group' ? 'Group' : 'Individual';
    const dayStr = (f.has('date') ? String(f.get('date') ?? '') : String(existing?.day || '')).trim();
    const deadlineStr = (f.has('deadline') ? String(f.get('deadline') ?? '') : String(existing?.deadline || '')).trim();
    if (dayStr && deadlineStr && /^\d{4}-\d{2}-\d{2}$/.test(dayStr) && /^\d{4}-\d{2}-\d{2}$/.test(deadlineStr)) {
      if (deadlineStr > dayStr) {
        setErr('Registration deadline cannot be after the event date.');
        form.querySelector('[name="deadline"]')?.focus();
        return;
      }
    }

    let minTeamSize;
    let maxTeamSize;
    if (type === 'Group') {
      const minRaw = String(f.get('minTeamSize') ?? '').trim();
      const maxRaw = String(f.get('maxTeamSize') ?? '').trim();
      minTeamSize = Number(minRaw);
      maxTeamSize = Number(maxRaw);
      if (!minRaw || !Number.isInteger(minTeamSize) || minTeamSize < 2) {
        setErr('Minimum team size (Group) must be an integer of at least 2.');
        document.getElementById('minTeamSizeInput')?.focus();
        return;
      }
      if (!maxRaw || !Number.isInteger(maxTeamSize) || maxTeamSize < minTeamSize) {
        setErr('Maximum team size (Group) must be greater than or equal to minimum team size.');
        document.getElementById('maxTeamSizeInput')?.focus();
        return;
      }
      if (maxTeamSize > 50) {
        setErr('Maximum team size cannot exceed 50 members.');
        document.getElementById('maxTeamSizeInput')?.focus();
        return;
      }
    }

    form.dataset.submitting = '1';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = isEditing ? 'Updating event…' : 'Saving event…';
    }

    try {
      const payload = {
        id: form.dataset.id || generateClientId(),
        name: nameVal,
        desc: String(f.get('desc') || '').trim(),
        type,
        mode: f.get('mode') === 'Off-Stage' ? 'Off-Stage' : 'On-Stage',
        ...(type === 'Group' ? { minTeamSize, maxTeamSize } : {}),
        date: formatIsoDayShort(dayStr) || existing?.date || 'TBD',
        day: dayStr,
        deadline: deadlineStr,
        venue: String(f.get('venue') || '').trim() || 'Venue to be confirmed',
        eligible: String(f.get('eligible') || '').trim() || 'All departments',
        allowCancel: f.get('allowCancel') !== 'false',
        status: String(f.get('status') || 'Open'),
        icon: existing?.icon || (type === 'Group' ? '◉' : '✳'),
        rules: String(f.get('rules') || '')
          .split(/\r?\n/)
          .map((r) => r.trim())
          .filter(Boolean),
      };

      const saved = await api('/api/admin/events', { method: 'POST', body: JSON.stringify(payload) });
      if (!saved || !saved.id) {
        throw Error('Server did not confirm event creation.');
      }
      closeModal(true);
      await refreshLive(false);
      if (location.hash !== '#admin/events') {
        location.hash = '#admin/events';
      }
      render();
      toast(isEditing ? 'Event updated successfully.' : 'Event created and saved.');
    } catch (err) {
      setErr(err.message || 'Unable to save event. Please verify your inputs and admin session.');
    } finally {
      delete form.dataset.submitting;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalBtnText;
      }
    }
    return;
  }

  if (form.id === 'addStudentForm') {
    e.preventDefault();
    const f = new FormData(form);
    try {
      const created = await api('/api/admin/students', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(f.entries())),
      });
      closeModal(true);
      await refreshLive(true);
      toast(`Added ${created.name} · Chess #${created.chessNumber}`);
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  if (form.id === 'editStudentForm') {
    e.preventDefault();
    const f = new FormData(form);
    try {
      await api(`/api/admin/students/${encodeURIComponent(form.dataset.studentId)}`, {
        method: 'PATCH',
        body: JSON.stringify(Object.fromEntries(f.entries())),
      });
      closeModal(true);
      await refreshLive(true);
      toast('Student updated.');
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  if (form.id === 'settingsPolicyForm') {
    e.preventDefault();
    const f = new FormData(form);
    try {
      const updated = await api('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ groupScoringPolicy: f.get('groupScoringPolicy') }),
      });
      state.groupScoringPolicy = updated.groupScoringPolicy;
      await refreshLive(true);
      toast('Scoring policy saved and standings recalculated.');
    } catch (err) {
      toast(err.message);
    }
    return;
  }

  if (form.id === 'simpleForm') {
    e.preventDefault();
    const f = new FormData(form);
    try {
      if (form.dataset.kind === 'announcement') {
        await api('/api/admin/announcements', {
          method: 'POST',
          body: JSON.stringify({ title: f.get('title'), content: f.get('content'), status: 'Published' }),
        });
      } else if (form.dataset.kind === 'dept') {
        await api('/api/admin/departments', {
          method: 'POST',
          body: JSON.stringify({ name: f.get('title'), code: f.get('code') }),
        });
      } else if (form.dataset.kind === 'admin') {
        await api('/api/admin/admins', {
          method: 'POST',
          body: JSON.stringify({ name: f.get('title'), username: f.get('username'), password: f.get('password') }),
        });
      }
      closeModal(true);
      await refreshLive(true);
      toast('Saved.');
    } catch (err) {
      toast(err.message);
    }
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-toggle-dept-row]')) {
    if (e.target.closest('button, a, input, select')) return;
    e.preventDefault();
    const code = e.target.closest('[data-toggle-dept-row]').dataset.toggleDeptRow;
    if (state.expandedDeptCodes.has(code)) state.expandedDeptCodes.delete(code);
    else state.expandedDeptCodes.add(code);
    render();
    return;
  }
  if (e.key === 'Escape') {
    if (state.live.drawerOpen) {
      state.live.drawerOpen = false;
      render();
      return;
    }
    if (document.querySelector('.modal-backdrop')) closeModal();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (state.dirtyModal) {
    e.preventDefault();
    e.returnValue = '';
  }
});

window.addEventListener('online', () => connectLiveStream());
window.addEventListener('offline', () => {
  state.live.status = 'offline';
  const pill = document.getElementById('liveStatusPill');
  if (pill) {
    pill.className = 'live-status-pill offline';
    pill.innerHTML = '<i></i> OFFLINE';
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    pauseActivePopupTimers();
    return;
  }
  if (document.visibilityState === 'visible') {
    startActivePopupTimers();
    fetchLiveDashboard(getCurrentRoute().route === 'live', true);
    if (!state.live.stream || state.live.stream.readyState === 2) connectLiveStream();
  }
});

document.getElementById('menuToggle').addEventListener('click', () => {
  document.getElementById('mainNav').classList.toggle('open');
});
window.addEventListener('hashchange', render);
window.addEventListener('popstate', render);
window.addEventListener('DOMContentLoaded', render);
render();
refreshLive(true);
connectLiveStream();
