'use strict';

/**
 * GoonCitizen live monitor + analytics dashboard.
 * Source of truth for the desktop/browser UI; `npm run build:browser`
 * bundles this into assets/index.html.
 */

const React = require('react');
const { visibleInterval } = require('../functions/visibleInterval');
const Onboarding = require('./Onboarding');
const Identity = require('./Identity');
const QrScanOverlay = require('./QrScanOverlay');
const GroupOfferModal = require('./GroupOfferModal');
const PassportSignIn = require('./PassportSignIn');
const Chat = require('./Chat');
const DeliverySync = require('./DeliverySync');
const GlobalChatDock = require('./GlobalChatDock');
const MissionBroadcastBanner = require('./MissionBroadcastBanner');
const ActiveVoicePanel = require('./ActiveVoicePanel');
const Notifications = require('./Notifications');
const Groups = require('./Groups');
const Library = require('./Library');
const Missions = require('./Missions');
const Fleet = require('./Fleet');
const Settings = require('./Settings');
const { TelemetryPrompt } = require('./TelemetrySetup');
const NodeSetup = require('./NodeSetup');
const { NodeSetupGate } = NodeSetup;
const Account = require('./Account');
const Wallet = require('./Wallet');
const Treasuries = require('./Treasuries');
const Knowledge = require('./Knowledge');
const { fetchBalanceSats } = require('../functions/personalWallet');
const DocumentExchange = require('./DocumentExchange');
const LogBrowser = require('./LogBrowser');
const AppSearch = require('./AppSearch');
const DataSyncStatus = require('./DataSyncStatus');
const LinkedSigners = require('./LinkedSigners');
const ShipPicker = require('./ShipPicker');
const LocationPicker = require('./LocationPicker');
const StarMap = require('./StarMap');
const MapPage = require('./MapPage');
const Contacts = require('./Contacts');
const Calendar = require('./Calendar');
const Cockpit = require('./Cockpit');
const missionCharts = require('../functions/missionCharts');

const { FEATURES } = require('../constants');
const { fetchPresence, putPresence, putPresenceShip } = require('../functions/presenceClient');
const { FEED_CATEGORIES, FEED_SOURCES, DEFAULT_FEED_SOURCES, filterLiveFeed } = require('../functions/liveFeed');
const {
  isAndroidCompanion,
  androidSurface,
  androidDashboardTabVisible
} = require('../functions/androidSurface');
const offlineMode = require('../functions/offlineMode');
const {
  GC_UI_RUNTIME_LIVE,
  GC_UI_RUNTIME_STATIC,
  classifyLiveRelayProbe,
  fetchSiteSession,
  isGoonCitizenVisitor
} = require('../functions/goonCitizenClientEnvironment');
const { dashboardAuthHeaders } = require('../functions/dashboardAuthHeaders');
const { canonicalChatAuthor } = require('../functions/identity');
const featureEnabled = (key) => FEATURES[key] !== false;

/** Same `/profiles/:id` key chat uses (x-only Fabric author). */
function selfProfileHref (pubkey) {
  const pk = String(pubkey || '').trim();
  if (!pk) return null;
  try {
    const key = canonicalChatAuthor(pk) || pk;
    return '/profiles/' + encodeURIComponent(key);
  } catch (_) {
    return '/profiles/' + encodeURIComponent(pk);
  }
}

/**
 * Mesh / chat identity for the social profile page.
 * Prefer the LiveRelay publishing key (settings.runtime.identity / GET /profile)
 * over the unlocked wallet chip — desktop often runs FABRIC_XPRV as publisher
 * while Identity… unlocks a different local key. Chat authors are the publisher.
 */
async function resolveMeshProfilePubkey (preferred) {
  const tryPk = (v) => {
    const s = String(v || '').trim();
    return s || null;
  };
  let pk = tryPk(preferred);
  if (pk) return pk;
  try {
    const res = await fetch('/profile');
    if (res.ok) {
      const j = await res.json();
      pk = tryPk(j && j.data && j.data.pubkey);
      if (pk) return pk;
    }
  } catch (_) { /* ignore */ }
  try {
    const res = await fetch('/settings');
    if (res.ok) {
      const j = await res.json();
      pk = tryPk(j && j.runtime && j.runtime.identity);
      if (pk) return pk;
    }
  } catch (_) { /* ignore */ }
  return null;
}

/** Cumulative Analyze payload — never treat a 401 `{ error }` body as history. */
function isCumulativeAnalytics (j) {
  return !!(j && typeof j === 'object' && !Array.isArray(j) && Array.isArray(j.missions));
}

// Top-level features, listed along the top of the dashboard (Hub-style).
// Order is product-facing: Home → Missions → Calendar → Map → Files (advanced) → Groups (with Fleets, Treasuries) → Contacts → Chat.
// Wallet opens from the balance in the identity flyout.
// The live feed is a Home view; peers and connection options are in Settings → Network.
// Feature-flagged tabs (see constants.FEATURES) are filtered out when disabled.
const TABS = [
  ['home', 'Home'],
  ['missions', 'Missions'],
  ['calendar', 'Calendar'],
  ['map', 'Map'],
  ['documents', 'Files'],
  ['groups', 'Groups'],
  ['contacts', 'Contacts'],
  ['fleet', 'Fleets'],
  ['chat', 'Chat'],
  ['wallet', 'Wallet'],
  ['treasuries', 'Treasuries'],
  ['library', 'Library']
].filter(([k]) => featureEnabled(k === 'treasuries' ? 'wallet' : k));
// Pages reached from inside the app, so not in the menu.
const OFF_MENU_TABS = new Set(['wallet', 'treasuries']);

// Fleets is a view of the Groups page (`#fleet?id=`). Offline Mode hides Groups,
// so there Fleets takes its place in the menu.
const GROUP_VIEWS = [
  ['groups', 'Groups', 'Chat, members, and shared logs'],
  ['fleet', 'Fleets', 'Your ships, imports, and fleets others shared'],
  ['treasuries', 'Treasuries', 'What each group holds, and withdrawals to sign']
];

// Reference collections (`data/knowledge/`), opened from Fleets and the search bar.
const KNOWLEDGE_TABS = new Set(['ships', 'components']);

// Advanced-only top-level tabs (Files = this node's document catalog).
const ADVANCED_TABS = new Set(['documents']);

// Notifications is opened from the header bell (not a primary feature tab).
// Older addresses (#intel, #analyze, #live, #network…, #peers, #messages, #devices) resolve in resolveHash().
const TAB_KEYS = TABS.map(([k]) => k).concat([
  'notifications',
  'keys', 'signers', 'security', 'privacy'
]);
const ACCOUNT_TABS = new Set(['keys', 'signers', 'security', 'privacy']);

function preferAccountPages () {
  return isAndroidCompanion();
}

/**
 * `network` is not a page: it opens Settings → Network on `networkView`.
 * `home` with `networkView: 'feed'` is Home with the live feed open.
 * @returns {{ tab: string, networkView: string|null }}
 */
function resolveHash (rawHash, advancedMode) {
  // Strip ?query so deep links like #fleet?id=… / #groups?id=…&tab=fleets work.
  const { readAppHash } = require('../functions/appHash');
  const { path } = readAppHash(rawHash);
  let h = path;
  if (!h || h === 'analyze') return { tab: 'home', networkView: null };
  if (h === 'live' || h === 'feed' || h === 'network' || h === 'network/feed') return { tab: 'home', networkView: 'feed' };
  if (h === 'peers') return { tab: 'network', networkView: 'peers' };
  if (h === 'devices') h = 'signers';
  if (h === 'intel') h = 'map';
  if (h === 'messages') {
    return advancedMode
      ? { tab: 'network', networkView: 'messages' }
      : { tab: 'home', networkView: null };
  }
  if (h.startsWith('network/')) {
    const view = h.split('/')[1];
    const known = view === 'peers' || (view === 'messages' && advancedMode);
    return { tab: 'network', networkView: known ? view : 'settings' };
  }
  if (TAB_KEYS.includes(h) && TABS.some(([k]) => k === h)) {
    if (!androidDashboardTabVisible(h)) return { tab: 'home', networkView: null };
    return { tab: h, networkView: null };
  }
  if (h === 'notifications' || KNOWLEDGE_TABS.has(h)) return { tab: h, networkView: null };
  if (ACCOUNT_TABS.has(h)) return { tab: h, networkView: null };
  return { tab: 'home', networkView: null };
}

// Exclusive activity views on Home (tab-like). Filters is a separate flyover.
// "When you fly" lives on the operator's own profile (identity chip → My profile).
const HOME_VIEWS = [
  ['charts', 'Missions'],
  ['quantum', 'Quantum'],
  ['pilots', 'Pilots']
];
// Advanced-only Home views (Settings → Advanced mode).
/** Which view explains each Home KPI; the rest open the overview. */
const HOME_KPI_VIEW = {
  'Active pilots': 'pilots',
  'Missions done': 'charts',
  Completion: 'charts',
  Deaths: 'pilots',
  'QT hops': 'quantum'
};
const HOME_ADVANCED_VIEWS = [
  ['tree', 'Activity Tree'],
  ['rules', 'Parser rules']
];

const ADVANCED_MODE_KEY = 'gooncitizen.advancedMode';
const FEED_SOURCES_KEY = 'gooncitizen.feedSources';
const HOME_LOG_SCOPE_KEY = 'gooncitizen.homeLogScope';
const SHARE_LOGS_CONFIRM = 'Share parsed Game.log activity with every connected Fabric peer?\n\nThis node always keeps a full local copy for analysis. Peers who also share will send you theirs — All logs includes that intel.';

function readAdvancedMode () {
  try {
    return (typeof localStorage !== 'undefined') && localStorage.getItem(ADVANCED_MODE_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function writeAdvancedMode (on) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (on) localStorage.setItem(ADVANCED_MODE_KEY, '1');
    else localStorage.removeItem(ADVANCED_MODE_KEY);
  } catch (_) { /* ignore */ }
}

/** Local-first default; expand via from chips (Peers / Groups / All). */
function readFeedSources () {
  try {
    if (typeof localStorage === 'undefined') {
      return new Set(DEFAULT_FEED_SOURCES);
    }
    const raw = localStorage.getItem(FEED_SOURCES_KEY);
    if (raw === null) return new Set(DEFAULT_FEED_SOURCES);
    if (raw === '' || raw === 'all') return null;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return new Set(DEFAULT_FEED_SOURCES);
    if (!arr.length) return null;
    return new Set(arr.map(String));
  } catch (_) {
    return new Set(DEFAULT_FEED_SOURCES);
  }
}

function writeFeedSources (sources) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!sources || !sources.size) localStorage.setItem(FEED_SOURCES_KEY, 'all');
    else localStorage.setItem(FEED_SOURCES_KEY, JSON.stringify([...sources]));
  } catch (_) { /* ignore */ }
}

/** First-time / missing key = all public activity on this node (no scope filter). */
function readHomeLogScope () {
  try {
    if (typeof localStorage === 'undefined') return 'all';
    const raw = localStorage.getItem(HOME_LOG_SCOPE_KEY);
    if (raw === 'mine') return 'mine';
    return 'all';
  } catch (_) {
    return 'all';
  }
}

function writeHomeLogScope (scope) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (scope === 'mine') localStorage.setItem(HOME_LOG_SCOPE_KEY, 'mine');
    else localStorage.removeItem(HOME_LOG_SCOPE_KEY);
  } catch (_) { /* ignore */ }
}

const TITLE = 'GoonCitizen — Monitor';

const CSS = `
  :root{
    --bg:#0e1117; --panel:#161b22; --panel2:#1c232d; --line:#2a313c;
    --text:#e6edf3; --muted:#8b949e; --accent:#3b82f6;
    --good:#3fb950; --warn:#d29922; --raw:#6e7681; --kill:#f85149;
    /* Bottom chrome band: shoutbox dock (right) + reserved voice bar (left). */
    --chrome-inset: max(16px, env(safe-area-inset-bottom, 0px));
    --chrome-bottom: calc(80px + var(--chrome-inset));
  }
  *{box-sizing:border-box}
  html,body,#root{height:100%}
  html{scroll-padding-bottom: var(--chrome-bottom)}
  body{margin:0;background:var(--bg);color:var(--text);
       font-family:'Segoe UI',system-ui,sans-serif;font-size:14px;
       padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)}
  header{position:sticky;top:0;z-index:20;background:var(--panel);
         border-bottom:1px solid var(--line);padding:12px 18px;max-width:100%}
  /* Fill tabs (Chat, Fleet): window is the canvas — header + fill; scroll inside panes only. */
  body.chat-fill{overflow:hidden}
  body.chat-fill #root{display:flex;flex-direction:column;min-height:0;overflow:hidden;
    padding-bottom:var(--chrome-bottom)}
  body.chat-fill #root > header{flex:0 0 auto;position:relative}
  body.chat-fill #root > .chat-wrap,
  body.chat-fill .chat-wrap,
  body.chat-fill #root > .fl-wrap{flex:1 1 auto;min-height:0;width:100%}
  /* Full-bleed page shell (Home / Fleet width): no centered max-width column. */
  .page-shell,.mi-wrap,.wa-wrap,.pr-wrap,.lib-wrap,.fm-wrap,.nt-wrap,
  .gpage,.mpage,.ppage,.ac-wrap{
    width:100%;max-width:none;margin:0;padding:12px 14px var(--chrome-bottom);box-sizing:border-box;
    display:grid;gap:14px
  }
  .network-nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:14px 18px 0}
  body.chat-fill #root > .network-nav{flex:0 0 auto}
  .network-nav .hint{color:var(--muted);font-size:12px;margin-left:4px}
  .row{display:flex;flex-wrap:wrap;align-items:center;gap:14px}
  .row.tabs{flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;gap:8px;padding-bottom:4px;
    scrollbar-width:thin}
  .row.tabs .tab{flex:none}
  .header-nav{display:flex;align-items:center;gap:10px;margin-top:10px;min-width:0;width:100%;max-width:100%}
  .header-nav .row.tabs{flex:1 1 0;min-width:0;margin-top:0;overflow-x:auto;overflow-y:hidden}
  h1{font-size:17px;margin:0;font-weight:650}
  .pill{padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600}
  .pill.on{background:rgba(63,185,80,.15);color:var(--good)}
  .pill.off{background:rgba(248,81,73,.15);color:var(--kill)}
  .idchip-wrap{position:relative}
  .appmenu-wrap{position:relative;flex:none}
  .gear.open{border-color:var(--accent)}
  .appmenu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;min-width:210px;
    background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:5px;
    box-shadow:0 12px 32px rgba(0,0,0,.45);display:grid;gap:2px}
  .appmenu-item{background:none;border:0;color:var(--text);text-align:left;font:inherit;font-size:12.5px;
    padding:7px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}
  .appmenu-item:hover,.appmenu-item:focus-visible{background:var(--panel2);outline:none}
  .idchip{border:1px solid transparent;cursor:pointer;font-family:inherit;
    display:inline-flex;align-items:center;gap:6px;max-width:min(280px,42vw)}
  .idchip.off{background:rgba(210,153,34,.15);color:var(--warn)}
  .idchip:hover,.idchip.open{border-color:var(--accent)}
  .idchip .id-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--muted)}
  .idchip .id-dot.on{background:var(--good);box-shadow:0 0 0 2px rgba(63,185,80,.25)}
  .idchip .id-dot.share{outline:1px solid rgba(56,139,253,.55);outline-offset:1px}
  .idchip .id-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .idchip .id-ship{color:var(--muted);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:110px}
  .id-flyout{position:absolute;right:0;top:calc(100% + 6px);z-index:30;width:min(330px,94vw);
    background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 11px;
    box-shadow:0 12px 32px rgba(0,0,0,.45);display:grid;gap:7px}
  .id-flyout .ff,.id-flyout .sp-wrap,.id-flyout .lp-wrap{display:grid;grid-template-columns:68px minmax(0,1fr);gap:4px 8px;align-items:center}
  .id-flyout .ff label,.id-flyout .sp-wrap label,.id-flyout .lp-wrap label{font-size:11.5px;color:var(--muted)}
  .id-flyout .sp-hits,.id-flyout .lp-hits{grid-column:1 / -1;max-height:120px}
  .id-wallet{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--line);
    background:var(--panel2);color:var(--text);font:inherit;font-size:12.5px;cursor:pointer;text-align:left}
  .id-wallet:hover,.id-wallet:focus-visible{border-color:var(--accent)}
  .id-wallet b{margin-left:auto;font-size:14px;font-variant-numeric:tabular-nums;white-space:nowrap}
  .id-net{font-size:10.5px;font-weight:600;padding:1px 6px;border-radius:5px;background:rgba(210,153,34,.18);color:var(--warn)}
  .id-flyout select,.id-flyout input{width:100%;background:var(--bg);border:1px solid var(--line);color:var(--text);
    border-radius:6px;padding:5px 8px;font-size:12px;box-sizing:border-box}
  .id-flyout .ff-inline{display:flex;gap:6px;align-items:stretch}
  .id-flyout .ff-inline input{flex:1;min-width:0}
  .id-flyout .ff-inline .btn{flex:none;padding:5px 9px}
  .id-flyout .hint{font-size:10.5px;color:var(--muted);line-height:1.35;margin:0}
  .id-flyout .meta{font-size:12px;color:var(--text)}
  .id-flyout .actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:1px}
  .id-flyout .actions .btn{background:var(--panel2);border:1px solid var(--line);color:var(--text);
    border-radius:6px;padding:5px 9px;font-size:11.5px;cursor:pointer;font-weight:600}
  .id-flyout .actions .btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  .id-flyout .ff-inline select{flex:none;width:84px}
  .id-flyout .sp-row,.id-flyout .lp-row{flex-wrap:nowrap}
  .id-flyout .sp-row input,.id-flyout .lp-row input{padding:5px 8px;font-size:12px}
  .id-flyout .sp-btn,.id-flyout .lp-btn{padding:5px 8px;font-size:11px}
  .counts{display:flex;gap:12px;flex-wrap:wrap;color:var(--muted);font-size:12.5px}
  .counts b{color:var(--text)}
  .counts .k b{color:var(--kill)}
  .ctrl{margin-left:auto;display:flex;gap:12px;align-items:center;color:var(--muted);font-size:12.5px;
    flex-wrap:wrap;min-width:0;max-width:100%;justify-content:flex-end}
  .ctrl .btn,.ctrl .bell,.ctrl .gear,.ctrl .syncstat,.ctrl .sl-wrap{flex:none}
  .gear{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:7px;
    padding:5px 11px;font-size:14px;cursor:pointer;line-height:1;flex:none}
  .gear:hover{border-color:var(--accent)}
  input[type=text]{background:var(--bg);border:1px solid var(--line);color:var(--text);
       border-radius:6px;padding:6px 9px;font-size:13px;min-width:240px}
  label{display:flex;gap:5px;align-items:center;cursor:pointer;user-select:none}
  main{padding:12px 14px var(--chrome-bottom);display:grid;gap:16px;grid-template-columns:1fr 1fr}
  .panel{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden;
         display:flex;flex-direction:column;min-height:200px}
  .panel.full{grid-column:1 / -1}
  .panel h2{font-size:13px;margin:0;padding:10px 14px;border-bottom:1px solid var(--line);
            display:flex;align-items:center;gap:8px;font-weight:600;flex-wrap:wrap}
  .panel h2 .sub{color:var(--muted);font-weight:400;font-size:12px}
  .panel h2 .btn{margin-left:auto}
  .panel h2 .home-title{flex:1;min-width:12em}
  .panel h2 .home-tools{margin-left:auto;padding:0;flex-wrap:wrap}
  .panel h2 .home-tools .btn{margin-left:0}
  .panel h2 .home-tools .chip{margin-left:0}
  .panel h2 .home-tools .gear{margin-left:0;padding:4px 8px}
  .panel h2 .home-tools .sub{margin-left:0}
  .btn{background:var(--panel2);border:1px solid var(--line);color:var(--text);
       border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer}
  .btn:hover{border-color:var(--accent)}
  .feed{overflow:auto;max-height:46vh;padding:6px 0}
  .full .feed{max-height:40vh}
  .line{display:flex;gap:10px;align-items:flex-start;padding:5px 14px;border-bottom:1px solid #20262f}
  .line:hover{background:var(--panel2)}
  .time{color:var(--muted);font-size:11px;white-space:nowrap;font-variant-numeric:tabular-nums;padding-top:2px}
  .badge{font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:5px;white-space:nowrap;flex:none}
  .b-good{background:rgba(63,185,80,.15);color:var(--good)}
  .b-warn{background:rgba(210,153,34,.18);color:var(--warn)}
  .b-raw{background:rgba(110,118,129,.18);color:var(--raw)}
  .b-kill{background:rgba(248,81,73,.18);color:var(--kill)}
  .b-acc{background:var(--accent-soft-strong, rgba(59,130,246,.18));color:var(--accent)}
  .raw{font-family:'Cascadia Code',Consolas,monospace;font-size:12px;word-break:break-word;flex:1;line-height:1.45}
  .copy{opacity:0;font-size:11px;background:none;border:none;color:var(--accent);cursor:pointer;flex:none}
  .line:hover .copy{opacity:1}
  .mission{padding:8px 14px;border-bottom:1px solid #20262f}
  .mhead{display:flex;gap:10px;align-items:center}
  .mtitle{font-weight:600;flex:1}
  .mid{color:var(--muted);font-size:10.5px;font-family:'Cascadia Code',Consolas,monospace}
  .obj{margin:3px 0 0 26px;font-size:12.5px;color:var(--text)}
  .obj.muted{color:var(--muted);font-style:italic}
  .empty{color:var(--muted);padding:22px 14px;text-align:center;font-style:italic}
  mark{background:rgba(210,153,34,.35);color:inherit;border-radius:2px}
  @media(max-width:820px){main{grid-template-columns:1fr}}
  @media(max-width:720px){
    header{padding:10px 12px}
    header > .row{gap:8px}
    .counts{flex:1 1 100%;gap:8px;font-size:11.5px}
    .ctrl{flex:1 1 100%;margin-left:0;gap:6px;justify-content:flex-end;width:100%}
    .ctrl .btn{padding:4px 8px;font-size:11.5px}
    .bell,.gear,.syncstat{padding:5px 8px}
    .idchip{max-width:min(180px,48vw)}
    input[type=text]{min-width:0;width:100%}
    .header-nav{gap:6px;margin-top:8px}
  }
  .tab{background:var(--panel2);border:1px solid var(--line);color:var(--muted);border-radius:7px;padding:5px 16px;font-size:13px;cursor:pointer}
  .tab.on{color:var(--text);border-color:var(--accent)}
  @media(max-width:720px){
    .tab{padding:5px 10px;font-size:12.5px}
  }
  .slrow{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px}
  .flab{font-size:11px;color:var(--muted);margin-right:3px;min-width:54px}
  .chip{font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--muted);cursor:pointer}
  .chip.on{background:var(--accent-soft, rgba(59,130,246,.15));color:var(--accent);border-color:var(--accent)}
  .line.rulehit{background:var(--accent-soft, rgba(59,130,246,.10));box-shadow:inset 3px 0 0 var(--accent)}
  .logline.rulehit{background:var(--accent-soft, rgba(59,130,246,.14));box-shadow:inset 3px 0 0 var(--accent)}
  .b-chat{background:var(--accent-soft-strong, rgba(59,130,246,.18));color:var(--accent)}
  .b-peer{background:var(--accent-soft, rgba(59,130,246,.12));color:var(--accent)}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:10px;padding:12px 14px;width:100%}
  .mc{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
  .mc .l{font-size:12px;color:var(--muted)}
  .mc .v{font-size:23px;font-weight:650;color:var(--text);line-height:1.25}
  .mc .d{font-size:11px;color:var(--muted);margin-top:2px}
  .lbr{display:grid;grid-template-columns:1fr 72px 86px 56px;gap:8px;align-items:center;padding:6px 8px;font-size:12.5px;border-radius:6px}
  .lbr.click{cursor:pointer}.lbr.click:hover{background:var(--panel2)}
  .logwarn{background:rgba(210,153,34,.12);color:var(--warn);border-radius:7px;margin:10px 14px 0;
    padding:9px 12px;font-size:12.5px}
  .lognav{display:flex;gap:8px;align-items:center;padding:8px 14px;border-bottom:1px solid var(--line)}
  .lognav .sub{color:var(--muted);font-size:12px;flex:1;text-align:center;font-variant-numeric:tabular-nums}
  .logbrowse{font-family:'Cascadia Code',Consolas,monospace;font-size:11.5px;line-height:1.5;max-height:44vh}
  .logline{padding:0 14px;white-space:pre-wrap;word-break:break-all;border-bottom:1px solid #171c23}
  .reparse{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 14px;border-top:1px solid var(--line)}
  .reparse .sub{color:var(--muted);font-size:12px}
  .rpkinds{display:flex;gap:6px;flex-wrap:wrap;width:100%}
  .rules{padding:6px 0;overflow:auto;max-height:44vh}
  .rule{display:grid;grid-template-columns:64px 250px 1fr 92px;gap:10px;align-items:center;
    padding:6px 14px;border-bottom:1px solid #20262f;font-size:12.5px}
  .rule.head{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.4px;border-bottom:1px solid var(--line)}
  .rule.on{background:rgba(59,130,246,.07)}
  .rule .rkind{font-weight:600;word-break:break-word}
  .rule .rpat{font-family:'Cascadia Code',Consolas,monospace;font-size:11px;color:var(--muted);
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  @media(max-width:900px){.rule{grid-template-columns:56px 1fr 80px}.rule .rpat{display:none}}
  .home-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px;padding:14px}
  .tab-badge{display:inline-block;background:var(--accent);color:#fff;border-radius:999px;font-size:10.5px;
    font-weight:700;min-width:16px;padding:0 5px;margin-left:6px;line-height:16px;vertical-align:text-top}
  .bell{position:relative;background:var(--panel2);border:1px solid var(--line);color:var(--text);
    border-radius:7px;padding:5px 11px;font-size:14px;cursor:pointer;line-height:1}
  .bell:hover{border-color:var(--accent)}
  .bell.on{border-color:var(--accent);color:var(--accent)}
  .bell .dot{position:absolute;top:-4px;right:-4px;background:var(--accent);color:#fff;border-radius:999px;
    font-size:10px;font-weight:700;min-width:16px;padding:0 4px;line-height:16px;text-align:center}
  .home-card{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:16px;
    text-align:left;cursor:pointer;color:var(--text);display:grid;gap:8px;align-content:start}
  .home-card:hover{border-color:var(--accent)}
  .home-card .hc-title{font-size:15px;font-weight:650}
  .home-card .hc-desc{font-size:12.5px;color:var(--muted);line-height:1.5}
  .home-card .hc-stat{font-size:11.5px;color:var(--accent);font-family:'Cascadia Code',Consolas,monospace}
  .home-tools{display:flex;flex-wrap:wrap;gap:8px;padding:12px 14px;align-items:center}
  .home-tools .btn.on,.live-bar .btn.on{border-color:var(--accent);color:var(--accent)}
  .home-tools .gear.on{border-color:var(--accent);color:var(--accent);background:rgba(59,130,246,.14)}
  .home-tools .sub{margin-left:auto}
  .home-share-btn.share-on{border-color:var(--good);color:var(--good)}
  .home-share-btn.share-off{border-color:#d29922;color:#d29922}
  .home-views{display:flex;flex-wrap:wrap;gap:6px;padding:12px 14px;align-items:center}
  .home-flyover{border-top:1px solid var(--line)}
  /* Home: one toolbar row, one KPI row, and a stage that takes what is left. */
  body.home-fill{overflow:hidden}
  body.home-fill #root{display:flex;flex-direction:column;overflow:hidden}
  body.home-fill #root > header{flex:0 0 auto;position:relative}
  main.home-main{display:flex;flex-direction:column;gap:10px;flex:1 1 0;min-height:0}
  .home-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:none}
  .home-bar .home-views,.home-bar .home-tools{padding:0;gap:6px}
  .home-bar .home-tools{margin-left:auto}
  .home-bar .tab{padding:4px 10px;font-size:12.5px}
  .home-bar .home-tools .gear{padding:4px 8px}
  .home-history{color:var(--muted);font-size:12.5px;flex:none}
  .home-kpis{display:flex;gap:6px;padding:0;flex:none}
  .home-kpis .mc{flex:1 1 auto;min-width:0;padding:4px 8px;font:inherit;cursor:pointer;white-space:nowrap;overflow:hidden;
    text-overflow:ellipsis;text-align:center}
  .home-kpis .mc:hover{border-color:var(--accent)}
  .home-kpis .mc .l{font-size:11.5px}
  .home-kpis .mc .v{font-size:13.5px}
  .home-stage{flex:1 1 0;min-height:0;position:relative}
  .home-sheet,.home-popover{position:absolute;overflow:auto;background:var(--bg);border-radius:10px}
  .home-sheet{inset:0;z-index:5;border-radius:0;display:grid;gap:10px;grid-template-columns:1fr 1fr;align-content:start;
    grid-auto-rows:max-content}
  .home-sheet .panel{min-height:0}
  .home-sheet.charts{grid-template-columns:repeat(3,minmax(0,1fr))}
  .home-sheet.charts .panel.full{grid-column:auto}
  .home-sheet .panel:nth-child(2) h2{padding-right:76px}
  .home-sheet.charts .panel:nth-child(2) h2{padding-right:14px}
  .home-sheet.charts .panel:nth-child(4) h2{padding-right:76px}
  .home-sheet-close{position:absolute;right:10px;top:7px;z-index:2}
  .home-sheet .home-grid,.ck-rest .home-grid{grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;padding:10px}
  .home-sheet .home-card,.ck-rest .home-card{padding:9px 11px;gap:3px}
  .home-sheet .hc-title,.ck-rest .hc-title{font-size:13.5px}
  .home-sheet .hc-desc,.ck-rest .hc-desc{font-size:12px;line-height:1.35}
  .home-sheet .hc-stat,.ck-rest .hc-stat{display:none}
  .home-sheet .smap{grid-template-columns:minmax(0,3fr) minmax(0,2fr);align-items:start}
  .home-sheet .smap-list,.home-sheet .smap > .smap-empty:last-child{grid-column:2;grid-row:1 / 4}
  .home-popover{right:0;top:0;z-index:6;width:min(760px,100%);max-height:100%;background:var(--panel);
    border:1px solid var(--line);box-shadow:0 12px 32px rgba(0,0,0,.45)}
  .home-popover .home-flyover{border-top:0;padding-right:60px}
  @media(max-width:820px){
    .home-sheet{grid-template-columns:minmax(0,1fr)}
    .home-sheet.charts h2 .sub{display:none}
  }
  @media(max-width:640px){
    .home-sheet.charts{grid-template-columns:minmax(0,1fr)}
    .home-sheet.charts .panel:nth-child(2) h2{padding-right:76px}
  }
  .home-sheet .smap-canvas{max-height:max(200px,calc(100vh - 390px))}
  @media(max-width:760px),(max-height:640px){.home-main > .home-kpis{display:none}}
  @media(max-height:760px),(max-width:760px){.ck-rest .hc-desc{display:none}}
  @media(max-height:640px){.home-sheet .lbr{padding-top:3px;padding-bottom:3px}}
  .gc-modal-backdrop{position:fixed;inset:0;z-index:10040;background:rgba(0,0,0,.55);
    display:flex;align-items:center;justify-content:center;padding:16px}
  .gc-modal{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:10px;
    max-width:720px;width:100%;max-height:min(86vh,900px);overflow:auto;
    box-shadow:0 12px 40px rgba(0,0,0,.45)}
  .gc-modal > .panel{border:none;border-radius:0;min-height:0}
  .gc-modal > .panel + .panel{border-top:1px solid var(--line)}
  .live-stream h2 .sub{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .live-stream h2 .btn{margin-left:0;flex:none}
  .live-filters .sub{color:var(--muted);font-size:12px;white-space:nowrap}
  .live-stream{display:flex;flex-direction:column;max-height:calc(100vh - 220px);min-height:420px}
  /* On Home the feed takes the height that is left and only its list scrolls. */
  .home-stage .live-stream{height:100%;min-height:0;max-height:none}
  .home-sheet.feed{display:block;overflow:hidden}
  .home-sheet.feed .live-stream h2{padding-right:76px}
  .home-stage .live-filters{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center;padding:8px 14px}
  .home-stage .live-filters .slrow{margin-bottom:0}
  .home-stage .live-filters .slrow:last-child{flex:1 1 220px;flex-wrap:nowrap}
  .home-sheet.feed .home-sheet-close{top:17px}
  .home-stage .live-filters .flab{min-width:0;flex:none}
  @media(max-width:900px),(max-height:700px){
    .home-stage .live-filters{padding:6px 14px;gap:6px 14px}
    .home-stage .live-filters .slrow{flex-wrap:nowrap;max-width:100%;overflow-x:auto;scrollbar-width:none}
    .home-stage .live-filters .chip{flex:none;padding:2px 8px}
    .home-stage .live-filters input[type=text]{padding-top:4px;padding-bottom:4px}
    .home-stage .live-msgs{padding:8px 10px;gap:6px}
  }
  @media(max-width:600px){.home-stage .live-stream h2 .sub{visibility:hidden}}
  .live-filters{padding:10px 14px;border-bottom:1px solid var(--line);display:grid;gap:6px}
  .live-filters input[type=text]{min-width:0;width:100%;max-width:480px}
  .live-msgs{flex:1;overflow:auto;padding:10px 14px;display:flex;flex-direction:column;gap:8px}
  .live-msg{display:grid;gap:2px;padding:8px 10px;border-radius:8px;background:var(--panel2);border:1px solid transparent}
  .live-msg:hover{border-color:var(--line)}
  .live-msg.peer{box-shadow:inset 3px 0 0 var(--accent)}
  .live-msg.group{box-shadow:inset 3px 0 0 var(--warn)}
  .live-msg.peer.group{box-shadow:inset 3px 0 0 var(--accent), inset 6px 0 0 var(--warn)}
  .live-msg .m{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
  .live-msg .who{font-weight:600;font-size:12.5px}
  .live-msg .who.peer{color:var(--accent)}
  .live-msg .t{color:var(--muted);font-size:10.5px;font-variant-numeric:tabular-nums;margin-left:auto}
  .live-msg .b{font-size:13.5px;line-height:1.45;word-break:break-word;white-space:pre-wrap}
  .live-msg .meta{color:var(--muted);font-size:11px}
  .live-msg .tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;align-items:center}
  .live-msg .fb{font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:999px;border:1px solid var(--line);
    color:var(--muted);background:transparent;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .live-msg .fb .fk{opacity:.75;font-weight:500;margin-right:4px;text-transform:uppercase;font-size:9.5px;letter-spacing:.03em}
  .live-msg .fb-player{color:#7ee787;border-color:rgba(126,231,135,.35);background:rgba(126,231,135,.08)}
  .live-msg .fb-mission{color:#79c0ff;border-color:rgba(121,192,255,.35);background:rgba(121,192,255,.08)}
  .live-msg .fb-type{color:#d2a8ff;border-color:rgba(210,168,255,.35);background:rgba(210,168,255,.08)}
  .live-msg .fb-faction{color:#ffa657;border-color:rgba(255,166,87,.35);background:rgba(255,166,87,.08)}
  .live-msg .fb-outcome{color:#3fb950;border-color:rgba(63,185,80,.35);background:rgba(63,185,80,.08)}
  .live-msg .fb-weapon,.live-msg .fb-ship{color:#ff7b72;border-color:rgba(255,123,114,.35);background:rgba(255,123,114,.08)}
  .live-msg .fb-zone,.live-msg .fb-destination{color:#a5d6ff;border-color:rgba(165,214,255,.35);background:rgba(165,214,255,.08)}
  .live-msg .fb-channel,.live-msg .fb-status{color:var(--muted);border-color:var(--line)}
  .live-msg .fb-npc{color:var(--warn);border-color:rgba(210,153,34,.35);background:rgba(210,153,34,.1)}
  .live-msg .prov{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:5px;font-size:11px;color:var(--muted)}
  .live-msg .prov .plabel{font-weight:600}
  .live-msg .prov .plabel.peer{color:var(--accent)}
  .live-msg .prov .plabel.self{color:var(--good)}
  .live-msg .prov .plabel.group{color:var(--warn)}
  .live-msg .prov code{font-size:10.5px;color:var(--text)}
  .live-msg .copy,.live-msg .rawtog{font-size:11px;background:none;border:none;color:var(--accent);cursor:pointer;padding:0}
  .live-msg .copy{opacity:0}
  .live-msg:hover .copy{opacity:1}
  .live-msg .rawtog{color:var(--muted)}
  .live-msg .rawtog:hover,.live-msg .rawtog.on{color:var(--accent)}
  .live-msg .rawline{margin-top:6px;padding:8px 10px;border-radius:6px;background:var(--bg);border:1px solid var(--line);
    font-family:'Cascadia Code',Consolas,monospace;font-size:11px;line-height:1.45;color:var(--muted);
    word-break:break-word;white-space:pre-wrap}
  .b-chat{background:var(--accent-soft-strong, rgba(59,130,246,.18));color:var(--accent)}
  .b-bcast{background:rgba(163,113,247,.18);color:#a371f7}
  .b-note{background:rgba(210,153,34,.18);color:var(--warn)}
  .b-peer{background:var(--accent-soft, rgba(59,130,246,.12));color:var(--accent)}
`;

const GOOD = '#3fb950';
const WARN = '#d29922';
const KILL = '#f85149';
const GRAY = '#6e7681';
const OC = {
  Complete: { t: 'Completed', c: GOOD },
  Abandon: { t: 'Abandoned', c: WARN },
  Fail: { t: 'Failed', c: KILL },
  Deactivate: { t: 'Deactivated', c: GRAY }
};
const OCK = ['Complete', 'Abandon', 'Fail', 'Deactivate'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MISSION_STATUS = {
  Complete: ['b-good', '✅ complete'],
  Abandon: ['b-warn', '⤺ abandoned'],
  Fail: ['b-kill', '✖ failed'],
  Deactivate: ['b-raw', '⊘ deactivated'],
  Active: ['b-acc', '● active']
};

function esc (s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function shortTime (ts) {
  if (!ts) return '—';
  const t = String(ts).match(/T(\d{2}:\d{2}:\d{2})/);
  return t ? t[1] : String(ts).slice(0, 8);
}

function ymOf (ts) {
  return (typeof ts === 'string' && ts.length >= 7) ? ts.slice(0, 7) : '';
}

function facOf (m) {
  return m.faction || 'Unknown';
}

function has (set, v) {
  return (!set || !set.size) ? true : set.has(v);
}

/** Missing `source` is this node's Game.log (legacy history.json). */
function isLocalHistoryRecord (row) {
  if (!row || typeof row !== 'object') return false;
  const s = row.source;
  return s == null || s === '' || s === 'local';
}

function monthMinus (ym, k) {
  const p = ym.split('-');
  let y = +p[0];
  let m = +p[1] - k;
  while (m <= 0) { m += 12; y--; }
  return y + '-' + String(m).padStart(2, '0');
}

function keywordsFrom (filter) {
  return String(filter || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function matches (raw, kws) {
  if (!kws.length) return true;
  const low = String(raw || '').toLowerCase();
  return kws.some((k) => low.includes(k));
}

function highlight (raw, kws) {
  let h = esc(raw);
  for (const k of kws) {
    if (!k) continue;
    const re = new RegExp('(' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
    h = h.replace(re, '<mark>$1</mark>');
  }
  return h;
}

function badge (ev) {
  if (ev.kind === 'kill') return ['b-kill', 'kill'];
  if (!ev.recognized) return ['b-raw', ev.kind === 'log:notice' ? 'notice' : 'raw'];
  if (ev.verified === false) return ['b-warn', ev.kind + ' ?'];
  return ['b-good', ev.kind];
}

class Dashboard extends React.Component {
  constructor (props) {
    super(props);
    const advancedMode = readAdvancedMode();
    const offlineBoot = offlineMode.readOfflinePref();
    const resolved = resolveHash(
      (typeof window !== 'undefined' && window.location.hash) || '',
      advancedMode
    );
    const opensNetwork = resolved.tab === 'network';
    this.state = {
      advancedMode,
      offlineMode: offlineBoot,
      tab: opensNetwork || (offlineBoot && offlineMode.tabHidden(resolved.tab)) ? 'home' : resolved.tab,
      // Which part of Settings → Network is open.
      networkView: opensNetwork ? resolved.networkView : 'settings',
      status: '…',
      online: false,
      counts: {
        // Cumulative (default strip) + session-scoped nested object from monitor.
        kills: 0, combat: 0, deaths: 0, incaps: 0, missions: 0,
        players: 0, sessions: 0, completed: 0, abandoned: 0, failed: 0,
        logins: 0, vehicles: 0, flagged: 0, logs: 0,
        session: null
      },
      missionStats: {},
      sessions: [],
      channel: null,
      session: {},
      updated: '—',
      build: '',
      filter: '',
      auto: true,
      flagged: [],
      recent: [],
      missions: [],
      kills: [],
      feed: [],
      feedCategories: FEED_CATEGORIES,
      feedSourcesMeta: FEED_SOURCES,
      feedCats: null,      // null = all categories
      feedSources: readFeedSources(), // default Local; expand Peers/Groups/All
      feedRawOpen: null,   // Set of item ids with raw log expanded
      copyAllLabel: 'Copy all',
      // analyze
      analytics: null,
      azLoading: false,
      azMonths: null,
      azPlayers: null,
      azTypes: null,
      azOutcomes: null,
      azFactions: null,
      identityPubkey: null,
      /** LiveRelay publishing pubkey (chat author / social profile). May differ from identityPubkey. */
      meshPubkey: null,
      identityLocked: false,
      identityExists: false,
      bitcoinEnable: isAndroidCompanion() ? false : null, // null until /settings; then runtime.bitcoin.enable
      documentsEnable: isAndroidCompanion() ? false : null, // null until /settings; then runtime.documents.enable
      documentsRuntime: null,
      showSettings: opensNetwork && !offlineBoot,
      settingsSection: opensNetwork ? 'network' : null,
      showIdentity: false,
      chatUnread: 0,
      notifyPending: 0,
      voiceJoined: false,
      nickname: null,
      presenceOnline: false,
      presenceSharing: false,
      presenceShip: null,
      presenceLocation: null,
      shipOverrideSlug: null,
      shipOverride: null,
      detectedShip: null,
      locationOverride: null,
      detectedLocation: null,
      destinationOverride: null,
      detectedDestination: null,
      presenceAvailability: 'auto',
      presenceStatusText: null,
      statusDraft: '',
      showIdFlyout: false,
      showAppMenu: false,
      presenceBusy: false,
      groupOverlay: false,
      primaryGroupColor: null,
      // Game.log visibility + rules + re-parse
      loginfo: null,
      corpus: null,
      reparse: null,
      rules: [],
      activeRules: new Set(), // rule ids toggled for highlighting
      logSlice: null,         // { start, end, size, text } from the raw browser
      logBrowserOpen: false,
      showFabricImport: false,
      showQrScan: false,
      qrScanError: null,
      homeView: resolved.networkView === 'feed' ? 'feed' : null, // open view: feed|overview|charts|quantum|pilots|tree|rules
      homeFiltersOpen: false,  // flyover toggle
      azLogScope: readHomeLogScope(), // 'all' (default) | 'mine'
      shareLogsGlobal: false,
      shareLogsActive: false,
      shareLogsBusy: false,
      showMyLogs: false,       // corpus + import modal (home logs cog)
      azGroups: [],
      azPublishGroupId: '',
      azPublishBusy: false,
      azPublishStatus: null,
      azTree: null,
      azTreeShowLeaves: false,
      azGroupTreeTip: null,
      historySync: null,
      /** liveRelay | static | null until first probe */
      apiRuntime: null,
      apiRuntimeReason: null,
      /** Passport session on this origin (browser), from GET /sessions/current */
      siteSession: null,
      capabilityChecked: false
    };
    this._stopPoll = null;
    this._copiedTimers = {};
    this._identityUnsub = null;
    this._feedRef = React.createRef();
  }

  authHeaders (extra) {
    return dashboardAuthHeaders({
      headers: Object.assign({ Accept: 'application/json' }, extra || {})
    });
  }

  /** Read this browser's Passport session (the app itself needs none). */
  async refreshSiteAuth () {
    if (typeof window !== 'undefined' && window.electronAPI && window.electronAPI.identity) return null;
    const siteSession = await fetchSiteSession();
    this.setState({
      siteSession,
      identityExists: !!(this.state.identityExists || siteSession),
      identityPubkey: this.state.identityPubkey || (siteSession && siteSession.identity.pubkey) || null
    });
    return siteSession;
  }

  onSiteSignedIn (session) {
    this.setState({
      siteSession: session || null,
      identityExists: true,
      identityPubkey: this.state.identityPubkey || (session && session.identity && session.identity.pubkey) || null
    });
    this.poll();
    this.loadNickname();
  }

  onSiteSignedOut () {
    this.setState({ siteSession: null, identityExists: false, identityPubkey: null });
  }

  isStaticClient () {
    return this.state.apiRuntime === GC_UI_RUNTIME_STATIC;
  }

  isPublicVisitor () {
    if (typeof window !== 'undefined' && window.electronAPI && window.electronAPI.identity) {
      return false;
    }
    // Until the peering/ships probe finishes, keep operator chrome (desktop/local default).
    if (!this.state.capabilityChecked) return false;
    return isGoonCitizenVisitor({
      runtime: this.state.apiRuntime || GC_UI_RUNTIME_LIVE,
      auth: {
        electronUnlocked: !!(this.state.identityPubkey && !this.state.identityLocked),
        siteSession: this.state.siteSession
      }
    });
  }

  async probeApiRuntime () {
    const tryProbe = async (url) => {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      const text = await res.text();
      let json = null;
      if (text && !String(text).trim().startsWith('<')) {
        try { json = JSON.parse(text); } catch (_) { json = null; }
      }
      const contentType = (res.headers && typeof res.headers.get === 'function')
        ? (res.headers.get('content-type') || '')
        : '';
      return classifyLiveRelayProbe({
        status: res.status,
        contentType,
        bodyText: text,
        json
      });
    };
    try {
      let classified = await tryProbe('/services/peering');
      if (classified.runtime !== GC_UI_RUNTIME_LIVE) {
        classified = await tryProbe('/services/star-citizen/ships');
      }
      this.setState({
        apiRuntime: classified.runtime,
        apiRuntimeReason: classified.reason,
        capabilityChecked: true
      });
      return classified.runtime;
    } catch (e) {
      this.setState({
        apiRuntime: GC_UI_RUNTIME_STATIC,
        apiRuntimeReason: 'unreachable',
        capabilityChecked: true
      });
      return GC_UI_RUNTIME_STATIC;
    }
  }

  renderSignInPrompt (title) {
    return React.createElement('div', {
      className: 'panel',
      'data-testid': 'gc-signin-prompt',
      style: { maxWidth: '36rem', margin: '2em auto', padding: '1.25em' }
    },
    React.createElement('h2', { style: { marginTop: 0 } }, title || 'Sign in to use this desk'),
    React.createElement('p', { style: { color: 'var(--muted)', lineHeight: 1.5 } },
      this.isStaticClient()
        ? 'This origin is only serving the HTML client. Point a browser at a live GoonCitizen / LiveRelay HTTP API.'
        : 'This hosted relay needs you to sign in with Fabric Passport (or a GoonCitizen desktop linked to it) before session-backed tabs work.'),
    React.createElement(PassportSignIn, {
      session: this.state.siteSession,
      onSignedIn: (session) => this.onSiteSignedIn(session),
      onSignedOut: () => this.onSiteSignedOut()
    })
    );
  }

  componentDidMount () {
    this.probeApiRuntime().then(async () => {
      await this.refreshSiteAuth();
      if (!this.isStaticClient() && !this.isPublicVisitor()) {
        this.poll();
        if (androidSurface('heatmap')) {
          this.fetchAnalytics();
          this.fetchRules();
        }
        this.loadNickname();
        this.loadPresenceChip();
      }
    });
    this.syncChatFillClass();
    this._stopPoll = visibleInterval(() => {
      if (this.state.auto && !this.isStaticClient() && !this.isPublicVisitor()) this.poll();
    }, 2000);
    this._stopAnalytics = androidSurface('heatmap')
      ? visibleInterval(() => {
        if (this.state.auto && !this.isStaticClient() && !this.isPublicVisitor()) this.fetchAnalytics();
      }, 15000)
      : null;
    this._stopPresence = visibleInterval(() => {
      if (!this.isStaticClient() && !this.isPublicVisitor()) this.loadPresenceChip();
    }, 15000);
    this.rememberGroup();
    // The feed and Settings → Network open over a page and keep no address of their own.
    if (resolveHash(window.location.hash, this.state.advancedMode).networkView) this.replaceHash('');
    this._onHash = () => {
      this.rememberGroup();
      const h = String(window.location.hash || '').replace(/^#/, '');
      if (h === 'analyze') {
        try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch (_) { /* ignore */ }
        if (this.state.tab !== 'home') this.showTab('home', { fromHash: true });
        return;
      }
      const { tab, networkView } = resolveHash(h, this.state.advancedMode);
      if (tab !== this.state.tab || networkView) {
        this.showTab(tab, { fromHash: true, networkView });
      }
    };
    window.addEventListener('hashchange', this._onHash);
    this._onDocClick = () => {
      if (this.state.showIdFlyout) this.setState({ showIdFlyout: false });
      if (this.state.showAppMenu) this.setState({ showAppMenu: false });
    };
    document.addEventListener('click', this._onDocClick);
    // Live lock-state from the desktop shell (auto-lock, manual lock, forget).
    const idBridge = (window.electronAPI && window.electronAPI.identity) || null;
    if (idBridge && idBridge.onChanged) {
      this._identityUnsub = idBridge.onChanged((summary) => {
        const locked = !!(summary && summary.exists && !summary.unlocked);
        this.setState((s) => ({
          identityExists: !!(summary && summary.exists),
          identityLocked: locked,
          identityPubkey: (summary && summary.unlocked) ? summary.pubkey : null,
          // Auto-lock / lock: dismiss Identity modal so Onboarding unlock owns the UI.
          showIdentity: locked ? false : s.showIdentity,
          showIdFlyout: locked ? false : s.showIdFlyout
        }));
      });
    }
    const invitations = window.electronAPI && window.electronAPI.delegationInvitation;
    if (invitations) {
      if (typeof invitations.onInvitation === 'function') {
        this._invitationUnsub = invitations.onInvitation((p) => this.showInvitation(p && p.invitation));
      }
      if (typeof invitations.pullPending === 'function') {
        Promise.resolve(invitations.pullPending()).then((p) => this.showInvitation(p && p.invitation)).catch(() => {});
      }
    }
  }

  /**
   * A signer invitation arrived (a fabric: link, the QR scanner, or the
   * shell): open Linked signers with it filled in.
   * @param {string} invitation
   */
  showInvitation (invitation) {
    if (!invitation) return;
    this.setState({ delegationInvitation: invitation });
    if (this.preferAccountPages()) this.openAccount('signers');
    else this.setState({ showIdentity: true });
  }

  componentDidUpdate (_prevProps, prevState) {
    this.syncChatFillClass();
  }

  componentWillUnmount () {
    if (this._onHash) window.removeEventListener('hashchange', this._onHash);
    if (this._onDocClick) document.removeEventListener('click', this._onDocClick);
    if (this._identityUnsub) this._identityUnsub();
    if (this._invitationUnsub) this._invitationUnsub();
    if (this._stopPoll) this._stopPoll();
    if (this._stopAnalytics) this._stopAnalytics();
    if (this._stopPresence) this._stopPresence();
    Object.values(this._copiedTimers).forEach(clearTimeout);
    try { document.body.classList.remove('chat-fill', 'home-fill'); } catch (_) { /* ignore */ }
    try {
      const { applyDocumentTheme } = require('../functions/groupPrimaryColor');
      applyDocumentTheme(null);
    } catch (_) { /* ignore */ }
  }

  /**
   * Chat / Fleet and the desktop Home own the viewport: no document scroll;
   * panes scroll internally.
   */
  syncChatFillClass () {
    try {
      const fill = this.state.tab === 'chat' || this.state.tab === 'fleet';
      document.body.classList.toggle('chat-fill', fill);
      document.body.classList.toggle('home-fill', this.homeFills());
    } catch (_) { /* ignore */ }
  }

  /** Home fills the window where it has the cockpit (not Android, not the sign-in page). */
  homeFills () {
    return this.state.tab === 'home' && androidSurface('heatmap') &&
      !this.isStaticClient() && !this.isPublicVisitor();
  }

  isOfflineMode () {
    return this.state.offlineMode === true;
  }

  tabHiddenOffline (tab) {
    return this.isOfflineMode() && offlineMode.tabHidden(tab);
  }

  applyOfflineMode (on) {
    const enabled = on === true;
    offlineMode.writeOfflinePref(enabled);
    this.setState({ offlineMode: enabled }, () => {
      if (enabled && offlineMode.tabHidden(this.state.tab)) this.showTab('home');
      const api = (typeof window !== 'undefined' && window.electronAPI) || null;
      if (!api || typeof api.setGroupOverlay !== 'function') return;
      if (enabled) api.setGroupOverlay(false);
      else if (this.state.groupOverlay) api.setGroupOverlay(true);
    });
  }

  walletVisible () {
    if (this.isOfflineMode()) return false;
    if (this.isStaticClient() || this.isPublicVisitor()) return false;
    if (!androidDashboardTabVisible('wallet')) return false;
    if (!featureEnabled('wallet')) return false;
    if (this.state.bitcoinEnable === false) return false;
    return true;
  }

  documentsVisible () {
    if (this.isOfflineMode()) return false;
    if (this.isStaticClient() || this.isPublicVisitor()) return false;
    if (!androidDashboardTabVisible('documents')) return false;
    if (!featureEnabled('documents')) return false;
    if (!this.state.advancedMode) return false;
    if (this.state.documentsEnable !== true) return false;
    return true;
  }

  async loadNickname () {
    if (this.isStaticClient() || this.isPublicVisitor()) return;
    try {
      const res = await fetch('/settings', { headers: this.authHeaders() }).then((r) => {
        if (!r.ok) return null;
        return r.json();
      });
      if (!res) return;
      const bitcoin = (res.runtime && res.runtime.bitcoin) || null;
      const documents = (res.runtime && res.runtime.documents) || null;
      const primaryColor = (res.runtime && res.runtime.primaryGroupColor) || null;
      const nextOffline = (res.settings && res.settings.offlineMode) === true ||
        (res.runtime && res.runtime.offlineMode) === true;
      offlineMode.writeOfflinePref(nextOffline);
      this.setState({
        nickname: (res.settings && res.settings.nickname) || null,
        meshPubkey: (res.runtime && res.runtime.identity) || this.state.meshPubkey || null,
        bitcoinEnable: bitcoin ? bitcoin.enable === true : null,
        bitcoinNetwork: (bitcoin && bitcoin.network) || null,
        documentsEnable: documents ? documents.enable === true : null,
        documentsRuntime: documents,
        primaryGroupColor: primaryColor,
        offlineMode: nextOffline,
        shareLogsGlobal: (res.runtime && res.runtime.shareLogsGlobal) === true
          || (res.settings && res.settings.shareLogsGlobal) === true,
        shareLogsActive: (res.runtime && res.runtime.shareLogsActive) === true
      }, () => {
        if (nextOffline && offlineMode.tabHidden(this.state.tab)) this.showTab('home');
      });
      this.applyPrimaryGroupTheme(primaryColor);
    } catch (_) { /* ignore */ }
  }

  applyPrimaryGroupTheme (hex) {
    try {
      const { applyDocumentTheme } = require('../functions/groupPrimaryColor');
      applyDocumentTheme(hex || null);
      this.setState({ primaryGroupColor: hex || null });
    } catch (_) { /* ignore */ }
  }

  async loadPresenceChip () {
    try {
      const res = await fetchPresence();
      const pd = res && res.ok ? res.data : null;
      if (!pd) return;
      const ship = (pd.presence && pd.presence.ship) || null;
      const loc = (pd.presence && pd.presence.location) || null;
      const statusText = (pd.settings && pd.settings.presenceStatusText) ||
        (pd.presence && pd.presence.statusText) || null;
      const ps = pd.settings || {};
      const overlayApi = (typeof window !== 'undefined' && window.electronAPI &&
        typeof window.electronAPI.getGroupOverlay === 'function')
        ? window.electronAPI.getGroupOverlay()
        : null;
      let groupOverlay = this.state.groupOverlay;
      try {
        if (overlayApi && typeof overlayApi.then === 'function') {
          const ov = await overlayApi;
          if (ov && ov.groupOverlay === true) groupOverlay = true;
          else if (ov && ov.groupOverlay === false) groupOverlay = false;
        }
      } catch (_) { /* ignore */ }
      this.setState({
        presenceOnline: pd.online === true,
        presenceSharing: !!(ps.sharePresence),
        presenceAvailability: ps.presenceAvailability || 'auto',
        presenceStatusText: statusText,
        statusDraft: statusText || '',
        presenceShip: ship && (ship.name || ship.slug) ? (ship.name || ship.slug) : null,
        presenceLocation: loc && (loc.name || loc.slug) ? (loc.name || loc.slug) : null,
        shipOverrideSlug: ps.shipOverrideSlug || null,
        shipOverride: pd.shipOverride || null,
        detectedShip: pd.detectedShip || null,
        locationOverride: pd.locationOverride || null,
        detectedLocation: pd.detectedLocation || null,
        destinationOverride: pd.destinationOverride || null,
        detectedDestination: pd.detectedDestination || null,
        groupOverlay
      });
    } catch (_) { /* ignore */ }
  }

  applyPresenceChip (p) {
    if (!p) return;
    const ship = p.ship && (p.ship.name || p.ship.slug) ? (p.ship.name || p.ship.slug) : null;
    const loc = p.location && (p.location.name || p.location.slug) ? (p.location.name || p.location.slug) : null;
    const next = {
      presenceOnline: p.online === true,
      presenceSharing: p.sharePresence === true,
      presenceAvailability: p.availability || this.state.presenceAvailability || 'auto',
      presenceStatusText: p.statusText || null,
      statusDraft: p.statusText || '',
      presenceShip: ship,
      presenceLocation: loc !== undefined ? loc : this.state.presenceLocation
    };
    if (p.shipOverride !== undefined) {
      next.shipOverride = p.shipOverride || null;
      next.shipOverrideSlug = p.shipOverride ? (p.shipOverride.slug || null) : null;
    }
    if (p.detectedShip !== undefined) next.detectedShip = p.detectedShip;
    if (p.locationOverride !== undefined) next.locationOverride = p.locationOverride || null;
    if (p.detectedLocation !== undefined) next.detectedLocation = p.detectedLocation;
    if (p.destinationOverride !== undefined) next.destinationOverride = p.destinationOverride || null;
    if (p.detectedDestination !== undefined) next.detectedDestination = p.detectedDestination;
    this.setState(next);
  }

  async setPublishedShipQuick (slug) {
    this.setState({ presenceBusy: true });
    try {
      const none = slug === '__none__' || slug === 'none' || slug === 'clear';
      const autodetect = slug === null || slug === undefined || slug === '';
      const body = autodetect
        ? { autodetect: true }
        : (none ? { clear: true } : { slug });
      const posted = await putPresenceShip(body);
      if (!posted.ok) throw new Error(posted.error || 'ship update failed');
      this.setState({ presenceBusy: false });
      const pd = posted.data;
      if (pd) {
        const ship = (pd.presence && pd.presence.ship) || null;
        const ps = pd.settings || {};
        this.setState({
          presenceShip: ship && (ship.name || ship.slug) ? (ship.name || ship.slug) : null,
          shipOverrideSlug: ps.shipOverrideSlug || null,
          shipOverride: pd.shipOverride || null,
          detectedShip: pd.detectedShip || null
        });
      }
    } catch (_) {
      this.setState({ presenceBusy: false });
    }
  }

  async setPublishedPlaceQuick (field, slug) {
    const key = field === 'destination' ? 'destinationOverrideSlug' : 'locationOverrideSlug';
    this.setState({ presenceBusy: true });
    try {
      const posted = await putPresence({ [key]: slug === undefined ? null : slug });
      if (!posted.ok) throw new Error(posted.error || 'location update failed');
      this.setState({ presenceBusy: false });
      const pd = posted.data;
      if (pd) this.applyPresenceStatus(pd);
    } catch (_) {
      this.setState({ presenceBusy: false });
    }
  }

  applyPresenceStatus (pd) {
    if (!pd) return;
    const ship = (pd.presence && pd.presence.ship) || null;
    const loc = (pd.presence && pd.presence.location) || null;
    const statusText = (pd.settings && pd.settings.presenceStatusText) ||
      (pd.presence && pd.presence.statusText) || null;
    const ps = pd.settings || {};
    this.setState({
      presenceOnline: pd.online === true,
      presenceSharing: !!ps.sharePresence,
      presenceAvailability: ps.presenceAvailability || 'auto',
      presenceStatusText: statusText,
      statusDraft: statusText || '',
      presenceShip: ship && (ship.name || ship.slug) ? (ship.name || ship.slug) : null,
      presenceLocation: loc && (loc.name || loc.slug) ? (loc.name || loc.slug) : null,
      shipOverrideSlug: ps.shipOverrideSlug || null,
      shipOverride: pd.shipOverride || null,
      detectedShip: pd.detectedShip || null,
      locationOverride: pd.locationOverride || null,
      detectedLocation: pd.detectedLocation || null,
      destinationOverride: pd.destinationOverride || null,
      detectedDestination: pd.detectedDestination || null
    });
  }

  async putPresenceQuick (patch) {
    this.setState({ presenceBusy: true });
    try {
      const posted = await putPresence(patch);
      if (!posted.ok) throw new Error(posted.error || 'presence update failed');
      this.setState({ presenceBusy: false });
      if (posted.data) this.applyPresenceStatus(posted.data);
    } catch (_) {
      this.setState({ presenceBusy: false });
    }
  }

  canToggleOverlay () {
    return typeof window !== 'undefined' &&
      window.electronAPI &&
      typeof window.electronAPI.setGroupOverlay === 'function';
  }

  async ensureGroupOverlayOpen () {
    if (!this.canToggleOverlay()) return;
    if (this.state.groupOverlay) return;
    this.setState({ groupOverlay: true });
    try {
      await window.electronAPI.setGroupOverlay(true);
    } catch (_) {
      this.setState({ groupOverlay: false });
    }
  }

  async toggleGroupOverlay () {
    if (!this.canToggleOverlay()) return;
    const next = !this.state.groupOverlay;
    this.setState({ groupOverlay: next });
    try {
      await window.electronAPI.setGroupOverlay(next);
    } catch (_) {
      this.setState({ groupOverlay: !next });
    }
  }

  /** Personal balance for the flyout: asked for when it opens, at most every 30 seconds. */
  async loadWalletBalance () {
    const { identityPubkey } = this.state;
    if (!identityPubkey || !this.walletVisible()) return;
    const last = this._balanceAsked;
    if (last && last.identityPubkey === identityPubkey && Date.now() - last.at < 30000) return;
    this._balanceAsked = { identityPubkey, at: Date.now() };
    const sats = await fetchBalanceSats();
    if (this.state.identityPubkey !== identityPubkey) return;
    if (sats === null) this._balanceAsked = null; // ask again next time
    this.setState({ walletBalance: { identityPubkey, sats } });
  }

  renderWalletBalance () {
    if (!this.state.identityPubkey || !this.walletVisible()) return null;
    const known = this.state.walletBalance;
    const mine = known && known.identityPubkey === this.state.identityPubkey ? known : null;
    const network = this.state.bitcoinNetwork;
    return React.createElement('button', {
      type: 'button',
      className: 'id-wallet',
      title: 'Open your personal wallet',
      onClick: () => {
        this.setState({ showIdFlyout: false });
        this.showTab('wallet');
      }
    },
    React.createElement('span', null, '₿ Wallet'),
    // Coins on a test network have no value; say which one it is.
    network && network !== 'mainnet' ? React.createElement('span', { className: 'id-net' }, network) : null,
    React.createElement('b', null, !mine ? 'Loading…' : (mine.sats === null ? 'Unavailable' : mine.sats.toLocaleString() + ' sats')),
    React.createElement('span', { 'aria-hidden': 'true' }, '›'));
  }

  renderIdentityFlyout () {
    if (!this.state.showIdFlyout) return null;
    const busy = this.state.presenceBusy;
    const pk = this.state.identityPubkey;
    return React.createElement('div', {
      className: 'id-flyout',
      onClick: (e) => e.stopPropagation()
    },
    this.renderWalletBalance(),
    this.state.offlineMode
      ? React.createElement('div', { className: 'hint' },
        'Offline Mode is on. Presence and device link stay on this machine.')
      : React.createElement('div', { className: 'ff' },
        React.createElement('label', null, 'Status'),
        React.createElement('div', { className: 'ff-inline' },
          React.createElement('select', {
            'aria-label': 'Online',
            value: this.state.presenceAvailability || 'auto',
            disabled: busy || !pk,
            title: (androidSurface('corpus') ? 'Auto follows Game.log. ' : '') + (this.state.presenceSharing
              ? 'Sharing presence on the mesh'
              : 'Local until Online/Offline (enables sharing)'),
            onChange: (e) => {
              const availability = e.target.value;
              const patch = { presenceAvailability: availability };
              // Going Online/Offline from the chip implies sharing so peers can see it.
              if (availability === 'online' || availability === 'offline') {
                patch.sharePresence = true;
                patch.presenceVisibility = 'peers';
              }
              this.putPresenceQuick(patch);
            }
          },
          React.createElement('option', { value: 'auto' }, 'Auto'),
          React.createElement('option', { value: 'online' }, 'Online'),
          React.createElement('option', { value: 'offline' }, 'Offline')
          ),
          React.createElement('input', {
            type: 'text',
            maxLength: 64,
            placeholder: 'Short status…',
            'aria-label': 'Status text',
            value: this.state.statusDraft || '',
            disabled: busy || !pk,
            onChange: (e) => this.setState({ statusDraft: e.target.value }),
            onKeyDown: (e) => {
              if (e.key === 'Enter') this.putPresenceQuick({ presenceStatusText: this.state.statusDraft });
            }
          }),
          React.createElement('button', {
            type: 'button',
            className: 'btn',
            disabled: busy || !pk,
            title: 'Publish status text',
            onClick: () => this.putPresenceQuick({ presenceStatusText: this.state.statusDraft })
          }, 'Set')
        )
      ),
    this.state.offlineMode ? null : React.createElement(ShipPicker, {
      compact: true,
      disabled: busy || !pk,
      overrideShip: this.state.shipOverride,
      detectedShip: this.state.detectedShip,
      onSelect: (slug) => this.setPublishedShipQuick(slug)
    }),
    this.state.offlineMode ? null : React.createElement(LocationPicker, {
      compact: true,
      label: 'Location',
      noun: 'Location',
      disabled: busy || !pk,
      overridePlace: this.state.locationOverride,
      detectedPlace: this.state.detectedLocation,
      onSelect: (slug) => this.setPublishedPlaceQuick('location', slug)
    }),
    this.state.offlineMode ? null : React.createElement(LocationPicker, {
      compact: true,
      label: 'Destination',
      noun: 'Destination',
      disabled: busy || !pk,
      overridePlace: this.state.destinationOverride,
      detectedPlace: this.state.detectedDestination,
      onSelect: (slug) => this.setPublishedPlaceQuick('destination', slug)
    }),
    this.state.offlineMode ? null : React.createElement('div', { className: 'hint' },
      this.state.presenceSharing ? 'Sharing on mesh' : 'Local until Online/Offline'),
    React.createElement('div', { className: 'actions' },
      React.createElement('button', {
        type: 'button',
        className: 'btn',
        disabled: !pk && !this.state.meshPubkey,
        title: (pk || this.state.meshPubkey)
          ? 'Open your mesh profile (same page as clicking yourself in chat)'
          : 'Unlock identity first',
        onClick: async () => {
          this.setState({ showIdFlyout: false });
          if (this.preferAccountPages()) {
            this.openAccount('privacy');
            return;
          }
          const meshPk = await resolveMeshProfilePubkey(this.state.meshPubkey || pk);
          const href = selfProfileHref(meshPk);
          if (href) window.location.href = href;
        }
      }, this.preferAccountPages() ? 'Profile & privacy' : 'My profile'),
      this.state.offlineMode ? null : React.createElement('button', {
        type: 'button',
        className: 'btn',
        onClick: () => {
          this.setState({ showIdFlyout: false });
          this.openAccount('signers');
        }
      }, 'Devices'),
      this.preferAccountPages()
        ? React.createElement('button', {
          type: 'button',
          className: 'btn',
          onClick: () => {
            this.setState({ showIdFlyout: false });
            this.openAccount('security');
          }
        }, 'Security')
        : null,
      React.createElement('button', {
        type: 'button',
        className: 'btn primary',
        onClick: () => {
          this.setState({ showIdFlyout: false });
          if (this.preferAccountPages()) this.openAccount('keys');
          else this.setState({ showIdentity: true });
        }
      }, this.preferAccountPages() ? 'Keys' : 'Identity…')
    )
    );
  }

  async poll () {
    try {
      const r = await fetch('/services/star-citizen/monitor?limit=300', {
        headers: this.authHeaders()
      });
      if (!r.ok) return;
      const d = await r.json();
      const s = d.session || {};
      const parts = [d.channel, s.branch, s.changelist].filter(Boolean);
      const el = this._feedRef.current;
      // Newest-first: stay pinned to the top when the operator is reading live.
      const pinnedTop = !el || el.scrollTop < 80;
      const feedPayload = d.feed || null;
      this.setState({
        status: d.status,
        online: d.status === 'STARTED' || d.status === 'STARTING',
        counts: d.counts || this.state.counts,
        shareLogsGlobal: d.sharing ? d.sharing.logs === true : this.state.shareLogsGlobal,
        shareLogsActive: d.sharing ? d.sharing.logsActive === true : this.state.shareLogsActive,
        missionStats: d.missionStats || {},
        sessions: d.sessions || [],
        channel: d.channel,
        session: s,
        build: parts.join(' · '),
        updated: 'updated ' + shortTime(d.now),
        flagged: d.flagged || [],
        recent: d.recent || [],
        missions: d.missions || [],
        kills: d.kills || [],
        feed: (feedPayload && feedPayload.items) || this.state.feed,
        feedCategories: (feedPayload && feedPayload.categories) || this.state.feedCategories,
        feedSourcesMeta: (feedPayload && feedPayload.sources) || this.state.feedSourcesMeta,
        loginfo: d.loginfo || null,
        corpus: d.corpus || this.state.corpus,
        reparse: d.reparse || null,
        historySync: d.historySync || this.state.historySync,
        offlineMode: d.sharing ? d.sharing.offline === true : this.state.offlineMode
      }, () => {
        if (d.sharing) offlineMode.writeOfflinePref(d.sharing.offline === true);
        if (pinnedTop && this._feedRef.current) {
          this._feedRef.current.scrollTop = 0;
        }
        if (this.state.offlineMode && offlineMode.tabHidden(this.state.tab)) this.showTab('home');
      });
    } catch (_) {
      this.setState({ status: 'OFFLINE', online: false });
    }
  }

  fetchRules () {
    fetch('/services/star-citizen/rules')
      .then((r) => r.json())
      .then((j) => {
        const rules = j.data || [];
        // All patterns highlight by default; the table toggles them off.
        this.setState({ rules, activeRules: new Set(rules.map((r) => r.id)) });
      })
      .catch(() => {});
  }

  toggleRule (id) {
    const next = new Set(this.state.activeRules);
    if (next.has(id)) next.delete(id); else next.add(id);
    this.setState({ activeRules: next });
  }

  /** Compiled regexes for the currently toggled rules (highlighting). */
  activeRegexes () {
    const out = [];
    for (const rule of this.state.rules) {
      if (!this.state.activeRules.has(rule.id)) continue;
      try { out.push(new RegExp(rule.pattern, rule.flags || '')); } catch (_) { /* bad pattern */ }
    }
    return out;
  }

  async fetchLogSlice (start) {
    try {
      const q = start === undefined ? 'start=end' : `start=${start}`;
      const r = await fetch(`/services/star-citizen/logslice?${q}&bytes=65536`);
      if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`);
      const j = await r.json();
      this.setState({ logSlice: j.data, logBrowserOpen: true });
    } catch (e) {
      this.setState({ logSlice: { error: e.message }, logBrowserOpen: true });
    }
  }

  async startReparse () {
    try { await fetch('/services/star-citizen/reparse', { method: 'POST' }); this.poll(); } catch (_) { /* offline */ }
  }

  fetchAnalytics () {
    if (!androidSurface('heatmap')) {
      this.setState({ azLoading: false });
      return;
    }
    this.setState({ azLoading: true });
    fetch('/services/star-citizen/analytics')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((j) => {
        if (!isCumulativeAnalytics(j)) {
          this.setState({ azLoading: false });
          return;
        }
        const prev = this.state.analytics;
        if (prev && j && prev.generatedAt && prev.generatedAt === j.generatedAt &&
            (prev.missions || []).length === (j.missions || []).length &&
            (prev.deaths || []).length === (j.deaths || []).length &&
            (prev.heatcells || []).length === (j.heatcells || []).length) {
          this.setState({
            azLoading: false,
            corpus: j.corpus || this.state.corpus
          });
          return;
        }
        this._analyzeModel = null;
        this._analyzeModelKey = null;
        this.setState({
          analytics: j,
          corpus: j.corpus || this.state.corpus,
          azMonths: this.state.azMonths || new Set(j.availableMonths || []),
          azLoading: false
        });
      })
      .catch(() => this.setState({ azLoading: false }));
  }

  async syncCorpus () {
    try {
      await fetch('/services/star-citizen/corpus/sync', { method: 'POST' });
      await this.poll();
      this.fetchAnalytics();
    } catch (_) { /* offline */ }
  }

  onCorpusImported (payload) {
    if (payload && payload.corpus) {
      this.setState({ corpus: payload.corpus });
    }
    this.poll();
    this.fetchAnalytics();
  }

  renderMyLogsBody () {
    const corpus = this.state.corpus || (this.state.analytics && this.state.analytics.corpus) || null;
    const fmt = (b) => {
      if (!Number.isFinite(b) || b <= 0) return '0 B';
      if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
      if (b >= 1024) return Math.round(b / 1024) + ' KB';
      return b + ' B';
    };
    const shortPath = (p) => {
      if (!p) return '';
      const parts = String(p).split(/[\\/]+/);
      if (parts.length <= 4) return p;
      return '…/' + parts.slice(-4).join('/');
    };
    if (!corpus) {
      return React.createElement('div', { style: { padding: '8px 14px 14px' } },
        React.createElement('div', { className: 'empty' }, 'locating Game.log + logbackups…'));
    }
    const files = corpus.files || [];
    const pending = corpus.pendingFiles || 0;
    return React.createElement('div', { style: { padding: '8px 14px 14px' } },
      React.createElement('div', { className: 'slrow', style: { marginBottom: 8 } },
        React.createElement('span', { className: 'sub' },
          `${corpus.fileCount || 0} files · ${fmt(corpus.totalSize)} · ${pending ? pending + ' pending sync' : 'cursors up to date'}`),
        React.createElement('button', {
          className: 'btn', type: 'button',
          onClick: () => this.syncCorpus()
        }, 'Re-scan logs')
      ),
      corpus.ownerPubkey
        ? React.createElement('div', { className: 'sub', style: { marginBottom: 8 } },
          'Owner key ', React.createElement('code', null, String(corpus.ownerPubkey).slice(0, 16) + '…'))
        : React.createElement('div', { className: 'sub', style: { marginBottom: 8 } },
          'Unlock identity to stamp this corpus as yours (local analyze works either way).'),
      files.length === 0
        ? React.createElement('div', { className: 'empty' },
          'No Game.log or logbackups found yet. Import folders/files below, set the path in Settings, or start the game once.')
        : React.createElement('div', { style: { maxHeight: 200, overflow: 'auto' } },
          files.map((f) => React.createElement('div', {
            key: f.path,
            style: {
              display: 'flex', gap: 10, alignItems: 'baseline',
              fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--line)'
            }
          },
          React.createElement('span', { className: 'chip ' + (f.synced ? 'on' : ''), style: { minWidth: 64, textAlign: 'center' } },
            f.role === 'live' ? 'live' : (f.synced ? 'synced' : 'pending')),
          React.createElement('span', { className: 'sub', title: f.path, style: { flex: 1 } }, shortPath(f.path)),
          f.channel ? React.createElement('span', { className: 'chip' }, f.channel) : null,
          React.createElement('span', { className: 'sub' }, fmt(f.size))
          ))
        ),
      corpus.historyCounts
        ? React.createElement('div', { className: 'sub', style: { marginTop: 10 } },
          `History: ${corpus.historyCounts.missions} missions · ${corpus.historyCounts.deaths} deaths · ${corpus.historyCounts.sessions} sessions · ${corpus.historyCounts.players} pilots`
          + (corpus.lastSyncAt ? ` · flushed ${shortTime(corpus.lastSyncAt)}` : ''))
        : null
    );
  }

  renderMyLogsModal () {
    if (!androidSurface('corpus') || !this.state.showMyLogs) return null;
    const corpus = this.state.corpus || (this.state.analytics && this.state.analytics.corpus) || null;
    return React.createElement('div', {
      className: 'gc-modal-backdrop',
      onClick: (e) => { if (e.target === e.currentTarget) this.closeMyLogs(); }
    },
      React.createElement('div', { className: 'gc-modal', onClick: (e) => e.stopPropagation() },
        React.createElement('section', { className: 'panel full' },
          React.createElement('h2', null, 'My logs ',
            React.createElement('span', { className: 'sub' }, '— corpus feeding cumulative history'),
            React.createElement('button', {
              className: 'btn', type: 'button',
              onClick: () => this.closeMyLogs()
            }, 'Close')
          ),
          this.renderMyLogsBody()
        ),
        React.createElement('section', { className: 'panel full' },
          React.createElement('h2', null, '📂 Import logs ',
            React.createElement('span', { className: 'sub' },
              '— folders and/or individually selected *.log files')),
          React.createElement(LogBrowser, {
            importedDirs: (corpus && corpus.importedDirs) || [],
            importedFiles: (corpus && corpus.importedFiles) || [],
            onImported: (j) => this.onCorpusImported(j)
          })
        ),
        this.state.advancedMode ? this.renderLogPanel() : null
      )
    );
  }

  replaceHash (hash) {
    if ((window.location.hash || '') === hash) return;
    history.replaceState(null, '', window.location.pathname + window.location.search + hash);
  }

  /** Address of the page that is open now. */
  tabHash () {
    const { tab } = this.state;
    if (tab === 'home') return '';
    return (tab === 'groups' && this._groupsHash) || `#${tab}`;
  }

  showTab (tab, opts = {}) {
    let networkView = opts.networkView == null ? null : opts.networkView;
    if (tab === 'analyze') tab = 'home';
    if (tab === 'live' || tab === 'feed') {
      tab = 'home';
      networkView = 'feed';
    } else if (tab === 'peers' || tab === 'messages') {
      networkView = tab;
      tab = 'network';
    }
    let fromHash = opts.fromHash === true && !networkView;
    if (this.tabHiddenOffline(tab)) {
      tab = 'home';
      networkView = null;
      fromHash = false;
    }
    if (tab === 'network') {
      this.openNetworkSettings(networkView);
      return;
    }
    if (!fromHash) this.replaceHash(tab === 'home' ? '' : `#${tab}`);
    const patch = { tab };
    if (tab === 'home' && networkView === 'feed') Object.assign(patch, { homeView: 'feed', homeFiltersOpen: false, showSettings: false });
    this.setState(patch, () => {
      if (tab === 'home' && !this.state.analytics && androidSurface('heatmap')) this.fetchAnalytics();
    });
  }

  /** Settings → Network, over the page that is open (`settings`, `peers`, or `messages`). */
  openNetworkSettings (view) {
    this.replaceHash(this.tabHash());
    this.setState({ showSettings: true, settingsSection: 'network', networkView: view || 'settings' });
  }

  openAccount (section) {
    const tab = ACCOUNT_TABS.has(section) ? section : 'keys';
    this.setState({ showIdentity: false, showSettings: false, showIdFlyout: false });
    this.showTab(tab);
  }

  preferAccountPages () {
    return preferAccountPages();
  }

  async applyScannedLink (text) {
    const { interpretQrScan } = require('../functions/qrScanLink');
    const hit = interpretQrScan(text);
    if (!hit.ok) {
      this.setState({ qrScanError: hit.error, showQrScan: true });
      return;
    }
    this.setState({ showQrScan: false, qrScanError: null });
    this.showInvitation(hit.invitation);
  }

  async openQrScanner () {
    this.setState({ qrScanError: null });
    const { scanQrNative } = require('../functions/qrScanClient');
    try {
      const native = await scanQrNative();
      if (native && native.cancelled) return;
      if (native && native.skipped) {
        this.setState({ showQrScan: true });
        return;
      }
      if (native && native.error) {
        this.setState({ showQrScan: true, qrScanError: native.error });
        return;
      }
      if (native && native.text) {
        await this.applyScannedLink(native.text);
        return;
      }
      this.setState({ showQrScan: true });
    } catch (e) {
      this.setState({
        showQrScan: true,
        qrScanError: (e && e.message) ? e.message : 'Could not open the scanner.'
      });
    }
  }

  openSettingsFromMenu () {
    this.setState({ showAppMenu: false });
    if (this.preferAccountPages()) this.openAccount('privacy');
    else this.setState({ showSettings: true });
  }

  /**
   * Gear menu in the header: Settings plus the less frequent actions that
   * used to sit beside it (Import, the group overlay, scanning a signer QR).
   */
  renderAppMenu () {
    const offline = this.isOfflineMode();
    const open = this.state.showAppMenu === true;
    const item = (key, label, onClick, extra = {}) => React.createElement('button', Object.assign({
      key,
      type: 'button',
      role: 'menuitem',
      className: 'appmenu-item',
      onClick: () => {
        this.setState({ showAppMenu: false });
        onClick();
      }
    }, extra), label);
    const items = [
      item('settings', this.preferAccountPages() ? 'Privacy, security & keys' : 'Settings', () => this.openSettingsFromMenu()),
      // The phone's account pages have no Network section.
      this.preferAccountPages() && !offline ? item('network', 'Network and peers', () => this.openNetworkSettings('peers')) : null,
      offline ? null : item('import', 'Import invite or share…', () => this.setState({ showFabricImport: true }), {
        'data-testid': 'gc-import-btn',
        title: 'Paste a group invite or fabric: share'
      }),
      offline ? null : item('qr', 'Scan QR to link a signer', () => { void this.openQrScanner(); }),
      this.canToggleOverlay() && !offline
        ? item('overlay', (this.state.groupOverlay ? '✓ ' : '') + 'Group overlay', () => this.toggleGroupOverlay(), {
          role: 'menuitemcheckbox',
          'aria-checked': this.state.groupOverlay ? 'true' : 'false',
          title: this.state.groupOverlay ? 'Turn primary-group overlay off' : 'Turn primary-group overlay on'
        })
        : null
    ].filter(Boolean);
    return React.createElement('div', {
      className: 'appmenu-wrap',
      onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); }
    },
    React.createElement('button', {
      type: 'button',
      className: 'gear' + (open ? ' open' : ''),
      'data-testid': 'gc-settings-gear',
      title: 'Settings and more',
      'aria-label': 'Settings and more',
      'aria-haspopup': 'menu',
      'aria-expanded': open ? 'true' : 'false',
      onClick: () => this.setState((s) => ({ showAppMenu: !s.showAppMenu, showIdFlyout: false }))
    }, '⚙️'),
    open ? React.createElement('div', { className: 'appmenu', role: 'menu' }, items) : null
    );
  }

  /** Groups | Fleets | Treasuries. Going back to Groups returns to the group that was open. */
  showGroupView (view) {
    if (view === this.state.tab) return;
    this.rememberGroup();
    const hash = this._groupsHash;
    if (view === 'groups' && hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search + hash);
      this.showTab('groups', { fromHash: true });
    } else this.showTab(view);
  }

  /** Keep the address of the open group; it names the group and its tab. */
  rememberGroup () {
    if (/^#groups\?/.test(window.location.hash)) this._groupsHash = window.location.hash;
  }

  renderGroupViews (page) {
    if (this.tabHiddenOffline('groups')) return page;
    const current = GROUP_VIEWS.find(([key]) => key === this.state.tab);
    return React.createElement(React.Fragment, null,
      React.createElement('div', { className: 'network-nav group-views' },
        GROUP_VIEWS.filter(([key]) => TAB_KEYS.includes(key) && androidDashboardTabVisible(key)).map(([key, label]) => React.createElement('button', {
          key,
          type: 'button',
          className: 'tab' + (key === this.state.tab ? ' on' : ''),
          'aria-pressed': key === this.state.tab,
          onClick: () => this.showGroupView(key)
        }, label)),
        React.createElement('span', { className: 'hint' }, current[2])),
      page);
  }

  openSearchHit (hit, dest) {
    if (hit && hit.href) {
      window.location.href = hit.href;
      return;
    }
    const raw = dest || (hit && hit.hash) || '';
    const hash = !raw
      ? ''
      : (String(raw).charAt(0) === '#' ? String(raw) : ('#' + String(raw).replace(/^#/, '')));
    if (hash) {
      try {
        history.replaceState(null, '', window.location.pathname + window.location.search + hash);
      } catch (_) {
        try { window.location.hash = hash.slice(1); } catch (__) { /* ignore */ }
      }
    }
    const { tab, networkView } = resolveHash(hash, this.state.advancedMode);
    this.showTab(tab, { fromHash: true, networkView });
    // replaceState is silent: tell a page that is already open about its new id.
    if (hash && tab === this.state.tab && typeof Event === 'function') window.dispatchEvent(new Event('hashchange'));
  }

  setHomeView (key) {
    const next = this.state.homeView === key ? null : key;
    this.setState({ homeView: next, homeFiltersOpen: false }, () => {
      if (next === 'tree') this.loadAnalyzeExtras();
    });
  }

  /** Back to the cockpit: closes the filters first, then the open view. */
  closeHomeOverlays () {
    if (this.state.homeFiltersOpen) this.setState({ homeFiltersOpen: false });
    else this.setState({ homeView: null });
  }

  toggleHomeFilters () {
    this.setState({ homeFiltersOpen: !this.state.homeFiltersOpen });
  }

  setHomeLogScope (scope) {
    const next = scope === 'mine' ? 'mine' : 'all';
    writeHomeLogScope(next);
    this._analyzeModel = null;
    this._analyzeModelKey = null;
    this.setState({ azLogScope: next });
  }

  logSel (row) {
    if (this.state.azLogScope !== 'mine') return true;
    return isLocalHistoryRecord(row);
  }

  /**
   * Header + KPI counts for the current Home log scope (and month slicer).
   * Falls back to the monitor payload when analytics has not loaded yet.
   */
  headerCounts () {
    const c = this.state.counts || {};
    const m = this.buildAnalyzeModel();
    if (!m || !m.counts) return c;
    return Object.assign({}, c, m.counts);
  }

  async toggleHomeLogShare () {
    if (this.state.shareLogsBusy || !androidSurface('logShare')) return;
    const next = !this.state.shareLogsGlobal;
    if (next && typeof window !== 'undefined' && window.confirm &&
        !window.confirm(SHARE_LOGS_CONFIRM)) {
      return;
    }
    const prev = this.state.shareLogsGlobal;
    const prevActive = this.state.shareLogsActive;
    this.setState({
      shareLogsGlobal: next,
      shareLogsActive: next,
      shareLogsBusy: true
    });
    try {
      const res = await fetch('/settings/shareLogsGlobal', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: next })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      const rt = json.runtime || {};
      this.setState({
        shareLogsBusy: false,
        shareLogsGlobal: rt.shareLogsGlobal != null ? rt.shareLogsGlobal === true : next,
        shareLogsActive: rt.shareLogsActive != null ? rt.shareLogsActive === true : next
      });
    } catch (_) {
      this.setState({
        shareLogsBusy: false,
        shareLogsGlobal: prev,
        shareLogsActive: prevActive
      });
    }
  }

  /** One toggle in the Home toolbar: share parsed Game.log activity with the mesh. */
  renderHomeShareButton () {
    if (!androidSurface('heatmap') || !androidSurface('logShare')) return null;
    if (this.state.offlineMode) return null;
    const on = this.state.shareLogsGlobal === true || this.state.shareLogsActive === true;
    return React.createElement('button', {
      type: 'button',
      className: 'btn home-share-btn ' + (on ? 'share-on' : 'share-off'),
      'aria-pressed': on ? 'true' : 'false',
      disabled: this.state.shareLogsBusy,
      title: on
        ? 'Sharing parsed Game.log activity with the mesh. All logs includes intel peers send back; My logs is only this node. Click to stop sharing.'
        : 'Game logs stay on this node (always kept locally for analysis). Click to share them, so connected peers who also share can get your logs.',
      onClick: () => this.toggleHomeLogShare()
    }, on ? '● Sharing logs' : 'Share with mesh');
  }

  renderHomeLogScopeButtons (kind) {
    const scope = this.state.azLogScope === 'mine' ? 'mine' : 'all';
    const cls = kind === 'chip' ? 'chip' : 'btn';
    return [
      React.createElement('button', {
        key: 'all',
        type: 'button',
        className: cls + (scope === 'all' ? ' on' : ''),
        title: 'All public activity on this node',
        onClick: () => this.setHomeLogScope('all')
      }, 'All logs'),
      React.createElement('button', {
        key: 'mine',
        type: 'button',
        className: cls + (scope === 'mine' ? ' on' : ''),
        title: 'Only this node’s Game.log corpus',
        onClick: () => this.setHomeLogScope('mine')
      }, 'My logs')
    ];
  }

  openMyLogs () {
    if (!androidSurface('corpus')) return;
    this.setState({ showMyLogs: true });
  }

  closeMyLogs () {
    this.setState({ showMyLogs: false, logBrowserOpen: false, logSlice: null });
  }

  homeViewList () {
    if (!androidSurface('heatmap')) return [];
    const views = [['feed', 'Live feed'], ['overview', 'Overview']].concat(HOME_VIEWS);
    if (this.state.advancedMode) {
      for (const v of HOME_ADVANCED_VIEWS) views.push(v);
    }
    views.push(['features', 'Features']);
    return views;
  }

  copyRaw (raw, key) {
    navigator.clipboard.writeText(raw);
    this.setState({ [key]: 'copied' });
    clearTimeout(this._copiedTimers[key]);
    this._copiedTimers[key] = setTimeout(() => {
      this.setState({ [key]: key === 'copyAllLabel' ? 'Copy all' : 'copy' });
    }, key === 'copyAllLabel' ? 1200 : 1000);
  }

  copyAll () {
    const items = this.filteredFeedItems();
    const text = items.map((it) => it.raw || it.body || '').filter(Boolean).join('\n');
    this.copyRaw(text, 'copyAllLabel');
  }

  filteredFeedItems () {
    return filterLiveFeed(this.state.feed || [], {
      categories: this.state.feedCats,
      sources: this.isOfflineMode() ? new Set(['local']) : this.state.feedSources,
      keywords: keywordsFrom(this.state.filter)
    });
  }

  feedBadge (it) {
    if (it.category === 'chat') return ['b-chat', 'chat'];
    if (it.category === 'broadcast') return ['b-bcast', 'broadcast'];
    if (it.category === 'note') return ['b-note', it.label || 'note'];
    if (it.category === 'combat') {
      if (it.label === 'death' || it.kind === 'player:death') return ['b-kill', it.label || 'death'];
      if (it.label === 'kill') return ['b-kill', 'kill'];
      return ['b-warn', it.label || 'combat'];
    }
    if (it.category === 'mission') return ['b-good', it.label || 'mission'];
    if (it.category === 'quantum') return ['b-acc', it.label || 'quantum'];
    if (it.category === 'player') return ['b-acc', it.label || 'player'];
    if (it.category === 'notify') return ['b-warn', 'hud'];
    if (it.recognized === false || it.category === 'log') {
      return ['b-raw', it.label || 'log'];
    }
    return ['b-good', it.label || it.kind || 'event'];
  }

  toggleFeedRaw (id) {
    const key = String(id || '');
    if (!key) return;
    const cur = this.state.feedRawOpen ? new Set(this.state.feedRawOpen) : new Set();
    if (cur.has(key)) cur.delete(key); else cur.add(key);
    this.setState({ feedRawOpen: cur.size ? cur : null });
  }

  onFeedDeliveryUpdated (itemId, data) {
    if (!data || !data.delivery) return;
    const hash = data.wireHash ? String(data.wireHash).toLowerCase() : null;
    this.setState((s) => ({
      feed: (s.feed || []).map((it) => {
        if (!it || it.id !== itemId) return it;
        return Object.assign({}, it, {
          delivery: data.delivery,
          wireHash: hash || it.wireHash,
          contractId: data.contractId || it.contractId || null
        });
      })
    }));
  }

  // ---- analyze helpers ----
  mSel (ym) { return this.state.azMonths ? this.state.azMonths.has(ym) : true; }
  pSel (p) { return has(this.state.azPlayers, p); }
  tSel (t) { return has(this.state.azTypes, t); }
  oSel (o) { return has(this.state.azOutcomes, o); }
  fSel (f) { return has(this.state.azFactions, f); }

  tog (key, v) {
    const cur = this.state[key];
    const next = cur ? new Set(cur) : new Set();
    if (next.has(v)) next.delete(v); else next.add(v);
    const value = next.size ? next : null;
    this.setState({ [key]: value });
    if (key === 'feedSources') writeFeedSources(value);
  }

  setFeedSourcesAll () {
    this.setState({ feedSources: null });
    writeFeedSources(null);
  }

  baseM () {
    const D = this.state.analytics;
    return (D && D.missions || []).filter((m) => this.logSel(m) && this.mSel(ymOf(m.ts)) && this.pSel(m.player));
  }

  baseD () {
    const D = this.state.analytics;
    return (D && D.deaths || []).filter((d) => this.logSel(d) && this.mSel(ymOf(d.ts)) && this.pSel(d.player));
  }

  baseQ () {
    const D = this.state.analytics;
    return (D && D.quantum || []).filter((q) => this.logSel(q) && this.mSel(ymOf(q.ts)) && this.pSel(q.player));
  }

  baseI () {
    const D = this.state.analytics;
    return (D && D.incap || []).filter((i) => this.logSel(i) && this.mSel(ymOf(i.ts)) && this.pSel(i.player));
  }

  baseC () {
    const D = this.state.analytics;
    return (D && D.crimestat || []).filter((c) => this.logSel(c) && this.mSel(ymOf(c.ts)) && this.pSel(c.player));
  }

  aggMonths (set) {
    const D = this.state.analytics;
    if (!isCumulativeAnalytics(D)) return { done: 0, deaths: 0, sessions: 0 };
    const ms = (D.missions || []).filter((m) => this.logSel(m) && this.pSel(m.player) && set.has(ymOf(m.ts)) && this.tSel(m.type) && this.fSel(facOf(m)));
    return {
      done: ms.filter((m) => m.outcome === 'Complete').length,
      deaths: (D.deaths || []).filter((d) => this.logSel(d) && this.pSel(d.player) && set.has(ymOf(d.ts))).length,
      sessions: (D.sessions || []).filter((s) => this.logSel(s) && this.pSel(s.player) && set.has(ymOf(s.ts))).length
    };
  }

  async loadAnalyzeExtras () {
    try {
      const [groupsRes, treeRes] = await Promise.all([
        fetch('/services/star-citizen/groups').then((r) => (r.ok ? r.json() : { data: [] })),
        fetch('/services/star-citizen/activity-tree').then((r) => (r.ok ? r.json() : null))
      ]);
      const groups = Array.isArray(groupsRes.data) ? groupsRes.data : (Array.isArray(groupsRes) ? groupsRes : []);
      const publishId = this.state.azPublishGroupId || (groups[0] && groups[0].id) || '';
      this.setState({
        azGroups: groups,
        azTree: treeRes,
        azPublishGroupId: publishId
      }, () => this.loadGroupTreeTip(publishId));
    } catch (_) { /* offline */ }
  }

  async loadGroupTreeTip (groupId) {
    if (!groupId) {
      this.setState({ azGroupTreeTip: null });
      return;
    }
    try {
      const res = await fetch(`/services/star-citizen/groups/${encodeURIComponent(groupId)}/statechain?limit=20`);
      if (!res.ok) {
        this.setState({ azGroupTreeTip: null });
        return;
      }
      const j = await res.json();
      const tip = (j.data && j.data.activityTree) || null;
      this.setState({
        azGroupTreeTip: tip
          ? Object.assign({ groupId, stateDigest: j.data.stateDigest, clock: j.data.clock }, tip)
          : { groupId, empty: true, stateDigest: j.data && j.data.stateDigest, clock: j.data && j.data.clock }
      });
    } catch (_) {
      this.setState({ azGroupTreeTip: null });
    }
  }

  async publishActivityTree () {
    const groupId = this.state.azPublishGroupId;
    if (!groupId || this.state.azPublishBusy) return;
    this.setState({ azPublishBusy: true, azPublishStatus: null });
    try {
      const res = await fetch('/services/star-citizen/activity-tree/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId, publish: true })
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || res.statusText);
      this.setState({
        azPublishBusy: false,
        azPublishStatus: `Published tree root ${String(j.tree && j.tree.root).slice(0, 16)}… (${(j.tree && j.tree.leafCount) || 0} leaves) to group`,
        azTree: j.tree || this.state.azTree
      });
      await this.loadGroupTreeTip(groupId);
    } catch (e) {
      this.setState({ azPublishBusy: false, azPublishStatus: e.message || String(e) });
    }
  }

  // ---- render helpers ----
  renderLine (ev, kws, idx, regexes) {
    const [cls, label] = badge(ev);
    const copyKey = 'copy_' + idx;
    const hit = regexes && regexes.length && regexes.some((re) => re.test(ev.raw));
    return React.createElement('div', { className: 'line' + (hit ? ' rulehit' : ''), key: idx },
      React.createElement('span', { className: 'time' }, shortTime(ev.timestamp)),
      React.createElement('span', { className: 'badge ' + cls }, label),
      React.createElement('span', { className: 'raw', dangerouslySetInnerHTML: { __html: highlight(ev.raw, kws) } }),
      React.createElement('button', {
        className: 'copy',
        type: 'button',
        onClick: () => this.copyRaw(ev.raw, copyKey)
      }, this.state[copyKey] || 'copy')
    );
  }

  renderFeed (items, kws, empty) {
    if (!items.length) return React.createElement('div', { className: 'empty' }, empty || 'nothing yet');
    const regexes = this.activeRegexes();
    return items.map((ev, i) => this.renderLine(ev, kws, i, regexes));
  }

  renderKills () {
    const kills = this.state.kills;
    if (!kills.length) {
      return React.createElement('div', { className: 'empty' }, 'no kills yet — appear the moment a member gets or takes a kill');
    }
    const who = (n, npc) => React.createElement(React.Fragment, null,
      n || '?',
      npc ? React.createElement('span', { className: 'mid' }, ' (NPC)') : null
    );
    return kills.map((k, i) => {
      const cls = k.involves === 'kill' ? 'b-good' : k.involves === 'death' ? 'b-kill' : 'b-warn';
      const label = k.involves === 'death' ? 'death' : 'kill';
      return React.createElement('div', { className: 'line', key: i },
        React.createElement('span', { className: 'time' }, shortTime(k.timestamp)),
        React.createElement('span', { className: 'badge ' + cls }, label),
        React.createElement('span', { className: 'raw' },
          who(k.killer, k.killerNpc), ' → ', who(k.victim, k.victimNpc), ' ',
          React.createElement('span', { className: 'mid' },
            (k.weapon || '') + (k.damageType ? ' · ' + k.damageType : '')
          )
        )
      );
    });
  }

  renderMissions () {
    const missions = this.state.missions;
    if (!missions.length) {
      return React.createElement('div', { className: 'empty' }, 'no missions yet — take a contract in-game');
    }
    return missions.slice().reverse().map((m, i) => {
      const objs = (m.objectives || []).map((o, j) =>
        React.createElement('div', { className: 'obj', key: j }, (o.combat ? '⚔️ ' : '• ') + (o.text || o.id))
      );
      const st = MISSION_STATUS[m.status];
      return React.createElement('div', { className: 'mission', key: i },
        React.createElement('div', { className: 'mhead' },
          React.createElement('span', { className: 'badge b-good' }, m.type || 'mission'),
          st ? React.createElement('span', { className: 'badge ' + st[0] }, st[1]) : null,
          React.createElement('span', { className: 'mtitle' }, m.title || '(mission)'),
          React.createElement('span', { className: 'time' }, shortTime(m.endedAt || m.lastSeen))
        ),
        React.createElement('div', { className: 'mid' }, m.id),
        objs.length ? objs : React.createElement('div', { className: 'obj muted' }, '(no objectives yet)')
      );
    });
  }

  // ---- analyze SVG (string HTML kept for chart density) ----
  rDonutHtml (ms) {
    return missionCharts.renderOutcomesDonut(ms, {
      selected: this.state.azOutcomes
    });
  }

  rBarsHtml (ms) {
    const types = [];
    ms.forEach((m) => { if (types.indexOf(m.type) < 0) types.push(m.type); });
    if (!types.length) return '<div class="empty">no missions in range yet</div>';
    const by = {};
    types.forEach((t) => { by[t] = { Complete: 0, Abandon: 0, Fail: 0, Deactivate: 0, tot: 0 }; });
    ms.forEach((m) => { if (m.outcome) by[m.type][m.outcome]++; by[m.type].tot++; });
    let mx = 1;
    types.forEach((t) => { if (by[t].tot > mx) mx = by[t].tot; });
    const bw = 150; const x0 = 104; const rh = 26;
    let s = '<svg width="100%" viewBox="0 0 280 ' + (types.length * rh + 6) + '" style="max-width:280px">';
    types.forEach((t, i) => {
      const y = i * rh + 6; const rop = this.tSel(t) ? 1 : 0.4;
      s += '<g opacity="' + rop + '" data-ty="' + t + '" style="cursor:pointer"><text x="0" y="' + (y + 13) + '" font-size="10.5" fill="var(--muted)">' + t + '</text>';
      let cxp = x0;
      OCK.forEach((o) => {
        const w = (by[t][o] || 0) / mx * bw;
        if (w > 0) {
          const op = this.oSel(o) ? 1 : 0.4;
          s += '<rect x="' + cxp.toFixed(1) + '" y="' + (y + 3) + '" width="' + w.toFixed(1) + '" height="13" fill="' + OC[o].c + '" fill-opacity="' + op + '"/>';
          cxp += w;
        }
      });
      s += '<text x="' + (x0 + bw + 6) + '" y="' + (y + 13) + '" font-size="11" font-weight="650" fill="var(--text)">' + by[t].tot + '</text></g>';
    });
    return s + '</svg>';
  }

  rFactionHtml (ms) {
    const facs = [];
    ms.forEach((m) => { const f = facOf(m); if (facs.indexOf(f) < 0) facs.push(f); });
    if (!facs.length) return '<div class="empty">no missions in range yet</div>';
    const by = {};
    facs.forEach((f) => { by[f] = { Complete: 0, Abandon: 0, Fail: 0, Deactivate: 0, tot: 0 }; });
    ms.forEach((m) => { const f = facOf(m); if (m.outcome) by[f][m.outcome]++; by[f].tot++; });
    const order = facs.slice().sort((a, b) => by[b].tot - by[a].tot);
    let mx = 1;
    order.forEach((f) => { if (by[f].tot > mx) mx = by[f].tot; });
    const bw = 96; const x0 = 150; const rh = 24;
    let s = '<svg width="100%" viewBox="0 0 300 ' + (order.length * rh + 6) + '" style="max-width:300px">';
    order.forEach((f, i) => {
      const y = i * rh + 6; const rop = this.fSel(f) ? 1 : 0.4;
      s += '<g opacity="' + rop + '" data-fac="' + f.replace(/"/g, '') + '" style="cursor:pointer"><text x="0" y="' + (y + 12) + '" font-size="10.5" fill="var(--muted)">' + f + '</text>';
      let cxp = x0;
      OCK.forEach((o) => {
        const w = (by[f][o] || 0) / mx * bw;
        if (w > 0) {
          const op = this.oSel(o) ? 1 : 0.4;
          s += '<rect x="' + cxp.toFixed(1) + '" y="' + (y + 2) + '" width="' + w.toFixed(1) + '" height="13" fill="' + OC[o].c + '" fill-opacity="' + op + '"/>';
          cxp += w;
        }
      });
      s += '<text x="' + (x0 + bw + 6) + '" y="' + (y + 12) + '" font-size="11" font-weight="650" fill="var(--text)">' + by[f].tot + '</text></g>';
    });
    return s + '</svg>';
  }

  renderChips (label, opts, key) {
    const sel = this.state[key];
    const all = !sel || !sel.size;
    const onAll = key === 'feedSources'
      ? () => this.setFeedSourcesAll()
      : () => this.setState({ [key]: null });
    return React.createElement('div', { className: 'slrow' },
      React.createElement('span', { className: 'flab' }, label),
      React.createElement('button', {
        type: 'button',
        className: 'chip ' + (all ? 'on' : ''),
        onClick: onAll
      }, 'All'),
      opts.map((o) => React.createElement('button', {
        type: 'button',
        key: o.v,
        className: 'chip ' + (!all && sel.has(o.v) ? 'on' : ''),
        onClick: () => this.tog(key, o.v)
      }, o.t))
    );
  }

  /** Shared cumulative-history view model for Home activity panels. */
  buildAnalyzeModel () {
    const D = this.state.analytics;
    if (!isCumulativeAnalytics(D)) return null;
    const key = [
      D.generatedAt || '',
      (D.missions || []).length,
      (D.deaths || []).length,
      this.state.azMonths ? [...this.state.azMonths].sort().join(',') : '',
      this.state.azLogScope === 'mine' ? 'mine' : 'all',
      this.state.azPlayers ? [...this.state.azPlayers].sort().join(',') : '',
      this.state.azTypes ? [...this.state.azTypes].sort().join(',') : '',
      this.state.azFactions ? [...this.state.azFactions].sort().join(',') : '',
      this.state.azOutcomes ? [...this.state.azOutcomes].sort().join(',') : ''
    ].join('|');
    if (this._analyzeModelKey === key && this._analyzeModel) return this._analyzeModel;

    const months = Array.isArray(D.availableMonths) ? D.availableMonths : [];
    const asc = months.slice().sort();
    const selArr = this.state.azMonths ? [...this.state.azMonths].sort() : [];
    const lo = selArr[0] || '';
    const hi = selArr[selArr.length - 1] || '';
    const ss = { background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--text)', borderRadius: 6, padding: '3px 6px', fontSize: 12 };

    const years = []; const byY = {};
    months.forEach((m) => {
      const y = m.slice(0, 4);
      if (years.indexOf(y) < 0) { years.push(y); byY[y] = []; }
      byY[y].push(m);
    });

    const msType = this.baseM().filter((m) => this.tSel(m.type) && this.fSel(facOf(m)));
    const ds = this.baseD();
    const done = msType.filter((m) => m.outcome === 'Complete').length;
    const rate = msType.length ? Math.round(100 * done / msType.length) : 0;
    const pil = new Set();
    msType.forEach((m) => pil.add(m.player));
    ds.forEach((x) => pil.add(x.player));
    const n = selArr.length;
    const curSessions = this.state.azMonths
      ? this.aggMonths(this.state.azMonths).sessions
      : (D.sessions || []).filter((s) => this.logSel(s) && this.pSel(s.player)).length;
    let prev = null;
    if (n) {
      const pset = new Set();
      for (let i = 1; i <= n; i++) pset.add(monthMinus(selArr[0], i));
      prev = this.aggMonths(pset);
    }
    const dl = (c, pv) => React.createElement('div', { className: 'd' },
      pv ? ((c - pv >= 0 ? '+' : '') + Math.round((c - pv) / pv * 100) + '% vs prior ' + n + 'mo') : (c ? 'new' : '—')
    );
    const qs = this.baseQ();
    const is = this.baseI();
    const cs = this.baseC();
    const src = D.sources || {};
    const scopedM = this.baseM();
    const scopedD = this.baseD();
    const scopedPilots = new Set();
    scopedM.forEach((row) => { if (row.player) scopedPilots.add(row.player); });
    scopedD.forEach((row) => { if (row.player) scopedPilots.add(row.player); });
    const counts = {
      missions: scopedM.length,
      deaths: scopedD.length,
      players: scopedPilots.size,
      sessions: curSessions,
      completed: scopedM.filter((row) => row.outcome === 'Complete').length,
      abandoned: scopedM.filter((row) => row.outcome === 'Abandon').length,
      failed: scopedM.filter((row) => row.outcome === 'Fail').length
    };
    const kpis = [
      ['Active pilots', pil.size, null],
      ['Sessions', curSessions, prev ? dl(curSessions, prev.sessions) : null],
      ['Missions done', done, prev ? dl(done, prev.done) : null],
      ['Completion', rate + '%', null],
      ['Deaths', ds.length, prev ? dl(ds.length, prev.deaths) : null],
      ['QT hops', qs.filter((q) => q.phase === 'select').length, React.createElement('div', { className: 'd' }, qs.filter((q) => q.phase === 'arrive').length + ' arrivals')],
      ['Incapacitated', is.length, null],
      ['CrimeStat', cs.length, null]
    ];

    const base = this.baseM();
    const msMain = base.filter((m) => this.tSel(m.type) && this.fSel(facOf(m)));
    const msBars = base.filter((m) => this.oSel(m.outcome) && this.fSel(facOf(m)));
    const msFac = base.filter((m) => this.oSel(m.outcome) && this.tSel(m.type));

    const by = {};
    msMain.forEach((m) => {
      const b = by[m.player] || (by[m.player] = { tot: 0, done: 0, deaths: 0 });
      b.tot++; if (m.outcome === 'Complete') b.done++;
    });
    ds.forEach((d) => {
      const b = by[d.player] || (by[d.player] = { tot: 0, done: 0, deaths: 0 });
      b.deaths++;
    });
    const rows = Object.keys(by).map((k) => Object.assign({ n: k }, by[k])).sort((a, b) => b.done - a.done);

    const cby = {};
    const get = (p) => cby[p] || (cby[p] = { done: 0, tot: 0, deaths: 0, sess: 0 });
    this.baseM().forEach((m) => {
      if (!this.tSel(m.type) || !this.fSel(facOf(m))) return;
      const b = get(m.player); b.tot++; if (m.outcome === 'Complete') b.done++;
    });
    this.baseD().forEach((d) => { get(d.player).deaths++; });
    (D.sessions || []).forEach((s) => {
      if (this.logSel(s) && this.mSel(ymOf(s.ts)) && this.pSel(s.player)) get(s.player).sess++;
    });
    const cmpRows = Object.keys(cby).map((k) => {
      const b = cby[k];
      return { n: k, rate: b.tot ? Math.round(100 * b.done / b.tot) : 0, tot: b.tot, deaths: b.deaths, sess: b.sess, dps: b.sess ? b.deaths / b.sess : 0 };
    }).filter((r) => r.tot || r.sess).sort((a, b) => b.rate - a.rate);

    const af = [];
    if (this.state.azLogScope === 'mine') af.push(['azLogScope', 'my logs']);
    if (this.state.azPlayers && this.state.azPlayers.size) af.push(['azPlayers', 'pilots: ' + [...this.state.azPlayers].join(', ')]);
    if (this.state.azTypes && this.state.azTypes.size) af.push(['azTypes', 'type: ' + [...this.state.azTypes].join(', ')]);
    if (this.state.azFactions && this.state.azFactions.size) af.push(['azFactions', 'faction: ' + [...this.state.azFactions].join(', ')]);
    if (this.state.azOutcomes && this.state.azOutcomes.size) af.push(['azOutcomes', 'outcome: ' + [...this.state.azOutcomes].map((o) => OC[o].t).join(', ')]);
    const monthsAll = this.state.azMonths && this.state.azMonths.size === months.length;
    if (this.state.azMonths && !monthsAll) af.push(['azMonths', this.state.azMonths.size + ' month' + (this.state.azMonths.size === 1 ? '' : 's') + ' selected']);

    const ts = [];
    (D.missions || []).forEach((m) => { if (ts.indexOf(m.type) < 0) ts.push(m.type); });
    const fs = [];
    (D.missions || []).forEach((m) => { const f = facOf(m); if (fs.indexOf(f) < 0) fs.push(f); });
    fs.sort();

    const destCounts = {};
    qs.filter((q) => q.phase === 'select' && q.destination).forEach((q) => {
      destCounts[q.destination] = (destCounts[q.destination] || 0) + 1;
    });
    const destRows = Object.keys(destCounts).map((k) => ({ n: k, c: destCounts[k] }))
      .sort((a, b) => b.c - a.c).slice(0, 12);

    const model = {
      D, months, asc, selArr, lo, hi, ss, years, byY, src, kpis, counts,
      msMain, msBars, msFac, rows, cmpRows, af, ts, fs, destRows
    };
    this._analyzeModelKey = key;
    this._analyzeModel = model;
    return model;
  }

  renderHomeFilters (m) {
    const { D, asc, lo, hi, ss, years, byY, src, af, ts, fs } = m;
    return React.createElement('div', { className: 'home-flyover' },
      React.createElement('div', { style: { padding: '10px 14px 4px', fontSize: 12, color: 'var(--muted)' } },
        'Filters cross-cut KPIs and the selected view · ' +
        `${src.fileCount || 0} log files` +
        (src.importedDirs || src.importedFiles
          ? ` · ${src.importedDirs || 0} folders · ${src.importedFiles || 0} files imported`
          : '') +
        (src.pendingFiles ? ` · ${src.pendingFiles} pending` : '') +
        ' · import via the logs cog'),
      React.createElement('div', { style: { padding: '8px 14px 14px' } },
        React.createElement('div', { className: 'slrow' },
          React.createElement('span', { className: 'flab' }, 'logs'),
          this.renderHomeLogScopeButtons('chip')
        ),
        React.createElement('div', { className: 'slrow' },
          React.createElement('span', { className: 'flab' }, 'period'),
          React.createElement('button', { type: 'button', className: 'chip', onClick: () => this.setState({ azMonths: new Set(D.availableMonths) }) }, 'All'),
          React.createElement('button', { type: 'button', className: 'chip', onClick: () => this.setState({ azMonths: new Set() }) }, 'None'),
          React.createElement('span', { className: 'flab', style: { marginLeft: 8 } }, 'range'),
          React.createElement('select', {
            style: ss,
            value: lo,
            onChange: (e) => {
              let f = e.target.value; let t = hi || f;
              if (f > t) { const x = f; f = t; t = x; }
              this.setState({ azMonths: new Set((D.availableMonths || []).filter((mo) => mo >= f && mo <= t)) });
            }
          }, asc.map((mo) => React.createElement('option', { key: mo, value: mo }, mo))),
          React.createElement('span', { className: 'flab', style: { minWidth: 0 } }, 'to'),
          React.createElement('select', {
            style: ss,
            value: hi,
            onChange: (e) => {
              let f = lo || e.target.value; let t = e.target.value;
              if (f > t) { const x = f; f = t; t = x; }
              this.setState({ azMonths: new Set((D.availableMonths || []).filter((mo) => mo >= f && mo <= t)) });
            }
          }, asc.map((mo) => React.createElement('option', { key: mo, value: mo }, mo))),
          React.createElement('span', { style: { flexBasis: '100%', height: 0 } }),
          years.map((y) => React.createElement(React.Fragment, { key: y },
            React.createElement('span', { className: 'flab', style: { minWidth: 0 } }, y),
            byY[y].map((mo) => React.createElement('button', {
              type: 'button',
              key: mo,
              className: 'chip ' + (this.mSel(mo) ? 'on' : ''),
              onClick: () => {
                const next = this.state.azMonths ? new Set(this.state.azMonths) : new Set(D.availableMonths);
                if (next.has(mo)) next.delete(mo); else next.add(mo);
                this.setState({ azMonths: next });
              }
            }, MON[+mo.split('-')[1] - 1]))
          ))
        ),
        this.renderChips('pilot', (D.players || []).map((n) => ({ t: n, v: n })), 'azPlayers'),
        this.renderChips('mission', ts.map((t) => ({ t, v: t })), 'azTypes'),
        this.renderChips('faction', fs.map((f) => ({ t: f, v: f })), 'azFactions'),
        this.renderChips('outcome', OCK.map((o) => ({ t: OC[o].t, v: o })), 'azOutcomes'),
        React.createElement('div', { className: 'slrow', style: { marginBottom: 0 } },
          af.length
            ? af.map((f) => React.createElement('button', {
              type: 'button',
              key: f[0],
              className: 'chip on',
              onClick: () => {
                if (f[0] === 'azMonths') this.setState({ azMonths: new Set(D.availableMonths) });
                else if (f[0] === 'azLogScope') this.setHomeLogScope('all');
                else this.setState({ [f[0]]: null });
              }
            }, f[1] + ' ✕')).concat([
              React.createElement('button', {
                type: 'button',
                key: 'reset',
                className: 'chip',
                onClick: () => {
                  writeHomeLogScope('all');
                  this.setState({
                    azLogScope: 'all',
                    azMonths: new Set(D.availableMonths),
                    azPlayers: null,
                    azTypes: null,
                    azOutcomes: null,
                    azFactions: null
                  });
                }
              }, '↺ reset')
            ])
            : null
        )
      )
    );
  }

  renderHomeTree (m) {
    const { ss } = m;
    const tree = this.state.azTree;
    const leaves = (tree && Array.isArray(tree.leaves)) ? tree.leaves : [];
    const digests = (tree && Array.isArray(tree.digests)) ? tree.digests : [];
    const tip = this.state.azGroupTreeTip;
    const shortHex = (h, n = 16) => {
      const s = String(h || '');
      return s.length > n ? s.slice(0, n) + '…' : (s || '—');
    };
    const shortTs = (iso) => {
      if (!iso) return '—';
      try {
        return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (_) {
        return String(iso).slice(0, 19);
      }
    };
    return React.createElement('section', { className: 'panel full' },
      React.createElement('h2', null, '🌳 Activity Tree ',
        React.createElement('span', { className: 'sub' },
          '— composed history Merkle root, leaf provenance, and sealed Group tip')
      ),
      React.createElement('div', { style: { padding: '12px 14px' } },
        React.createElement('div', { className: 'sub', style: { marginBottom: 10, lineHeight: 1.55 } },
          'Local tree is built from cumulative history leaves (content-addressed). ',
          'Publishing seals the tip into the group Statechain (GroupActivityTree) with ownerPubkey provenance.'),
        tree
          ? React.createElement('div', {
            className: 'sub',
            style: { marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 14 }
          },
          React.createElement('span', null, 'local leaves ', React.createElement('b', null, String(tree.leafCount || 0))),
          React.createElement('span', null, 'local root ',
            React.createElement('code', null, shortHex(tree.root, 24))),
          tip && tip.root
            ? React.createElement('span', null, 'sealed tip ',
              React.createElement('code', null, shortHex(tip.root, 24)))
            : React.createElement('span', null, 'sealed tip ', React.createElement('b', null, tip && tip.empty ? 'none yet' : '—')),
          tip && tip.ownerPubkey
            ? React.createElement('span', null, 'publisher ',
              React.createElement('code', null, shortHex(tip.ownerPubkey, 14)))
            : null,
          tip && tip.clock != null
            ? React.createElement('span', null, 'statechain clock ', React.createElement('b', null, String(tip.clock)))
            : null
          )
          : React.createElement('div', { className: 'sub', style: { marginBottom: 8 } }, 'Building tree preview…'),
        React.createElement('div', { className: 'slrow' },
          React.createElement('select', {
            style: ss,
            value: this.state.azPublishGroupId,
            onChange: (e) => {
              const id = e.target.value;
              this.setState({ azPublishGroupId: id }, () => this.loadGroupTreeTip(id));
            }
          },
          React.createElement('option', { value: '' }, 'Select a group…'),
          (this.state.azGroups || []).map((g) => React.createElement('option', {
            key: g.id,
            value: g.id
          }, g.name || g.slug || g.id))),
          React.createElement('button', {
            type: 'button', className: 'btn',
            disabled: this.state.azPublishBusy || !this.state.azPublishGroupId,
            onClick: () => this.publishActivityTree()
          }, this.state.azPublishBusy ? 'Publishing…' : 'Publish to Group'),
          React.createElement('button', {
            type: 'button', className: 'btn',
            onClick: () => this.loadAnalyzeExtras()
          }, 'Refresh tree'),
          React.createElement('button', {
            type: 'button', className: 'btn',
            onClick: () => this.setState({ azTreeShowLeaves: !this.state.azTreeShowLeaves })
          }, this.state.azTreeShowLeaves ? 'Hide leaves' : 'Inspect leaves')
        ),
        this.state.azPublishStatus
          ? React.createElement('div', { className: 'sub', style: { marginTop: 8 } }, this.state.azPublishStatus)
          : React.createElement('div', { className: 'sub', style: { marginTop: 8 } },
            'Leaves are content-addressed mission/death/QT/incap/CrimeStat/session records — not raw log lines.'),
        this.state.azTreeShowLeaves
          ? React.createElement('div', {
            style: {
              marginTop: 12, maxHeight: 320, overflow: 'auto',
              border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg)',
              fontFamily: "'Cascadia Code',Consolas,monospace", fontSize: 11.5
            }
          },
          React.createElement('div', {
            style: {
              display: 'grid', gridTemplateColumns: '72px 1fr 90px 1.2fr', gap: 8,
              padding: '6px 10px', color: 'var(--muted)', fontWeight: 600,
              position: 'sticky', top: 0, background: 'var(--bg)', borderBottom: '1px solid #20262f'
            }
          },
          React.createElement('span', null, 'kind'),
          React.createElement('span', null, 'id / player'),
          React.createElement('span', null, 'when'),
          React.createElement('span', null, 'digest · provenance')
          ),
          !leaves.length
            ? React.createElement('div', {
              style: { padding: 20, textAlign: 'center', color: 'var(--muted)' }
            }, 'No history leaves yet — play or import Game.logs.')
            : leaves.slice(0, 200).map((leaf, i) => React.createElement('div', {
              key: leaf.id || i,
              title: digests[i] || '',
              style: {
                display: 'grid', gridTemplateColumns: '72px 1fr 90px 1.2fr', gap: 8,
                padding: '6px 10px', borderBottom: '1px solid #20262f', alignItems: 'baseline'
              }
            },
            React.createElement('span', null, leaf.kind || '—'),
            React.createElement('span', null,
              shortHex(leaf.id, 18),
              leaf.player ? ` · ${leaf.player}` : ''),
            React.createElement('span', null, shortTs(leaf.ts)),
            React.createElement('span', { style: { color: 'var(--muted)' } },
              shortHex(digests[i], 12),
              ' · local cumulative history')
            ))
          )
          : null,
        tip && Array.isArray(tip.digests) && tip.digests.length
          ? React.createElement('div', { className: 'sub', style: { marginTop: 10 } },
            `Selected group sealed tip stores ${tip.digests.length} digests` +
            (tip.leafCount != null ? ` (leafCount ${tip.leafCount})` : '') +
            (tip.generatedAt ? ` · sealed ${shortTs(tip.generatedAt)}` : '') +
            '.')
          : null
      )
    );
  }

  renderHomePilots (m) {
    const { rows, cmpRows } = m;
    return React.createElement(React.Fragment, null,
      React.createElement('section', { className: 'panel full' },
        React.createElement('h2', null, '🏅 Pilots ',
          React.createElement('span', { className: 'sub' }, '— click a row to filter')
        ),
        React.createElement('div', { style: { padding: '6px 14px 12px' } },
          !rows.length
            ? React.createElement('div', { className: 'empty' }, 'no pilot activity in range yet')
            : [
              React.createElement('div', { className: 'lbr', key: 'h', style: { color: 'var(--muted)', fontSize: 11 } },
                React.createElement('span', null, 'pilot'),
                React.createElement('span', { style: { textAlign: 'right' } }, 'missions'),
                React.createElement('span', { style: { textAlign: 'right' } }, 'completion'),
                React.createElement('span', { style: { textAlign: 'right' } }, 'deaths')
              ),
              ...rows.map((r) => {
                const pc = r.tot ? Math.round(100 * r.done / r.tot) : 0;
                return React.createElement('div', {
                  className: 'lbr click',
                  key: r.n,
                  onClick: () => this.tog('azPlayers', r.n)
                },
                React.createElement('span', null, r.n),
                React.createElement('span', { style: { textAlign: 'right' } }, r.tot),
                React.createElement('span', { style: { textAlign: 'right' } }, pc + '%'),
                React.createElement('span', { style: { textAlign: 'right' } }, r.deaths)
                );
              })
            ]
        )
      ),
      React.createElement('section', { className: 'panel full' },
        React.createElement('h2', null, '⚖️ Pilot comparison ',
          React.createElement('span', { className: 'sub' }, '— side-by-side (ignores pilot filter)')
        ),
        React.createElement('div', { style: { padding: '12px 14px' } },
          cmpRows.length < 2
            ? React.createElement('div', { className: 'empty' }, 'needs ≥2 pilots with activity')
            : React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 } },
              cmpRows.map((r) => React.createElement('div', { className: 'mc', key: r.n },
                React.createElement('div', { className: 'l' }, r.n),
                React.createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6, margin: '2px 0 6px' } },
                  React.createElement('span', { className: 'v', style: { fontSize: 20 } }, r.rate + '%'),
                  React.createElement('span', { className: 'd' }, 'completion')
                ),
                React.createElement('div', { style: { height: 7, background: 'var(--panel)', borderRadius: 999, overflow: 'hidden', marginBottom: 8 } },
                  React.createElement('span', { style: { display: 'block', height: '100%', width: r.rate + '%', background: GOOD } })
                ),
                React.createElement('div', { className: 'd' }, r.tot + ' missions · ' + r.sess + ' sessions'),
                React.createElement('div', { className: 'd' }, r.deaths + ' deaths · ' + r.dps.toFixed(2) + '/session')
              ))
            )
        )
      )
    );
  }

  renderLogPanel () {
    const info = this.state.loginfo;
    const rp = this.state.reparse;
    const slice = this.state.logSlice;
    const regexes = this.activeRegexes();
    const fmt = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');

    const sliceLines = (slice && slice.text)
      ? slice.text.split('\n').slice(slice.start > 0 ? 1 : 0) // drop the partial first line mid-file
      : [];

    const logSub = !info
      ? 'locating…'
      : (info.exists
        ? `${info.channel || 'log'} · ${fmt(info.size)} · ${shortTime(info.mtime)}`
        : 'not found — set path in Settings');

    return React.createElement('section', { className: 'panel full' },
      React.createElement('h2', null, '🗂 Game.log ',
        React.createElement('span', {
          className: 'sub',
          title: (info && info.path) || undefined
        }, logSub),
        React.createElement('button', {
          className: 'btn', type: 'button',
          disabled: !(info && info.exists),
          onClick: () => (this.state.logBrowserOpen
            ? this.setState({ logBrowserOpen: false, logSlice: null })
            : this.fetchLogSlice())
        }, this.state.logBrowserOpen ? 'Close browser' : 'Browse raw log')
      ),
      info && info.path && !info.exists
        ? React.createElement('div', { className: 'logwarn' },
          '⚠ The configured Game.log is not visible — check the path in Settings ⚙, or that the game has started at least once.')
        : null,
      this.state.logBrowserOpen && slice
        ? React.createElement(React.Fragment, null,
          React.createElement('div', { className: 'lognav' },
            React.createElement('button', { className: 'btn', disabled: !slice.start, onClick: () => this.fetchLogSlice(0) }, '⇤ oldest'),
            React.createElement('button', { className: 'btn', disabled: !slice.start, onClick: () => this.fetchLogSlice(Math.max(0, slice.start - 65536)) }, '← older'),
            React.createElement('span', { className: 'sub' },
              slice.error ? slice.error : `bytes ${Number(slice.start).toLocaleString()}–${Number(slice.end).toLocaleString()} of ${Number(slice.size).toLocaleString()}`),
            React.createElement('button', { className: 'btn', disabled: slice.end >= slice.size, onClick: () => this.fetchLogSlice(slice.end) }, 'newer →'),
            React.createElement('button', { className: 'btn', onClick: () => this.fetchLogSlice() }, 'newest ⇥')
          ),
          React.createElement('div', { className: 'feed logbrowse' },
            sliceLines.map((line, i) => React.createElement('div', {
              className: 'logline' + (regexes.length && regexes.some((re) => re.test(line)) ? ' rulehit' : ''),
              key: i
            }, line || ' '))
          )
        )
        : null,
      React.createElement('div', { className: 'reparse' },
        React.createElement('button', {
          className: 'btn', type: 'button',
          disabled: !!(rp && rp.status === 'running'),
          onClick: () => this.startReparse()
        }, rp && rp.status === 'running' ? 'Re-parsing…' : '⟲ Re-parse history (oldest → newest)'),
        rp && rp.status !== 'idle'
          ? React.createElement('span', { className: 'sub' },
            rp.status === 'running'
              ? `file ${rp.fileIndex}/${rp.files} (${rp.currentFile || '…'}) · ${Number(rp.lines).toLocaleString()} lines · ${Number(rp.entries).toLocaleString()} entries`
              : rp.status === 'done'
                ? `done — ${rp.files} files · ${Number(rp.lines).toLocaleString()} lines · ${Number(rp.entries).toLocaleString()} entries · digest ${String(rp.digest).slice(0, 16)}…`
                : `error: ${rp.error}`)
          : React.createElement('span', { className: 'sub' },
            'counts every line across all logbackups; each entry gets a deterministic Fabric message id, chained into one reproducible digest'),
        rp && rp.status === 'done' && rp.byKind
          ? React.createElement('div', { className: 'rpkinds' },
            Object.entries(rp.byKind).sort((a, b) => b[1] - a[1]).map(([kind, n]) =>
              React.createElement('span', { className: 'chip on', key: kind }, `${kind} ${Number(n).toLocaleString()}`))
          )
          : null
      )
    );
  }

  renderRulesPanel () {
    if (!this.state.rules.length) return null;
    return React.createElement('section', { className: 'panel full' },
      React.createElement('h2', null, '🧩 Parser rules ',
        React.createElement('span', { className: 'sub' },
          '— the configured regular expressions, all highlighting by default. Toggle any off to declutter the live feeds and raw log browser.'),
        this.state.activeRules.size
          ? React.createElement('button', { className: 'btn', onClick: () => this.setState({ activeRules: new Set() }) }, 'Clear highlights')
          : React.createElement('button', { className: 'btn', onClick: () => this.setState({ activeRules: new Set(this.state.rules.map((r) => r.id)) }) }, 'Enable all')
      ),
      React.createElement('div', { className: 'rules' },
        React.createElement('div', { className: 'rule head' },
          React.createElement('span', null, ''),
          React.createElement('span', null, 'event'),
          React.createElement('span', null, 'pattern'),
          React.createElement('span', null, 'status')
        ),
        this.state.rules.map((r) => React.createElement('div', { className: 'rule' + (this.state.activeRules.has(r.id) ? ' on' : ''), key: r.id },
          React.createElement('button', {
            className: 'chip' + (this.state.activeRules.has(r.id) ? ' on' : ''),
            title: 'highlight lines matching this rule',
            onClick: () => this.toggleRule(r.id)
          }, this.state.activeRules.has(r.id) ? '● on' : '○ off'),
          React.createElement('span', { className: 'rkind' }, r.kind,
            r.tag ? React.createElement('span', { className: 'mid' }, ' <' + r.tag + '>') : null),
          React.createElement('code', { className: 'rpat', title: r.pattern }, r.pattern),
          React.createElement('span', { className: 'badge ' + (r.verified ? 'b-good' : 'b-warn') }, r.verified ? 'VERIFIED' : 'UNVERIFIED')
        ))
      )
    );
  }

  /** Live feed: what the game, your groups, and peers just did, newest first. */
  renderLiveFeed () {
    const offline = this.isOfflineMode();
    const ms = this.state.missionStats || {};
    const info = this.state.loginfo;
    const fmt = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
    const liveSub = !androidSurface('corpus')
      ? 'Fabric feed — chat, missions, and peer shares'
      : (!info
        ? 'locating Game.log…'
        : (info.exists
          ? `${info.channel || 'log'} · ${fmt(info.size)} · ${shortTime(info.mtime)}`
          : 'Game.log not found. Choose it under Settings → Game & overlay.'));
    const items = this.filteredFeedItems();
    const cats = this.state.feedCategories || FEED_CATEGORIES;
    const sources = this.state.feedSourcesMeta || FEED_SOURCES;
    const feedAll = (this.state.feed || []).filter((it) => !offline || it.source === 'local');
    const peerCount = feedAll.filter((it) => it.source === 'peer').length;
    const groupCount = feedAll.filter((it) => it.source === 'group').length;
    const sourcesSel = this.state.feedSources;
    const localOnly = offline || !!(sourcesSel && sourcesSel.size === 1 && sourcesSel.has('local'));
    const mstats = `missions ✅${ms.completed || 0} · ⤺${ms.abandoned || 0} · ✖${ms.failed || 0} · ●${ms.active || 0}` +
      (peerCount ? ` · ${peerCount} peer` : '') +
      (groupCount ? ` · ${groupCount} group` : '');
    const scopeHint = !androidSurface('corpus')
      ? 'Chat, missions, and peer shares — newest first.'
      : (offline ? 'Your local Game.log, newest first.' : localOnly
        ? 'Showing your local Game.log by default — enable Peers / Groups (or All) to widen context.'
        : 'Parsed Game.log, peer shares, group chat & broadcasts — newest first.');

    return (
      React.createElement('section', { className: 'panel full live-stream', 'aria-label': 'Live feed' },
        React.createElement('h2', null, '📡 Live feed ',
          React.createElement('span', {
            className: 'sub',
            title: [scopeHint, info && info.path].filter(Boolean).join('\n')
          }, '— ', liveSub, ' · ', mstats),
          androidSurface('corpus')
            ? React.createElement('button', {
              type: 'button', className: 'btn',
              onClick: () => this.openMyLogs()
            }, 'My logs…')
            : null,
          React.createElement('button', {
            className: 'btn',
            type: 'button',
            onClick: () => this.copyAll()
          }, this.state.copyAllLabel)
        ),
        React.createElement('div', { className: 'live-filters' },
          this.renderChips('type', cats.map(([v, t]) => ({ v, t })), 'feedCats'),
          offline ? null : this.renderChips('from', sources.map(([v, t]) => ({ v, t })), 'feedSources'),
          React.createElement('div', { className: 'slrow', style: { marginBottom: 0 } },
            React.createElement('input', {
              type: 'text',
              value: this.state.filter,
              placeholder: 'filter by keyword(s), comma-separated…',
              onChange: (e) => this.setState({ filter: e.target.value })
            }),
            React.createElement('span', { className: 'sub' },
              `${items.length} shown` +
              (feedAll.length !== items.length
                ? ` / ${feedAll.length}`
                : ''))
          )
        ),
        React.createElement('div', { className: 'live-msgs', ref: this._feedRef },
          items.length
            ? items.map((it, i) => {
              const [cls, label] = this.feedBadge(it);
              const id = it.id || String(i);
              const rawOpen = !!(this.state.feedRawOpen && this.state.feedRawOpen.has(id));
              const showRaw = !!(it.hasRaw && it.raw);
              const kws = keywordsFrom(this.state.filter);
              const prov = it.provenance || {
                origin: it.source === 'peer' ? 'peer'
                  : (it.source === 'group' ? 'group' : 'local'),
                label: it.source === 'peer' ? 'peer'
                  : (it.source === 'group' ? 'group' : 'local'),
                peerId: it.sourceId || null
              };
              const fieldBadges = Array.isArray(it.badges) ? it.badges : [];
              const showTags = fieldBadges.length > 0 ||
                !!(it.meta && !fieldBadges.some((b) => b.value === it.meta)) ||
                it.recognized === false ||
                it.verified === true;
              return React.createElement('div', {
                className: 'live-msg' +
                  (prov.origin === 'peer' ? ' peer' : '') +
                  (it.source === 'group' ? ' group' : ''),
                key: id
              },
              React.createElement('div', { className: 'm' },
                React.createElement('span', { className: 'badge ' + cls }, label),
                it.who
                  ? React.createElement('span', {
                    className: 'who' + (prov.origin === 'peer' ? ' peer' : ''),
                    title: it.sourceId || it.who
                  }, it.who)
                  : null,
                React.createElement('span', { className: 't' }, shortTime(it.ts)),
                showRaw
                  ? React.createElement('button', {
                    className: 'rawtog' + (rawOpen ? ' on' : ''),
                    type: 'button',
                    title: rawOpen ? 'Hide Game.log line' : 'Show Game.log line',
                    onClick: () => this.toggleFeedRaw(id)
                  }, rawOpen ? 'Hide raw' : 'Raw log')
                  : null,
                React.createElement('button', {
                  className: 'copy',
                  type: 'button',
                  onClick: () => this.copyRaw(it.raw || it.body, 'copy_' + id)
                }, this.state['copy_' + id] || 'copy')
              ),
              React.createElement('div', {
                className: 'b',
                dangerouslySetInnerHTML: {
                  __html: highlight(it.body || '', kws)
                }
              }),
              it.category === 'chat' && (
                it.delivery ||
                it.wireHash ||
                (it.chatMessageId && String(it.meta || '').indexOf('group:') === 0)
              )
                ? React.createElement(DeliverySync, {
                  compact: true,
                  delivery: it.delivery,
                  wireHash: it.wireHash || (it.delivery && it.delivery.wireHash) || null,
                  chatMessageId: it.chatMessageId || null,
                  contractId: it.contractId || (it.delivery && it.delivery.contractId) || null,
                  canReceipt: !!this.state.identityPubkey,
                  showAwaiting: !!(it.chatMessageId && !it.wireHash && String(it.meta || '').indexOf('group:') === 0),
                  onUpdated: (data) => this.onFeedDeliveryUpdated(id, data)
                })
                : null,
              showTags
                ? React.createElement('div', { className: 'tags' },
                  fieldBadges.map((b, bi) => React.createElement('span', {
                    key: (b.kind || 't') + ':' + b.value + ':' + bi,
                    className: 'fb fb-' + (b.kind || 'type'),
                    title: (b.label || b.kind || '') + ': ' + b.value
                  },
                  React.createElement('span', { className: 'fk' }, b.label || b.kind),
                  b.value
                  )),
                  it.meta && !fieldBadges.some((b) => b.value === it.meta)
                    ? React.createElement('span', { className: 'fb', title: String(it.meta) },
                      React.createElement('span', { className: 'fk' }, 'id'),
                      String(it.meta).length > 28 ? String(it.meta).slice(0, 12) + '…' : it.meta)
                    : null,
                  it.recognized === false
                    ? React.createElement('span', { className: 'fb fb-status', title: 'Not matched by a verified parser rule' },
                      React.createElement('span', { className: 'fk' }, 'parse'),
                      'unrecognized')
                    : null,
                  it.verified === true
                    ? React.createElement('span', { className: 'fb fb-status', title: 'Parser rule verified on real Game.log' },
                      React.createElement('span', { className: 'fk' }, 'rule'),
                      'verified')
                    : null
                )
                : null,
              React.createElement('div', { className: 'prov' },
                React.createElement('span', null, 'from'),
                React.createElement('span', {
                  className: 'plabel ' + (prov.origin || 'local'),
                  title: prov.peerId || prov.detail || undefined
                }, prov.label || prov.origin || 'local'),
                prov.origin === 'peer' && prov.peerId
                  ? React.createElement('code', { title: prov.peerId },
                    prov.peerAlias
                      ? String(prov.peerId).slice(0, 12) + '…'
                      : (String(prov.peerId).slice(0, 16) + (String(prov.peerId).length > 16 ? '…' : '')))
                  : null,
                prov.detail && (prov.origin === 'local' || prov.origin === 'group')
                  ? React.createElement('span', null, '· ' + prov.detail)
                  : null
              ),
              showRaw && rawOpen
                ? React.createElement('div', {
                  className: 'rawline',
                  dangerouslySetInnerHTML: { __html: highlight(it.raw, kws) }
                })
                : null
              );
            })
            : React.createElement('div', { className: 'empty' },
              feedAll.length
                ? (localOnly && !offline
                  ? 'only local events are shown — enable Peers, Groups, or All on from to expand'
                  : 'nothing matches these filters — click All on type/from, or clear keywords')
                : (offline
                ? 'nothing local yet — play to collect Game.log events'
                : 'nothing local yet — play to collect Game.log events, or expand from to Peers / Groups'))
        )
      )
    );
  }

  renderHomeView (m) {
    const view = this.state.homeView;
    if (!view) return null;
    if (view === 'features') return this.renderHomeFeatures();
    if (view === 'feed') return this.renderLiveFeed();
    if (view === 'overview' && m) {
      return React.createElement('section', { className: 'panel full' },
        React.createElement('h2', null, 'Overview ',
          React.createElement('span', { className: 'sub' }, '— cumulative history, in the current filters')),
        this.renderHomeKpis(m, false));
    }
    if (view === 'charts' && m) {
      return React.createElement(React.Fragment, null,
        React.createElement('section', { className: 'panel' },
          React.createElement('h2', null, '🎯 Mission outcomes ',
            React.createElement('span', { className: 'sub' }, '— click a slice to filter')),
          React.createElement('div', { style: { padding: '12px 14px' }, dangerouslySetInnerHTML: { __html: this.rDonutHtml(m.msMain) } })
        ),
        React.createElement('section', { className: 'panel' },
          React.createElement('h2', null, '📊 By mission type ',
            React.createElement('span', { className: 'sub' }, '— click a bar to focus')),
          React.createElement('div', { style: { padding: '12px 14px' }, dangerouslySetInnerHTML: { __html: this.rBarsHtml(m.msBars) } })
        ),
        React.createElement('section', { className: 'panel full' },
          React.createElement('h2', null, '🏷️ By faction ',
            React.createElement('span', { className: 'sub' }, '— click a row to filter')),
          React.createElement('div', { style: { padding: '12px 14px', overflow: 'auto' }, dangerouslySetInnerHTML: { __html: this.rFactionHtml(m.msFac) } })
        )
      );
    }
    if (view === 'quantum' && m) {
      return React.createElement('section', { className: 'panel full' },
        React.createElement('h2', null, '🚀 Quantum destinations ',
          React.createElement('span', { className: 'sub' },
            '— QT visit hotspots in the filtered period (wiki map + Game.log counts)')),
        React.createElement('div', { style: { padding: '12px 14px' } },
          React.createElement(StarMap, {
            system: 'STANTON',
            destinations: m.destRows,
            includeHotspots: true,
            showList: true,
            emptyList: 'no QT hops in the filtered period',
            height: 280,
            onSelect: (pt) => {
              const token = pt && (pt.slug || pt.token || pt.name);
              if (token && typeof window !== 'undefined') {
                window.location.href = '/locations/' + encodeURIComponent(token);
              }
            }
          })
        )
      );
    }
    if (view === 'pilots' && m) return this.renderHomePilots(m);
    if (view === 'tree' && m && this.state.advancedMode) return this.renderHomeTree(m);
    if (view === 'rules' && this.state.advancedMode) return this.renderRulesPanel();
    return React.createElement('div', { className: 'empty' }, view === 'rules' ? 'no parser rules loaded' : this.homeHistoryText());
  }

  /** Why there is no activity history to show yet. */
  homeHistoryText () {
    const sync = this.state.historySync;
    if (sync && sync.status === 'running') return `Indexing ${sync.fileIndex || 0}/${sync.files || 0} logs…`;
    return this.state.azLoading
      ? 'loading cumulative activity…'
      : 'no activity history yet — open the logs cog to import, or start the game';
  }

  /** KPI tiles: a one-row strip of buttons on Home, full tiles in the Overview. */
  renderHomeKpis (m, strip) {
    if (!strip) {
      return React.createElement('div', { className: 'kpis' },
        m.kpis.map((k) => React.createElement('div', { className: 'mc', key: k[0] },
          React.createElement('div', { className: 'l' }, k[0]),
          React.createElement('div', { className: 'v' }, k[1]),
          k[2]
        )));
    }
    return React.createElement('div', { className: 'kpis home-kpis' },
      m.kpis.map((k) => React.createElement('button', {
        type: 'button',
        className: 'mc',
        key: k[0],
        title: 'Open details',
        onClick: () => this.setState({ homeView: HOME_KPI_VIEW[k[0]] || 'overview', homeFiltersOpen: false })
      },
      React.createElement('span', { className: 'l' }, k[0]),
      ' ',
      React.createElement('span', { className: 'v' }, k[1]))));
  }

  /** Feature shortcuts with descriptions. */
  renderHomeFeatures () {
    const sess = (this.state.counts && this.state.counts.session) || {};
    const cards = [
      ['documents', '📁 Files', 'This node\'s file catalog — create, publish, and chat attachments. Not hub.fabric.pub.',
        'advanced mode · settings.documents.enable'],
      ['groups', '👥 Groups', 'Create a squad, Share a join invite, and accept requests from Notifications. Local tags stay on this node.',
        'pages at /groups/:id · ⚙️ → Import invite to join'],
      ['contacts', '👤 Contacts', 'Group members and peers in one list — set a standing from −10 to +10 and keep notes you can share.',
        'standings stay private · notes shared when you choose'],
      ['calendar', '📅 Calendar', 'Plan ops with your groups: roles with slots, standby, and answers. Reminds you 15 minutes before.',
        'personal events stay on this device · Discord events shown'],
      ['map', '🗺️ Map', 'Browse the wiki star map, see current threats, and keep bookmarks, contact reports, and notes on places.',
        'Stanton / Pyro / Nyx · intel stays private until you share it'],
      ['missions', '⭐ Missions', 'Post contracts with Bitcoin rewards — submit completion, authorities approve with Schnorr signatures, coins unlock.',
        'k-of-n approval · escrowed sats'],
      ['fleet', '🚀 Fleets', 'Import Starjump / FleetViewer JSON, browse your ships, share to peers, groups, or public.',
        'personal roster · Fabric FleetShare'],
      ['chat', '💬 Chat', isAndroidCompanion()
        ? 'Fabric and group channels on this device’s node.'
        : 'Flattened channels — Fabric, Discord, or both (the bot relays as itself). Attach files from this node\'s catalog.',
        'ChatMessage · signed · synced via your peers'],
      ['wallet', '₿ Wallet', 'Your personal balance, receive address, sending, and history. Also opens from your identity menu.',
        'group vaults: Groups → Treasuries · rewards: Missions → Escrows'],
      ['network', '🌐 Network', 'The peers this computer connects to, what each one may see, and how others reach you.',
        'Settings → Network'],
      ['library', '📸 Library', 'Periodic reduced-size snapshots of your play sessions — browsable history, ready for image analysis.',
        'opt-in · configurable interval · auto-purge']
    ].filter(([tab]) => !this.tabHiddenOffline(tab) && featureEnabled(tab) &&
      androidDashboardTabVisible(tab) &&
      (tab !== 'wallet' || this.walletVisible()) &&
      (tab !== 'documents' || this.documentsVisible()));

    return React.createElement('section', { className: 'panel full' },
      React.createElement('h2', null, 'Features ',
        React.createElement('span', { className: 'sub' }, this.state.offlineMode
          ? '— Map, Missions, Fleets'
          : (isAndroidCompanion()
            ? '— Map, Groups, Missions, Fleets, Chat, Network'
            : '— jump to Map, Documents, Groups, Missions, Fleets, Chat, Wallet, Network'))
      ),
      React.createElement('div', { className: 'home-grid' },
        cards.map(([tab, title, desc, stat]) => React.createElement('button', {
          key: tab,
          type: 'button',
          className: 'home-card',
          title: `${desc} ${stat}`,
          onClick: () => this.showTab(tab)
        },
        React.createElement('div', { className: 'hc-title' }, title),
        React.createElement('div', { className: 'hc-desc' }, desc),
        React.createElement('div', { className: 'hc-stat' }, stat)
        ))
      )
    );
  }

  /**
   * Home: the live cockpit fills the window. Activity views, filters, and the
   * feature list open over it from the toolbar, so the page never scrolls.
   */
  renderHome () {
    // Android has no Game.log or telemetry: Home is the feature list.
    if (!androidSurface('heatmap')) {
      return React.createElement('main', null,
        React.createElement('section', { className: 'panel full', style: { minHeight: 0 } },
          React.createElement('h2', null,
            React.createElement('span', { className: 'home-title' },
              '🛰️ GoonCitizen ',
              React.createElement('span', { className: 'sub' }, '— ' + (this.state.offlineMode
                ? 'cumulative history on this machine'
                : 'this device’s node (groups, chat, missions, peers)'))))),
        this.renderHomeFeatures(),
        this.renderLiveFeed());
    }

    const m = this.buildAnalyzeModel();
    const view = this.state.homeView;
    const filtersOpen = !!(this.state.homeFiltersOpen && m);
    const sync = this.state.historySync;

    const onAzClick = (e) => {
      const t = e.target.closest('[data-oc],[data-ty],[data-fac]');
      if (!t) return;
      if (t.dataset.oc) this.tog('azOutcomes', t.dataset.oc);
      else if (t.dataset.ty) this.tog('azTypes', t.dataset.ty);
      else if (t.dataset.fac) this.tog('azFactions', t.dataset.fac);
    };

    const activeFilters = m && m.af && m.af.length
      ? m.af.length + ' filter' + (m.af.length === 1 ? '' : 's') + ' active'
      : null;

    return React.createElement('main', {
      className: 'home-main',
      onClick: onAzClick,
      onKeyDown: (e) => {
        if (e.key === 'Escape' && (view || filtersOpen)) this.closeHomeOverlays();
      }
    },
    React.createElement('div', { className: 'home-bar' },
      React.createElement('div', {
        className: 'home-views',
        title: this.state.offlineMode
          ? 'cumulative history on this machine'
          : 'cumulative history on this node (your Game.log + shared peer intel)'
      },
      this.homeViewList().map(([key, label]) => React.createElement('button', {
        key,
        type: 'button',
        className: 'tab ' + (view === key ? 'on' : ''),
        'aria-expanded': view === key ? 'true' : 'false',
        onClick: () => this.setHomeView(key)
      }, label))),
      React.createElement('div', { className: 'home-tools' },
        this.renderHomeLogScopeButtons('btn'),
        React.createElement('button', {
          type: 'button',
          className: 'btn' + (filtersOpen ? ' on' : ''),
          'aria-expanded': filtersOpen ? 'true' : 'false',
          onClick: () => this.toggleHomeFilters()
        }, activeFilters || 'Filters'),
        this.renderHomeShareButton(),
        React.createElement('button', {
          type: 'button',
          className: 'gear home-logs-gear' + (this.state.showMyLogs ? ' on' : ''),
          title: 'Log files and import',
          'aria-label': 'Log files and import',
          onClick: () => this.openMyLogs()
        }, '⚙️')
      )
    ),
    m
      ? this.renderHomeKpis(m, true)
      : React.createElement('div', { className: 'home-history sub' }, this.homeHistoryText()),
    m && sync && sync.status === 'running'
      ? React.createElement('div', { className: 'home-history sub' },
        `Indexing ${sync.fileIndex || 0}/${sync.files || 0} logs…`)
      : null,
    React.createElement('div', { className: 'home-stage' },
      React.createElement(Cockpit, {
        onSetup: () => this.setState({ showSettings: true, settingsSection: 'game' })
      }, view === 'feed' ? null : this.renderLiveFeed()),
      view
        ? React.createElement('div', { className: 'home-sheet ' + view, role: 'region', 'aria-label': 'Home details' },
          React.createElement('button', {
            type: 'button',
            className: 'btn home-sheet-close',
            onClick: () => this.closeHomeOverlays()
          }, 'Close'),
          this.renderHomeView(m))
        : null,
      filtersOpen
        ? React.createElement('div', { className: 'home-popover', role: 'region', 'aria-label': 'Filters' },
          React.createElement('button', {
            type: 'button',
            className: 'btn home-sheet-close',
            onClick: () => this.toggleHomeFilters()
          }, 'Close'),
          this.renderHomeFilters(m))
        : null
    ));
  }

  renderTab () {
    if (this.tabHiddenOffline(this.state.tab)) return this.renderHome();
    if (this.isStaticClient() && this.state.tab !== 'map') {
      return this.renderSignInPrompt('This view needs a LiveRelay');
    }
    const visitor = this.isPublicVisitor();
    const sessionTabs = new Set([
      'home', 'missions', 'wallet', 'treasuries', 'documents', 'ships', 'components',
      'library', 'fleet', 'chat', 'groups', 'notifications', 'keys', 'signers', 'security', 'privacy'
    ]);
    if (visitor && sessionTabs.has(this.state.tab) && this.state.tab !== 'map') {
      return this.renderSignInPrompt();
    }
    switch (this.state.tab) {
      case 'missions': return React.createElement(Missions, {
        offlineMode: this.state.offlineMode === true,
        identityPubkey: this.state.identityPubkey,
        analytics: this.state.analytics
      });
      case 'wallet': return this.walletVisible()
        ? React.createElement(Wallet, {
          identityPubkey: this.state.identityPubkey,
          identityLocked: !!this.state.identityLocked,
          network: this.state.bitcoinNetwork,
          bitcoinEnable: this.state.bitcoinEnable !== false
        })
        : this.renderHome();
      case 'ships':
      case 'components': return React.createElement(Knowledge, { key: this.state.tab, collection: this.state.tab });
      case 'treasuries': return this.renderGroupViews(React.createElement(Treasuries, {
        bitcoinEnable: this.state.bitcoinEnable !== false
      }));
      case 'documents': return this.documentsVisible()
        ? React.createElement(DocumentExchange, {
          documentsEnable: this.state.documentsEnable === true
        })
        : this.renderHome();
      case 'library': return androidDashboardTabVisible('library') && featureEnabled('library')
        ? React.createElement(Library, null)
        : this.renderHome();
      case 'fleet': return this.renderGroupViews(React.createElement(Fleet, {
        offlineMode: this.state.offlineMode === true,
        identityPubkey: this.state.identityPubkey,
        onOpenIdentity: () => {
          if (this.preferAccountPages()) this.openAccount('keys');
          else this.setState({ showIdentity: true });
        }
      }));
      case 'chat': return React.createElement(Chat, {
        // Social "me" + profile links follow the mesh publisher (chat author),
        // not a separate unlocked wallet chip when FABRIC_XPRV is set.
        identityPubkey: this.state.meshPubkey || this.state.identityPubkey,
        nickname: this.state.nickname,
        documentsEnable: this.state.documentsEnable === true,
        documentsDefaultPriceSats: (this.state.documentsRuntime &&
          this.state.documentsRuntime.defaultPriceSats) || 716
      });
      case 'groups': return this.renderGroupViews(React.createElement(Groups, {
        identityPubkey: this.state.identityPubkey,
        nickname: this.state.nickname,
        advancedMode: this.state.advancedMode,
        bitcoinEnable: this.state.bitcoinEnable === true,
        onPrimaryGroupTheme: (hex) => this.applyPrimaryGroupTheme(hex),
        onRequestImport: () => this.setState({ showFabricImport: true })
      }));
      case 'map': return React.createElement(MapPage, {
        intel: !(this.isStaticClient() || this.isPublicVisitor())
      });
      case 'calendar': return React.createElement(Calendar, { key: 'calendar' });
      case 'contacts': return React.createElement(Contacts, { key: 'contacts', offlineMode: this.state.offlineMode === true });
      case 'notifications': return React.createElement(Notifications, {
        onPendingCount: (n) => {
          if (n !== this.state.notifyPending) this.setState({ notifyPending: n });
        }
      });
      case 'keys':
      case 'signers':
      case 'security':
      case 'privacy':
        return React.createElement(Account, {
          section: this.state.tab,
          invitation: this.state.delegationInvitation || null,
          analytics: this.state.analytics,
          onSection: (s) => this.openAccount(s),
          onClose: () => this.showTab('home'),
          onForget: () => this.setState({ identityPubkey: null, identityExists: false, identityLocked: false }),
          onNicknameChange: (n) => this.setState({ nickname: n || null }),
          onPresenceChange: (p) => this.applyPresenceChip(p),
          onOpenSettings: () => this.setState({ showSettings: true })
        });
      default:
        return this.renderHome();
    }
  }

  render () {
    const c = this.headerCounts();
    const sess = (this.state.counts && this.state.counts.session) || {};
    const inReference = KNOWLEDGE_TABS.has(this.state.tab);
    const inGroups = inReference || GROUP_VIEWS.some(([key]) => key === this.state.tab);
    const scopeMine = this.state.azLogScope === 'mine';

    return React.createElement(React.Fragment, null,
      React.createElement(Onboarding, {
        onReady: (pubkey, meta) => {
          const firstRun = !!(meta && meta.firstRun);
          this.setState({
            identityPubkey: pubkey || null,
            identityExists: pubkey ? true : this.state.identityExists,
            identityLocked: !pubkey
          });
          if (firstRun && pubkey && this.preferAccountPages()) this.openAccount('keys');
        },
        onLocked: () => this.setState({
          identityPubkey: null,
          identityLocked: true,
          showIdentity: false
        })
      }),
      // Node operator setup: once, after the identity exists, on a local node.
      React.createElement(NodeSetupGate, {
        ready: !!this.state.identityPubkey,
        onOpenChange: (open) => this.setState({ nodeSetupOpen: open }),
        onApplied: (r) => { if (r && r.answers && r.answers.offlineMode !== undefined) this.applyOfflineMode(r.answers.offlineMode === true); },
        onOpenTelemetry: () => this.setState({ showSettings: true, settingsSection: 'game' })
      }),
      this.state.showNodeSetup
        ? React.createElement(NodeSetup, {
          rerun: true,
          onApplied: (r) => { if (r && r.answers && r.answers.offlineMode !== undefined) this.applyOfflineMode(r.answers.offlineMode === true); },
          onOpenTelemetry: () => this.setState({ showNodeSetup: false, showSettings: true, settingsSection: 'game' }),
          onClose: () => this.setState({ showNodeSetup: false })
        })
        : null,
      this.state.showQrScan
        ? React.createElement(QrScanOverlay, {
          error: this.state.qrScanError,
          onScan: (text) => { void this.applyScannedLink(text); },
          onClose: () => this.setState({ showQrScan: false, qrScanError: null })
        })
        : null,
      React.createElement(GroupOfferModal, {
        pasteOpen: this.state.showFabricImport,
        onPasteClose: () => this.setState({ showFabricImport: false }),
        onImported: (data) => {
          this.setState({ showFabricImport: false, tab: 'groups' });
          const id = (data && data.group && data.group.id) ||
            (data && data.invite && data.invite.groupId) ||
            (data && data.groupId);
          if (id) {
            const { setAppHash } = require('../functions/appHash');
            setAppHash('groups', { id });
          }
        }
      }),
      this.renderMyLogsModal(),
      // Star Citizen 5.0 telemetry: one-time prompt that opens the walkthrough.
      // Hidden while node setup is open: setup asks about telemetry itself.
      this.state.nodeSetupOpen || this.state.showNodeSetup
        ? null
        : React.createElement(TelemetryPrompt, {
          onSetup: () => this.setState({ showSettings: true, settingsSection: 'game' })
        }),
      this.state.showSettings && !this.isStaticClient() && !this.isPublicVisitor()
        ? React.createElement(Settings, {
          // A link can point at another section while Settings is open.
          key: `${this.state.settingsSection}/${this.state.networkView}`,
          section: this.state.settingsSection || undefined,
          networkView: this.state.networkView,
          analytics: this.state.analytics,
          onOfflineModeChange: (on) => this.applyOfflineMode(on),
          onClose: () => this.setState({ showSettings: false, settingsSection: null, networkView: 'settings' }),
          onRunSetup: () => this.setState({ showSettings: false, settingsSection: null, showNodeSetup: true }),
          onOpenIdentity: (section) => {
            this.setState({ showSettings: false, settingsSection: null, networkView: 'settings' });
            if (this.preferAccountPages()) this.openAccount(section || 'keys');
            else this.setState({ showIdentity: true });
          },
          onPrimaryGroupTheme: (hex) => this.applyPrimaryGroupTheme(hex),
          advancedMode: this.state.advancedMode,
          onAdvancedModeChange: (on) => {
            writeAdvancedMode(on);
            this.setState((s) => {
              const next = { advancedMode: on };
              // Leaving advanced mode while on an advanced-only tab → go home.
              if (!on && ADVANCED_TABS.has(s.tab)) {
                next.tab = 'home';
                try { if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search); } catch (_) { /* ignore */ }
              }
              // Drop advanced-only Home views when leaving advanced mode.
              if (!on && (s.homeView === 'tree' || s.homeView === 'rules')) {
                next.homeView = null;
              }
              return next;
            });
          }
        })
        : null,
      this.state.showIdentity && !this.preferAccountPages()
        ? React.createElement(Identity, {
          offlineMode: this.state.offlineMode === true,
          invitation: this.state.delegationInvitation || null,
          onClose: () => {
            this.setState({ showIdentity: false });
            this.loadPresenceChip();
          },
          onForget: () => this.setState({ identityPubkey: null, identityExists: false, identityLocked: false }),
          onNicknameChange: (n) => this.setState({ nickname: n || null }),
          onPresenceChange: (p) => this.applyPresenceChip(p),
          onOpenDevices: () => {
            this.setState({ showIdentity: false });
            this.openAccount('signers');
          },
          analytics: this.state.analytics
        })
        : null,
      React.createElement('header', null,
        React.createElement('div', { className: 'row' },
          React.createElement('h1', null, '🛰️ GoonCitizen'),
          React.createElement('span', { className: 'pill ' + (this.state.online ? 'on' : 'off') }, this.state.status),
          this.state.offlineMode
            ? React.createElement('span', {
              className: 'pill off',
              title: 'Offline Mode — Fabric, Discord, voice, and sharing are off'
            }, 'Offline Mode')
            : null,
          // Compact stat strip — cumulative by default (Analyze has the full breakdown).
          React.createElement('div', { className: 'counts' },
            React.createElement('span', {
              title: (scopeMine ? 'this node’s logs' : 'all logs on this node') +
                ` · ${c.completed || 0} complete · ${c.abandoned || 0} abandoned · session now: ${sess.missions || 0}`
            }, 'missions ', React.createElement('b', null, c.missions)),
            React.createElement('span', {
              className: 'k',
              title: (scopeMine ? 'this node’s logs' : 'all logs on this node') +
                ` · deaths (corpse-recovery) · session now: ${sess.deaths || 0} · ${c.kills || 0} logged kills · ${c.incaps || 0} downs`
            }, 'deaths ', React.createElement('b', null, c.deaths)),
            React.createElement('span', {
              title: (scopeMine ? 'this node’s logs' : 'all logs on this node') +
                ` · pilots · ${c.sessions || 0} sessions · session logins: ${sess.logins || 0}`
            }, 'players ', React.createElement('b', null, c.players))
          ),
                    React.createElement('div', { className: 'ctrl' },
            !(this.isOfflineMode() || this.isStaticClient() || this.isPublicVisitor())
              ? React.createElement(DataSyncStatus, {
                variant: 'compact',
                onAddSigner: () => {
                  this.openAccount('signers');
                },
                onManageSigners: () => this.openAccount('signers')
              })
              : null,
            !(this.isOfflineMode() || this.isStaticClient() || this.isPublicVisitor())
              ? React.createElement('button', {
                type: 'button',
                className: 'bell' + (this.state.tab === 'notifications' ? ' on' : ''),
                title: this.state.notifyPending
                  ? `${this.state.notifyPending} pending notification${this.state.notifyPending === 1 ? '' : 's'} — open history`
                  : 'Notifications — inbound mission shares, join requests, and invites',
                onClick: () => this.showTab('notifications')
              },
              '🔔',
              this.state.notifyPending
                ? React.createElement('span', { className: 'dot' },
                  this.state.notifyPending > 99 ? '99+' : this.state.notifyPending)
                : null
              )
              : null,
            (window.electronAPI && window.electronAPI.identity)
              ? React.createElement('div', { className: 'idchip-wrap' },
                React.createElement('button', {
                  className: 'pill idchip ' +
                    (this.state.identityPubkey ? 'on' : 'off') +
                    (this.state.showIdFlyout || this.state.tab === 'wallet' ? ' open' : ''),
                  title: this.state.identityPubkey
                    ? ((this.state.nickname ? this.state.nickname + ' · ' : '') +
                      (this.state.presenceStatusText ? this.state.presenceStatusText + ' · ' : '') +
                      (this.state.presenceShip ? this.state.presenceShip + ' · ' : '') +
                      (this.state.presenceLocation ? this.state.presenceLocation + ' · ' : '') +
                      (this.state.presenceOnline ? 'online' : 'offline') +
                      ' — quick presence; Identity for profile & keys')
                    : (this.state.identityExists ? 'identity locked — click for flyout' : 'identity — click for flyout'),
                  onClick: (e) => {
                    e.stopPropagation();
                    if (!this.state.identityPubkey && this.state.identityExists) {
                      if (this.preferAccountPages()) this.openAccount('security');
                      else this.setState({ showIdFlyout: false, showIdentity: true });
                      return;
                    }
                    if (this.preferAccountPages() && !this.state.identityExists) {
                      this.openAccount('keys');
                      return;
                    }
                    if (!this.state.showIdFlyout) this.loadWalletBalance();
                    this.setState((s) => ({ showIdFlyout: !s.showIdFlyout }));
                  }
                },
                this.state.identityPubkey
                  ? React.createElement(React.Fragment, null,
                    React.createElement('span', {
                      className: 'id-dot' +
                        (this.state.presenceOnline ? ' on' : '') +
                        (this.state.presenceSharing ? ' share' : '')
                    }),
                    React.createElement('span', { className: 'id-label' },
                      '🔑 ' + (this.state.nickname
                        ? this.state.nickname
                        : (this.state.identityPubkey.slice(0, 8) + '…'))),
                    this.state.presenceStatusText
                      ? React.createElement('span', { className: 'id-ship', title: this.state.presenceStatusText },
                        '· ' + this.state.presenceStatusText)
                      : (this.state.presenceShip
                        ? React.createElement('span', { className: 'id-ship', title: this.state.presenceShip },
                          '· ' + this.state.presenceShip)
                        : (this.state.presenceLocation
                          ? React.createElement('span', { className: 'id-ship', title: this.state.presenceLocation },
                            '· ' + this.state.presenceLocation)
                          : null))
                  )
                  : (this.state.identityExists ? '🔒 locked' : '🔑 identity')
                ),
                this.renderIdentityFlyout()
              )
              : React.createElement(PassportSignIn, {
                session: this.state.siteSession,
                onSignedIn: (session) => this.onSiteSignedIn(session),
                onSignedOut: () => this.onSiteSignedOut()
              }),
            !(this.isStaticClient() || this.isPublicVisitor())
              ? this.renderAppMenu()
              : null
          )
        ),
        React.createElement('div', { className: 'header-nav' },
          React.createElement('div', { className: 'row tabs' },
            TABS.filter(([key]) => !this.tabHiddenOffline(key) &&
              (key !== 'fleet' || this.tabHiddenOffline('groups')) &&
              (this.state.advancedMode || !ADVANCED_TABS.has(key)) &&
              !OFF_MENU_TABS.has(key) &&
              (key !== 'documents' || this.documentsVisible()) &&
              androidDashboardTabVisible(key) &&
              (!(this.isStaticClient() || this.isPublicVisitor()) || key === 'map' || key === 'home')).map(([key, label]) => React.createElement('button', {
              key,
              type: 'button',
              className: 'tab ' + (this.state.tab === key || (key === 'groups' && inGroups) || (key === 'fleet' && inReference) ? 'on' : ''),
              onClick: () => (key === 'groups' && inGroups ? this.showGroupView(key) : this.showTab(key))
            },
            label,
            (key === 'chat' && this.state.chatUnread)
              ? React.createElement('span', { className: 'tab-badge' },
                this.state.chatUnread > 99 ? '99+' : this.state.chatUnread)
              : null
            ))
          ),
          !(this.isStaticClient() || this.isPublicVisitor())
            ? React.createElement(AppSearch, {
              onNavigate: (hit, dest) => this.openSearchHit(hit, dest)
            })
            : null
        ),
      ),
      this.renderTab(),
      this.isOfflineMode() ? null : React.createElement(ActiveVoicePanel, {
        identityPubkey: this.state.identityPubkey,
        onVoice: (voice) => {
          const joined = !!(voice && voice.joined);
          if (joined === this.state.voiceJoined) return;
          this.setState({ voiceJoined: joined });
          if (joined) this.ensureGroupOverlayOpen();
        }
      }),
      this.isOfflineMode() ? null : React.createElement(GlobalChatDock, {
        identityPubkey: this.state.meshPubkey || this.state.identityPubkey,
        nickname: this.state.nickname,
        hide: this.state.tab === 'chat' || this.isStaticClient() || this.isPublicVisitor(),
        documentsEnable: this.state.documentsEnable === true,
        documentsDefaultPriceSats: (this.state.documentsRuntime &&
          this.state.documentsRuntime.defaultPriceSats) || 716,
        onUnread: (n) => {
          if (n !== this.state.chatUnread) this.setState({ chatUnread: n });
        }
      }),
      this.isOfflineMode() ? null : React.createElement(MissionBroadcastBanner, {
        hide: this.state.tab === 'notifications' || this.isStaticClient() || this.isPublicVisitor(),
        raised: this.state.voiceJoined,
        onResolved: () => {
          if (this.state.tab === 'missions') this.showTab('missions');
        },
        onPendingCount: (n) => {
          if (n !== this.state.notifyPending) this.setState({ notifyPending: n });
        }
      })
    );
  }
}

/** Appended last in `scripts/build.js` so page `padding:` shorthand cannot eat it. */
const CHROME_CSS = `
  main,.page-shell,.mi-wrap,.wa-wrap,.pr-wrap,.lib-wrap,.fm-wrap,.nt-wrap,
  .gpage,.mpage,.ppage,.ac-wrap,.dx-wrap,.mmap,.lpage,.fpage,.wpage,.cpage{
    padding-bottom:var(--chrome-bottom);
  }
  body.chat-fill #root{padding-bottom:var(--chrome-bottom)}
  body.chat-fill #root > .chat-wrap,
  body.chat-fill #root > .fl-wrap{padding-bottom:12px}
`;

Dashboard.TITLE = TITLE;
Dashboard.CHROME_CSS = CHROME_CSS;
Dashboard.CSS = CSS + '\n' + (PassportSignIn.CSS || '') + '\n' + (LogBrowser.CSS || '') + '\n' +
  (AppSearch.CSS || '') + '\n' + (Account.CSS || '') + '\n' + (DataSyncStatus.CSS || '') + '\n' +
  (LinkedSigners.CSS || '') + '\n' + (Settings.CSS || '') + '\n' + (ActiveVoicePanel.CSS || '') + '\n' + (Cockpit.CSS || '') + '\n' + CHROME_CSS;
Dashboard.resolveHash = resolveHash;

module.exports = Dashboard;
