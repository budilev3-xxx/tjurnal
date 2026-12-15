// ==================== GLOBAL ERROR GUARD ====================
window.addEventListener('error', (ev) => {
  console.warn('Global error caught safely:', ev?.message || ev);
});
window.addEventListener('unhandledrejection', (ev) => {
  console.warn('Unhandled promise caught safely:', ev?.reason?.message || ev);
});

// ==================== KONFIGURASI & STATE GLOBAL ====================
const APP_VERSION = 'v2.5.1';
const SUPABASE_URL = 'https://tmttmwvhfzpmxcighjpj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_yscQ6sEimvAGJUPlNrqFcA_L9CFBaq1';

const KEYS = {
  TRADES: 'tradevault_pro_trades_v2',
  BALANCE: 'tradevault_pro_start_balance',
  MT5_BAL: 'tradevault_pro_mt5_balance',
  GUARDRAIL: 'tradevault_pro_guardrail_v1',
  THEME: 'tradevault_pro_visual_theme_v1',
  DAY_START: 'trade_jurnal_day_start_hour_v1',
  TRADE_DRAFT: 'trade_jurnal_edit_draft_v1',
  CHART_TZ: 'trade_jurnal_chart_tz_v1',
  CHART_SHIFT: 'trade_jurnal_chart_hour_shift_v1',
  IGNORED_SYNC: 'trade_jurnal_ignored_sync_trades_v1'
};

const TRADES_TABLE = 'trades';
const TRADE_ID_FIELD = 'id';
const OPEN_TIME_FIELD = 'opened_at';
const HISTORY_PAGE_SIZE = 50;

let allTrades = [];
let startingBalance = Number(localStorage.getItem(KEYS.BALANCE)) || 10000;
let mt5ActualBalance = Number(localStorage.getItem(KEYS.MT5_BAL)) || 0;
const rawDayStart = localStorage.getItem(KEYS.DAY_START);
let dayStartHour = (rawDayStart !== null && rawDayStart.trim() !== '') ? Number(rawDayStart) : 6;
if (!Number.isInteger(dayStartHour) || dayStartHour < 0 || dayStartHour > 23) dayStartHour = 6;

let visualTheme = localStorage.getItem(KEYS.THEME) || 'soft-dark';
let guardrailRules = { maxTradesPerDay: 15, maxDailyDdPct: 5, maxTotalDdPct: 10 };

let sbClient = null;
let currentUser = null;
let checklistByIdMap = new Map();

let chartInstances = {};
let calendarViewDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let showConfirmationColumn = true;
let historyVisibleLimit = HISTORY_PAGE_SIZE;
let lastEdgeLabTradesSnapshot = [];
let showAllMissedChecklistItems = false;

let formChartTf = 'H1';
let replayChartTf = 'H1';
let chartTimezoneMode = localStorage.getItem(KEYS.CHART_TZ) || 'LOCAL';
let chartHourShift = Number(localStorage.getItem(KEYS.CHART_SHIFT)) || 0;
let activeReplayTrade = null;
let showRsiIndicator = true;
let showStochIndicator = true;
let useTvEmbedForm = false;
let useTvEmbedReplay = false;
let formChartRefreshTimer = null;
let pendingDeleteMode = 'ALL';
let lastInteractedTradeId = null;

// Tampilan daftran trade yang terakhir dibuka
function setLastInteractedTrade(tradeId, shouldRender = false) {
  lastInteractedTradeId = tradeId ? String(tradeId) : null;
  if (shouldRender && !$('view-journal')?.classList.contains('hidden')) {
    renderHistoryTable();
  }
}

// Dirty flags agar tab tersembunyi tidak dirender sia-sia
const dirtyTabs = { journal: true, analytics: true };

const replayState = {
  isPlaying: false,
  timerId: null,
  speedMs: 420,
  fullCandles: [],
  entryTime: 0,
  exitTime: 0,
  currentIndex: 0,
  chart: null,
  candleSeries: null,
  rsiSeries: null,
  kSeries: null,
  dSeries: null,
  rsiData: [],
  kLine: [],
  dLine: [],
  applySliceFn: null
};

// ==================== UTILITAS UMUM & FORMATTER ====================
const $ = (id) => document.getElementById(id);

function setText(id, val) {
  const el = $(id);
  if (el) el.textContent = val;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(val) {
  const num = Number(val) || 0;
  const abs = Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${num < 0 ? '-' : ''}$${abs}`;
}

function formatLocalDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '-';
  const opts = {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  };
  if (chartTimezoneMode === 'UTC') opts.timeZone = 'UTC';
  const txt = d.toLocaleString('id-ID', opts);
  return chartTimezoneMode === 'UTC' ? `${txt} UTC` : txt;
}

function formatStackedDateTime(isoStr, sessionLabel = '') {
  if (!isoStr) return '<span class="text-slate-400">-</span>';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '<span class="text-slate-400">-</span>';
  const dOpts = { day: '2-digit', month: 'short', year: '2-digit' };
  const tOpts = { hour: '2-digit', minute: '2-digit' };
  if (chartTimezoneMode === 'UTC') {
    dOpts.timeZone = 'UTC';
    tOpts.timeZone = 'UTC';
  }
  const datePart = d.toLocaleDateString('id-ID', dOpts);
  const timePart = d.toLocaleTimeString('id-ID', tOpts) + (chartTimezoneMode === 'UTC' ? ' UTC' : '');
  const sessionHtml = sessionLabel
    ? `<div class="mt-0.5"><span class="inline-block px-1.5 py-0 rounded bg-cyan-500/10 text-cyan-300/95 border border-cyan-500/20 text-[13px] font-semibold tracking-tight">${escapeHtml(sessionLabel)}</span></div>`
    : '';
  return `
    <div class="leading-tight">
      <div class="text-slate-200 font-semibold num-mono">${escapeHtml(datePart)}</div>
      <div class="text-xs text-slate-400 num-mono mt-0.5">${escapeHtml(timePart)}</div>
      ${sessionHtml}
    </div>
  `;
}

function toLocalDatetimeInputValue(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDurationHuman(mins) {
  if (!mins || mins <= 0) return '-';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m > 0 ? `${h}j ${m}m` : `${h}j`;
  return `${Math.floor(h / 24)}h ${h % 24}j`;
}

function showToast(msg, isError = false) {
  const box = $('toast-box');
  if (!box) return;
  box.textContent = msg;
  box.className = isError
    ? 'fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl bg-rose-950 border border-rose-500/50 text-xs text-rose-100 shadow-2xl'
    : 'fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl bg-slate-900 border border-teal-500/40 text-xs text-white shadow-2xl';
  box.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => box.classList.add('hidden'), 3400);
}

const BASE_3CHAR_SYMBOLS_JOURNAL = new Set(['BTC', 'ETH', 'XAU', 'XAG', 'WTI', 'BCH', 'LTC', 'XRP', 'ADA', 'SOL', 'DOT', 'ZEC', 'EOS', 'XMR', 'TRX', 'BNB', 'TON', 'SUI', 'APT', 'UNI', 'ARB']);

function normalizeBrokerSymbol(sym) {
  let s = String(sym || '').toUpperCase().trim().replace(/[^A-Z0-9]/g, '');
  let prev;
  do {
    prev = s;
    s = s.replace(/(MICRO|PRO|ECN|RAW|STD|CENT|M|C|I)$/, (m, suffix, offset, full) => {
      const base = full.slice(0, full.length - suffix.length);
      if (base.length >= 4) return '';
      if (BASE_3CHAR_SYMBOLS_JOURNAL.has(base) && /^[MCI]$/.test(suffix)) return '';
      return m;
    });
  } while (s !== prev);
  return s;
}

function splitTagList(rawVal) {
  return String(rawVal || '').split(/[,|;]+/).map((s) => s.trim()).filter(Boolean);
}

function refreshIcons() {
  if (typeof lucide !== 'undefined' && lucide.createIcons) {
    try { lucide.createIcons(); return; } catch (e) {}
  }
  document.querySelectorAll('[data-lucide]').forEach((el) => {
    const paths = FALLBACK_SVG_PATHS[el.getAttribute('data-lucide')];
    if (!paths) return;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('class', el.getAttribute('class') || 'w-4 h-4');
    svg.innerHTML = paths;
    el.innerHTML = '';
    el.appendChild(svg);
    el.removeAttribute('data-lucide');
  });
}

// ==================== ZONA WAKTU & TEMA VISUAL ====================
function getLocalTimezoneInfo() {
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const hh = Math.floor(absMin / 60);
  const mm = absMin % 60;
  const utcLabel = mm > 0 ? `UTC${sign}${hh}:${String(mm).padStart(2, '0')}` : `UTC${sign}${hh}`;
  let iana = '';
  try { iana = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  const shortRegion = offsetMin === 480 ? 'WITA' : offsetMin === 420 ? 'WIB' : offsetMin === 540 ? 'WIT' : '';
  return {
    offsetSec: offsetMin * 60,
    iana,
    shortLabel: shortRegion ? `${shortRegion} (${utcLabel})` : utcLabel
  };
}

let cachedLocalTzInfo = getLocalTimezoneInfo();

function syncChartTimezoneDropdowns() {
  cachedLocalTzInfo = getLocalTimezoneInfo();
  const tzInfo = cachedLocalTzInfo;
  document.querySelectorAll('.chart-tz-select').forEach((sel) => {
    const localOpt = sel.querySelector('option[value="LOCAL"]');
    if (localOpt) localOpt.textContent = `Lokasi • ${tzInfo.shortLabel}`;
    const utcOpt = sel.querySelector('option[value="UTC"]');
    if (utcOpt) utcOpt.textContent = 'Standar (UTC+0)';
    sel.value = chartTimezoneMode === 'UTC' ? 'UTC' : 'LOCAL';
  });
  document.querySelectorAll('.chart-shift-select').forEach((sel) => {
    sel.value = String(chartHourShift);
  });
  const globalLbl = document.getElementById('global-tz-label');
  const globalBtn = document.getElementById('global-tz-toggle-btn');
  const globalIcon = document.getElementById('global-tz-icon');
  const isUtc = chartTimezoneMode === 'UTC';
  if (globalLbl) {
    globalLbl.textContent = isUtc ? 'UTC+0' : (tzInfo.shortLabel.split(' ')[0] || 'Lokasi');
  }
  if (globalBtn) {
    globalBtn.classList.toggle('text-amber-300', isUtc);
    globalBtn.classList.toggle('text-slate-100', !isUtc);
  }
  if (globalIcon) {
    globalIcon.classList.toggle('text-amber-300', isUtc);
    globalIcon.classList.toggle('text-cyan-300', !isUtc);
  }
}

function toggleGlobalTimezoneMode() {
  const next = chartTimezoneMode === 'UTC' ? 'LOCAL' : 'UTC';
  setChartTimezoneMode(next);
  const tzBtn = document.getElementById('global-tz-toggle-btn');
  if (tzBtn) {
    tzBtn.blur();
    setTimeout(() => tzBtn.blur(), 0);
  }
}

function setChartTimezoneMode(mode) {
  chartTimezoneMode = mode === 'UTC' ? 'UTC' : 'LOCAL';
  try { localStorage.setItem(KEYS.CHART_TZ, chartTimezoneMode); } catch (e) {}
  syncChartTimezoneDropdowns();
  rerenderOpenChartModals();
  if (typeof renderHistoryTable === 'function') renderHistoryTable();
}

function setChartHourShift(hoursVal) {
  const parsed = parseInt(hoursVal, 10);
  chartHourShift = !isNaN(parsed) && parsed >= -12 && parsed <= 12 ? parsed : 0;
  try { localStorage.setItem(KEYS.CHART_SHIFT, String(chartHourShift)); } catch (e) {}
  syncChartTimezoneDropdowns();
  rerenderOpenChartModals();
}

function rerenderOpenChartModals() {
  if (!$('trade-modal')?.classList.contains('hidden')) refreshFormChartNow();
  if (!$('replay-modal')?.classList.contains('hidden') && activeReplayTrade) {
    setText('replay-subtitle', `TF: ${replayChartTf} • Open: ${formatLocalDateTime(activeReplayTrade.opened_at)} • Close: ${formatLocalDateTime(activeReplayTrade.closed_at || activeReplayTrade.opened_at)}`);
    renderTradeChartIntoContainer('tv-replay-container', activeReplayTrade, replayChartTf);
  }
}

function formatChartUnixTimestamp(unixSec, withDate = true) {
  const tzOffsetSec = chartTimezoneMode === 'UTC' ? 0 : cachedLocalTzInfo.offsetSec;
  const d = new Date((unixSec + tzOffsetSec + chartHourShift * 3600) * 1000);
  if (isNaN(d.getTime())) return '-';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = months[d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return withDate ? `${day} ${mon} ${hh}:${mm}` : `${hh}:${mm}`;
}

function applyVisualTheme(theme) {
  visualTheme = theme === 'warm-light' ? 'warm-light' : 'soft-dark';
  const isLight = visualTheme === 'warm-light';
  document.body.classList.toggle('theme-warm-light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  try { localStorage.setItem(KEYS.THEME, visualTheme); } catch (e) {}

  const icon = $('theme-toggle-icon');
  if (icon) icon.setAttribute('data-lucide', isLight ? 'moon' : 'sun');
  setText('theme-toggle-label', isLight ? 'Mode Gelap' : 'Mode Terang');

  rerenderOpenChartModals();
  refreshIcons();
}

function toggleVisualTheme() {
  applyVisualTheme(visualTheme === 'warm-light' ? 'soft-dark' : 'warm-light');
  applyFilters(false);
}

function getChartPalette() {
  if (visualTheme === 'warm-light') {
    return {
      profitLine: '#1f7a5c',
      profitFill: 'rgba(31, 122, 92, 0.14)',
      profitBar: 'rgba(31, 122, 92, 0.85)',
      lossBar: 'rgba(184, 62, 82, 0.85)',
      infoBar: 'rgba(36, 95, 138, 0.85)',
      tick: '#525863',
      grid: 'rgba(87, 83, 78, 0.14)',
      chartBg: '#fbf9f4',
      chartText: '#252930',
      candleUp: '#1f7a5c',
      candleDown: '#b83e52',
      candleUpBorder: '#1f7a5c',
      candleDownBorder: '#b83e52',
      wickColor: '#525863',
      rsiColor: '#245f8a',
      stochKColor: '#b45309',
      stochDColor: '#7c3aed'
    };
  }
  return {
    profitLine: '#45a887',
    profitFill: 'rgba(69, 168, 135, 0.14)',
    profitBar: 'rgba(69, 168, 135, 0.82)',
    lossBar: 'rgba(207, 110, 124, 0.82)',
    infoBar: 'rgba(98, 158, 201, 0.82)',
    tick: '#939fb3',
    grid: 'rgba(148, 163, 184, 0.10)',
    chartBg: '#141923',
    chartText: '#cbd5e1',
    candleUp: '#34d399',
    candleDown: '#fb7185',
    candleUpBorder: '#34d399',
    candleDownBorder: '#fb7185',
    wickColor: '#94a3b8',
    rsiColor: '#38bdf8',
    stochKColor: '#f59e0b',
    stochDColor: '#c084fc'
  };
}

function getTradingDayKey(dateObj, startHour = 6) {
  const d = new Date(dateObj);
  if (isNaN(d.getTime())) return '';
  if (d.getHours() < startHour) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function updateDayStartHour(val) {
  const parsed = parseInt(val, 10);
  dayStartHour = !isNaN(parsed) && parsed >= 0 && parsed <= 23 ? parsed : 6;
  try { localStorage.setItem(KEYS.DAY_START, String(dayStartHour)); } catch (e) {}
  setText('calendar-rollover-note', `Siklus buka hari ${String(dayStartHour).padStart(2, '0')}:00`);
  applyFilters(false);
}

// ==================== KALKULASI META & METRIK (DENGAN MEMOIZATION) ====================
const DEFAULT_TRADE_META = Object.freeze({
  text: '',
  sl: 0,
  tp: 0,
  initialSl: 0,
  initialTp: 0,
  riskUsd: 0,
  plannedRR: 0,
  currentBalance: 0,
  discipline: 4,
  trendAlign: 'With Trend',
  refinement: '',
  hasConfirmation: true,
  confirmationType: 'CHoCH / MSS di Lower Timeframe (LTF)',
  ruleStatus: 'ON_PLAN',
  newsImpact: 'Normal',
  maeR: null,
  mfeR: null,
  candles: null,
  candlesByTf: null,
  candleTf: '',
  preferredTf: ''
});

function parseTradeMeta(trade) {
  if (!trade) return { ...DEFAULT_TRADE_META };
  if (trade.__overrideMeta) return trade.__overrideMeta;

  const notesKeyPart = (trade.notes && typeof trade.notes === 'object') ? JSON.stringify(trade.notes) : (trade.notes ?? '');
  const rawKey = `${notesKeyPart}|${trade.sl ?? ''}|${trade.tp ?? ''}|${trade.riskUsd ?? ''}|${trade.pnl ?? ''}`;
  if (trade.__cachedMeta && trade.__cachedMetaKey === rawKey) {
    return trade.__cachedMeta;
  }

  const directSl = Number(trade.sl ?? trade.stop_loss ?? trade.stopLoss ?? trade.SL ?? 0) || 0;
  const directTp = Number(trade.tp ?? trade.take_profit ?? trade.takeProfit ?? trade.TP ?? 0) || 0;
  const directRisk = Number(trade.riskUsd ?? trade.risk_usd ?? trade.risk ?? 0) || 0;

  let parsedObj = {};
  const raw = trade.notes;
  if (raw && typeof raw === 'object') {
    parsedObj = raw;
  } else if (typeof raw === 'string') {
    const str = raw.trim();
    if (str.startsWith('{') && str.endsWith('}')) {
      try { parsedObj = JSON.parse(str); } catch (e) { parsedObj = { text: str }; }
    } else {
      parsedObj = { text: str };
    }
  }

  const rawSl = Number(parsedObj.sl ?? parsedObj.stop_loss ?? parsedObj.stopLoss ?? parsedObj.SL ?? directSl) || 0;
  const rawTp = Number(parsedObj.tp ?? parsedObj.take_profit ?? parsedObj.takeProfit ?? parsedObj.TP ?? directTp) || 0;
  const isManuallyEdited = Number(parsedObj.manualEditCount) > 0 || Boolean(parsedObj.manualSlEdited);
  const slVal = isManuallyEdited ? rawSl : (rawSl > 0 ? rawSl : (Number(parsedObj.initialSl ?? parsedObj.initial_sl) || 0));
  const tpVal = isManuallyEdited ? rawTp : (rawTp > 0 ? rawTp : (Number(parsedObj.initialTp ?? parsedObj.initial_tp) || 0));
  const confType = parsedObj.confirmationType || parsedObj.confirmation || DEFAULT_TRADE_META.confirmationType;

  const result = {
    ...DEFAULT_TRADE_META,
    ...parsedObj,
    sl: slVal,
    tp: tpVal,
    initialSl: slVal,
    initialTp: tpVal,
    riskUsd: Number(parsedObj.riskUsd ?? parsedObj.risk_usd ?? parsedObj.risk ?? parsedObj.initialRisk ?? directRisk) || 0,
    refinement: parsedObj.refinement || parsedObj.refinementType || '',
    confirmationType: confType,
    hasConfirmation: parsedObj.hasConfirmation !== undefined
      ? Boolean(parsedObj.hasConfirmation)
      : !['tanpa konfirmasi', 'no confirmation'].includes(String(confType).trim().toLowerCase())
  };

  Object.defineProperty(trade, '__cachedMeta', { value: result, writable: true, configurable: true });
  Object.defineProperty(trade, '__cachedMetaKey', { value: rawKey, writable: true, configurable: true });
  return result;
}

function computeTradeRMultiple(trade) {
  const pnl = Number(trade.pnl) || 0;
  const entry = Number(trade.entry_price) || 0;
  const exit = Number(trade.exit_price) || 0;
  const meta = parseTradeMeta(trade);
  const sl = Number(meta.sl) || 0;

  if (meta.riskUsd > 0) return pnl / meta.riskUsd;
  if (entry > 0 && sl > 0 && exit > 0 && Math.abs(entry - sl) > 0) {
    const riskDist = Math.abs(entry - sl);
    const moveDist = String(trade.side || '').toUpperCase() === 'BUY' ? (exit - entry) : (entry - exit);
    return moveDist / riskDist;
  }
  return pnl / Math.max(10, startingBalance * 0.01);
}

function getPipSizeForSymbol(symbol) {
  const sym = normalizeBrokerSymbol(symbol);
  if (sym.includes('XAU') || sym.includes('GOLD')) return 0.1;
  if (sym.includes('XAG') || sym.includes('JPY') || sym.includes('OIL') || sym.includes('WTI') || sym.includes('BRENT')) return 0.01;
  if (sym.includes('BTC') || sym.includes('ETH') || sym.includes('SOL') || sym.includes('BNB') || sym.includes('US30') || sym.includes('DJ30') || sym.includes('NAS') || sym.includes('USTEC') || sym.includes('US100') || sym.includes('US500') || sym.includes('SPX') || sym.includes('GER40') || sym.includes('DAX') || sym.includes('UK100') || sym.includes('JP225')) return 1.0;
  return 0.0001;
}

function computeTradePips(trade) {
  if (!trade) return null;
  const lot = Number(trade.lot_size ?? trade.lot ?? trade.volume);
  const pnl = Number(trade.pnl);
  // Standar universal setara Gold: 0.01 lot dengan PnL $10 = 100 pip -> PnL / (Lot * 10)
  if (Number.isFinite(lot) && lot > 0 && Number.isFinite(pnl)) {
    return pnl / (lot * 10);
  }
  const entry = Number(trade.entry_price) || 0;
  const exit = Number(trade.exit_price) || 0;
  if (entry <= 0 || exit <= 0) return null;
  const diff = String(trade.side || '').toUpperCase() === 'BUY' ? (exit - entry) : (entry - exit);
  return diff / getPipSizeForSymbol(trade.symbol);
}

function computeTradePlannedRR(trade) {
  const meta = parseTradeMeta(trade);
  if (meta.plannedRR > 0) return Number(meta.plannedRR);
  const entry = Number(trade.entry_price) || 0;
  const sl = Number(meta.sl) || 0;
  const tp = Number(meta.tp) || 0;
  return (entry > 0 && sl > 0 && tp > 0 && Math.abs(entry - sl) > 0)
    ? Math.abs(tp - entry) / Math.abs(entry - sl)
    : 0;
}

function getTradeOneRDollars(trade) {
  const meta = parseTradeMeta(trade);
  if (Number(meta.riskUsd) > 0) return Number(meta.riskUsd);

  const pnl = Number(trade.pnl) || 0;
  const rVal = computeTradeRMultiple(trade);
  if (Number.isFinite(rVal) && Math.abs(rVal) >= 0.05 && Math.abs(pnl) > 0) {
    const est = Math.abs(pnl / rVal);
    if (est > 0) return est;
  }

  return Math.max(10, startingBalance * 0.01);
}

function classifyTradeOutcome(trade, bepRatio = 0.1) {
  const pnl = Number(trade.pnl) || 0;
  const oneR = getTradeOneRDollars(trade);
  const band = oneR * bepRatio;

  if (Math.abs(pnl) <= band) {
    return { outcome: 'BEP', pointDelta: 0, oneR, band };
  }
  if (pnl > band) {
    return { outcome: 'WIN', pointDelta: 1, oneR, band };
  }
  return { outcome: 'LOSS', pointDelta: -1, oneR, band };
}
function getTradeDurationMinutes(trade) {
  const openTs = new Date(trade[OPEN_TIME_FIELD] || trade.opened_at || 0).getTime();
  const closeTs = new Date(trade.closed_at || 0).getTime();
  return (!openTs || !closeTs || closeTs < openTs) ? 0 : Math.round((closeTs - openTs) / 60000);
}

function getDisciplineScore(trade) {
  const meta = parseTradeMeta(trade);
  const raw = meta.discipline;
  if (raw === '' || raw === null || raw === undefined) return 4;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 4;
}

function getTradeRuleCompliance(trade) {
  const meta = parseTradeMeta(trade);
  const emo = String(trade.emotion_tag || '').trim().toLowerCase();
  const isOffPlan = meta.ruleStatus === 'OFF_PLAN' || emo === 'fomo' || emo.includes('revenge') || getDisciplineScore(trade) <= 2;
  return { isOffPlan, label: isOffPlan ? 'Off-Plan' : 'On-Plan' };
}

function buildCompressedCoordinateString(trade) {
  const meta = parseTradeMeta(trade);
  const openTs = Math.floor(new Date(trade[OPEN_TIME_FIELD] || trade.closed_at || Date.now()).getTime() / 1000);
  const closeTs = Math.floor(new Date(trade.closed_at || Date.now()).getTime() / 1000);
  return `${(trade.symbol || 'UNKNOWN').toUpperCase()}|${(trade.side || 'BUY').toUpperCase()}|IN:${Number(trade.entry_price) || 0}@${openTs}|OUT:${Number(trade.exit_price) || 0}@${closeTs}|SL:${Number(meta.sl) || 0}|TP:${Number(meta.tp) || 0}`;
}

// ==================== TAG PICKER (METODE -> REFINEMENT -> KONFIRMASI) ====================
function getMatchedCatalogGroupsForSetups(selectedSetups) {
  const lowerSetups = (selectedSetups || []).map((s) => s.toLowerCase());
  return STRATEGY_FRAMEWORK_CATALOG.filter((item) =>
    lowerSetups.includes(item.method.toLowerCase())
  );
}

function onSetupTagChanged(syncDefaults = false) {
  const setupInput = $('f-setup');
  const refInput = $('f-refinement');
  const confInput = $('f-confirm-unified');

  if (syncDefaults && setupInput && refInput && confInput) {
    const selectedSetups = splitTagList(setupInput.value);
    const matchedGroups = getMatchedCatalogGroupsForSetups(selectedSetups);

    if (matchedGroups.length > 0) {
      const allowedRefs = [...new Set(matchedGroups.flatMap((g) => g.refinements))];
      const allowedConfs = [...new Set(matchedGroups.flatMap((g) => g.confirmations))];

      const validRefs = splitTagList(refInput.value).filter((r) =>
        allowedRefs.some((a) => a.toLowerCase() === r.toLowerCase())
      );
      refInput.value = validRefs.length > 0 ? validRefs.join(', ') : (allowedRefs[0] || '');

      const curConfs = splitTagList(confInput.value);
      if (!curConfs.some((c) => ['tanpa konfirmasi', 'no confirmation'].includes(c.toLowerCase()))) {
        const validConfs = curConfs.filter((c) =>
          allowedConfs.some((a) => a.toLowerCase() === c.toLowerCase())
        );
        confInput.value = validConfs.length > 0 ? validConfs.join(', ') : (allowedConfs[0] || '');
      }
    } else if (selectedSetups.length === 0) {
      refInput.value = '';
      confInput.value = '';
    }
  }

  renderSetupRefinementConfirmPickers();
  scheduleTradeDraftSave();
}

function toggleCommaTagInput(inputId, tagLabel, excludeValues = []) {
  const el = $(inputId);
  const cleanTag = String(tagLabel || '').trim();
  if (!el || !cleanTag) return;

  let list = splitTagList(el.value);
  if (excludeValues.length) {
    const lowerEx = excludeValues.map((x) => x.toLowerCase());
    list = list.filter((item) => !lowerEx.includes(item.toLowerCase()));
  }

  const idx = list.findIndex((item) => item.toLowerCase() === cleanTag.toLowerCase());
  if (idx >= 0) list.splice(idx, 1);
  else list.push(cleanTag);

  el.value = list.join(', ');
  if (inputId === 'f-setup') onSetupTagChanged(true);
  else {
    renderSetupRefinementConfirmPickers();
    scheduleTradeDraftSave();
  }
}

function setNoConfirmationMode() {
  const el = $('f-confirm-unified');
  if (!el) return;
  el.value = 'Tanpa Konfirmasi';
  renderSetupRefinementConfirmPickers();
  scheduleTradeDraftSave();
}

function renderSetupRefinementConfirmPickers() {
  const setupChipsEl = $('setup-preset-chips');
  const refChipsEl = $('refinement-preset-chips');
  const confChipsEl = $('confirm-preset-chips');
  if (!setupChipsEl || !refChipsEl || !confChipsEl) return;

  const selectedSetups = splitTagList($('f-setup')?.value);
  const selectedSetupsLower = selectedSetups.map((s) => s.toLowerCase());
  const selectedRefsLower = splitTagList($('f-refinement')?.value).map((s) => s.toLowerCase());
  const selectedConfsLower = splitTagList($('f-confirm-unified')?.value).map((s) => s.toLowerCase());

  setupChipsEl.innerHTML = STRATEGY_FRAMEWORK_CATALOG.map((item) => {
    const isActive = selectedSetupsLower.includes(item.method.toLowerCase());
    const cls = isActive
      ? 'px-2.5 py-1 rounded-lg text-[13px] font-bold bg-teal-500/25 text-emerald-300 border border-teal-400/60 shadow-sm transition'
      : 'px-2.5 py-1 rounded-lg text-[13px] font-medium bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/60 transition';
    return `<button type="button" data-tag-target="f-setup" data-tag-value="${escapeHtml(item.method)}" class="${cls}">${isActive ? '✓ ' : ''}${escapeHtml(item.method)}</button>`;
  }).join('');

  const matchedGroups = getMatchedCatalogGroupsForSetups(selectedSetups);
  if (!matchedGroups.length) {
    refChipsEl.innerHTML = '<span class="text-[13px] text-slate-400 italic">Pilih minimal satu Metode / Setup di atas untuk menampilkan pilihan Refinement.</span>';
    confChipsEl.innerHTML = '<span class="text-[13px] text-slate-400 italic">Pilih minimal satu Metode / Setup di atas untuk menampilkan pilihan Konfirmasi Entry.</span>';
  } else {
    const buildSubChips = (fieldKey, targetInputId, activeLowerList, activeColorCls, exclude = []) => {
      const seen = new Set();
      const html = [];
      matchedGroups.forEach((grp) => {
        grp[fieldKey].forEach((label) => {
          const key = label.toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          const isActive = activeLowerList.includes(key);
          const cls = isActive
            ? activeColorCls
            : 'px-2 py-1 rounded-lg text-[13px] font-medium bg-slate-800/75 hover:bg-slate-700 text-slate-300 border border-slate-700/60 transition';
          const prefix = matchedGroups.length > 1 ? `<span class="opacity-65 mr-1">[${escapeHtml(grp.method)}]</span>` : '';
          const exAttr = exclude.length ? ` data-tag-exclude="${escapeHtml(JSON.stringify(exclude))}"` : '';
          html.push(`<button type="button" data-tag-target="${targetInputId}" data-tag-value="${escapeHtml(label)}"${exAttr} class="${cls}">${isActive ? '✓ ' : ''}${prefix}${escapeHtml(label)}</button>`);
        });
      });
      return html.join('');
    };

    refChipsEl.innerHTML = buildSubChips(
      'refinements',
      'f-refinement',
      selectedRefsLower,
      'px-2 py-1 rounded-lg text-[13px] font-bold bg-cyan-500/25 text-cyan-200 border border-cyan-400/60 transition'
    );
    confChipsEl.innerHTML = buildSubChips(
      'confirmations',
      'f-confirm-unified',
      selectedConfsLower,
      'px-2 py-1 rounded-lg text-[13px] font-bold bg-teal-500/25 text-emerald-200 border border-teal-400/60 transition',
      ['Tanpa Konfirmasi', 'No Confirmation']
    );
  }

  [setupChipsEl, refChipsEl, confChipsEl].forEach((box) => {
    box.querySelectorAll('button[data-tag-value]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-tag-target');
        const tagVal = btn.getAttribute('data-tag-value');
        let excludeList = [];
        const rawEx = btn.getAttribute('data-tag-exclude');
        if (rawEx) {
          try { excludeList = JSON.parse(rawEx); } catch (e) {}
        }
        toggleCommaTagInput(targetId, tagVal, excludeList);
      });
    });
  });
}

// ==================== PARSING CANDLE ASLI MT5 & INDIKATOR ====================
const TF_STEP_SEC = { M5: 300, M15: 900, H1: 3600, H4: 14400 };
const TF_MAX_BARS = { M5: 420, M15: 220, H1: 140, H4: 90 };

function getTfStepSeconds(tf) {
  return TF_STEP_SEC[String(tf || '').toUpperCase()] || 3600;
}

function getMaxContextBarsForTf(tf) {
  return TF_MAX_BARS[String(tf || '').toUpperCase()] || 180;
}

function normalizeCandleArray(rawArr) {
  if (!Array.isArray(rawArr) || !rawArr.length) return [];
  const parsed = [];
  for (const item of rawArr) {
    let t, o, h, l, c;
    if (Array.isArray(item) && item.length >= 5) {
      [t, o, h, l, c] = item.map(Number);
    } else if (item && typeof item === 'object') {
      t = Number(item.time ?? item.t ?? 0);
      o = Number(item.open ?? item.o ?? 0);
      h = Number(item.high ?? item.h ?? 0);
      l = Number(item.low ?? item.l ?? 0);
      c = Number(item.close ?? item.c ?? 0);
    }
    if (t > 1e12) t = Math.floor(t / 1000);
    if (t > 0 && o > 0 && h > 0 && l > 0 && c > 0) {
      parsed.push({ time: Math.floor(t), open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c });
    }
  }
  parsed.sort((a, b) => a.time - b.time);
  const dedup = [];
  for (const bar of parsed) {
    if (!dedup.length || dedup[dedup.length - 1].time !== bar.time) dedup.push(bar);
    else dedup[dedup.length - 1] = bar;
  }
  return dedup;
}

function aggregateBarsToHigherTf(baseBars, targetStepSec) {
  if (!Array.isArray(baseBars) || !baseBars.length) return [];
  const grouped = [];
  let bucket = null;
  let bucketStart = 0;

  for (const b of baseBars) {
    const bStart = Math.floor(b.time / targetStepSec) * targetStepSec;
    if (!bucket || bStart !== bucketStart) {
      if (bucket) grouped.push(bucket);
      bucketStart = bStart;
      bucket = { time: bStart, open: b.open, high: b.high, low: b.low, close: b.close };
    } else {
      bucket.high = Math.max(bucket.high, b.high);
      bucket.low = Math.min(bucket.low, b.low);
      bucket.close = b.close;
    }
  }
  if (bucket) grouped.push(bucket);
  return grouped;
}

function buildHybridCandlesForTrade(trade, meta, requestedTf, openTs, closeTs, entry, exit) {
  const tf = String(requestedTf || 'H1').toUpperCase();
  const targetStep = getTfStepSeconds(tf);
  const maxBars = getMaxContextBarsForTf(tf);
  const byTf = meta.candlesByTf && typeof meta.candlesByTf === 'object' ? meta.candlesByTf : {};

  const directBars = Array.isArray(byTf[tf]) ? normalizeCandleArray(byTf[tf]) : [];
  const m5Bars = Array.isArray(byTf.M5) ? normalizeCandleArray(byTf.M5) : [];

  if (tf === 'M5') {
    const src = directBars.length ? directBars : normalizeCandleArray(meta.candles);
    return src.length ? { bars: src.slice(-maxBars), isReal: true, label: 'Data Candle Asli MT5 (M5)' } : { bars: [], isReal: false, label: '' };
  }

  if (m5Bars.length > 0 && ['M15', 'H1', 'H4'].includes(tf)) {
    const activeAgg = aggregateBarsToHigherTf(m5Bars, targetStep);
    const firstActiveTs = activeAgg[0]?.time ?? Infinity;
    const merged = [...directBars.filter((b) => b.time < firstActiveTs), ...activeAgg];

    if (merged.length > 0) {
      const clampPriceToBar = (ts, price) => {
        if (price <= 0) return;
        const bucket = Math.floor(ts / targetStep) * targetStep;
        const idx = merged.findIndex((b) => b.time >= bucket);
        if (idx >= 0) {
          merged[idx].high = Math.max(merged[idx].high, price);
          merged[idx].low = Math.min(merged[idx].low, price);
        }
      };
      clampPriceToBar(openTs, entry);
      clampPriceToBar(closeTs, exit);
      return { bars: merged.slice(-maxBars), isReal: true, label: `Data Candle MT5 (${tf} Hybrid)` };
    }
  }

  if (directBars.length > 0) {
    return { bars: directBars.slice(-maxBars), isReal: true, label: `Data Candle Asli MT5 (${tf})` };
  }

  const legacy = normalizeCandleArray(meta.candles);
  if (legacy.length > 0) {
    const legacyStep = legacy.length > 1 ? Math.max(60, legacy[1].time - legacy[0].time) : 300;
    const aggLegacy = targetStep > legacyStep ? aggregateBarsToHigherTf(legacy, targetStep) : legacy;
    return { bars: aggLegacy.slice(-maxBars), isReal: true, label: `Data Candle Asli MT5 (${tf})` };
  }

  return { bars: [], isReal: false, label: '' };
}

function computeRsiSeries(candles, period = 14) {
  const result = [];
  if (candles.length <= period) return result;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      const diff = candles[i].close - candles[i - 1].close;
      avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
      avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
    }
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    result.push({ time: candles[i].time, value: Number(rsi.toFixed(2)) });
  }
  return result;
}

function computeStochSeries(candles, kPeriod = 9, smoothK = 3, dPeriod = 3) {
  const rawK = [];
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let lowest = Infinity;
    let highest = -Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].low < lowest) lowest = candles[j].low;
      if (candles[j].high > highest) highest = candles[j].high;
    }
    const span = highest - lowest;
    rawK.push({ time: candles[i].time, value: span === 0 ? 50 : ((candles[i].close - lowest) / span) * 100 });
  }
  const sma = (arr, len) => {
    const out = [];
    for (let i = len - 1; i < arr.length; i++) {
      let sum = 0;
      for (let j = i - len + 1; j <= i; j++) sum += arr[j].value;
      out.push({ time: arr[i].time, value: Number((sum / len).toFixed(2)) });
    }
    return out;
  };
  const kLine = sma(rawK, smoothK);
  const dLine = sma(kLine, dPeriod);
  return { kLine, dLine };
}

function findNearestBarTime(candles, targetTs) {
  if (!candles.length) return targetTs;
  let best = candles[0].time;
  let minDiff = Math.abs(best - targetTs);
  for (const c of candles) {
    const diff = Math.abs(c.time - targetTs);
    if (diff < minDiff) { minDiff = diff; best = c.time; }
  }
  return best;
}

function buildSyntheticCandlesForTrade(trade, tf = 'H1') {
  const meta = parseTradeMeta(trade);
  const tfUpper = String(tf || 'H1').toUpperCase();
  const stepSec = getTfStepSeconds(tfUpper);
  const symClean = normalizeBrokerSymbol(trade.symbol || '');
  const defaultEntryPrice =
    (symClean.includes('XAU') || symClean.includes('GOLD')) ? 2000 :
    symClean.includes('BTC') ? 50000 :
    symClean.includes('ETH') ? 2500 :
    symClean.includes('JPY') ? 150 :
    /^(EUR|GBP|AUD|NZD|USD|CAD|CHF)/.test(symClean) ? 1.08 : 100;
  const entry = Number(trade.entry_price) || defaultEntryPrice;
  const exit = Number(trade.exit_price) || entry * (String(trade.side).toUpperCase() === 'BUY' ? 1.003 : 0.997);
  const rawOpen = Math.floor(new Date(trade[OPEN_TIME_FIELD] || Date.now() - 12 * stepSec * 1000).getTime() / 1000);

  const cfg = {
    M5: { totalBars: 96, entryIdx: 30, exitIdx: 72, volScale: 0.45 },
    M15: { totalBars: 76, entryIdx: 26, exitIdx: 56, volScale: 0.70 },
    H1: { totalBars: 60, entryIdx: 22, exitIdx: 44, volScale: 1.00 },
    H4: { totalBars: 44, entryIdx: 16, exitIdx: 30, volScale: 1.45 }
  }[tfUpper] || { totalBars: 60, entryIdx: 22, exitIdx: 44, volScale: 1.0 };

  const startTs = Math.floor(rawOpen / stepSec) * stepSec - cfg.entryIdx * stepSec;
  const spanSteps = Math.max(1, cfg.exitIdx - cfg.entryIdx);

  let seed = 0;
  const seedStr = `${trade.symbol || 'XAU'}_${tfUpper}_${entry}_${exit}_${rawOpen}`;
  for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) % 100000;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  const amp = Math.max(Math.abs(exit - entry) * 0.25, entry * 0.0012) * cfg.volScale;
  const candles = [];
  let prevClose = entry - (exit - entry) * (0.45 * cfg.volScale);

  for (let i = 0; i < cfg.totalBars; i++) {
    let close;
    if (i === cfg.entryIdx) close = entry;
    else if (i === cfg.exitIdx) close = exit;
    else if (i < cfg.entryIdx) {
      close = entry - (exit - entry) * (0.45 * cfg.volScale) * (1 - i / cfg.entryIdx) + (rand() - 0.5) * amp;
    } else if (i < cfg.exitIdx) {
      close = entry + (exit - entry) * ((i - cfg.entryIdx) / spanSteps) + (rand() - 0.5) * amp * 0.85;
    } else {
      close = prevClose + (rand() - 0.48) * amp * 0.9;
    }

    const open = prevClose;
    let high = Math.max(open, close) + rand() * amp * 0.65;
    let low = Math.min(open, close) - rand() * amp * 0.65;
    if (i === cfg.entryIdx) { high = Math.max(high, entry); low = Math.min(low, entry); }
    if (i === cfg.exitIdx) { high = Math.max(high, exit); low = Math.min(low, exit); }

    candles.push({ time: startTs + i * stepSec, open, high, low, close });
    prevClose = close;
  }

  return {
    candles,
    entryTime: candles[cfg.entryIdx].time,
    exitTime: candles[cfg.exitIdx].time,
    entry,
    exit,
    sl: Number(meta.sl) || 0,
    tp: Number(meta.tp) || 0,
    isRealMt5: false,
    realTfLabel: tfUpper
  };
}

function resolveChartDataForTrade(trade, requestedTf = 'H1') {
  const meta = parseTradeMeta(trade);
  const entry = Number(trade.entry_price) || 0;
  const exit = Number(trade.exit_price) || 0;
  const openTs = Math.floor(new Date(trade[OPEN_TIME_FIELD] || trade.closed_at || Date.now()).getTime() / 1000);
  const closeTs = Math.floor(new Date(trade.closed_at || trade[OPEN_TIME_FIELD] || Date.now()).getTime() / 1000);

  const hybrid = buildHybridCandlesForTrade(trade, meta, requestedTf, openTs, closeTs, entry, exit);
  if (hybrid.bars.length > 0) {
    return {
      candles: hybrid.bars,
      entryTime: findNearestBarTime(hybrid.bars, openTs),
      exitTime: findNearestBarTime(hybrid.bars, closeTs),
      entry,
      exit,
      sl: Number(meta.sl) || 0,
      tp: Number(meta.tp) || 0,
      isRealMt5: hybrid.isReal,
      realTfLabel: hybrid.label
    };
  }
  return buildSyntheticCandlesForTrade(trade, requestedTf);
}

// ==================== RENDER CHART KOORDINAT & BAR REPLAY ====================
function setFormChartTimeframe(tf) {
  formChartTf = String(tf || 'H1').toUpperCase();
  document.querySelectorAll('.form-tf-btn').forEach((btn) => {
    const active = btn.getAttribute('data-form-tf') === formChartTf;
    btn.className = active
      ? 'form-tf-btn px-2.5 py-1 rounded-lg bg-teal-500/20 text-emerald-300 border border-teal-500/40'
      : 'form-tf-btn px-2.5 py-1 rounded-lg text-slate-400 hover:text-white';
  });
  refreshFormChartNow();
}

function setReplayTimeframe(tf) {
  replayChartTf = String(tf || 'H1').toUpperCase();
  document.querySelectorAll('.replay-tf-btn').forEach((btn) => {
    const active = btn.getAttribute('data-replay-tf') === replayChartTf;
    btn.className = active
      ? 'replay-tf-btn px-2.5 py-1 rounded-lg bg-teal-500/20 text-emerald-300 border border-teal-500/40'
      : 'replay-tf-btn px-2.5 py-1 rounded-lg text-slate-400 hover:text-white';
  });
  if (activeReplayTrade) {
    setText('replay-subtitle', `TF: ${replayChartTf} • Open: ${formatLocalDateTime(activeReplayTrade.opened_at)} • Close: ${formatLocalDateTime(activeReplayTrade.closed_at)} • Sesi: ${activeReplayTrade.session_name || '-'}`);
    renderTradeChartIntoContainer('tv-replay-container', activeReplayTrade, replayChartTf);
  }
}

function toggleChartIndicator(which) {
  if (which === 'rsi') showRsiIndicator = !showRsiIndicator;
  else if (which === 'stoch') showStochIndicator = !showStochIndicator;
  rerenderOpenChartModals();
}

function stopReplayTimer() {
  replayState.isPlaying = false;
  if (replayState.timerId) {
    clearInterval(replayState.timerId);
    replayState.timerId = null;
  }
  setText('label-replay-play', 'Play');
  const ico = $('icon-replay-play');
  if (ico) ico.setAttribute('data-lucide', 'play');
  refreshIcons();
}

function updateReplayHud() {
  const total = replayState.fullCandles.length;
  const cur = replayState.currentIndex;
  const slider = $('replay-bar-slider');
  if (slider) {
    slider.disabled = total === 0;
    slider.min = total === 0 ? 0 : 1;
    slider.max = Math.max(1, total);
    slider.value = total === 0 ? 0 : cur;
  }
  setText('replay-bar-counter', `${cur} / ${total}`);
}

function replayJumpToEntry() {
  if (typeof replayState.applySliceFn !== 'function' || !replayState.fullCandles.length) return;
  stopReplayTimer();
  const idx = replayState.fullCandles.findIndex((c) => c.time >= replayState.entryTime);
  replayState.applySliceFn(idx <= 0 ? Math.min(5, replayState.fullCandles.length) : idx);
}

function replayShowAllBars() {
  if (typeof replayState.applySliceFn !== 'function' || !replayState.fullCandles.length) return;
  stopReplayTimer();
  replayState.applySliceFn(replayState.fullCandles.length);
}

function replayStepBar(delta) {
  if (typeof replayState.applySliceFn !== 'function' || !replayState.fullCandles.length) return;
  stopReplayTimer();
  replayState.applySliceFn(Math.max(1, Math.min(replayState.fullCandles.length, replayState.currentIndex + delta)));
}

function onReplaySliderChange(val) {
  if (typeof replayState.applySliceFn !== 'function' || !replayState.fullCandles.length) return;
  stopReplayTimer();
  replayState.applySliceFn(Math.max(1, Math.min(replayState.fullCandles.length, parseInt(val, 10) || 1)));
}

function updateReplaySpeed(msVal) {
  const parsed = parseInt(msVal, 10);
  replayState.speedMs = !isNaN(parsed) && parsed >= 40 ? parsed : 420;
  if (replayState.isPlaying) {
    stopReplayTimer();
    toggleReplayPlayback();
  }
}

function toggleReplayPlayback() {
  if (typeof replayState.applySliceFn !== 'function' || !replayState.fullCandles.length) return;
  if (replayState.isPlaying) { stopReplayTimer(); return; }

  if (replayState.currentIndex >= replayState.fullCandles.length) {
    const startIdx = replayState.fullCandles.findIndex((c) => c.time >= replayState.entryTime);
    replayState.applySliceFn(startIdx <= 0 ? 1 : startIdx);
  }

  replayState.isPlaying = true;
  setText('label-replay-play', 'Pause');
  const ico = $('icon-replay-play');
  if (ico) ico.setAttribute('data-lucide', 'pause');
  refreshIcons();

  replayState.timerId = setInterval(() => {
    if (replayState.currentIndex >= replayState.fullCandles.length) { stopReplayTimer(); return; }
    replayState.applySliceFn(replayState.currentIndex + 1);
  }, replayState.speedMs);
}

function cleanupChartContainer(container) {
  if (!container) return;
  if (typeof container.__pinCleanupListeners === 'function') {
    try { container.__pinCleanupListeners(); } catch (e) {}
    container.__pinCleanupListeners = null;
  }
  if (container.__pinResizeObserver) {
    try { container.__pinResizeObserver.disconnect(); } catch (e) {}
    container.__pinResizeObserver = null;
  }
  if (container.__lwChart) {
    try { container.__lwChart.remove(); } catch (e) {}
    container.__lwChart = null;
  }
}

function buildTradingViewSymbol(rawSym) {
  let clean = normalizeBrokerSymbol(rawSym || 'XAUUSD');
  if (!clean) return 'OANDA:XAUUSD';
  if (clean.includes('XAU') || clean.includes('GOLD')) return 'OANDA:XAUUSD';
  if (clean.includes('XAG')) return 'OANDA:XAGUSD';
  if (clean.includes('US30') || clean.includes('DJ30')) return 'CAPITALCOM:US30';
  if (clean.includes('NAS') || clean.includes('USTEC') || clean.includes('US100')) return 'CAPITALCOM:US100';
  if (clean.includes('US500') || clean.includes('SPX500') || clean.includes('SP500') || clean.includes('SPX')) return 'OANDA:SPX500USD';
  if (clean.startsWith('BTC')) return 'BITSTAMP:BTCUSD';
  if (clean.startsWith('ETH')) return 'BITSTAMP:ETHUSD';
  if (clean.endsWith('USDC') && clean.length >= 7) clean = clean.slice(0, -1);
  const cryptoBases = new Set(['SOL', 'XRP', 'ADA', 'BNB', 'LTC', 'BCH', 'DOT', 'ZEC', 'EOS', 'XMR', 'TRX', 'TON', 'SUI', 'APT', 'UNI', 'ARB', 'DOGE', 'AVAX', 'LINK', 'MATIC', 'POL', 'SHIB', 'PEPE', 'PEOPLE', 'WIF', 'BONK', 'FLOKI', 'NEAR', 'FET', 'INJ', 'OP', 'SEI', 'TIA', 'RUNE', 'AAVE', 'ATOM', 'FTM']);
  if (clean.length === 6 && clean.endsWith('USD') && cryptoBases.has(clean.slice(0, 3))) {
    return `BINANCE:${clean}T`;
  }
  if (clean.length > 6 && (clean.endsWith('USDT') || clean.endsWith('USD'))) {
    const base = clean.endsWith('USDT') ? clean.slice(0, -4) : clean.slice(0, -3);
    if (cryptoBases.has(base)) return `BINANCE:${base}USDT`;
  }
  return /^[A-Z]{6}$/.test(clean) ? `FX:${clean}` : clean;
}

function renderTradeChartIntoContainer(containerId, trade, tf = 'H1') {
  const container = $(containerId);
  if (!container) return;
  const isReplayMode = containerId === 'tv-replay-container';
  if (isReplayMode) {
    stopReplayTimer();
    syncReplayControlsVisibility();
  }

  cleanupChartContainer(container);
  container.innerHTML = '';

  const useTv = isReplayMode ? useTvEmbedReplay : useTvEmbedForm;
  const pal = getChartPalette();

  if (useTv) {
    if (isReplayMode) {
      replayState.applySliceFn = null;
      replayState.fullCandles = [];
      replayState.currentIndex = 0;
      updateReplayHud();
    }
    const tvSym = buildTradingViewSymbol(trade.symbol);
    const tvInterval = { M5: '5', M15: '15', H1: '60', H4: '240' }[tf] || '60';
    const tvTheme = visualTheme === 'warm-light' ? 'light' : 'dark';
    const tvTz = encodeURIComponent(chartTimezoneMode === 'UTC' ? 'Etc/UTC' : (getLocalTimezoneInfo().iana || 'Asia/Makassar'));
    const iframe = document.createElement('iframe');
    iframe.className = 'w-full h-full border-0';
    iframe.src = `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(tvSym)}&interval=${tvInterval}&theme=${tvTheme}&style=1&timezone=${tvTz}&withdateranges=1&hide_side_toolbar=0&allow_symbol_change=1`;
    container.appendChild(iframe);
    return;
  }

  if (typeof LightweightCharts === 'undefined') {
    container.innerHTML = '<div class="p-4 text-xs text-slate-400">Library grafik tidak tersedia.</div>';
    return;
  }

  const { candles, entryTime, exitTime, entry, exit, sl, tp, isRealMt5, realTfLabel } = resolveChartDataForTrade(trade, tf);

  if (!isReplayMode) {
    setText('form-chart-status', isRealMt5 ? realTfLabel : `Simulasi Struktur Harga (${tf})`);
    setText('legend-entry-val', entry > 0 ? String(entry) : '-');
    setText('legend-exit-val', exit > 0 ? String(exit) : '-');
    setText('legend-sl-val', sl > 0 ? String(sl) : '-');
    setText('legend-tp-val', tp > 0 ? String(tp) : '-');
  }

  const pipSize = getPipSizeForSymbol(trade.symbol);
  const precision = pipSize >= 0.1 ? 2 : (pipSize >= 0.01 ? 3 : 5);
  const minMove = Number((10 ** -precision).toFixed(precision));
  const initialBarSpacing = isReplayMode ? 8.5 : 7.5;

  const chart = LightweightCharts.createChart(container, {
    width: container.clientWidth || 520,
    height: container.clientHeight || 360,
    layout: {
      background: { type: 'solid', color: pal.chartBg },
      textColor: pal.chartText,
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: 11
    },
    grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
    localization: { timeFormatter: (t) => formatChartUnixTimestamp(Number(t), true) },
    timeScale: {
      borderColor: pal.grid,
      timeVisible: true,
      secondsVisible: false,
      barSpacing: initialBarSpacing,
      minBarSpacing: 1.5,
      rightOffset: 16,
      tickMarkFormatter: (t) => formatChartUnixTimestamp(Number(t), false)
    },
    rightPriceScale: {
      borderColor: pal.grid,
      scaleMargins: { top: 0.08, bottom: (showRsiIndicator || showStochIndicator) ? 0.30 : 0.08 }
    },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal }
  });
  container.__lwChart = chart;

  const candleSeries = chart.addCandlestickSeries({
    upColor: pal.candleUp,
    downColor: pal.candleDown,
    borderUpColor: pal.candleUpBorder,
    borderDownColor: pal.candleDownBorder,
    wickUpColor: pal.wickColor,
    wickDownColor: pal.wickColor,
    lastValueVisible: false,
    priceLineVisible: false,
    priceFormat: { type: 'price', precision, minMove }
  });
  candleSeries.setData(candles);

[
    { price: entry, color: '#38bdf8', style: LightweightCharts.LineStyle.Dashed, title: 'ENTRY' },
    { price: exit, color: '#fb7185', style: LightweightCharts.LineStyle.Dashed, title: 'EXIT' },
    { price: sl, color: '#f59e0b', style: LightweightCharts.LineStyle.Dashed, title: 'SL' },
    { price: tp, color: '#10b981', style: LightweightCharts.LineStyle.Dashed, title: 'TP' }
  ].forEach((lvl) => {
    if (lvl.price > 0) {
      candleSeries.createPriceLine({
        price: lvl.price,
        color: lvl.color,
        lineWidth: 1,
        lineStyle: lvl.style,
        axisLabelVisible: true,
        title: lvl.title
      });
    }
  });

  const rsiData = computeRsiSeries(candles, 14);
  const stochData = computeStochSeries(candles, 9, 3, 3);
  let rsiSeries = null;
  let kSeries = null;
  let dSeries = null;

  if (showRsiIndicator && rsiData.length > 0) {
    rsiSeries = chart.addLineSeries({ color: pal.rsiColor, lineWidth: 1.5, priceScaleId: 'oscillator', lastValueVisible: false, priceLineVisible: false });
    rsiSeries.setData(rsiData);
  }
  if (showStochIndicator && stochData.kLine.length > 0) {
    kSeries = chart.addLineSeries({ color: pal.stochKColor, lineWidth: 1.2, priceScaleId: 'oscillator', lastValueVisible: false, priceLineVisible: false });
    kSeries.setData(stochData.kLine);
    dSeries = chart.addLineSeries({ color: pal.stochDColor, lineWidth: 1.2, lineStyle: LightweightCharts.LineStyle.Dashed, priceScaleId: 'oscillator', lastValueVisible: false, priceLineVisible: false });
    dSeries.setData(stochData.dLine);
  }
  if (rsiSeries || kSeries) {
    chart.priceScale('oscillator').applyOptions({ scaleMargins: { top: 0.74, bottom: 0.03 }, borderVisible: false });
  }

  // Event-driven pin overlay (tanpa loop RAF 60fps)
  const overlayLayer = document.createElement('div');
  overlayLayer.className = 'pointer-events-none absolute inset-0 z-10 overflow-hidden';
  container.appendChild(overlayLayer);

if (overlayLayer) {
    overlayLayer.style.position = 'absolute';
    overlayLayer.style.inset = '0';
    overlayLayer.style.pointerEvents = 'none';
    overlayLayer.style.zIndex = '20';
    overlayLayer.style.overflow = 'hidden';
  }

  const createPinDot = (ringColor) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = `
      position: absolute;
      width: 11px;
      height: 11px;
      border-radius: 9999px;
      background: #ffffff;
      border: 3px solid ${ringColor};
      box-shadow: 0 0 0 1.5px #ffffff, 0 2px 5px rgba(0, 0, 0, 0.55);
      transform: translate(-50%, -50%);
      pointer-events: none;
      display: none;
      z-index: 21;
    `;
    overlayLayer.appendChild(wrap);
    return wrap;
  };

  const entryPin = createPinDot('#3b82f6');
  const exitPin = createPinDot('#ef4444');
  let visibleCutoffTime = Infinity;

const snapToNearestCandleTime = (targetTs) => {
    if (!targetTs || !candles.length) return 0;
    let lo = 0, hi = candles.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time < targetTs) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(candles[lo - 1].time - targetTs) < Math.abs(candles[lo].time - targetTs)) {
      return candles[lo - 1].time;
    }
    return candles[lo].time;
  };

  const snappedEntryTime = snapToNearestCandleTime(entryTime);
  const snappedExitTime = snapToNearestCandleTime(exitTime);

  const updateOnePin = (pinEl, price, timeVal) => {
    if (price > 0 && timeVal > 0 && timeVal <= visibleCutoffTime) {
      const x = chart.timeScale().timeToCoordinate(timeVal);
      const y = candleSeries.priceToCoordinate(price);
      if (x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)) {
        pinEl.style.display = 'block';
        pinEl.style.left = `${x}px`;
        pinEl.style.top = `${y}px`;
        return;
      }
    }
    pinEl.style.display = 'none';
  };

  const syncPinPositions = () => {
    updateOnePin(entryPin, entry, snappedEntryTime);
    updateOnePin(exitPin, exit, snappedExitTime);
  };

  chart.timeScale().subscribeVisibleLogicalRangeChange(syncPinPositions);

  let isDraggingChart = false;
  let pinSyncRafId = 0;
  const schedulePinSync = () => {
    if (pinSyncRafId) return;
    pinSyncRafId = requestAnimationFrame(() => {
      pinSyncRafId = 0;
      syncPinPositions();
    });
  };
  const onPointerDown = () => { isDraggingChart = true; schedulePinSync(); };
  const onPointerMove = () => { if (isDraggingChart) schedulePinSync(); };
  const onPointerUp = () => {
    if (isDraggingChart) {
      isDraggingChart = false;
      schedulePinSync();
    }
  };

  container.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  container.addEventListener('wheel', schedulePinSync, { passive: true });
  container.addEventListener('dblclick', schedulePinSync, { passive: true });

  const oscTooltip = document.createElement('div');
  oscTooltip.style.cssText = `
    position: absolute;
    display: none;
    pointer-events: none;
    z-index: 25;
    padding: 4px 7px;
    border-radius: 6px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 10px;
    line-height: 1.35;
    white-space: nowrap;
    background: ${visualTheme === 'warm-light' ? 'rgba(251, 249, 244, 0.94)' : 'rgba(15, 23, 42, 0.90)'};
    color: ${pal.chartText};
    border: 1px solid ${pal.grid};
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
  `;
  overlayLayer.appendChild(oscTooltip);

  const onCrosshairMoveOsc = (param) => {
    if (!param || !param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
      oscTooltip.style.display = 'none';
      return;
    }

    const rsiPoint = rsiSeries ? param.seriesData.get(rsiSeries) : null;
    const kPoint = kSeries ? param.seriesData.get(kSeries) : null;
    const dPoint = dSeries ? param.seriesData.get(dSeries) : null;

    const lines = [];
    if (rsiPoint && Number.isFinite(rsiPoint.value)) {
      lines.push(`<span style="color:${pal.rsiColor};font-weight:700">RSI: ${rsiPoint.value.toFixed(1)}</span>`);
    }
    if (kPoint && Number.isFinite(kPoint.value)) {
      const dTxt = (dPoint && Number.isFinite(dPoint.value))
        ? ` / <span style="color:${pal.stochDColor}">${dPoint.value.toFixed(1)}</span>`
        : '';
      lines.push(`<span style="color:${pal.stochKColor};font-weight:700">Stoch: ${kPoint.value.toFixed(1)}</span>${dTxt}`);
    }

    if (!lines.length) {
      oscTooltip.style.display = 'none';
      return;
    }

    oscTooltip.innerHTML = lines.join('<br>');
    oscTooltip.style.display = 'block';

    const cw = container.clientWidth || 520;
    const ch = container.clientHeight || 360;
    const tw = oscTooltip.offsetWidth || 96;
    const th = oscTooltip.offsetHeight || 30;

    const leftPos = (param.point.x + 12 + tw > cw - 55)
      ? Math.max(6, param.point.x - tw - 10)
      : (param.point.x + 10);

    const targetY = (rsiSeries && rsiPoint)
      ? rsiSeries.priceToCoordinate(rsiPoint.value)
      : (kSeries && kPoint ? kSeries.priceToCoordinate(kPoint.value) : null);

    const topPos = (targetY !== null && Number.isFinite(targetY))
      ? Math.max(Math.round(ch * 0.70), Math.min(ch - th - 6, Math.round(targetY - 14)))
      : Math.round(ch * 0.78);

    oscTooltip.style.left = `${leftPos}px`;
    oscTooltip.style.top = `${topPos}px`;
  };

  if (rsiSeries || kSeries) {
    chart.subscribeCrosshairMove(onCrosshairMoveOsc);
  }

  container.__pinCleanupListeners = () => {
    container.removeEventListener('pointerdown', onPointerDown);
    container.removeEventListener('wheel', schedulePinSync);
    container.removeEventListener('dblclick', schedulePinSync);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    try { chart.unsubscribeCrosshairMove(onCrosshairMoveOsc); } catch (e) {}
    try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncPinPositions); } catch (e) {}
  };

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
        syncPinPositions();
      }
    });
    ro.observe(container);
    container.__pinResizeObserver = ro;
  }

  if (isReplayMode) {
    Object.assign(replayState, {
      fullCandles: candles,
      entryTime,
      exitTime,
      currentIndex: candles.length,
      chart,
      candleSeries,
      rsiSeries,
      kSeries,
      dSeries,
      rsiData,
      kLine: stochData.kLine,
      dLine: stochData.dLine,
      applySliceFn: (count) => {
        const safeCount = Math.max(1, Math.min(candles.length, count));
        replayState.currentIndex = safeCount;
        const sliced = candles.slice(0, safeCount);
        visibleCutoffTime = sliced[sliced.length - 1]?.time ?? Infinity;

        candleSeries.setData(sliced);
        if (rsiSeries) rsiSeries.setData(rsiData.filter((d) => d.time <= visibleCutoffTime));
        if (kSeries) kSeries.setData(stochData.kLine.filter((d) => d.time <= visibleCutoffTime));
        if (dSeries) dSeries.setData(stochData.dLine.filter((d) => d.time <= visibleCutoffTime));

        updateReplayHud();
        syncPinPositions();
      }
    });
    updateReplayHud();
  }

  const focusTs = entryTime > 0 ? entryTime : (candles[Math.floor(candles.length * 0.65)]?.time || 0);
  const foundIdx = candles.findIndex((c) => c.time >= focusTs);
  const focusIdx = foundIdx >= 0 ? foundIdx : Math.floor(candles.length * 0.65);
  const visibleBarsEstimate = Math.max(16, Math.floor((container.clientWidth || 520) / initialBarSpacing));
  const maxToIdx = candles.length - 1 + 3;
  const toIdx = Math.min(maxToIdx, Math.max(10, focusIdx + Math.round(visibleBarsEstimate * 0.35)));
  const fromIdx = Math.max(0, toIdx - visibleBarsEstimate);

  chart.timeScale().applyOptions({ barSpacing: initialBarSpacing, rightOffset: 3 });
  if (candles.length <= visibleBarsEstimate) {
    chart.timeScale().fitContent();
  } else {
    chart.timeScale().setVisibleLogicalRange({ from: fromIdx, to: toIdx });
  }
  requestAnimationFrame(syncPinPositions);
}

function syncReplayControlsVisibility() {
  const slider = $('replay-bar-slider');
  const bar = slider?.closest('.flex.flex-wrap');
  if (bar && (! $('replay-speed-select') || bar.contains($('replay-speed-select')))) {
    bar.classList.toggle('hidden', useTvEmbedReplay);
  }
}

function toggleTradingViewEmbed(target) {
  if (target === 'form') {
    useTvEmbedForm = !useTvEmbedForm;
    refreshFormChartNow();
  } else {
    useTvEmbedReplay = !useTvEmbedReplay;
    syncReplayControlsVisibility();
    if (activeReplayTrade) renderTradeChartIntoContainer('tv-replay-container', activeReplayTrade, replayChartTf);
  }
}

function safeToIsoString(val, fallbackIso = '') {
  if (!val) return fallbackIso;
  const d = new Date(val);
  return !isNaN(d.getTime()) ? d.toISOString() : fallbackIso;
}

function buildDraftTradeFromForm() {
  const existingId = $('f-id')?.value || '';
  const existing = allTrades.find((t) => String(t[TRADE_ID_FIELD]) === String(existingId));
  const prevMeta = existing ? parseTradeMeta(existing) : {};

  return {
    ...existing,
    symbol: ($('f-symbol')?.value || 'XAUUSD').toUpperCase().trim(),
    side: $('f-side')?.value || 'BUY',
    entry_price: Number($('f-entry')?.value) || 0,
    exit_price: Number($('f-exit')?.value) || 0,
    opened_at: safeToIsoString($('f-opened')?.value, new Date().toISOString()),
    closed_at: safeToIsoString($('f-closed')?.value, new Date().toISOString()),
    __overrideMeta: {
      ...prevMeta,
      sl: Number($('f-sl')?.value) || 0,
      tp: Number($('f-tp')?.value) || 0
    }
  };
}

function refreshFormChartNow() {
  renderTradeChartIntoContainer('tv-form-container', buildDraftTradeFromForm(), formChartTf);
}

function scheduleFormChartRefresh() {
  clearTimeout(formChartRefreshTimer);
  formChartRefreshTimer = setTimeout(() => {
    refreshFormChartNow();
    scheduleTradeDraftSave();
  }, 220);
}

function updateFormLiveRRPreview() {
  const side = String($('f-side')?.value || 'BUY').toUpperCase();
  const entry = Number($('f-entry')?.value) || 0;
  const exit = Number($('f-exit')?.value) || 0;
  const sl = Number($('f-sl')?.value) || 0;
  const tp = Number($('f-tp')?.value) || 0;

  const planEl = $('f-live-plan-rr');
  const realEl = $('f-live-real-rr');
  if (!planEl || !realEl) return;

  const slDist = (entry > 0 && sl > 0) ? Math.abs(entry - sl) : 0;
  const tpDist = (entry > 0 && tp > 0) ? Math.abs(tp - entry) : 0;
  planEl.textContent = (slDist > 0 && tpDist > 0) ? `1 : ${(tpDist / slDist).toFixed(2)}` : '-';

  if (slDist > 0 && exit > 0) {
    const moveDist = side === 'BUY' ? (exit - entry) : (entry - exit);
    const realR = moveDist / slDist;
    realEl.textContent = `${realR >= 0 ? '+' : ''}${realR.toFixed(2)} R`;
    realEl.className = realR >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-400 font-bold';
  } else {
    realEl.textContent = '-';
    realEl.className = 'text-slate-300 font-bold';
  }
}

function onFormPriceOrSlChanged() {
  updateFormLiveRRPreview();
  scheduleFormChartRefresh();
}

// ==================== MODAL TRANSAKSI, CHECKLIST & REPLAY ====================
function scheduleTradeDraftSave() {
  if ($('f-id')?.value) return;
  try {
    localStorage.setItem(KEYS.TRADE_DRAFT, JSON.stringify({
      id: $('f-id')?.value || '',
      symbol: $('f-symbol')?.value || '',
      side: $('f-side')?.value || 'BUY',
      lot: $('f-lot')?.value || '0.10',
      pnl: $('f-pnl')?.value || '',
      entry: $('f-entry')?.value || '',
      exit: $('f-exit')?.value || '',
      sl: $('f-sl')?.value || '',
      tp: $('f-tp')?.value || '',
      setup: $('f-setup')?.value || '',
      refinement: $('f-refinement')?.value || '',
      confirm: $('f-confirm-unified')?.value || '',
      opened: $('f-opened')?.value || '',
      closed: $('f-closed')?.value || '',
      session: $('f-session')?.value || 'London',
      discipline: $('f-discipline')?.value || '4',
      emotion: $('f-emotion')?.value || 'Tenang & Disiplin',
      ruleStatus: $('f-rule-status')?.value || 'ON_PLAN',
      trend: $('f-trend')?.value || 'With Trend',
      newsImpact: $('f-news-impact')?.value || 'Normal',
      maeR: $('f-mae-r')?.value || '',
      mfeR: $('f-mfe-r')?.value || '',
      notes: $('f-notes')?.value || '',
      evaluation: $('f-evaluation')?.value || ''
    }));
  } catch (e) {}
}

function normalizeChecklistItemsArray(rawItems) {
  if (Array.isArray(rawItems)) return rawItems;
  if (typeof rawItems === 'string' && rawItems.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawItems);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {}
  }
  return [];
}

let _chkMatchedKeyCacheVersion = 0;
let _chkMatchedKeyMap = new Map();
let _chkMatchedKeyMapVersion = -1;

function invalidateChecklistMatchCache() {
  _chkMatchedKeyCacheVersion++;
}

function findMatchingChecklistRecordForTrade(trade) {
  if (!trade) return null;
  if (trade.checklist_id) {
    const byId = checklistByIdMap.get(String(trade.checklist_id).trim());
    if (byId) return byId;
  }
  if (_chkMatchedKeyMapVersion !== _chkMatchedKeyCacheVersion) {
    _chkMatchedKeyMap = new Map();
    const sortedChkRows = [...checklistByIdMap.values()].sort(
      (a, b) => new Date(b?.created_at || 0).getTime() - new Date(a?.created_at || 0).getTime()
    );
    for (const row of sortedChkRows) {
      const mKey = String(row.matched_trade_key || '').trim();
      if (mKey && !_chkMatchedKeyMap.has(mKey)) _chkMatchedKeyMap.set(mKey, row);
    }
    _chkMatchedKeyMapVersion = _chkMatchedKeyCacheVersion;
  }
  const extTicket = String(trade.external_ticket || '').trim();
  if (extTicket && _chkMatchedKeyMap.has(extTicket)) return _chkMatchedKeyMap.get(extTicket);
  const trId = String(trade.id || '').trim();
  if (trId && _chkMatchedKeyMap.has(trId)) return _chkMatchedKeyMap.get(trId);
  return null;
}

function getTradeChecklistSummary(trade) {
  const statusRaw = String(trade.checklist_status || '').toLowerCase();
  const chkObj = findMatchingChecklistRecordForTrade(trade);
  const itemsList = chkObj ? normalizeChecklistItemsArray(chkObj.checklist_items) : [];

  if (chkObj && itemsList.length > 0) {
    const total = itemsList.length;
    const checked = itemsList.filter((i) => Boolean(i.checked)).length;
    const pct = Math.round((checked / total) * 100);
    return {
      status: checked === 0 ? 'not_filled' : (checked === total ? 'complete' : 'partial'),
      pct,
      checked,
      total,
      items: itemsList,
      planNote: chkObj.plan_note || ''
    };
  }
  const fallbackPlanNote = chkObj?.plan_note || '';
  if (statusRaw === 'complete') return { status: 'complete', pct: 100, checked: 0, total: 0, items: [], planNote: fallbackPlanNote };
  if (statusRaw === 'partial') return { status: 'partial', pct: 50, checked: 0, total: 0, items: [], planNote: fallbackPlanNote };
  return { status: 'not_filled', pct: 0, checked: 0, total: 0, items: [], planNote: fallbackPlanNote };
}

function renderChecklistPanelInTradeModal(trade) {
  const badgeEl = $('f-checklist-badge');
  const listEl = $('f-checklist-items-list');
  if (!badgeEl || !listEl) return;

  if (!trade) {
    badgeEl.className = 'px-2 py-0.5 rounded-full text-xs font-bold bg-slate-800 text-slate-300 border border-slate-600/60';
    badgeEl.textContent = 'Belum Terisi (not_filled)';
    listEl.textContent = 'Transaksi baru — isi checklist terlebih dahulu di halaman Checklist jika diperlukan.';
    return;
  }

  const sum = getTradeChecklistSummary(trade);
  if (sum.status === 'complete') {
    badgeEl.className = 'px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
    badgeEl.textContent = `Complete (${sum.pct}%)`;
  } else if (sum.status === 'partial') {
    badgeEl.className = 'px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40';
    badgeEl.textContent = `Partial (${sum.pct}%)`;
  } else {
    badgeEl.className = 'px-2 py-0.5 rounded-full text-xs font-bold bg-slate-800 text-slate-300 border border-slate-600/60';
    badgeEl.textContent = 'Belum Terisi (not_filled)';
  }

  if (sum.items.length > 0) {
    listEl.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-1">
        ${sum.items.map((it) => `
          <div class="flex items-start gap-1.5 text-[13px] ${it.checked ? 'text-emerald-300' : 'text-rose-300/90'}">
            <span class="font-bold">${it.checked ? '✓' : '✕'}</span>
            <span>${escapeHtml(it.label || '')}</span>
          </div>
        `).join('')}
      </div>
    `;
  } else {
    listEl.textContent = sum.status === 'not_filled'
      ? 'Belum ada data checklist yang terhubung dengan transaksi ini.'
      : 'Status checklist tersimpan, detail item tidak tersedia.';
  }
}

async function refreshSingleTradeChecklistFromCloud(trade) {
  if (!sbClient || !trade) return trade;
  let isDirty = false;
  try {
    const isCloudId = trade.id && !/^(local_|demo_|csv_|imp_)/.test(String(trade.id));
    const query = isCloudId
      ? sbClient.from(TRADES_TABLE).select('id, external_ticket, checklist_id, checklist_status').eq('id', trade.id).maybeSingle()
      : (trade.external_ticket ? sbClient.from(TRADES_TABLE).select('id, external_ticket, checklist_id, checklist_status').eq('external_ticket', trade.external_ticket).maybeSingle() : null);

    if (query) {
      const { data: tradeRow } = await query;
      if (tradeRow && (trade.checklist_id !== tradeRow.checklist_id || trade.checklist_status !== tradeRow.checklist_status)) {
        trade = { ...trade, checklist_id: tradeRow.checklist_id, checklist_status: tradeRow.checklist_status };
        const idx = allTrades.findIndex((t) => String(t[TRADE_ID_FIELD]) === String(trade[TRADE_ID_FIELD]));
        if (idx >= 0) allTrades[idx] = trade;
        isDirty = true;
      }
    }

    if (trade.checklist_id) {
      const { data: chkData } = await sbClient.from('pre_entry_checklists').select('*').eq('id', trade.checklist_id).maybeSingle();
      if (chkData?.id) {
        checklistByIdMap.set(String(chkData.id), chkData);
        invalidateChecklistMatchCache();
        return trade;
      }
    }

    const keys = [trade.external_ticket, trade.id].filter(Boolean).map(String);
    if (keys.length > 0) {
      const { data: byKeyRows } = await sbClient
        .from('pre_entry_checklists')
        .select('*')
        .in('matched_trade_key', keys)
        .order('created_at', { ascending: false })
        .limit(1);
      if (byKeyRows?.[0]) {
        checklistByIdMap.set(String(byKeyRows[0].id), byKeyRows[0]);
        invalidateChecklistMatchCache();
        if (!trade.checklist_id) {
          trade = { ...trade, checklist_id: byKeyRows[0].id };
          const idx = allTrades.findIndex((t) => String(t[TRADE_ID_FIELD]) === String(trade[TRADE_ID_FIELD]));
          if (idx >= 0) allTrades[idx] = trade;
          isDirty = true;
        }
      }
    }
  } catch (e) {} finally {
    if (isDirty) saveLocalTrades();
  }
  return trade;
}

let isUserTouchedTradeForm = false;

function openTradeModal(tradeId = null) {
  isUserTouchedTradeForm = false;
  const formEl = $('trade-form');
  if (formEl && !formEl.dataset.touchBound) {
    formEl.dataset.touchBound = '1';
    const markTouched = () => { isUserTouchedTradeForm = true; };
    formEl.addEventListener('input', markTouched);
    formEl.addEventListener('change', markTouched);
  }
  const modal = $('trade-modal');
  if (!modal) return;
  if (tradeId) setLastInteractedTrade(tradeId, true);
  modal.classList.remove('hidden');

  const existing = tradeId ? allTrades.find((t) => String(t[TRADE_ID_FIELD]) === String(tradeId)) : null;

  if (existing) {
    const meta = parseTradeMeta(existing);
    const isFirstManualEditOfMt5 = String(existing.setup_tag || '').toLowerCase() === 'mt5 auto-sync' && !(Number(meta.manualEditCount) > 0);

    $('f-id').value = existing[TRADE_ID_FIELD];
    $('f-symbol').value = existing.symbol || '';
    $('f-side').value = (existing.side || 'BUY').toUpperCase();
    $('f-lot').value = existing.lot_size ?? 0.1;
    $('f-pnl').value = existing.pnl ?? 0;
    $('f-entry').value = existing.entry_price ?? '';
    $('f-exit').value = existing.exit_price ?? '';
    $('f-sl').value = meta.sl || '';
    $('f-tp').value = meta.tp || '';
    $('f-opened').value = toLocalDatetimeInputValue(existing[OPEN_TIME_FIELD] || existing.closed_at);
    $('f-closed').value = toLocalDatetimeInputValue(existing.closed_at || existing[OPEN_TIME_FIELD]);
    const setSelectSafe = (elId, val, fallback) => {
      const el = $(elId);
      if (!el) return;
      el.querySelectorAll('option[data-dynamic="1"]').forEach((o) => o.remove());
      const targetVal = String(val || fallback || '').trim();
      if (targetVal && !Array.from(el.options).some((o) => o.value === targetVal)) {
        const opt = document.createElement('option');
        opt.value = targetVal;
        opt.textContent = targetVal;
        opt.dataset.dynamic = '1';
        el.appendChild(opt);
      }
      el.value = targetVal || fallback || '';
    };
    const applyChecklistMetaPrefill = (trObj) => {
      const matchedChk = findMatchingChecklistRecordForTrade(trObj);
      const cMeta = (matchedChk && matchedChk.meta && typeof matchedChk.meta === 'object') ? matchedChk.meta : null;
      if (!cMeta) return;
      const canPrefill = isFirstManualEditOfMt5 || !(Number(meta.manualEditCount) > 0);
      if (!canPrefill) return;

      if (cMeta.session_name && (!$('f-session').value || isFirstManualEditOfMt5)) setSelectSafe('f-session', cMeta.session_name, existing.session_name || 'London');
      if (cMeta.emotion_tag) setSelectSafe('f-emotion', cMeta.emotion_tag, existing.emotion_tag || 'Tenang & Disiplin');
      if (cMeta.trendAlign) $('f-trend').value = cMeta.trendAlign;
      if (cMeta.newsImpact) $('f-news-impact').value = cMeta.newsImpact;
      if (cMeta.planned_sl > 0 && !(Number($('f-sl').value) > 0)) $('f-sl').value = cMeta.planned_sl;
      if (cMeta.planned_tp > 0 && !(Number($('f-tp').value) > 0)) $('f-tp').value = cMeta.planned_tp;
      if (cMeta.setup_tag && !$('f-setup').value.trim()) $('f-setup').value = cMeta.setup_tag;
      if (cMeta.refinement && !$('f-refinement').value.trim()) $('f-refinement').value = cMeta.refinement;
      if (cMeta.confirmationType && !$('f-confirm-unified').value.trim()) $('f-confirm-unified').value = cMeta.confirmationType;
      const curNotes = $('f-notes').value.trim();
      if (cMeta.entry_reason && (!curNotes || /^Auto-Synced MT5/i.test(curNotes))) {
        $('f-notes').value = cMeta.entry_reason;
      }
    };

    setSelectSafe('f-session', existing.session_name, 'London');
    $('f-discipline').value = String(getDisciplineScore(existing));
    setSelectSafe('f-emotion', existing.emotion_tag, 'Tenang & Disiplin');
    $('f-rule-status').value = meta.ruleStatus || 'ON_PLAN';
    $('f-trend').value = meta.trendAlign || 'With Trend';
    $('f-news-impact').value = meta.newsImpact || 'Normal';
    $('f-mae-r').value = meta.maeR ?? '';
    $('f-mfe-r').value = meta.mfeR ?? '';
    $('f-setup').value = isFirstManualEditOfMt5 ? '' : (existing.setup_tag || '');
    $('f-refinement').value = isFirstManualEditOfMt5 ? '' : (meta.refinement || '');
    $('f-confirm-unified').value = isFirstManualEditOfMt5 ? '' : (meta.confirmationType || '');
    $('f-notes').value = meta.text || '';
    if ($('f-evaluation')) $('f-evaluation').value = meta.evaluation || '';

    applyChecklistMetaPrefill(existing);
    renderChecklistPanelInTradeModal(existing);
    refreshSingleTradeChecklistFromCloud(existing).then((updatedTrade) => {
      if (!$('trade-modal')?.classList.contains('hidden') && String($('f-id')?.value) === String(updatedTrade[TRADE_ID_FIELD])) {
        if (!isUserTouchedTradeForm) applyChecklistMetaPrefill(updatedTrade);
        renderChecklistPanelInTradeModal(updatedTrade);
        if (!$('view-journal')?.classList.contains('hidden')) renderHistoryTable();
      }
    });
  } else {
    $('trade-form').reset();
    $('f-id').value = '';
    $('f-symbol').value = 'XAUUSD';
    $('f-side').value = 'BUY';
    $('f-lot').value = '0.10';
    $('f-opened').value = toLocalDatetimeInputValue(new Date(Date.now() - 3600 * 1000).toISOString());
    $('f-closed').value = toLocalDatetimeInputValue(new Date().toISOString());
    $('f-setup').value = 'SMC Weak Trend';
    $('f-refinement').value = 'OB';
    $('f-confirm-unified').value = 'CHoCH / MSS (LTF)';
    try {
      const savedDraft = JSON.parse(localStorage.getItem(KEYS.TRADE_DRAFT) || 'null');
      if (savedDraft && !savedDraft.id) {
        if (savedDraft.symbol !== undefined) $('f-symbol').value = savedDraft.symbol;
        if (savedDraft.side !== undefined) $('f-side').value = savedDraft.side;
        if (savedDraft.lot !== undefined) $('f-lot').value = savedDraft.lot;
        if (savedDraft.pnl !== undefined) $('f-pnl').value = savedDraft.pnl;
        if (savedDraft.entry !== undefined) $('f-entry').value = savedDraft.entry;
        if (savedDraft.exit !== undefined) $('f-exit').value = savedDraft.exit;
        if (savedDraft.sl !== undefined) $('f-sl').value = savedDraft.sl;
        if (savedDraft.tp !== undefined) $('f-tp').value = savedDraft.tp;
        if (savedDraft.setup !== undefined) $('f-setup').value = savedDraft.setup;
        if (savedDraft.refinement !== undefined) $('f-refinement').value = savedDraft.refinement;
        if (savedDraft.confirm !== undefined) $('f-confirm-unified').value = savedDraft.confirm;
        if (savedDraft.opened) $('f-opened').value = savedDraft.opened;
        if (savedDraft.closed) $('f-closed').value = savedDraft.closed;
        if (savedDraft.session !== undefined && $('f-session')) $('f-session').value = savedDraft.session;
        if (savedDraft.discipline !== undefined && $('f-discipline')) $('f-discipline').value = savedDraft.discipline;
        if (savedDraft.emotion !== undefined && $('f-emotion')) $('f-emotion').value = savedDraft.emotion;
        if (savedDraft.ruleStatus !== undefined && $('f-rule-status')) $('f-rule-status').value = savedDraft.ruleStatus;
        if (savedDraft.trend !== undefined && $('f-trend')) $('f-trend').value = savedDraft.trend;
        if (savedDraft.newsImpact !== undefined && $('f-news-impact')) $('f-news-impact').value = savedDraft.newsImpact;
        if (savedDraft.maeR !== undefined && $('f-mae-r')) $('f-mae-r').value = savedDraft.maeR;
        if (savedDraft.mfeR !== undefined && $('f-mfe-r')) $('f-mfe-r').value = savedDraft.mfeR;
        if (savedDraft.notes !== undefined) $('f-notes').value = savedDraft.notes;
        if (savedDraft.evaluation !== undefined && $('f-evaluation')) $('f-evaluation').value = savedDraft.evaluation;
      }
    } catch (e) {}
    renderChecklistPanelInTradeModal(null);
  }

  renderSetupRefinementConfirmPickers();
  updateFormLiveRRPreview();
  syncChartTimezoneDropdowns();
  refreshFormChartNow();
  refreshIcons();
}

function closeTradeModal() {
  ['f-session', 'f-emotion'].forEach((id) => {
    $(id)?.querySelectorAll('option[data-dynamic="1"]').forEach((o) => o.remove());
  });
  $('trade-modal')?.classList.add('hidden');
  cleanupChartContainer($('tv-form-container'));
  if (!$('view-journal')?.classList.contains('hidden')) renderHistoryTable();
}

async function saveTradeForm(ev) {
  ev.preventDefault();
  const idVal = $('f-id').value.trim();
  const existing = idVal ? allTrades.find((t) => String(t[TRADE_ID_FIELD]) === String(idVal)) : null;
  const prevMeta = existing ? parseTradeMeta(existing) : {};

  const entryVal = Number($('f-entry').value) || 0;
  const exitVal = Number($('f-exit').value) || 0;
  const pnlVal = Number($('f-pnl').value) || 0;
  const newSlVal = Number($('f-sl').value) || 0;
  const newTpVal = Number($('f-tp').value) || 0;

  const slDist = (entryVal > 0 && newSlVal > 0) ? Math.abs(entryVal - newSlVal) : 0;
  const tpDist = (entryVal > 0 && newTpVal > 0) ? Math.abs(newTpVal - entryVal) : 0;
  const exitDist = (entryVal > 0 && exitVal > 0) ? Math.abs(exitVal - entryVal) : 0;
  const recalculatedPlannedRR = (slDist > 0 && tpDist > 0) ? Number((tpDist / slDist).toFixed(2)) : 0;

  // Hanya hitung ulang risk jika jarak exit >= 25% jarak SL (mencegah ekstrapolasi agresif saat exit dekat BEP)
  const MIN_EXIT_DIST_RATIO = 0.25;
  let recalculatedRiskUsd = Number(prevMeta.riskUsd) || 0;
  if (slDist > 0 && exitDist >= slDist * MIN_EXIT_DIST_RATIO && Math.abs(pnlVal) > 0.5) {
    recalculatedRiskUsd = Number((Math.abs(pnlVal) * (slDist / exitDist)).toFixed(2));
  } else if (recalculatedRiskUsd <= 0 && slDist > 0) {
    const lotVal = Number($('f-lot').value) || 0;
    const sym = ($('f-symbol').value || '').toUpperCase();
    const contractSize =
      sym.includes('XAU') ? 100 :
      sym.includes('XAG') ? 5000 :
      (sym.includes('BTC') || sym.includes('ETH')) ? 1 :
      100000;
    if (lotVal > 0) {
      if (sym.includes('JPY')) {
        const jpyRate = (sym.startsWith('USD') && entryVal > 0) ? entryVal : 150;
        recalculatedRiskUsd = Number(((slDist * lotVal * 100000) / jpyRate).toFixed(2));
      } else {
        recalculatedRiskUsd = Number((slDist * lotVal * contractSize).toFixed(2));
      }
    }
  }

  let updatedNoteText = $('f-notes').value.trim();
  if (recalculatedPlannedRR > 0) {
    if (/Plan R:R\s*1:[0-9.]+/i.test(updatedNoteText)) {
      updatedNoteText = updatedNoteText.replace(/Plan R:R\s*1:[0-9.]+/i, `Plan R:R 1:${recalculatedPlannedRR.toFixed(2)}`);
    } else if (/^Auto-Synced MT5 \(#\d+\)$/i.test(updatedNoteText)) {
      updatedNoteText = `${updatedNoteText} | Plan R:R 1:${recalculatedPlannedRR.toFixed(2)}`;
    }
  } else {
    updatedNoteText = updatedNoteText.replace(/\s*\|\s*Plan R:R\s*1:[0-9.]+/i, '');
  }

  const confVal = $('f-confirm-unified').value.trim();
  const evalEl = $('f-evaluation');
  const evaluationText = evalEl ? evalEl.value.trim() : (prevMeta.evaluation || '');
  const metaObj = {
    ...prevMeta,
    text: updatedNoteText,
    evaluation: evaluationText,
    sl: newSlVal,
    tp: newTpVal,
    initialSl: (prevMeta.initialSl !== undefined && prevMeta.initialSl !== null && prevMeta.initialSl !== '') ? prevMeta.initialSl : newSlVal,
    initialTp: (prevMeta.initialTp !== undefined && prevMeta.initialTp !== null && prevMeta.initialTp !== '') ? prevMeta.initialTp : newTpVal,
    manualSlEdited: true,
    riskUsd: recalculatedRiskUsd,
    plannedRR: recalculatedPlannedRR,
    discipline: (Number.isFinite(Number($('f-discipline').value)) && $('f-discipline').value !== '') ? Number($('f-discipline').value) : 4,
    ruleStatus: $('f-rule-status').value,
    trendAlign: $('f-trend').value,
    newsImpact: $('f-news-impact').value,
    maeR: $('f-mae-r').value !== '' ? Number($('f-mae-r').value) : null,
    mfeR: $('f-mfe-r').value !== '' ? Number($('f-mfe-r').value) : null,
    refinement: $('f-refinement').value.trim(),
    confirmationType: confVal || 'Tanpa Konfirmasi',
    hasConfirmation: Boolean(confVal) && !['tanpa konfirmasi', 'no confirmation'].includes(confVal.toLowerCase()),
    manualEditCount: existing ? (Number(prevMeta.manualEditCount) || 0) + 1 : 0
  };

  const openedIso = safeToIsoString($('f-opened').value, new Date().toISOString());
  const closedIso = safeToIsoString($('f-closed').value, openedIso);

  const record = {
    ...(existing || {}),
    [TRADE_ID_FIELD]: existing ? existing[TRADE_ID_FIELD] : `local_${Date.now()}`,
    external_ticket: existing?.external_ticket || `WEB_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    symbol: $('f-symbol').value.toUpperCase().trim() || 'XAUUSD',
    side: $('f-side').value.toUpperCase(),
    lot_size: Number($('f-lot').value) || 0.1,
    entry_price: entryVal,
    exit_price: exitVal,
    pnl: pnlVal,
    session_name: $('f-session').value || existing?.session_name || 'London',
    setup_tag: $('f-setup').value.trim() || 'Manual Setup',
    emotion_tag: $('f-emotion').value || existing?.emotion_tag || 'Tenang & Disiplin',
    notes: JSON.stringify(metaObj),
    opened_at: openedIso,
    closed_at: closedIso
  };

  if (existing) {
    const idx = allTrades.findIndex((t) => String(t[TRADE_ID_FIELD]) === String(existing[TRADE_ID_FIELD]));
    if (idx >= 0) allTrades[idx] = record;
  } else {
    allTrades.unshift(record);
  }

  setLastInteractedTrade(record[TRADE_ID_FIELD], false);
  try { localStorage.removeItem(KEYS.TRADE_DRAFT); } catch (e) {}
  saveLocalTrades();
  closeTradeModal();
  populateDynamicFilterDropdowns();
  applyFilters(false);

  if (!sbClient) {
    showToast('Transaksi berhasil disimpan di Lokal.');
    return;
  }

  try {
    if (!currentUser) {
      const { data: sessData } = await sbClient.auth.getSession();
      currentUser = sessData?.session?.user || null;
      if (currentUser) updateCloudAuthUi();
    }
    if (!currentUser) {
      showToast('Tersimpan di Lokal saja (Belum login Cloud). Klik tombol Cloud untuk sinkron.', false);
      return;
    }

    const payload = {
      user_id: currentUser.id,
      external_ticket: record.external_ticket,
      symbol: record.symbol,
      side: record.side,
      lot_size: record.lot_size,
      entry_price: record.entry_price,
      exit_price: record.exit_price,
      pnl: record.pnl,
      session_name: record.session_name,
      setup_tag: record.setup_tag,
      emotion_tag: record.emotion_tag,
      notes: record.notes,
      opened_at: record.opened_at,
      closed_at: record.closed_at
    };

    const hasCloudId = existing?.id && !/^(local_|demo_|csv_|imp_)/.test(String(existing.id));
    const dbRes = hasCloudId
      ? await sbClient.from(TRADES_TABLE).update(payload).eq('id', existing.id).select()
      : await sbClient.from(TRADES_TABLE).upsert(payload, { onConflict: 'external_ticket' }).select();

    if (dbRes.error) throw dbRes.error;

    if (dbRes.data?.[0]) {
      const updatedRow = dbRes.data[0];
      const idx = allTrades.findIndex((t) =>
        (hasCloudId && String(t.id) === String(existing.id)) || t.external_ticket === record.external_ticket
      );
      if (idx >= 0) allTrades[idx] = updatedRow;
      saveLocalTrades();
    }
    showToast('Perubahan berhasil disimpan ke Lokal & Cloud Supabase.');
  } catch (err) {
    console.error('Supabase save error:', err);
    showToast('Tersimpan di Lokal, gagal update Cloud: ' + (err.message || err), true);
  }
}

async function deleteTradeById(tradeId) {
  const target = allTrades.find((t) => String(t[TRADE_ID_FIELD]) === String(tradeId));
  if (!target) return;

  const confirmMsg = `Hapus transaksi ${target.symbol || '-'} (${formatMoney(target.pnl)}) secara permanen?`;
  if (!window.confirm(confirmMsg)) return;

  if (lastInteractedTradeId !== null && String(lastInteractedTradeId) === String(tradeId)) {
    lastInteractedTradeId = null;
  }
  allTrades = allTrades.filter((t) => String(t[TRADE_ID_FIELD]) !== String(tradeId));
  saveLocalTrades();
  populateDynamicFilterDropdowns();
  applyFilters(false);

  let cloudOk = !(sbClient && currentUser);
  if (sbClient && currentUser) {
    cloudOk = false;
    try {
      const targetPrimaryId = target[TRADE_ID_FIELD];
      const isLocalPrefix = /^(local_|demo_|csv_|imp_)/.test(String(targetPrimaryId || ''));
      if (targetPrimaryId && !isLocalPrefix) {
        const { data, error } = await sbClient
          .from(TRADES_TABLE).delete()
          .eq(TRADE_ID_FIELD, targetPrimaryId).eq('user_id', currentUser.id)
          .select('id');
        if (!error) cloudOk = true;
      }
      if (!cloudOk && target.external_ticket) {
        const { error } = await sbClient
          .from(TRADES_TABLE).delete()
          .eq('external_ticket', target.external_ticket).eq('user_id', currentUser.id)
          .select('id');
        if (!error) cloudOk = true;
        else console.warn('Gagal menghapus di Cloud:', error.message || error);
      }
    } catch (e) {
      console.warn('Error saat menghapus transaksi di Cloud:', e?.message || e);
    }
  }
  if (cloudOk && sbClient && currentUser && target.checklist_id) {
    try {
      const cid = String(target.checklist_id);
      const remLinked = allTrades.filter(t => String(t?.checklist_id || '') === cid);
      const chkRow = checklistByIdMap.get(cid);
      const maxL = chkRow ? getChecklistLayerConfig(chkRow).maxLayers : 1;
      const nextStatus = remLinked.length >= maxL ? 'matched' : 'pending';
      const nextKey = remLinked.length > 0 ? String(remLinked[0].external_ticket || remLinked[0].id) : null;
      const chkUpdPayload = {
        linked_count: remLinked.length,
        match_status: nextStatus,
        matched_trade_key: nextKey,
        matched_at: remLinked.length > 0 ? (chkRow?.matched_at || new Date().toISOString()) : null
      };
      const { error: chkUpdErr } = await sbClient.from(CHECKLISTS_TABLE).update(chkUpdPayload).eq('id', cid);
      if (chkUpdErr && /linked_count/i.test(String(chkUpdErr.message || ''))) {
        delete chkUpdPayload.linked_count;
        await sbClient.from(CHECKLISTS_TABLE).update(chkUpdPayload).eq('id', cid);
      }
      if (chkRow) {
        chkRow.linked_count = remLinked.length;
        chkRow.match_status = nextStatus;
        chkRow.matched_trade_key = nextKey;
      }
      invalidateChecklistMatchCache();
    } catch (_) {}
  }

  showToast(
    cloudOk ? 'Transaksi telah dihapus.' : 'Terhapus di Lokal, tetapi gagal hapus di Cloud (akan muncul lagi saat sync).',
    !cloudOk
  );
}

function openReplayModal(tradeId) {
  const trade = allTrades.find((t) => String(t[TRADE_ID_FIELD]) === String(tradeId));
  if (!trade) return;
  activeReplayTrade = trade;
  setLastInteractedTrade(trade[TRADE_ID_FIELD], true);

  $('replay-modal')?.classList.remove('hidden');

  const meta = parseTradeMeta(trade);
  const rVal = computeTradeRMultiple(trade);
  setText('replay-title', `${trade.symbol} — ${trade.side} (${formatMoney(trade.pnl)} | ${rVal >= 0 ? '+' : ''}${rVal.toFixed(2)}R)`);
  setText('replay-subtitle', `TF: ${replayChartTf} • Open: ${formatLocalDateTime(trade.opened_at)} • Close: ${formatLocalDateTime(trade.closed_at)} • Sesi: ${trade.session_name || '-'}`);
  const replayNotesCombined = [meta.text, meta.evaluation ? `Evaluasi:\n${meta.evaluation}` : ''].filter(Boolean).join('\n\n');
  setText('replay-notes-box', replayNotesCombined || 'Tidak ada catatan tambahan.');
  setText('replay-coord-string', buildCompressedCoordinateString(trade));

  const editBtn = $('replay-edit-btn');
  if (editBtn) {
    editBtn.onclick = () => {
      closeReplayModal();
      openTradeModal(trade[TRADE_ID_FIELD]);
    };
  }

  syncChartTimezoneDropdowns();
  syncReplayControlsVisibility();
  setReplayTimeframe(replayChartTf);
  refreshIcons();
}

function closeReplayModal() {
  stopReplayTimer();
  $('replay-modal')?.classList.add('hidden');
  cleanupChartContainer($('tv-replay-container'));
  activeReplayTrade = null;
  if (!$('view-journal')?.classList.contains('hidden')) renderHistoryTable();
}

// ==================== NAVIGASI TAB & FILTER TERPADU ====================
function switchTab(tabName) {
  ['dashboard', 'journal', 'analytics'].forEach((name) => {
    $(`view-${name}`)?.classList.toggle('hidden', name !== tabName);
  });

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.getAttribute('data-tab') === tabName;
    btn.className = active
      ? 'nav-tab active px-3 lg:px-4 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 bg-teal-500/15 text-emerald-300 border border-teal-500/30'
      : 'nav-tab px-3 lg:px-4 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition flex items-center gap-1.5';
  });

  document.querySelectorAll('.nav-tab-mobile').forEach((btn) => {
    const active = btn.getAttribute('data-tab') === tabName;
    btn.className = active
      ? 'nav-tab-mobile py-1.5 rounded-lg text-[13px] font-semibold bg-teal-500/15 text-emerald-300 flex items-center justify-center gap-1.5 transition'
      : 'nav-tab-mobile py-1.5 rounded-lg text-[13px] font-medium text-slate-400 flex items-center justify-center gap-1.5 transition';
  });

  if (tabName === 'journal' && dirtyTabs.journal) {
    renderHistoryTable();
    dirtyTabs.journal = false;
  } else if (tabName === 'analytics' && dirtyTabs.analytics) {
    renderEdgeLab();
    dirtyTabs.analytics = false;
  }
  refreshIcons();
}

function populateDynamicFilterDropdowns() {
  const symbols = [...new Set(allTrades.map((t) => String(t.symbol || '').toUpperCase().trim()).filter(Boolean))].sort();
  const setups = [...new Set(allTrades.flatMap((t) => splitTagList(t.setup_tag)))].sort();

  const fillSelect = (id, defaultLabel, items) => {
    const sel = $(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = `<option value="ALL">${defaultLabel}</option>` +
      items.map((x) => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('');
    if (items.includes(prev)) sel.value = prev;
  };

  fillSelect('filter-symbol', 'Semua Pair / Aset', symbols);
  fillSelect('el-symbol', 'Semua Pair', symbols);
  fillSelect('el-setup', 'Semua Metode', setups);
}

function filterTrades(trades, { period = 'ALL', symbol = 'ALL', setup = 'ALL', session = 'ALL', confirm = 'ALL', ruleStatus = 'ALL', trendAlign = 'ALL', query = '' } = {}) {
  const now = new Date();
  const nowMs = now.getTime();
  const todayKey = getTradingDayKey(now, dayStartHour);
  const q = query.toLowerCase().trim();

  const periodDaysMap = { WEEK: 7, '7D': 7, MONTH: 30, '30D': 30, '2M': 60, '3M': 90, '90D': 90, '6M': 180 };

  return trades.filter((t) => {
    if (!t || t.symbol === 'ACCOUNT_BALANCE' || t.external_ticket === 'MT5_ACCOUNT_META') return false;
    if (symbol !== 'ALL' && String(t.symbol || '').toUpperCase() !== symbol) return false;
    if (setup !== 'ALL' && !splitTagList(t.setup_tag).includes(setup)) return false;
    if (session !== 'ALL' && String(t.session_name || '') !== session) return false;

    const meta = parseTradeMeta(t);
    if (confirm === 'YES' && !meta.hasConfirmation) return false;
    if (confirm === 'NO' && meta.hasConfirmation) return false;
    if (ruleStatus !== 'ALL') {
      const comp = getTradeRuleCompliance(t);
      if (ruleStatus === 'ON_PLAN' && comp.isOffPlan) return false;
      if (ruleStatus === 'OFF_PLAN' && !comp.isOffPlan) return false;
    }
    if (trendAlign !== 'ALL' && String(meta.trendAlign || 'With Trend') !== trendAlign) return false;

    const closeDate = new Date(t.closed_at || t.opened_at || 0);
    if (period !== 'ALL') {
      if (isNaN(closeDate.getTime())) return false;
      if (period === 'TODAY') {
        const tk = getTradingDayKey(closeDate, dayStartHour);
        if (tk && tk !== todayKey) return false;
      } else if (period === 'YTD') {
        if (closeDate.getFullYear() !== now.getFullYear()) return false;
      } else if (periodDaysMap[period]) {
        if ((nowMs - closeDate.getTime()) / 86400000 > periodDaysMap[period]) return false;
      }
    }

    if (q) {
      const hay = [t.symbol, t.side, t.setup_tag, meta.refinement, meta.confirmationType, t.emotion_tag, meta.text].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function getFilteredTrades() {
  return filterTrades(allTrades, {
    period: $('filter-period')?.value || 'ALL',
    symbol: $('filter-symbol')?.value || 'ALL'
  });
}

function resetFilters() {
  if ($('filter-period')) $('filter-period').value = 'ALL';
  if ($('filter-symbol')) $('filter-symbol').value = 'ALL';
  applyFilters();
}

function updateStartingBalance(val) {
  const num = Number(val);
  if (Number.isFinite(num) && num > 0) {
    startingBalance = num;
    try { localStorage.setItem(KEYS.BALANCE, String(startingBalance)); } catch (e) {}
    applyFilters(false);
  }
}

function recalculateStartingBalanceAuto() {
  const validTrades = allTrades.filter((t) => t && t.symbol !== 'ACCOUNT_BALANCE' && t.external_ticket !== 'MT5_ACCOUNT_META');
  const totalNetPnl = validTrades.reduce((acc, t) => acc + (Number(t.pnl) || 0), 0);
  if (!(mt5ActualBalance > 0)) {
    showToast('Saldo aktual MT5 belum tersedia. Sinkronkan MT5 atau isi modal awal secara manual.', true);
    return;
  }
  const computedStart = Math.max(1, Number((mt5ActualBalance - totalNetPnl).toFixed(2)));

  startingBalance = computedStart;
  if ($('starting-balance-input')) $('starting-balance-input').value = String(computedStart);
  try { localStorage.setItem(KEYS.BALANCE, String(computedStart)); } catch (e) {}
  applyFilters(false);
  showToast(`Modal awal dihitung ulang otomatis: ${formatMoney(computedStart)}`);
}

function applyFilters(resetLimit = true) {
  const filtered = getFilteredTrades();
  if (resetLimit) historyVisibleLimit = HISTORY_PAGE_SIZE;
  renderDashboard(filtered);

  dirtyTabs.journal = true;
  dirtyTabs.analytics = true;

  if (!$('view-journal')?.classList.contains('hidden')) {
    renderHistoryTable();
    dirtyTabs.journal = false;
  }
  if (!$('view-analytics')?.classList.contains('hidden')) {
    renderEdgeLab();
    dirtyTabs.analytics = false;
  }
  refreshIcons();
}

// ==================== RISK GUARDRAIL ====================
function toggleGuardrailSettings() {
  const drawer = $('guardrail-settings-drawer');
  if (!drawer) return;
  const willOpen = drawer.classList.contains('hidden');
  drawer.classList.toggle('hidden');
  if (willOpen) {
    if ($('gr-max-trades')) $('gr-max-trades').value = String(guardrailRules.maxTradesPerDay);
    if ($('gr-max-daily-dd')) $('gr-max-daily-dd').value = String(guardrailRules.maxDailyDdPct);
    if ($('gr-max-total-dd')) $('gr-max-total-dd').value = String(guardrailRules.maxTotalDdPct);
  }
}

function updateGuardrailRules() {
  guardrailRules.maxTradesPerDay = Math.max(1, Number($('gr-max-trades')?.value) || 15);
  guardrailRules.maxDailyDdPct = Math.max(0.5, Number($('gr-max-daily-dd')?.value) || 5);
  guardrailRules.maxTotalDdPct = Math.max(1, Number($('gr-max-total-dd')?.value) || 10);
  try { localStorage.setItem(KEYS.GUARDRAIL, JSON.stringify(guardrailRules)); } catch (e) {}
  applyFilters(false);
}

function evaluateRiskGuardrail() {
  const accountTrades = allTrades.filter((t) => t && t.symbol !== 'ACCOUNT_BALANCE' && t.external_ticket !== 'MT5_ACCOUNT_META');
  const sortedAsc = [...accountTrades].sort((a, b) => new Date(a.closed_at || a.opened_at || 0) - new Date(b.closed_at || b.opened_at || 0));

  let bal = startingBalance;
  let peak = startingBalance;
  let maxTotalDdPct = 0;
  for (const t of sortedAsc) {
    bal += Number(t.pnl) || 0;
    if (bal > peak) peak = bal;
    const dd = peak > 0 ? ((peak - bal) / peak) * 100 : 0;
    if (dd > maxTotalDdPct) maxTotalDdPct = dd;
  }

  const todayKey = getTradingDayKey(new Date(), dayStartHour);
  let priorPnl = 0;
  const todayTrades = [];
  for (const t of accountTrades) {
    const tKey = getTradingDayKey(new Date(t.closed_at || t.opened_at || 0), dayStartHour);
    if (tKey && tKey < todayKey) priorPnl += Number(t.pnl) || 0;
    else if (tKey === todayKey) todayTrades.push(t);
  }
  const dayStartBal = Math.max(1, startingBalance + priorPnl);
  const todayPnl = todayTrades.reduce((acc, t) => acc + (Number(t.pnl) || 0), 0);
  const dailyDdPct = todayPnl < 0 ? (Math.abs(todayPnl) / dayStartBal) * 100 : 0;

  const sortedDesc = [...sortedAsc].reverse();
  let lossStreak = 0;
  for (const t of sortedDesc) {
    const cls = classifyTradeOutcome(t, 0.1);
    if (cls.outcome === 'LOSS') lossStreak++;
    else break;
  }

  setText('guardrail-today-summary', `Hari ini: ${todayTrades.length} trade • PnL ${formatMoney(todayPnl)} • Streak Loss: ${lossStreak}`);

  const alerts = [];
  if (todayTrades.length >= guardrailRules.maxTradesPerDay) {
    alerts.push(`Batas frekuensi harian tercapai (${todayTrades.length} / ${guardrailRules.maxTradesPerDay} trade).`);
  }
  if (dailyDdPct >= guardrailRules.maxDailyDdPct) {
    alerts.push(`Daily Drawdown (${dailyDdPct.toFixed(2)}%) melampaui batas maksimal ${guardrailRules.maxDailyDdPct}%.`);
  }
  if (maxTotalDdPct >= guardrailRules.maxTotalDdPct) {
    alerts.push(`Total Drawdown (${maxTotalDdPct.toFixed(2)}%) melampaui batas maksimal ${guardrailRules.maxTotalDdPct}%.`);
  }
  if (lossStreak >= 3) {
    alerts.push(`Terdeteksi ${lossStreak}x loss beruntun — disarankan jeda evaluasi psikologi.`);
  }

  const pill = $('guardrail-status-pill');
  const listEl = $('guardrail-alerts-list');
  if (alerts.length > 0) {
    if (pill) pill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold bg-rose-500/15 text-rose-300 border border-rose-500/35';
    setText('guardrail-status-label', `Risk Guardrail: ${alerts.length} Peringatan`);
    if (listEl) {
      listEl.classList.remove('hidden');
      listEl.innerHTML = alerts.map((a) => `
        <div class="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/35 text-rose-200 flex items-center gap-2">
          <i data-lucide="shield-alert" class="w-4 h-4 text-rose-400 shrink-0"></i>
          <span>${escapeHtml(a)}</span>
        </div>
      `).join('');
    }
  } else {
    if (pill) pill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold bg-teal-500/15 text-emerald-300 border border-teal-500/30';
    setText('guardrail-status-label', 'Risk Guardrail: Aman');
    if (listEl) {
      listEl.classList.add('hidden');
      listEl.innerHTML = '';
    }
  }
}

// ==================== DASHBOARD & CHART.JS ====================
function renderOrUpdateChart(key, canvasId, config) {
  if (chartInstances[key]) {
    try { chartInstances[key].destroy(); } catch (e) {}
    delete chartInstances[key];
  }
  const canvas = $(canvasId);
  if (canvas && typeof Chart !== 'undefined') {
    chartInstances[key] = new Chart(canvas, config);
  }
}

function renderDashboard(trades) {
  const sortedAsc = [...trades].sort((a, b) => new Date(a.closed_at || a.opened_at || 0) - new Date(b.closed_at || b.opened_at || 0));
  const total = sortedAsc.length;
  let netPnl = 0;
  let winCount = 0;
  let lossCount = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let winGrossProfit = 0;
  let lossGrossLoss = 0;
  let rSum = 0;

  let bal = startingBalance;
  let peak = startingBalance;
  let maxDdPct = 0;
  const eqLabels = ['Start'];
  const eqValues = [startingBalance];

  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curW = 0;
  let curL = 0;
  let discSum = 0;

let beCount = 0;

  sortedAsc.forEach((t, idx) => {
    const p = Number(t.pnl) || 0;
    const cls = classifyTradeOutcome(t, 0.1);
    netPnl += p;
    rSum += computeTradeRMultiple(t);

    if (cls.outcome === 'WIN') {
      winCount++;
      if (p > 0) { grossProfit += p; winGrossProfit += p; }
      curW++;
      curL = 0;
      if (curW > maxWinStreak) maxWinStreak = curW;
    } else if (cls.outcome === 'LOSS') {
      lossCount++;
      if (p < 0) { grossLoss += Math.abs(p); lossGrossLoss += Math.abs(p); }
      curL++;
      curW = 0;
      if (curL > maxLossStreak) maxLossStreak = curL;
    } else {
      beCount++;
      if (p > 0) grossProfit += p;
      else if (p < 0) grossLoss += Math.abs(p);
      curW = 0;
      curL = 0;
    }

    bal += p;
    if (bal > peak) peak = bal;
    const dd = peak > 0 ? ((peak - bal) / peak) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;

    eqLabels.push(`#${idx + 1}`);
    eqValues.push(Number(bal.toFixed(2)));
    discSum += getDisciplineScore(t);
  });

  const wlDenom = winCount + lossCount;
  const winRate = wlDenom > 0 ? (winCount / wlDenom) * 100 : 0;
  const pf = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? 9.99 : 0);
  const expectancy = total > 0 ? netPnl / total : 0;
  const avgWin = winCount > 0 ? winGrossProfit / winCount : 0;
  const avgLoss = lossCount > 0 ? lossGrossLoss / lossCount : 0;
  const avgR = total > 0 ? rSum / total : 0;
  const avgDisc = total > 0 ? discSum / total : 0;

  setText('mt5-live-balance-val', formatMoney(mt5ActualBalance > 0 ? mt5ActualBalance : bal));

  const pnlEl = $('kpi-net-pnl');
  if (pnlEl) {
    pnlEl.textContent = `${netPnl >= 0 ? '+' : ''}${formatMoney(netPnl)}`;
    pnlEl.className = `text-xl sm:text-2xl font-extrabold num-mono ${netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
  }
  setText('kpi-balance', `Saldo: ${formatMoney(bal)}`);
  setText('kpi-winrate', `${winRate.toFixed(1)}%`);
  setText('kpi-wl-count', `${winCount}W / ${lossCount}L (${total} Trade)`);
  setText('kpi-pf', pf.toFixed(2));
  setText('kpi-expectancy', `Exp: ${formatMoney(expectancy)} / trade`);
  setText('kpi-rr', `${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)} R`);
  setText('kpi-avg-winloss', `Avg W: $${avgWin.toFixed(0)} | L: $${avgLoss.toFixed(0)}`);
  setText('kpi-dd', `${maxDdPct.toFixed(2)}%`);
  setText('kpi-streak', `Streak: ${maxWinStreak}W / ${maxLossStreak}L • Disiplin: ${total > 0 ? avgDisc.toFixed(1) : '-'}`);
  setText('radar-discipline-badge', `Disiplin: ${avgDisc.toFixed(1)}/5`);

  const growthPct = startingBalance > 0 ? ((bal - startingBalance) / startingBalance) * 100 : 0;
  const growthEl = $('equity-growth-badge');
  if (growthEl) {
    growthEl.textContent = `${growthPct >= 0 ? '+' : ''}${growthPct.toFixed(2)}%`;
    growthEl.className = growthPct >= 0
      ? 'text-[13px] font-bold num-mono px-2.5 py-1 rounded-lg bg-teal-500/15 text-emerald-300 border border-teal-500/30'
      : 'text-[13px] font-bold num-mono px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30';
  }

  evaluateRiskGuardrail();
  renderDashboardCharts(sortedAsc, eqLabels, eqValues, winCount, lossCount, beCount, winRate, pf, avgR, avgDisc, maxDdPct);
  renderPnlCalendar(sortedAsc);
  renderEdgeInsightsCards(sortedAsc, avgDisc);
}

function renderDashboardCharts(sortedAsc, eqLabels, eqValues, winCount, lossCount, beCount, winRate, pf, avgR, avgDisc, maxDdPct) {
  const pal = getChartPalette();
  const baseScales = {
    x: { ticks: { color: pal.tick, maxTicksLimit: 8, font: { size: 9 } }, grid: { display: false } },
    y: { ticks: { color: pal.tick, font: { size: 9 } }, grid: { color: pal.grid } }
  };

  renderOrUpdateChart('equity', 'equityChart', {
    type: 'line',
    data: {
      labels: eqLabels,
      datasets: [{
        label: 'Ekuitas ($)',
        data: eqValues,
        borderColor: pal.profitLine,
        backgroundColor: pal.profitFill,
        borderWidth: 2,
        fill: true,
        tension: 0.25,
        pointRadius: eqValues.length > 60 ? 0 : 2.5
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: baseScales }
  });

  const dailyMap = new Map();
  const hourArr = new Array(24).fill(0);
  sortedAsc.forEach((t) => {
    const p = Number(t.pnl) || 0;
    const refTs = t.closed_at || t.opened_at || 0;
    const key = getTradingDayKey(new Date(refTs), dayStartHour);
    if (key) dailyMap.set(key, (dailyMap.get(key) || 0) + p);
    const d = new Date(refTs);
    if (!isNaN(d.getTime())) hourArr[d.getHours()] += p;
  });
  const dailyEntries = Array.from(dailyMap.entries()).slice(-20);

  renderOrUpdateChart('dailyPnl', 'dailyPnlChart', {
    type: 'bar',
    data: {
      labels: dailyEntries.map(([k]) => k.slice(5)),
      datasets: [{
        data: dailyEntries.map(([, v]) => Number(v.toFixed(2))),
        backgroundColor: dailyEntries.map(([, v]) => (v >= 0 ? pal.profitBar : pal.lossBar)),
        borderRadius: 4
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: baseScales }
  });

  renderOrUpdateChart('hourly', 'hourlyChart', {
    type: 'bar',
    data: {
      labels: hourArr.map((_, h) => `${String(h).padStart(2, '0')}h`),
      datasets: [{
        data: hourArr.map((v) => Number(v.toFixed(2))),
        backgroundColor: hourArr.map((v) => (v >= 0 ? pal.infoBar : pal.lossBar)),
        borderRadius: 3
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: baseScales }
  });

  renderOrUpdateChart('donut', 'winLossDonut', {
    type: 'doughnut',
    data: {
      labels: ['Win', 'Loss', 'BE'],
      datasets: [{ data: [winCount, lossCount, beCount], backgroundColor: [pal.profitBar, pal.lossBar, 'rgba(148,163,184,0.45)'], borderWidth: 0 }]
    },
    options: { responsive: true, maintainAspectRatio: false, cutout: '64%', plugins: { legend: { display: false } } }
  });

  renderOrUpdateChart('radar', 'radarChart', {
    type: 'radar',
    data: {
      labels: ['Win%', 'PF', 'R:R', 'Disiplin', 'Risiko'],
      datasets: [{
        data: [
          Math.min(100, Math.max(0, winRate)),
          Math.min(100, Math.max(0, pf * 35)),
          Math.min(100, Math.max(0, (avgR + 1) * 35)),
          Math.min(100, Math.max(0, avgDisc * 20)),
          Math.min(100, Math.max(0, 100 - maxDdPct * 4))
        ],
        borderColor: pal.profitLine,
        backgroundColor: pal.profitFill,
        borderWidth: 1.5,
        pointRadius: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        r: { min: 0, max: 100, ticks: { display: false }, pointLabels: { color: pal.tick, font: { size: 9 } }, grid: { color: pal.grid }, angleLines: { color: pal.grid } }
      }
    }
  });
}

function changeCalendarMonth(delta) {
  calendarViewDate = new Date(calendarViewDate.getFullYear(), calendarViewDate.getMonth() + delta, 1);
  renderPnlCalendar(filterTrades(allTrades, { period: 'ALL', symbol: $('filter-symbol')?.value || 'ALL' }));
}

function renderPnlCalendar(trades) {
  const grid = $('calendar-grid');
  if (!grid) return;

  const year = calendarViewDate.getFullYear();
  const month = calendarViewDate.getMonth();
  const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  setText('calendar-month-label', `${monthNames[month]} ${year}`);

  const dayStats = new Map();
  trades.forEach((t) => {
    const key = getTradingDayKey(new Date(t.closed_at || t.opened_at || 0), dayStartHour);
    if (!key) return;
    const cur = dayStats.get(key) || { pnl: 0, count: 0 };
    cur.pnl += Number(t.pnl) || 0;
    cur.count += 1;
    dayStats.set(key, cur);
  });

  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = Array(firstDayOfWeek).fill('<div class="h-12 rounded-lg bg-slate-900/25"></div>');

  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const st = dayStats.get(key);
    if (!st) {
      cells.push(`<div class="h-12 rounded-lg bg-slate-900/45 border border-slate-800/60 p-1 flex flex-col justify-between"><span class="text-xs text-slate-500 num-mono">${d}</span></div>`);
    } else {
      const bgCls = st.pnl >= 0 ? 'bg-teal-500/15 border-teal-500/35 text-emerald-300' : 'bg-rose-500/15 border-rose-500/35 text-rose-300';
      cells.push(`
        <div class="heatmap-cell h-12 rounded-lg border p-1 flex flex-col justify-between ${bgCls}" title="${key}: ${formatMoney(st.pnl)} (${st.count} trade)">
          <div class="flex items-center justify-between text-[13px] opacity-80 num-mono"><span>${d}</span><span>${st.count}x</span></div>
          <div class="text-xs font-bold num-mono truncate">${st.pnl >= 0 ? '+' : ''}${st.pnl.toFixed(0)}</div>
        </div>
      `);
    }
  }
  grid.innerHTML = cells.join('');
}

function renderEdgeInsightsCards(trades, avgDisc) {
  const box = $('edge-insights-container');
  if (!box) return;
  if (!trades.length) {
    box.innerHTML = '<div class="md:col-span-3 text-slate-400">Belum ada data transaksi pada filter aktif.</div>';
    return;
  }

  const setupMap = new Map();
  let offPlanLoss = 0;
  let offPlanCount = 0;

  trades.forEach((t) => {
    const pnl = Number(t.pnl) || 0;
    const setup = t.setup_tag || 'Tanpa Setup';
    const cur = setupMap.get(setup) || { pnl: 0, count: 0 };
    cur.pnl += pnl;
    cur.count += 1;
    setupMap.set(setup, cur);

    if (getTradeRuleCompliance(t).isOffPlan) {
      offPlanCount++;
      if (pnl < 0) offPlanLoss += Math.abs(pnl);
    }
  });

  const bestSetup = Array.from(setupMap.entries()).sort((a, b) => b[1].pnl - a[1].pnl)[0];
  box.innerHTML = `
    <div class="p-3 rounded-xl bg-slate-900/55 border border-slate-700/50 space-y-1">
      <div class="text-sm font-bold text-emerald-300">Setup Paling Menguntungkan</div>
      <p class="text-slate-300">${bestSetup ? `<strong>${escapeHtml(bestSetup[0])}</strong> menghasilkan ${formatMoney(bestSetup[1].pnl)} dari ${bestSetup[1].count} transaksi.` : '-'}</p>
    </div>
    <div class="p-3 rounded-xl bg-slate-900/55 border border-slate-700/50 space-y-1">
      <div class="text-sm font-bold text-rose-300">Dampak Pelanggaran Rules (Off-Plan)</div>
      <p class="text-slate-300">${offPlanCount > 0 ? `${offPlanCount} transaksi Off-Plan menyumbang kerugian sebesar ${formatMoney(offPlanLoss)}.` : '0 pelanggaran Off-Plan terdeteksi pada periode ini.'}</p>
    </div>
    <div class="p-3 rounded-xl bg-slate-900/55 border border-slate-700/50 space-y-1">
      <div class="text-sm font-bold text-cyan-300">Kualitas Eksekusi & Disiplin</div>
      <p class="text-slate-300">Rata-rata skor disiplin berada di angka <strong>${avgDisc.toFixed(1)} / 5.0</strong> dari ${trades.length} transaksi.</p>
    </div>
  `;
}

// ==================== TAB RIWAYAT TRANSAKSI ====================
function toggleConfirmationColumn() {
  showConfirmationColumn = !showConfirmationColumn;
  setText('label-toggle-confirm-col', `Detail Konfirmasi: ${showConfirmationColumn ? 'On' : 'Off'}`);
  renderHistoryTable();
}

function loadMoreHistoryRows() {
  historyVisibleLimit += HISTORY_PAGE_SIZE;
  renderHistoryTable();
}

function renderHistoryTable() {
  const tbody = $('trades-table-body');
  const pagerBar = $('history-pagination-bar');
  if (!tbody) return;

  const filtered = filterTrades(allTrades, {
    period: $('filter-period')?.value || 'ALL',
    symbol: $('filter-symbol')?.value || 'ALL',
    query: $('search-trades')?.value || ''
  }).sort((a, b) => new Date(b.closed_at || b.opened_at || 0) - new Date(a.closed_at || a.opened_at || 0));

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="py-8 text-center text-slate-400">Tidak ada riwayat transaksi yang cocok.</td></tr>';
    pagerBar?.classList.add('hidden');
    return;
  }

  const visibleTrades = filtered.slice(0, historyVisibleLimit);

  tbody.innerHTML = visibleTrades.map((t) => {
    const pnl = Number(t.pnl) || 0;
    const rVal = computeTradeRMultiple(t);
    const meta = parseTradeMeta(t);
    const comp = getTradeRuleCompliance(t);
    const chk = getTradeChecklistSummary(t);
    const isBuy = String(t.side || '').toUpperCase() === 'BUY';
    const isLastActive = lastInteractedTradeId !== null && String(t[TRADE_ID_FIELD]) === String(lastInteractedTradeId);

    const chkPill = chk.status === 'complete'
      ? '<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs">Chk 100%</span>'
      : (chk.status === 'partial'
        ? `<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-xs">Chk ${chk.pct}%</span>`
        : '<span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-xs">No Chk</span>');

    const methodTags = splitTagList(t.setup_tag);
    const isGenericSync = methodTags.length === 1 && ['mt5 auto-sync', 'csv import', 'backup import'].includes(methodTags[0].toLowerCase());
    const methodHtml = methodTags.length
      ? `<div class="text-sm leading-snug ${isGenericSync ? 'text-slate-400 font-medium' : 'text-emerald-400 font-bold'}">${escapeHtml(methodTags.join(', '))}</div>`
      : '<span class="text-slate-500 text-[13px]">-</span>';

    const refTags = splitTagList(meta.refinement);
    const confTags = splitTagList(meta.confirmationType);
    const detailParts = [];
    if (refTags.length) detailParts.push(`<span class="text-[13px] font-semibold text-cyan-300">${escapeHtml(refTags.join(', '))}</span>`);
    if (confTags.length) {
      detailParts.push(confTags.map((tag) => {
        const cls = ['tanpa konfirmasi', 'no confirmation'].includes(tag.toLowerCase()) ? 'text-slate-400 italic' : 'text-amber-300 font-medium';
        return `<span class="text-[13px] ${cls}">${escapeHtml(tag)}</span>`;
      }).join('<span class="text-slate-600 mx-1">,</span>'));
    }

    const detailSub = (showConfirmationColumn && detailParts.length)
      ? `<div class="text-[13px] leading-snug mt-0.5 max-w-[270px]">${detailParts.join('<span class="text-slate-500 mx-1.5">•</span>')}</div>`
      : '';

    return `
      <tr class="${isLastActive ? 'last-active-trade-row transition' : 'hover:bg-slate-800/35 transition'}">
        <td class="py-2.5 px-3 whitespace-nowrap">
          ${formatStackedDateTime(t.closed_at || t.opened_at, t.session_name)}
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="flex items-center gap-1.5">
            <span class="font-bold text-white num-mono">${escapeHtml(t.symbol || '-')}</span>
            <span class="px-1.5 py-0.5 rounded text-xs font-bold ${isBuy ? 'bg-teal-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}">${isBuy ? 'BUY' : 'SELL'}</span>
          </div>
          <div class="text-xs text-slate-400 num-mono mt-0.5">${Number(t.lot_size || 0).toFixed(2)} lot</div>
        </td>
        <td class="py-2.5 px-3 text-center num-mono whitespace-nowrap">
          <div class="inline-flex flex-col items-stretch gap-1 min-w-[104px] bg-slate-900/55 border border-slate-700/45 rounded-lg px-2 py-1 leading-none">
            <div class="flex items-center justify-between gap-2 text-[13px] font-semibold text-slate-200">
              <span class="px-1 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[13px] font-bold tracking-wider">IN</span>
              <span>${t.entry_price ?? '-'}</span>
            </div>
            <div class="flex items-center justify-between gap-2 text-[13px] font-semibold text-slate-200 border-t border-slate-700/40 pt-1">
              <span class="px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[13px] font-bold tracking-wider">OUT</span>
              <span>${t.exit_price ?? '-'}</span>
            </div>
          </div>
        </td>
        <td class="py-2.5 px-3">
          <div class="max-w-[270px]">${methodHtml}</div>
          ${detailSub}
        </td>
        <td class="py-2.5 px-3">
          <div class="text-slate-200 font-medium">${escapeHtml(t.emotion_tag || '-')}</div>
          <div class="flex flex-wrap items-center gap-1 mt-0.5">
            <span class="px-1.5 py-0.5 rounded text-xs font-semibold ${comp.isOffPlan ? 'bg-rose-500/15 text-rose-300' : 'bg-teal-500/15 text-emerald-300'}">${comp.label}</span>
            <span class="text-xs text-slate-400 num-mono">Disc ${getDisciplineScore(t)}/5</span>
            ${chkPill}
          </div>
        </td>
        <td class="py-2.5 px-3 text-center num-mono whitespace-nowrap">
          <div class="inline-flex flex-col items-center justify-center leading-tight">
            <span class="text-sm font-extrabold ${pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${pnl >= 0 ? '+' : ''}${formatMoney(pnl)}</span>
            <span class="mt-0.5 px-1.5 py-0.2 rounded text-xs font-semibold ${rVal >= 0 ? 'bg-teal-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'}">${rVal >= 0 ? '+' : ''}${rVal.toFixed(2)}R</span>
          </div>
        </td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button type="button" data-trade-action="replay" data-trade-id="${escapeHtml(t[TRADE_ID_FIELD])}" title="Chart & Bar Replay" class="p-1.5 rounded-lg bg-slate-800/80 hover:bg-teal-500/20 text-emerald-300 transition"><i data-lucide="play" class="w-3.5 h-3.5"></i></button>
            <button type="button" data-trade-action="edit" data-trade-id="${escapeHtml(t[TRADE_ID_FIELD])}" title="Edit Transaksi" class="p-1.5 rounded-lg bg-slate-800/80 hover:bg-sky-500/20 text-sky-300 transition"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
            <button type="button" data-trade-action="delete" data-trade-id="${escapeHtml(t[TRADE_ID_FIELD])}" title="Hapus Transaksi" class="p-1.5 rounded-lg bg-slate-800/80 hover:bg-rose-500/20 text-rose-300 transition"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (pagerBar) {
    pagerBar.classList.remove('hidden');
    setText('history-page-info', `Menampilkan ${visibleTrades.length} dari ${filtered.length} transaksi`);
    $('btn-load-more-history')?.classList.toggle('hidden', visibleTrades.length >= filtered.length);
  }
  refreshIcons();
}

// ==================== TAB ANALISIS KUANTITATIF (EDGE LAB) ====================
function switchEdgeLabSubTab(subTab) {
  ['strategy', 'checklist', 'engine'].forEach((name) => {
    $(`el-pane-${name}`)?.classList.toggle('hidden', name !== subTab);
  });
  document.querySelectorAll('.el-subtab-btn').forEach((btn) => {
    const active = btn.getAttribute('data-el-subtab') === subTab;
    btn.className = active
      ? 'el-subtab-btn active flex-1 sm:flex-none px-3.5 py-2 rounded-xl font-bold bg-teal-500/20 text-emerald-300 border border-teal-500/35 transition flex items-center justify-center gap-1.5'
      : 'el-subtab-btn flex-1 sm:flex-none px-3.5 py-2 rounded-xl font-semibold text-slate-400 hover:text-white transition flex items-center justify-center gap-1.5';
  });
  refreshIcons();
}

function resetEdgeLabFilters() {
  ['el-period', 'el-symbol', 'el-setup', 'el-confirm', 'el-session', 'el-rule', 'el-trend'].forEach((id) => {
    if ($(id)) $(id).value = 'ALL';
  });
  renderEdgeLab();
}

function getEdgeLabFilteredTrades() {
  return filterTrades(allTrades, {
    period: $('el-period')?.value || 'ALL',
    symbol: $('el-symbol')?.value || 'ALL',
    setup: $('el-setup')?.value || 'ALL',
    confirm: $('el-confirm')?.value || 'ALL',
    session: $('el-session')?.value || 'ALL',
    ruleStatus: $('el-rule')?.value || 'ALL',
    trendAlign: $('el-trend')?.value || 'ALL'
  });
}

function formatPipsSubHtml(pipsSum, pipsCount) {
  if (!pipsCount) return '';
  const avgP = pipsSum / pipsCount;
  const pCls = avgP >= 0 ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-rose-700 dark:text-rose-300 font-semibold';
  return `<div class="text-[13px] ${pCls} mt-0.5">${avgP >= 0 ? '+' : ''}${avgP.toFixed(1)}p <span class="text-slate-600 dark:text-slate-400 font-normal">(${pipsSum >= 0 ? '+' : ''}${pipsSum.toFixed(0)}p)</span></div>`;
}

function renderBreakdownRows(tbodyId, rowsMap, mode = 'avgR', showPips = false) {
  const tbody = $(tbodyId);
  if (!tbody) return;
  const entries = Array.from(rowsMap.entries()).sort((a, b) => b[1].pnl - a[1].pnl);
  if (!entries.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-3 text-center text-slate-400">Belum ada data</td></tr>';
    return;
  }

  tbody.innerHTML = entries.map(([label, st]) => {
    const wl = (st.wins || 0) + (st.losses || 0);
    const wrText = wl > 0 ? `${((st.wins / wl) * 100).toFixed(1)}%` : '-';
    const avgR = st.count > 0 ? st.rSum / st.count : 0;
    const thirdCol = mode === 'exp'
      ? formatMoney(st.count > 0 ? st.pnl / st.count : 0)
      : (mode === 'pf'
        ? (st.grossLoss > 0 ? st.grossProfit / st.grossLoss : (st.grossProfit > 0 ? 9.99 : 0)).toFixed(2)
        : `${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R`);

    const pipsSub = (showPips && mode === 'avgR') ? formatPipsSubHtml(st.pipsSum, st.pipsCount) : '';

    return `
      <tr>
        <td class="py-2.5 pl-1 pr-2.5 font-medium text-slate-200">${escapeHtml(label)}</td>
        <td class="py-2.5 px-2 text-right num-mono text-slate-300 whitespace-nowrap">${st.count}</td>
        <td class="py-2.5 px-2 text-right num-mono text-slate-200 whitespace-nowrap">${wrText}</td>
        <td class="py-2.5 px-2 text-right num-mono text-cyan-300 whitespace-nowrap">${thirdCol}${pipsSub}</td>
        <td class="py-2.5 pl-2 pr-3 text-right num-mono font-bold whitespace-nowrap ${st.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${st.pnl >= 0 ? '+' : ''}${formatMoney(st.pnl)}</td>
      </tr>
    `;
  }).join('');
}

function toggleShowAllMissedChecklistItems() {
  showAllMissedChecklistItems = !showAllMissedChecklistItems;
  renderChecklistAnalyticsTables(lastEdgeLabTradesSnapshot);
}

function renderChecklistAnalyticsTables(trades) {
  const total = trades.length;
  let filledCount = 0;
  let scoreSum = 0;

  const statusMap = new Map([
    ['Complete (100%)', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }],
    ['Partial (Sebagian)', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }],
    ['Not Filled (Kosong)', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }]
  ]);

  const scoreTierMap = new Map([
    ['90% - 100%', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }],
    ['60% - 89%', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }],
    ['1% - 59%', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }],
    ['0% (Tanpa Checklist)', { count: 0, wins: 0, losses: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0 }]
  ]);

  const categoryMap = new Map();
  const missedItemMap = new Map();

  trades.forEach((t) => {
    const pnl = Number(t.pnl) || 0;
    const r = computeTradeRMultiple(t);
    const chk = getTradeChecklistSummary(t);
    const cls = classifyTradeOutcome(t, 0.1);

    if (chk.status !== 'not_filled') {
      filledCount++;
      scoreSum += chk.pct;
    }

    const sKey = chk.status === 'complete' ? 'Complete (100%)' : (chk.status === 'partial' ? 'Partial (Sebagian)' : 'Not Filled (Kosong)');
    const sObj = statusMap.get(sKey);
    sObj.count++;
    if (cls.outcome === 'WIN') sObj.wins++;
    else if (cls.outcome === 'LOSS') sObj.losses++;
    sObj.rSum += r;
    sObj.pnl += pnl;
    if (pnl > 0) sObj.grossProfit += pnl;
    else if (pnl < 0) sObj.grossLoss += Math.abs(pnl);

    const tierKey = chk.status === 'not_filled' ? '0% (Tanpa Checklist)' : (chk.pct >= 90 ? '90% - 100%' : (chk.pct >= 60 ? '60% - 89%' : '1% - 59%'));
    const tObj = scoreTierMap.get(tierKey);
    tObj.count++;
    if (cls.outcome === 'WIN') tObj.wins++;
    else if (cls.outcome === 'LOSS') tObj.losses++;
    tObj.rSum += r;
    tObj.pnl += pnl;
    if (pnl > 0) tObj.grossProfit += pnl;
    else if (pnl < 0) tObj.grossLoss += Math.abs(pnl);

    if (chk.items.length > 0) {
      const perCat = new Map();
      chk.items.forEach((it) => {
        const cat = it.category || 'Umum';
        const cStat = perCat.get(cat) || { total: 0, checked: 0 };
        cStat.total++;
        if (it.checked) cStat.checked++;
        perCat.set(cat, cStat);

        if (!it.checked) {
          const lbl = it.label || it.id || 'Item';
          const cur = missedItemMap.get(lbl) || { missed: 0, losses: 0, pnl: 0 };
          cur.missed++;
          if (pnl < 0) cur.losses++;
          cur.pnl += pnl;
          missedItemMap.set(lbl, cur);
        }
      });

      perCat.forEach((cStat, catName) => {
        const agg = categoryMap.get(catName) || { filledTrades: 0, fullCount: 0, fullWins: 0, fullPnl: 0, partCount: 0, partWins: 0, partPnl: 0 };
        agg.filledTrades++;
        if (cStat.checked === cStat.total) {
          agg.fullCount++; if (pnl > 0) agg.fullWins++; agg.fullPnl += pnl;
        } else {
          agg.partCount++; if (pnl > 0) agg.partWins++; agg.partPnl += pnl;
        }
        categoryMap.set(catName, agg);
      });
    }
  });

  setText('chk-analytics-coverage', `Terisi: ${filledCount}/${total} (${total > 0 ? Math.round((filledCount / total) * 100) : 0}%)`);
  setText('chk-analytics-avg-score', `Avg Skor: ${filledCount > 0 ? Math.round(scoreSum / filledCount) : 0}%`);

  renderBreakdownRows('breakdown-checklist-body', statusMap, 'avgR');
  renderBreakdownRows('breakdown-checklist-score-body', scoreTierMap, 'avgR');

  const catBody = $('breakdown-checklist-category-body');
  if (catBody) {
    const catEntries = Array.from(categoryMap.entries());
    catBody.innerHTML = !catEntries.length
      ? '<tr><td colspan="5" class="py-3 text-center text-slate-400">Belum ada detail kategori checklist pada sampel</td></tr>'
      : catEntries.map(([catName, st]) => {
          const winFull = st.fullCount > 0 ? `${Math.round((st.fullWins / st.fullCount) * 100)}%` : '-';
          const winPart = st.partCount > 0 ? `${Math.round((st.partWins / st.partCount) * 100)}%` : '-';
          const diffPnl = st.fullPnl - st.partPnl;
          return `
            <tr>
              <td class="py-2 font-medium text-slate-200">${escapeHtml(catName)}</td>
              <td class="py-2 text-right num-mono text-slate-300">${st.filledTrades}</td>
              <td class="py-2 text-right num-mono text-emerald-300">${winFull}</td>
              <td class="py-2 text-right num-mono text-amber-300">${winPart}</td>
              <td class="py-2 text-right num-mono font-bold ${diffPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${diffPnl >= 0 ? '+' : ''}${formatMoney(diffPnl)}</td>
            </tr>
          `;
        }).join('');
  }

  const missedBody = $('breakdown-checklist-missed-body');
  const toggleMissedBtn = $('btn-toggle-missed-items');
  if (missedBody) {
    const sortedMissed = Array.from(missedItemMap.entries()).sort((a, b) => b[1].missed - a[1].missed);
    if (!sortedMissed.length) {
      missedBody.innerHTML = '<tr><td colspan="4" class="py-3 text-center text-slate-400">Belum ada butir checklist yang terlewat</td></tr>';
      toggleMissedBtn?.classList.add('hidden');
    } else {
      if (toggleMissedBtn) {
        toggleMissedBtn.classList.toggle('hidden', sortedMissed.length <= 5);
        toggleMissedBtn.textContent = showAllMissedChecklistItems ? 'Tampilkan Ringkas' : `Lihat Semua (${sortedMissed.length})`;
      }
      const rowsToShow = showAllMissedChecklistItems ? sortedMissed : sortedMissed.slice(0, 5);
      missedBody.innerHTML = rowsToShow.map(([lbl, st]) => `
        <tr>
          <td class="py-2 text-slate-200">${escapeHtml(lbl)}</td>
          <td class="py-2 text-right num-mono">${st.missed}x</td>
          <td class="py-2 text-right num-mono text-amber-300">${st.missed > 0 ? Math.round((st.losses / st.missed) * 100) : 0}%</td>
          <td class="py-2 text-right num-mono font-bold ${st.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${formatMoney(st.pnl)}</td>
        </tr>
      `).join('');
    }
  }
}

function renderMultiMethodPointsSection(trades) {
  const tbody = $('breakdown-multi-method-points-body');
  const map = new Map();

  (Array.isArray(trades) ? trades : []).forEach((t) => {
    const methods = [...new Set(splitTagList(t.setup_tag))];
    if (!methods.length) return;

    const cls = classifyTradeOutcome(t, 0.1);
    const pips = computeTradePips(t);
    methods.forEach((m) => {
      const cur = map.get(m) || { method: m, trades: 0, wins: 0, losses: 0, bep: 0, points: 0, pipsSum: 0, pipsCount: 0 };
      cur.trades++;
      if (cls.outcome === 'WIN') cur.wins++;
      else if (cls.outcome === 'LOSS') cur.losses++;
      else cur.bep++;
      cur.points += cls.pointDelta;
      if (pips !== null && Number.isFinite(pips)) {
        cur.pipsSum += pips;
        cur.pipsCount++;
      }
      map.set(m, cur);
    });
  });

  if (!tbody) return Array.from(map.values());
  const rows = Array.from(map.values()).sort((a, b) => b.points - a.points || b.wins - a.wins);

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-3 text-center text-slate-400">Belum ada data metode pada sampel</td></tr>';
    return rows;
  }

  tbody.innerHTML = rows.map((r) => {
    const ptCls = r.points > 0 ? 'text-emerald-400 font-extrabold' : (r.points < 0 ? 'text-rose-400 font-extrabold' : 'text-slate-300 font-bold');
    const denom = r.wins + r.losses;
    const wr = denom > 0 ? ((r.wins / denom) * 100).toFixed(1) : '0.0';
    return `
      <tr>
        <td class="py-2.5 pl-1 pr-2.5 font-semibold text-white">${escapeHtml(r.method)}</td>
        <td class="py-2.5 px-2 text-right num-mono text-slate-300 whitespace-nowrap">${r.trades}</td>
        <td class="py-2.5 px-2.5 text-right num-mono text-[13px] whitespace-nowrap"><span class="text-emerald-300">${r.wins}W</span> / <span class="text-slate-300">${r.bep}BE</span> / <span class="text-rose-300">${r.losses}L</span></td>
        <td class="py-2.5 px-2.5 text-right num-mono text-sky-700 dark:text-cyan-300 font-semibold whitespace-nowrap">${denom > 0 ? wr + '%' : '-'}${formatPipsSubHtml(r.pipsSum, r.pipsCount)}</td>
        <td class="py-2.5 pl-2.5 pr-3 text-right num-mono whitespace-nowrap ${ptCls}">${r.points > 0 ? '+' : ''}${r.points}</td>
      </tr>
    `;
  }).join('');

  return rows;
}


let comboSampleFilters = { teruji: true, awal: true, small: false };
let lastComboSortedEntries = [];

function syncComboSampleFilterButtons() {
  const wrap = $('combo-sample-filters');
  if (!wrap) return;
  const styles = {
    teruji: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40',
    awal: 'bg-sky-500/20 text-sky-700 dark:text-cyan-300 border border-sky-500/40',
    small: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40'
  };
  const inactiveCls = 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent opacity-65';
  wrap.querySelectorAll('button[data-tier]').forEach((btn) => {
    const tier = btn.getAttribute('data-tier');
    const isOn = Boolean(comboSampleFilters[tier]);
    btn.className = `px-2 py-0.5 rounded-lg font-semibold transition ${isOn ? styles[tier] : inactiveCls}`;
  });
}

function toggleComboSampleFilter(tier) {
  if (!(tier in comboSampleFilters)) return;
  comboSampleFilters[tier] = !comboSampleFilters[tier];
  syncComboSampleFilterButtons();
  renderComboMatrixRows();
}

function renderComboMatrixRows() {
  const comboBody = $('breakdown-combo-mrf-body');
  const filtered = lastComboSortedEntries.filter(([, st]) => {
    if (st.count >= 10) return comboSampleFilters.teruji;
    if (st.count >= 5) return comboSampleFilters.awal;
    return comboSampleFilters.small;
  });

  setText('el-combo-winrate-summary', `Kombinasi: ${filtered.length}/${lastComboSortedEntries.length}`);
  if (!comboBody) return;

  if (!lastComboSortedEntries.length) {
    comboBody.innerHTML = '<tr><td colspan="7" class="py-3 text-center text-slate-400">Belum ada data</td></tr>';
    return;
  }
  if (!filtered.length) {
    comboBody.innerHTML = '<tr><td colspan="7" class="py-4 text-center text-slate-400">Tidak ada kombinasi pada filter sampel yang dipilih. Aktifkan Teruji, Awal, atau Sampel &lt;5 di atas.</td></tr>';
    return;
  }

  comboBody.innerHTML = filtered.map(([key, st]) => {
    const [m, ref, c] = key.split('|||');
    const denom = st.wins + st.losses;
    const wr = denom > 0 ? (st.wins / denom) * 100 : 0;
    const avgR = st.count > 0 ? st.rSum / st.count : 0;
    const expUsd = st.count > 0 ? st.pnl / st.count : 0;
    const sampleBadge = st.count >= 10
      ? '<div class="text-[13px] font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">Teruji</div>'
      : (st.count >= 5
        ? '<div class="text-[13px] font-semibold text-sky-700 dark:text-cyan-300 mt-0.5">Awal</div>'
        : '<div class="text-[13px] font-semibold text-amber-700 dark:text-amber-300 mt-0.5">Sampel &lt;5</div>');
    const maeSub = st.maeCount > 0
      ? `<div class="text-[13px] font-normal text-slate-600 dark:text-slate-400 mt-0.5">MAE ${(st.maeSum / st.maeCount).toFixed(2)}R</div>`
      : '';
    return `
      <tr>
        <td class="py-2.5 pl-1 pr-2.5 font-bold text-slate-900 dark:text-white">${escapeHtml(m)}</td>
        <td class="py-2.5 px-2.5 text-sky-700 dark:text-cyan-300 font-medium">${escapeHtml(ref)}</td>
        <td class="py-2.5 px-2.5 text-slate-700 dark:text-slate-300">${escapeHtml(c)}</td>
        <td class="py-2.5 px-2.5 text-right num-mono whitespace-nowrap">${st.count}${sampleBadge}</td>
        <td class="py-2.5 px-2.5 text-right num-mono font-bold whitespace-nowrap">${wr.toFixed(1)}%${maeSub}</td>
        <td class="py-2.5 px-2.5 text-right num-mono whitespace-nowrap">${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R${st.pipsCount > 0 ? `<div class="text-[13px] font-semibold ${st.pipsSum >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'} mt-0.5">${(st.pipsSum / st.pipsCount) >= 0 ? '+' : ''}${(st.pipsSum / st.pipsCount).toFixed(1)}p <span class="text-slate-600 dark:text-slate-400 font-normal">(${st.pipsSum >= 0 ? '+' : ''}${st.pipsSum.toFixed(0)}p)</span></div>` : ''}</td>
        <td class="py-2.5 pl-2.5 pr-3 text-right num-mono font-bold whitespace-nowrap ${st.pnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}">${formatMoney(st.pnl)}<div class="text-[13px] font-medium text-slate-600 dark:text-slate-400 mt-0.5">Exp ${expUsd >= 0 ? '+' : ''}${formatMoney(expUsd)}</div></td>
      </tr>
    `;
  }).join('');
}

function renderEdgeLab() {
  const trades = getEdgeLabFilteredTrades();
  lastEdgeLabTradesSnapshot = trades;
  const total = trades.length;
  setText('el-sample-info', `Sampel Analisis: ${total} transaksi`);

  let netPnl = 0, winCount = 0, lossCount = 0, beCount = 0, grossProfit = 0, grossLoss = 0;
  let discSum = 0, durSum = 0, durCount = 0, onPlanCount = 0;
  let planRSum = 0, planRCount = 0, realRSum = 0, realRWithPlanSum = 0;
  let maeSum = 0, mfeSum = 0, maeMfeCount = 0;

  const rArr = [];
  const maps = {
    setup: new Map(), confirm: new Map(), combo: new Map(),
    session: new Map(), day: new Map(), adherence: new Map(),
    emotion: new Map(), news: new Map()
  };

  const addStat = (mapObj, key, pnl, r, outcome, pips = null, maeVal = null) => {
    const cur = mapObj.get(key) || { count: 0, wins: 0, losses: 0, bep: 0, rSum: 0, pnl: 0, grossProfit: 0, grossLoss: 0, pipsSum: 0, pipsCount: 0, maeSum: 0, maeCount: 0 };
    cur.count++;
    if (outcome === 'WIN') cur.wins++;
    else if (outcome === 'LOSS') cur.losses++;
    else cur.bep++;

    if (pnl > 0) cur.grossProfit += pnl;
    else if (pnl < 0) cur.grossLoss += Math.abs(pnl);

    cur.rSum += r;
    cur.pnl += pnl;
    if (pips !== null && Number.isFinite(pips)) {
      cur.pipsSum += pips;
      cur.pipsCount++;
    }
    if (maeVal !== null && Number.isFinite(maeVal)) {
      cur.maeSum += maeVal;
      cur.maeCount++;
    }
    mapObj.set(key, cur);
  };

  const dayLabels = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

  trades.forEach((t) => {
    const pnl = Number(t.pnl) || 0;
    const r = computeTradeRMultiple(t);
    const meta = parseTradeMeta(t);
    const comp = getTradeRuleCompliance(t);
    const planR = computeTradePlannedRR(t);
    const cls = classifyTradeOutcome(t, 0.1);
    const pips = computeTradePips(t);

    netPnl += pnl;
    if (cls.outcome === 'WIN') {
      winCount++;
      if (pnl > 0) grossProfit += pnl;
    } else if (cls.outcome === 'LOSS') {
      lossCount++;
      if (pnl < 0) grossLoss += Math.abs(pnl);
    } else {
      beCount++;
      if (pnl > 0) grossProfit += pnl;
      else if (pnl < 0) grossLoss += Math.abs(pnl);
    }

    rArr.push(r);
    realRSum += r;
    discSum += getDisciplineScore(t);
    if (!comp.isOffPlan) onPlanCount++;
    if (planR > 0) { planRSum += planR; realRWithPlanSum += r; planRCount++; }
    if (meta.maeR !== null && meta.maeR !== '' && meta.mfeR !== null && meta.mfeR !== '' && Number.isFinite(Number(meta.maeR)) && Number.isFinite(Number(meta.mfeR))) {
      maeSum += Number(meta.maeR);
      mfeSum += Number(meta.mfeR);
      maeMfeCount++;
    }

    const dur = getTradeDurationMinutes(t);
    if (dur > 0) { durSum += dur; durCount++; }

    const setupName = t.setup_tag || 'Tanpa Setup';
    const refName = meta.refinement || '-';
    const confName = meta.confirmationType || 'Tanpa Konfirmasi';

    addStat(maps.setup, setupName, pnl, r, cls.outcome, pips);
    addStat(maps.confirm, `${refName} | ${confName}`, pnl, r, cls.outcome, pips);
    const validMaeR = (meta.maeR !== null && meta.maeR !== '' && Number.isFinite(Number(meta.maeR))) ? Number(meta.maeR) : null;
    addStat(maps.combo, `${setupName}|||${refName}|||${confName}`, pnl, r, cls.outcome, pips, validMaeR);
    addStat(maps.session, t.session_name || 'Unknown', pnl, r, cls.outcome);

    const dObj = new Date(t.opened_at || t.closed_at || 0);
    if (!isNaN(dObj.getTime())) addStat(maps.day, dayLabels[dObj.getDay()], pnl, r, cls.outcome);

    const rawEmo = String(t.emotion_tag || '').trim();
    const normEmo = !rawEmo
      ? 'Netral'
      : (rawEmo.toLowerCase() === 'fomo' ? 'FOMO' : (rawEmo.toLowerCase() === 'revenge' ? 'Revenge' : rawEmo));
    addStat(maps.adherence, comp.label, pnl, r, cls.outcome);
    addStat(maps.emotion, normEmo, pnl, r, cls.outcome);
    addStat(maps.news, meta.newsImpact || 'Normal', pnl, r, cls.outcome);
  });

  const avgDisc = total > 0 ? discSum / total : 0;
  const adherencePct = total > 0 ? (onPlanCount / total) * 100 : 100;
  const avgRealR = total > 0 ? realRSum / total : 0;
  const avgPlanR = planRCount > 0 ? planRSum / planRCount : 0;
  const avgRealRWithPlan = planRCount > 0 ? realRWithPlanSum / planRCount : 0;
  const wlTotal = winCount + lossCount;

  setText('el-kpi-pnl', `${netPnl >= 0 ? '+' : ''}${formatMoney(netPnl)}`);
  setText('el-kpi-wr', `${(wlTotal > 0 ? (winCount / wlTotal) * 100 : 0).toFixed(1)}%`);
  setText('el-kpi-pf', (grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? 9.99 : 0)).toFixed(2));
  setText('el-kpi-discipline', `${avgDisc.toFixed(1)}/5`);
  setText('el-kpi-duration', formatDurationHuman(durCount > 0 ? Math.round(durSum / durCount) : 0));

  const stdR = rArr.length > 1 ? Math.sqrt(rArr.reduce((acc, x) => acc + Math.pow(x - avgRealR, 2), 0) / (rArr.length - 1)) : 0;
  const sqn = stdR > 0 ? (avgRealR / stdR) * Math.sqrt(rArr.length) : 0;
  const sharpe = stdR > 0 ? avgRealR / stdR : 0;
  const negR = rArr.filter((x) => x < 0);
  const downStd = negR.length > 0 ? Math.sqrt(negR.reduce((acc, x) => acc + x * x, 0) / negR.length) : 0;
  const sortino = downStd > 0 ? avgRealR / downStd : sharpe;

  setText('el-sqn-val', sqn.toFixed(2));
  setText('el-sqn-grade', sqn >= 2.5 ? 'Sistem Sangat Kuat' : (sqn >= 1.6 ? 'Sistem Baik' : 'Perlu Optimasi'));
  setText('el-sharpe-val', sharpe.toFixed(2));
  setText('el-sortino-val', `Sortino: ${sortino.toFixed(2)}`);
  setText('el-adherence-val', total > 0 ? `${adherencePct.toFixed(0)}%` : '-');
  if (planRCount > 0) {
    setText('el-rr-leakage-val', `${(avgPlanR - avgRealRWithPlan).toFixed(2)} R`);
    setText('el-rr-plan-vs-real', `Plan ${avgPlanR.toFixed(1)}R → Real ${avgRealRWithPlan.toFixed(1)}R`);
  } else {
    setText('el-rr-leakage-val', '-');
    setText('el-rr-plan-vs-real', 'Belum ada Plan R:R');
  }

  if (maeMfeCount > 0) {
    setText('el-mae-mfe-val', `${(maeSum / maeMfeCount).toFixed(2)}R / ${(mfeSum / maeMfeCount).toFixed(2)}R`);
    setText('el-left-on-table', `Dari ${maeMfeCount} trade terisi`);
  } else {
    setText('el-mae-mfe-val', '- / -');
    setText('el-left-on-table', 'Isi MAE/MFE di form');
  }

  lastComboSortedEntries = Array.from(maps.combo.entries()).sort((a, b) => {
    const aValid = a[1].count >= 5 ? 1 : 0;
    const bValid = b[1].count >= 5 ? 1 : 0;
    if (aValid !== bValid) return bValid - aValid;
    return b[1].pnl - a[1].pnl;
  });
  syncComboSampleFilterButtons();
  renderComboMatrixRows();

  renderBreakdownRows('breakdown-setup-body', maps.setup, 'avgR', true);
  if (typeof renderMultiMethodPointsSection === 'function') {
    renderMultiMethodPointsSection(trades);
  }
  renderBreakdownRows('breakdown-confirm-body', maps.confirm, 'avgR');
  renderBreakdownRows('breakdown-session-body', maps.session, 'exp');
  renderBreakdownRows('breakdown-day-body', maps.day, 'pf');
  renderBreakdownRows('breakdown-adherence-body', maps.adherence, 'avgR');
  renderBreakdownRows('breakdown-emotion-body', maps.emotion, 'avgR');
  renderBreakdownRows('breakdown-news-body', maps.news, 'avgR');

  renderChecklistAnalyticsTables(trades);
  renderEdgeLabChartsAndRules(trades, rArr, adherencePct, avgDisc);
}

function renderEdgeLabChartsAndRules(trades, rArr, adherencePct, avgDisc) {
  const pal = getChartPalette();
  const sortedAsc = [...trades].sort((a, b) => new Date(a.closed_at || a.opened_at || 0) - new Date(b.closed_at || b.opened_at || 0));

  let bal = startingBalance;
  let peak = startingBalance;
  let maxDdUsd = 0;
  const ddLabels = [];
  const ddVals = [];

  sortedAsc.forEach((t, i) => {
    bal += Number(t.pnl) || 0;
    if (bal > peak) peak = bal;
    const ddUsd = peak > bal ? (peak - bal) : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    const dd = peak > 0 ? -(ddUsd / peak) * 100 : 0;
    ddLabels.push(`#${i + 1}`);
    ddVals.push(Number(dd.toFixed(2)));
  });

  const netPnl = sortedAsc.reduce((a, t) => a + (Number(t.pnl) || 0), 0);
  setText('el-recovery-val', (maxDdUsd > 0 ? netPnl / maxDdUsd : 0).toFixed(2));

  const wins = sortedAsc.filter((t) => classifyTradeOutcome(t, 0.1).outcome === 'WIN');
  const losses = sortedAsc.filter((t) => classifyTradeOutcome(t, 0.1).outcome === 'LOSS');
  const wlCount = wins.length + losses.length;
  const wr = wlCount > 0 ? wins.length / wlCount : 0;
  const avgW = wins.length > 0 ? wins.reduce((a, t) => a + Number(t.pnl), 0) / wins.length : 0;
  const avgL = losses.length > 0 ? Math.abs(losses.reduce((a, t) => a + Number(t.pnl), 0)) / losses.length : 0;
  const winLossRatio = avgL > 0 ? avgW / avgL : 0;
  const kellyPct = winLossRatio > 0 ? Math.max(0, (wr - (1 - wr) / winLossRatio) * 100) : 0;
  setText('el-kelly-val', `Half-Kelly: ${(kellyPct / 2).toFixed(1)}%`);

  const baseScales = {
    x: { ticks: { color: pal.tick, maxTicksLimit: 8, font: { size: 9 } }, grid: { display: false } },
    y: { ticks: { color: pal.tick, font: { size: 9 } }, grid: { color: pal.grid } }
  };

  renderOrUpdateChart('elDd', 'elDrawdownChart', {
    type: 'line',
    data: {
      labels: ddLabels,
      datasets: [{ data: ddVals, borderColor: pal.lossBar, backgroundColor: 'rgba(225, 29, 72, 0.14)', fill: true, borderWidth: 1.8, pointRadius: 0 }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: baseScales }
  });

  const counts = [0, 0, 0, 0, 0, 0];
  rArr.forEach((r) => {
    if (r < -2) counts[0]++;
    else if (r < -1) counts[1]++;
    else if (r < 0) counts[2]++;
    else if (r < 1) counts[3]++;
    else if (r < 2) counts[4]++;
    else counts[5]++;
  });

  renderOrUpdateChart('elDist', 'elDistChart', {
    type: 'bar',
    data: {
      labels: ['<-2R', '-2..-1R', '-1..0R', '0..1R', '1..2R', '>2R'],
      datasets: [{ data: counts, backgroundColor: [pal.lossBar, pal.lossBar, pal.lossBar, pal.infoBar, pal.profitBar, pal.profitBar], borderRadius: 4 }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: baseScales }
  });

  const rules = [];
  if (adherencePct < 85 && trades.length >= 3) {
    rules.push({
      title: 'Perketat Kepatuhan Rules (Off-Plan Terdeteksi)',
      desc: `Tingkat kepatuhan Anda saat ini ${adherencePct.toFixed(0)}%. Hindari entry FOMO/Revenge di luar kriteria setup.`
    });
  }
  if (avgDisc < 3.8 && trades.length >= 3) {
    rules.push({
      title: 'Tingkatkan Skor Disiplin Eksekusi',
      desc: `Rata-rata skor disiplin berada di ${avgDisc.toFixed(1)}/5. Pastikan SL dan ukuran lot sudah dikunci sebelum entry.`
    });
  }
  if (trades.length < 3) {
    rules.push({
      title: 'Sampel Belum Cukup untuk Rule Engine',
      desc: `Butuh minimal 3 transaksi untuk analisis rekomendasi. Saat ini ${trades.length} transaksi.`
    });
  } else if (!rules.length) {
    rules.push({
      title: 'Disiplin Eksekusi Terjaga Baik',
      desc: 'Pertahankan konsistensi ukuran risiko per transaksi dan evaluasi rutin setiap akhir pekan.'
    });
  }

  setText('el-rule-engine-badge', `${rules.length} Rekomendasi Aktif`);
  const ruleList = $('el-rule-engine-list');
  if (ruleList) {
    ruleList.innerHTML = rules.map((r) => `
      <div class="p-3.5 rounded-xl bg-slate-900/55 border border-slate-700/50 space-y-1">
        <div class="font-bold text-amber-300">${escapeHtml(r.title)}</div>
        <p class="text-slate-300">${escapeHtml(r.desc)}</p>
      </div>
    `).join('');
  }
}
// ==================== AUTO-MATCHING PRE-ENTRY CHECKLIST ====================
function getIgnoredTradeIdsSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYS.IGNORED_SYNC) || '[]');
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch (e) {
    return new Set();
  }
}

function extractPlannedEntryFromChecklist(chk) {
  if (!chk) return null;
  const direct = Number(chk.planned_entry_price ?? chk.entry_price);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const m = String(chk.plan_note || '').match(/(?:\bentry\b|\bdi\b|@|\bharga\b)\s*[:=@]?\s*([0-9]+(?:\.[0-9]+)?)/i);
  const parsed = m ? parseFloat(m[1]) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

const MATCH_MODE_CONFIG = {
  scalp:    { behindMin: 10, aheadMin: 60,    expiryMin: 180,   layerSpanMin: 30    },
  intraday: { behindMin: 180, aheadMin: 1440, expiryMin: 2880,  layerSpanMin: 240   },
  swing:    { behindMin: 60, aheadMin: 1440,  expiryMin: 4320,  layerSpanMin: 1440  },
  position: { behindMin: 60, aheadMin: 10080, expiryMin: 20160, layerSpanMin: 20160 }
};
const SCORE_MIN_CANDIDATE = 58;
const SCORE_MIN_SUGGEST   = 45;
const MATCH_WEIGHTS = { price: 40, sl: 15, tp: 15, time: 30 };

function getTradeOpenMs(tr) {
  const om = Number(tr?.open_ms);
  if (Number.isFinite(om) && om > 0) return om;
  const raw = tr?.opened_at || tr?.closed_at || tr?.created_at;
  const ms = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function getChecklistCreatedMs(chk) {
  const cm = Number(chk?.created_ms);
  if (Number.isFinite(cm) && cm > 0) return cm;
  const ms = chk?.created_at ? new Date(chk.created_at).getTime() : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function aggregateDealsToPositions(deals) {
  if (!Array.isArray(deals) || !deals.length) return [];
  const groups = new Map();
  for (const d of deals) {
    if (!d) continue;
    const entry = String(d.entry || '').toUpperCase();
    const status = String(d.status || 'FILLED').toUpperCase();
    const dtype = String(d.type || '').toLowerCase();
    if (entry && entry !== 'DEAL_ENTRY_IN' && entry !== 'DEAL_ENTRY_INOUT') continue;
    if (status && status !== 'FILLED') continue;
    if (dtype === 'balance' || dtype === 'credit') continue;
    const key = d.position_id ?? d.order_id ?? d.ticket;
    if (key === undefined || key === null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  const positions = [];
  for (const [positionId, list] of groups.entries()) {
    list.sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
    const totalVol = list.reduce((s, d) => s + (Number(d.volume) || 0), 0);
    const vwap = totalVol > 0
      ? list.reduce((s, d) => s + (Number(d.price) || 0) * (Number(d.volume) || 0), 0) / totalVol
      : (Number(list[0].price) || 0);
    const openMs = Math.min(...list.map(d => Number(d.time) || 0));
    const closeMs = Math.max(...list.map(d => Number(d.time) || 0));
    positions.push({
      position_id: positionId,
      account_id: list[0].account_id || '',
      symbol: normalizeBrokerSymbol(list[0].symbol || ''),
      side: String(list[0].type || list[0].side || '').toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
      lot_size: Number(totalVol.toFixed(4)),
      entry_price: Number(vwap.toFixed(5)),
      open_ms: openMs,
      close_ms: closeMs,
      sl: list[list.length - 1].sl ?? null,
      tp: list[list.length - 1].tp ?? null,
      comment: list[0].comment ?? '',
      deal_count: list.length
    });
  }
  return positions;
}

function getChecklistLayerConfig(chk) {
  let m = chk?.meta;
  if (typeof m === 'string') {
    try { m = JSON.parse(m); } catch (_) { m = {}; }
  }
  if (!m || typeof m !== 'object') m = {};
  const maxLayers = Math.max(1, Math.min(20, Math.round(Number(m.max_layers) || 1)));
  const mode = MATCH_MODE_CONFIG[m.mode] ? m.mode : 'intraday';
  const modeDefaults = MATCH_MODE_CONFIG[mode];
  const rMinRaw = Number(m.entry_range_min);
  const rMaxRaw = Number(m.entry_range_max);
  let rangeMin = (Number.isFinite(rMinRaw) && rMinRaw > 0) ? rMinRaw : null;
  let rangeMax = (Number.isFinite(rMaxRaw) && rMaxRaw > 0) ? rMaxRaw : null;
  if (rangeMin !== null && rangeMax !== null && rangeMin > rangeMax) {
    const tmp = rangeMin;
    rangeMin = rangeMax;
    rangeMax = tmp;
  }
  return {
    maxLayers,
    mode,
    maxBehindMin: Number(m.max_behind_min) || modeDefaults.behindMin,
    maxAheadMin: Number(m.max_ahead_min) || modeDefaults.aheadMin,
    maxExpiryMin: Number(m.max_expiry_min) || modeDefaults.expiryMin,
    maxLayerSpanMin: Number(m.max_layer_span_min) || modeDefaults.layerSpanMin,
    rangeMin,
    rangeMax,
    entryRangeMarginPct: Number.isFinite(Number(m.entry_range_margin_pct)) ? Number(m.entry_range_margin_pct) : 0.05,
    correlationToken: String(m.correlation_token || chk?.correlation_token || '').trim()
  };
}

function evaluateChecklistTradeMatchDetailed(chk, tr) {
  const cfg = getChecklistLayerConfig(chk);

  const chkAcc = String(chk?.account_id || '').trim();
  const trAcc = String(tr?.account_id || '').trim();
  if (chkAcc && trAcc && chkAcc !== trAcc) {
    return { score: -1, method: 'rejected', rejectReason: 'account_mismatch' };
  }

  const chkSym = chk?.symbol ? normalizeBrokerSymbol(chk.symbol) : '';
  const trSym = tr?.symbol ? normalizeBrokerSymbol(tr.symbol) : '';
  if (chkSym && trSym && chkSym !== trSym) {
    return { score: -1, method: 'rejected', rejectReason: 'symbol_mismatch' };
  }

  const chkSide = String(chk?.side || '').toUpperCase();
  const trSide = String(tr?.side || '').toUpperCase();
  if ((chkSide === 'BUY' || chkSide === 'SELL') && (trSide === 'BUY' || trSide === 'SELL') && chkSide !== trSide) {
    return { score: -1, method: 'rejected', rejectReason: 'direction_mismatch' };
  }

  const chkMs = getChecklistCreatedMs(chk);
  const openMs = getTradeOpenMs(tr);
  let diffMin = 0;
  if (chkMs > 0 && openMs > 0) {
    diffMin = (openMs - chkMs) / 60000;
    if (diffMin < -cfg.maxBehindMin) return { score: -1, method: 'rejected', rejectReason: 'too_early' };
    if (diffMin > cfg.maxAheadMin) return { score: -1, method: 'rejected', rejectReason: 'too_late' };
  }

  const actualEntry = Number(tr?.entry_price);
  if (cfg.rangeMin !== null && cfg.rangeMax !== null && Number.isFinite(actualEntry) && actualEntry > 0) {
    const margin = cfg.entryRangeMarginPct / 100;
    const lo = cfg.rangeMin * (1 - margin);
    const hi = cfg.rangeMax * (1 + margin);
    const floorActual = Math.floor(actualEntry);
    const inFloorRange = Number.isInteger(cfg.rangeMin) && Number.isInteger(cfg.rangeMax) && floorActual >= cfg.rangeMin && floorActual <= cfg.rangeMax;
    if (!inFloorRange && (actualEntry < lo || actualEntry > hi)) {
      return { score: -1, method: 'rejected', rejectReason: 'outside_range' };
    }
  }

  const trComment = String(tr?.comment || '').trim();
  if (cfg.correlationToken && trComment && trComment.includes(cfg.correlationToken)) {
    return { score: 100, method: 'correlation_id', breakdown: { price: 0, sl: 0, tp: 0, time: 0 } };
  }

  const isFloorMatchFn = (planned, actual) => {
    if (!Number.isInteger(planned) || Math.floor(actual) !== planned) return false;
    const rawPct = (Math.abs(actual - planned) / actual) * 100;
    return rawPct <= 0.25;
  };

  let pPenalty = 0;
  const plannedEntry = extractPlannedEntryFromChecklist(chk);
  if (cfg.rangeMin !== null && cfg.rangeMax !== null) {
    pPenalty = 0;
  } else if (plannedEntry && Number.isFinite(actualEntry) && actualEntry > 0) {
    if (isFloorMatchFn(plannedEntry, actualEntry)) {
      pPenalty = 0.05;
    } else {
      const rawPct = (Math.abs(actualEntry - plannedEntry) / actualEntry) * 100;
      pPenalty = rawPct <= 0.05 ? rawPct * 20 : Math.min(1, rawPct) * MATCH_WEIGHTS.price;
    }
  } else if (!plannedEntry) {
    pPenalty = MATCH_WEIGHTS.price * 0.25;
  }

  let chkMeta = chk?.meta;
  if (typeof chkMeta === 'string') {
    try { chkMeta = JSON.parse(chkMeta); } catch (_) { chkMeta = {}; }
  }
  let trNotesObj = {};
  const rawTrNotes = String(tr?.notes || '').trim();
  if (rawTrNotes.startsWith('{')) {
    try { trNotesObj = JSON.parse(rawTrNotes) || {}; } catch (_) { trNotesObj = {}; }
  } else if (rawTrNotes) {
    const mSl = rawTrNotes.match(/\bSL\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
    const mTp = rawTrNotes.match(/\bTP\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (mSl) trNotesObj.sl = Number(mSl[1]);
    if (mTp) trNotesObj.tp = Number(mTp[1]);
  }
  const pickPosNum = (...vals) => {
    for (const v of vals) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
  };

  let sPenalty = 0;
  const plannedSl = pickPosNum(chkMeta?.planned_sl, chk?.planned_sl);
  const actualSl = pickPosNum(tr?.sl, trNotesObj.sl, trNotesObj.stop_loss, trNotesObj.stopLoss, trNotesObj.SL);
  if (plannedSl > 0 && actualSl > 0) {
    if (isFloorMatchFn(plannedSl, actualSl)) {
      sPenalty = 0.05;
    } else {
      const slPct = (Math.abs(actualSl - plannedSl) / actualSl) * 100;
      sPenalty = slPct <= 0.05 ? 0 : Math.min(1, slPct / 0.5) * MATCH_WEIGHTS.sl;
    }
  }

  let tPenalty = 0;
  const plannedTp = pickPosNum(chkMeta?.planned_tp, chk?.planned_tp);
  const actualTp = pickPosNum(tr?.tp, trNotesObj.tp, trNotesObj.take_profit, trNotesObj.takeProfit, trNotesObj.TP);
  if (cfg.maxLayers > 1) {
    if (plannedTp > 0 && actualTp > 0) {
      const tpPct = isFloorMatchFn(plannedTp, actualTp) ? 0 : (Math.abs(actualTp - plannedTp) / actualTp) * 100;
      tPenalty = Math.min(2, tpPct * 5);
    }
  } else if (plannedTp > 0 && actualTp > 0) {
    if (isFloorMatchFn(plannedTp, actualTp)) {
      tPenalty = 0.05;
    } else {
      const tpPct = (Math.abs(actualTp - plannedTp) / actualTp) * 100;
      tPenalty = tpPct <= 0.05 ? 0 : Math.min(1, tpPct / 0.5) * MATCH_WEIGHTS.tp;
    }
  }

  let wPenalty = 0;
  if (chkMs > 0 && openMs > 0) {
    const windowMin = diffMin < 0 ? cfg.maxBehindMin : cfg.maxAheadMin;
    const ratio = windowMin > 0 ? Math.min(1, Math.abs(diffMin) / windowMin) : 1;
    wPenalty = (0.3 * ratio + 0.7 * ratio * ratio) * MATCH_WEIGHTS.time;
    if (diffMin < 0) wPenalty += 5;
    wPenalty = Math.min(MATCH_WEIGHTS.time + 5, wPenalty);
  }

  const totalPenalty = pPenalty + sPenalty + tPenalty + wPenalty;
  const score = Math.max(-5, Math.min(100, Number((100 - totalPenalty).toFixed(4))));
  return {
    score,
    method: 'hungarian',
    breakdown: {
      price: Number(pPenalty.toFixed(3)),
      sl: Number(sPenalty.toFixed(3)),
      tp: Number(tPenalty.toFixed(3)),
      time: Number(wPenalty.toFixed(3))
    }
  };
}

function evaluateChecklistTradeMatch(chk, tr) {
  return evaluateChecklistTradeMatchDetailed(chk, tr).score;
}

function solveOptimalChecklistMatchingJournal(allChks, allTrades, linkedCountByChk = new Map(), linkedTradesByChk = new Map(), nowMs = Date.now()) {
  const activeChkSlots = [];
  const activeTradeSet = new Set();
  const pairEvalMap = new Map();

  for (const chk of allChks) {
    const layerCfg = getChecklistLayerConfig(chk);
    const createdMs = getChecklistCreatedMs(chk);
    const existingCnt = linkedCountByChk.get(String(chk.id)) || 0;
    const remainingSlots = Math.max(0, layerCfg.maxLayers - existingCnt);
    if (remainingSlots <= 0) continue;

    let hasCandidate = false;
    for (const tr of allTrades) {
      const openMs = getTradeOpenMs(tr);
      const isExpiredAndTooLate = createdMs > 0 && (nowMs - createdMs) > (layerCfg.maxExpiryMin * 60000) && (openMs - createdMs) > (layerCfg.maxAheadMin * 60000);
      if (isExpiredAndTooLate) continue;

      const ev = evaluateChecklistTradeMatchDetailed(chk, tr);
      if (ev.score >= SCORE_MIN_SUGGEST) {
        hasCandidate = true;
        activeTradeSet.add(tr);
        pairEvalMap.set(`${chk.id}__${tr.id}`, ev);
      }
    }
    if (hasCandidate) {
      for (let slot = 0; slot < remainingSlots; slot++) {
        activeChkSlots.push({ chk, slot });
      }
    }
  }

  const trades = Array.from(activeTradeSet);
  if (!activeChkSlots.length || !trades.length) return { matches: [], reviewQueue: [] };

  const nRows = activeChkSlots.length;
  const nCols = trades.length;
  const size = Math.max(nRows, nCols);
  const rawAssigned = [];

  if (nRows * nCols > 250000 || size > 500) {
    const pairs = [];
    const uniqueChks = Array.from(new Set(activeChkSlots.map((s) => s.chk)));
    for (const c of uniqueChks) {
      for (const t of trades) {
        const ev = pairEvalMap.get(`${c.id}__${t.id}`);
        if (ev && ev.score >= SCORE_MIN_SUGGEST) pairs.push({ chk: c, tr: t, ev });
      }
    }
    pairs.sort((a, b) => b.ev.score - a.ev.score);
    const usedCntC = new Map();
    const usedT = new Set();
    for (const p of pairs) {
      const cid = String(p.chk.id);
      const layerCfg = getChecklistLayerConfig(p.chk);
      const cap = Math.max(0, layerCfg.maxLayers - (linkedCountByChk.get(cid) || 0));
      const cur = usedCntC.get(cid) || 0;
      if (cur >= cap || usedT.has(p.tr.id)) continue;
      usedCntC.set(cid, cur + 1);
      usedT.add(p.tr.id);
      rawAssigned.push(p);
    }
  } else {
    const scoreGrid = Array.from({ length: nRows }, (_, i) =>
      Array.from({ length: nCols }, (_, j) => {
        const ev = pairEvalMap.get(`${activeChkSlots[i].chk.id}__${trades[j].id}`);
        return ev ? Math.round(ev.score * 1000) : 0;
      })
    );

    const maxVal = 100000;
    const u = new Array(size + 1).fill(0);
    const v = new Array(size + 1).fill(0);
    const p = new Array(size + 1).fill(0);
    const way = new Array(size + 1).fill(0);

    for (let i = 1; i <= size; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Array(size + 1).fill(Infinity);
      const used = new Array(size + 1).fill(false);
      do {
        used[j0] = true;
        const i0 = p[j0];
        let delta = Infinity;
        let j1 = 0;
        for (let j = 1; j <= size; j++) {
          if (used[j]) continue;
          const w = (i0 <= nRows && j <= nCols) ? scoreGrid[i0 - 1][j - 1] : 0;
          const cur = (maxVal - w) - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
        for (let j = 0; j <= size; j++) {
          if (used[j]) {
            u[p[j]] += delta;
            v[j] -= delta;
          } else {
            minv[j] -= delta;
          }
        }
        j0 = j1;
      } while (p[j0] !== 0);

      do {
        const j1 = way[j0];
        p[j0] = p[j1];
        j0 = j1;
      } while (j0 !== 0);
    }

    for (let j = 1; j <= size; j++) {
      const i = p[j];
      if (i >= 1 && i <= nRows && j >= 1 && j <= nCols && scoreGrid[i - 1][j - 1] >= SCORE_MIN_SUGGEST * 1000) {
        const chk = activeChkSlots[i - 1].chk;
        const tr = trades[j - 1];
        const ev = pairEvalMap.get(`${chk.id}__${tr.id}`);
        if (ev) rawAssigned.push({ chk, tr, ev });
      }
    }
  }

  const reviewQueue = [];
  const matches = [];
  const seenTradeIds = new Set();
  for (const item of rawAssigned) {
    if (seenTradeIds.has(String(item.tr.id))) continue;
    seenTradeIds.add(String(item.tr.id));
    if (item.ev.score >= SCORE_MIN_CANDIDATE) {
      matches.push({ chk: item.chk, tr: item.tr, score: item.ev.score, method: item.ev.method || 'hungarian' });
    } else {
      reviewQueue.push({ chk: item.chk, tr: item.tr, score: item.ev.score, reason: 'low_confidence' });
    }
  }

  // Monotonic constraint
  const monoGroups = new Map();
  for (const m of matches) {
    const cfg = getChecklistLayerConfig(m.chk);
    const key = `${m.chk.account_id || ''}|${normalizeBrokerSymbol(m.chk.symbol || '')}|${String(m.chk.side || '').toUpperCase()}|${cfg.mode}`;
    if (!monoGroups.has(key)) monoGroups.set(key, []);
    monoGroups.get(key).push(m);
  }
  const monoValid = [];
  for (const list of monoGroups.values()) {
    list.sort((a, b) => getChecklistCreatedMs(a.chk) - getChecklistCreatedMs(b.chk));
    let lastOpen = -Infinity;
    let prevChkId = null;
    for (const m of list) {
      const openMs = getTradeOpenMs(m.tr);
      if (String(m.chk.id) === prevChkId || openMs >= lastOpen) {
        monoValid.push(m);
        if (openMs > lastOpen) lastOpen = openMs;
        prevChkId = String(m.chk.id);
      } else {
        reviewQueue.push({ chk: m.chk, tr: m.tr, score: m.score, reason: 'monotonic_conflict' });
      }
    }
  }

  // Layer span constraint + layer_index numbering
  const byChk = new Map();
  for (const m of monoValid) {
    const cid = String(m.chk.id);
    if (!byChk.has(cid)) byChk.set(cid, []);
    byChk.get(cid).push(m);
  }
  const finalMatches = [];
  for (const [cid, list] of byChk.entries()) {
    const cfg = getChecklistLayerConfig(list[0].chk);
    const existing = linkedTradesByChk.get(cid) || [];
    list.sort((a, b) => getTradeOpenMs(a.tr) - getTradeOpenMs(b.tr));
    let firstOpen = list.length ? getTradeOpenMs(list[0].tr) : Infinity;
    for (const ex of existing) {
      const exOpen = getTradeOpenMs(ex);
      if (exOpen > 0 && exOpen < firstOpen) firstOpen = exOpen;
    }
    let layerCounter = existing.length;
    for (const m of list) {
      const openMs = getTradeOpenMs(m.tr);
      if (Number.isFinite(firstOpen) && firstOpen > 0 && ((openMs - firstOpen) / 60000) > cfg.maxLayerSpanMin) {
        reviewQueue.push({ chk: m.chk, tr: m.tr, score: m.score, reason: 'layer_span_exceeded' });
        continue;
      }
      layerCounter++;
      m.layerIndex = layerCounter;
      finalMatches.push(m);
    }
  }

  return { matches: finalMatches, reviewQueue };
}

async function autoMatchPendingChecklistsWithTrades(tradeRows) {
  if (!sbClient || !Array.isArray(tradeRows) || !tradeRows.length) return;
  const pendingChecklists = Array.from(checklistByIdMap.values()).filter((c) => String(c.match_status || '').toLowerCase() === 'pending');
  if (!pendingChecklists.length) return;

  const ignoredSet = getIgnoredTradeIdsSet();
  const unmatchedTrades = tradeRows
    .filter((tr) => tr && !tr.checklist_id && !ignoredSet.has(String(tr.id)))
    .sort((a, b) => getTradeOpenMs(a) - getTradeOpenMs(b));
  if (!unmatchedTrades.length) return;

  const linkedCountByChk = new Map();
  const linkedTradesByChk = new Map();
  for (const t of tradeRows) {
    if (t && t.checklist_id) {
      const cid = String(t.checklist_id);
      linkedCountByChk.set(cid, (linkedCountByChk.get(cid) || 0) + 1);
      if (!linkedTradesByChk.has(cid)) linkedTradesByChk.set(cid, []);
      linkedTradesByChk.get(cid).push(t);
    }
  }

  const { matches: optimalPairs, reviewQueue } = solveOptimalChecklistMatchingJournal(
    pendingChecklists,
    unmatchedTrades,
    linkedCountByChk,
    linkedTradesByChk,
    Date.now()
  );
  if (!optimalPairs.length && !reviewQueue.length) return;

  for (const pair of optimalPairs) {
    const cid = String(pair.chk.id);
    const layerCfg = getChecklistLayerConfig(pair.chk);
    const items = normalizeChecklistItemsArray(pair.chk.checklist_items);
    const checkedCount = items.filter((i) => Boolean(i.checked)).length;
    const mappedStatus = items.length > 0 && checkedCount === items.length ? 'complete' : (checkedCount > 0 ? 'partial' : 'not_filled');
    const tradeKey = String(pair.tr.external_ticket || pair.tr.id);

    let appliedViaRpc = false;
    try {
      const { data: rpcRes, error: rpcErr } = await sbClient.rpc('apply_trade_checklist_match', {
        p_checklist_id: pair.chk.id,
        p_trade_id: pair.tr.id,
        p_checklist_status: mappedStatus,
        p_trade_key: tradeKey,
        p_layer_index: pair.layerIndex || 1,
        p_match_method: pair.method || 'hungarian',
        p_match_score: pair.score || 0,
        p_tie_broken: false,
        p_reason: null
      });
      if (!rpcErr && rpcRes && rpcRes.ok) {
        appliedViaRpc = true;
        const nextCount = Number(rpcRes.linked_count || ((linkedCountByChk.get(cid) || 0) + 1));
        const nextStatus = rpcRes.match_status || (nextCount >= layerCfg.maxLayers ? 'matched' : 'pending');
        linkedCountByChk.set(cid, nextCount);
        pair.chk.linked_count = nextCount;
        pair.chk.match_status = nextStatus;
        pair.chk.matched_trade_key = tradeKey;
        pair.chk.matched_at = new Date().toISOString();
        pair.tr.checklist_id = pair.chk.id;
        pair.tr.checklist_status = mappedStatus;
      } else if (!rpcErr && rpcRes && !rpcRes.ok) {
        continue;
      }
    } catch (_) {}

    if (!appliedViaRpc) {
      try {
        const { error: trErr } = await sbClient
          .from(TRADES_TABLE)
          .update({ checklist_id: pair.chk.id, checklist_status: mappedStatus })
          .eq('id', pair.tr.id);
        if (trErr) {
          console.warn('autoMatch: gagal update trade', trErr);
          continue;
        }

        const nextCount = (linkedCountByChk.get(cid) || 0) + 1;
        const nextStatus = nextCount >= layerCfg.maxLayers ? 'matched' : 'pending';
        const matchedAt = new Date().toISOString();
        const { error: chkErr } = await sbClient
          .from('pre_entry_checklists')
          .update({ match_status: nextStatus, matched_trade_key: tradeKey, matched_at: matchedAt })
          .eq('id', pair.chk.id);
        if (chkErr) {
          console.warn('autoMatch: gagal update checklist, rollback trade...', chkErr);
          const { error: rbErr } = await sbClient
            .from(TRADES_TABLE)
            .update({ checklist_id: null, checklist_status: null })
            .eq('id', pair.tr.id);
          if (rbErr) console.warn('autoMatch: rollback trade gagal', rbErr);
          continue;
        }

        linkedCountByChk.set(cid, nextCount);
        pair.chk.match_status = nextStatus;
        pair.chk.matched_trade_key = tradeKey;
        pair.chk.matched_at = matchedAt;
        pair.tr.checklist_id = pair.chk.id;
        pair.tr.checklist_status = mappedStatus;
      } catch (e) {}
    }
  }

  if (reviewQueue.length > 0) {
    for (const rq of reviewQueue) {
      try {
        await sbClient.from('trade_checklist_matches').upsert({
          user_id: currentUser?.id || null,
          checklist_id: rq.chk.id,
          trade_id: rq.tr.id,
          layer_index: 0,
          match_method: 'suggested',
          match_score: rq.score,
          review_status: 'pending_review',
          reason: rq.reason || 'needs_review'
        }, { onConflict: 'checklist_id,trade_id' });
      } catch (_) {}
    }
  }

  invalidateChecklistMatchCache();
}

// ==================== PENYIMPANAN LOKAL, MERGE & CLOUD SUPABASE ====================
function saveLocalTrades() {
  try {
    localStorage.setItem(KEYS.TRADES, JSON.stringify(allTrades));
  } catch (e) {
    console.warn('Kuota localStorage penuh, meringkas cache candle lokal lama...', e);
    try {
      const sortedIds = [...allTrades]
        .sort((a, b) => new Date(b.closed_at || b.opened_at || 0) - new Date(a.closed_at || a.opened_at || 0))
        .slice(0, 60)
        .map((t) => String(t[TRADE_ID_FIELD]));
      const keepSet = new Set(sortedIds);

      const slimTrades = allTrades.map((t) => {
        if (keepSet.has(String(t[TRADE_ID_FIELD])) || !t.notes) return t;
        try {
          const parsed = JSON.parse(t.notes);
          if (parsed && typeof parsed === 'object' && parsed.candlesByTf) {
            const { candlesByTf, ...restNotes } = parsed;
            return { ...t, notes: JSON.stringify(restNotes) };
          }
        } catch (_) {}
        return t;
      });

      localStorage.setItem(KEYS.TRADES, JSON.stringify(slimTrades));
      allTrades = slimTrades;
    } catch (err2) {
      showToast('Penyimpanan browser penuh. Pastikan data tersinkron ke Cloud.', true);
    }
  }
}

function loadLocalTrades() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEYS.TRADES) || '[]');
    allTrades = Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    allTrades = [];
  }
}

// Pipeline tunggal untuk menggabungkan data dari Cloud, JSON, maupun CSV tanpa menimpa edit manual
function upsertTradesToLocal(incomingRecords, defaultSetupLabel = 'Backup Import') {
  let added = 0;
  let updated = 0;
  const genericSetups = new Set(['mt5 auto-sync', 'csv import', 'backup import']);

  for (const rawItem of incomingRecords) {
    if (!rawItem || !rawItem.symbol || rawItem.symbol === 'ACCOUNT_BALANCE' || rawItem.external_ticket === 'MT5_ACCOUNT_META') continue;

    if (rawItem.linked_checklist?.id) {
      checklistByIdMap.set(String(rawItem.linked_checklist.id), rawItem.linked_checklist);
      invalidateChecklistMatchCache();
    }

    const cleanRecord = {
      ...rawItem,
      id: rawItem.id || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      external_ticket: String(rawItem.external_ticket || rawItem.id || `IMP_${Date.now()}_${added + updated}`).trim(),
      symbol: String(rawItem.symbol).toUpperCase().trim(),
      side: String(rawItem.side || 'BUY').toUpperCase().includes('SELL') ? 'SELL' : 'BUY',
      lot_size: Number(rawItem.lot_size) || 0.1,
      entry_price: Number(rawItem.entry_price) || 0,
      exit_price: Number(rawItem.exit_price) || 0,
      pnl: Number(rawItem.pnl) || 0,
      commission: Number(rawItem.commission) || 0,
      swap: Number(rawItem.swap) || 0,
      session_name: rawItem.session_name || 'London',
      setup_tag: rawItem.setup_tag || defaultSetupLabel,
      emotion_tag: rawItem.emotion_tag || 'Tenang & Disiplin',
      notes: typeof rawItem.notes === 'string' ? rawItem.notes : JSON.stringify(rawItem.notes || {}),
      opened_at: rawItem.opened_at || rawItem.closed_at || new Date().toISOString(),
      closed_at: rawItem.closed_at || rawItem.opened_at || new Date().toISOString(),
      checklist_id: rawItem.checklist_id || null,
      checklist_status: rawItem.checklist_status || 'not_filled'
    };
    delete cleanRecord.parsed_meta;
    delete cleanRecord.linked_checklist;

    const existingIdx = allTrades.findIndex((t) =>
      String(t.external_ticket || '').trim() === cleanRecord.external_ticket ||
      (cleanRecord.id && !/^(local_|demo_|csv_|imp_)/.test(String(cleanRecord.id)) && String(t.id) === String(cleanRecord.id))
    );

    if (existingIdx >= 0) {
      const prev = allTrades[existingIdx];
      const prevHasCustomSetup = prev.setup_tag && !genericSetups.has(String(prev.setup_tag).toLowerCase());
      const incomingIsGeneric = !cleanRecord.setup_tag || genericSetups.has(String(cleanRecord.setup_tag).toLowerCase());

      allTrades[existingIdx] = {
        ...prev,
        ...cleanRecord,
        id: cleanRecord.id && !/^(local_|demo_|csv_|imp_)/.test(String(cleanRecord.id)) ? cleanRecord.id : prev.id,
        setup_tag: (prevHasCustomSetup && incomingIsGeneric) ? prev.setup_tag : cleanRecord.setup_tag,
        emotion_tag: (prevHasCustomSetup && incomingIsGeneric) ? (prev.emotion_tag || cleanRecord.emotion_tag) : cleanRecord.emotion_tag,
        session_name: (prevHasCustomSetup && incomingIsGeneric) ? (prev.session_name || cleanRecord.session_name) : cleanRecord.session_name,
        notes: (prevHasCustomSetup && incomingIsGeneric && prev.notes) ? prev.notes : cleanRecord.notes
      };
      updated++;
    } else {
      allTrades.unshift(cleanRecord);
      added++;
    }
  }

  return { added, updated };
}

function openCloudModal() {
  $('cloud-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeCloudModal() {
  $('cloud-modal')?.classList.add('hidden');
  toggleDeleteDbConfirm(false);
}

function updateCloudAuthUi() {
  const outBox = $('cloud-auth-logged-out');
  const inBox = $('cloud-auth-logged-in');
  const dot = $('cloud-status-dot');
  const dotMob = $('cloud-status-dot-mobile');

  if (currentUser) {
    outBox?.classList.add('hidden');
    inBox?.classList.remove('hidden');
    setText('sb-user-email', currentUser.email || '-');
    setText('sb-user-uid', currentUser.id || '-');
    if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400';
    if (dotMob) dotMob.className = 'sm:hidden absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-[#1b2230]';
    setText('cloud-status-text', 'Cloud Sync Aktif');
  } else {
    outBox?.classList.remove('hidden');
    inBox?.classList.add('hidden');
    if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400';
    if (dotMob) dotMob.className = 'sm:hidden absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 ring-1 ring-[#1b2230]';
    setText('cloud-status-text', 'Local Mode');
  }
}

async function supabaseSignIn() {
  if (!sbClient) return;
  const email = $('sb-email')?.value.trim();
  const password = $('sb-password')?.value;
  if (!email || !password) { showToast('Isi email dan password terlebih dahulu.', true); return; }

  const { data, error } = await sbClient.auth.signInWithPassword({ email, password });
  if (error) { showToast('Login gagal: ' + error.message, true); return; }

  currentUser = data.user;
  updateCloudAuthUi();
  showToast('Berhasil login ke Cloud Supabase.');
  await pullTradesFromCloud(true);
}

async function supabaseSignUp() {
  if (!sbClient) return;
  const email = $('sb-email')?.value.trim();
  const password = $('sb-password')?.value;
  if (!email || !password) { showToast('Isi email dan password untuk mendaftar.', true); return; }

  const { error } = await sbClient.auth.signUp({ email, password });
  if (error) { showToast('Pendaftaran gagal: ' + error.message, true); return; }
  showToast('Pendaftaran berhasil. Silakan cek email konfirmasi atau langsung Login.');
}

async function supabaseSignOut() {
  if (!sbClient) return;
  await sbClient.auth.signOut();
  currentUser = null;
  updateCloudAuthUi();
  showToast('Anda telah logout dari Cloud.');
}

async function loadChecklistMapFromCloud() {
  if (!sbClient || !currentUser?.id) return;
  try {
    let q = sbClient.from('pre_entry_checklists').select('*').eq('user_id', currentUser.id).order('created_at', { ascending: false }).limit(1000);
    const { data, error } = await q;
    if (error) {
      console.warn('Gagal memuat checklist dari Cloud:', error);
      return;
    }
    checklistByIdMap.clear();
    if (Array.isArray(data)) {
      data.forEach((row) => {
        if (row && row.id !== undefined && !checklistByIdMap.has(String(row.id))) {
          checklistByIdMap.set(String(row.id), row);
        }
      });
    }

    const missingIds = [...new Set(
      allTrades
        .map((t) => String(t?.checklist_id || '').trim())
        .filter((id) => id && !checklistByIdMap.has(id))
    )];

    if (missingIds.length > 0) {
      const { data: extraRows } = await sbClient
        .from('pre_entry_checklists')
        .select('*')
        .in('id', missingIds.slice(0, 200));
      if (Array.isArray(extraRows)) {
        extraRows.forEach((row) => checklistByIdMap.set(String(row.id), row));
      }
    }
    invalidateChecklistMatchCache();
  } catch (e) {
    console.warn('Gagal memuat checklist dari Cloud:', e?.message || e);
  }
}

async function pullTradesFromCloud(notifyUser = false) {
  if (!sbClient) return;
  try {
    await loadChecklistMapFromCloud();

    const PAGE_SIZE = 1000;
    let fetchedRows = [];
    let offset = 0;
    for (let page = 0; page < 50; page++) {
      let query = sbClient.from(TRADES_TABLE).select('*', { count: 'exact' }).order('closed_at', { ascending: false }).range(offset, offset + PAGE_SIZE - 1);
      if (currentUser?.id) query = query.eq('user_id', currentUser.id);
      const { data, count, error } = await query;
      if (error) throw error;
      const chunk = Array.isArray(data) ? data : [];
      if (!chunk.length) break;
      fetchedRows = fetchedRows.concat(chunk);
      offset += chunk.length;
      if (Number.isFinite(count) && fetchedRows.length >= count) break;
    }

    const metaRow = fetchedRows.find((r) => r.symbol === 'ACCOUNT_BALANCE' || r.external_ticket === 'MT5_ACCOUNT_META');
    if (metaRow) {
      const bal = Number(parseTradeMeta(metaRow).currentBalance || metaRow.exit_price || 0);
      if (bal > 0) {
        mt5ActualBalance = bal;
        try { localStorage.setItem(KEYS.MT5_BAL, String(bal)); } catch (e) {}
      }
    }

    const tradeRows = fetchedRows.filter((r) => r.symbol !== 'ACCOUNT_BALANCE' && r.external_ticket !== 'MT5_ACCOUNT_META');
    await autoMatchPendingChecklistsWithTrades(tradeRows);

    if (tradeRows.length > 0) {
      upsertTradesToLocal(tradeRows, 'MT5 Auto-Sync');
      saveLocalTrades();
    }

    populateDynamicFilterDropdowns();
    applyFilters(false);
    if (notifyUser) showToast(`Sinkronisasi selesai: ${tradeRows.length} transaksi Cloud dimuat.`);
  } catch (err) {
    if (notifyUser) showToast('Gagal menarik data Cloud: ' + (err.message || err), true);
  }
}

async function pushAllLocalToCloud(onlyNewTrades = true) {
  if (!sbClient || !currentUser) { showToast('Silakan login ke akun Cloud terlebih dahulu.', true); return; }
  const valid = allTrades.filter((t) => t && t.symbol !== 'ACCOUNT_BALANCE');
  if (!valid.length) { showToast('Tidak ada data lokal untuk dikirim.', true); return; }

  try {
    let targetTrades = valid;
    if (onlyNewTrades) {
      const { data: existingCloud, error: fetchErr } = await sbClient.from(TRADES_TABLE).select('external_ticket').eq('user_id', currentUser.id);
      if (fetchErr) throw fetchErr;
      const existingTickets = new Set((existingCloud || []).map((r) => String(r.external_ticket || '').trim()).filter(Boolean));
      targetTrades = valid.filter((t) => {
        const tkt = String(t.external_ticket || '').trim();
        return !tkt || !existingTickets.has(tkt);
      });
      if (!targetTrades.length) {
        showToast('Semua data lokal sudah ada di Cloud. Tidak ada data Cloud yang ditimpa.');
        return;
      }
    }

    const payloads = targetTrades.map((t) => ({
      user_id: currentUser.id,
      external_ticket: t.external_ticket || `WEB_${t.id || Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      symbol: t.symbol,
      side: t.side,
      lot_size: Number(t.lot_size) || 0.1,
      entry_price: Number(t.entry_price) || 0,
      exit_price: Number(t.exit_price) || 0,
      pnl: Number(t.pnl) || 0,
      session_name: t.session_name || 'London',
      setup_tag: t.setup_tag || 'Manual Setup',
      emotion_tag: t.emotion_tag || 'Tenang & Disiplin',
      notes: typeof t.notes === 'string' ? t.notes : JSON.stringify(t.notes || {}),
      opened_at: t.opened_at || t.closed_at || new Date().toISOString(),
      closed_at: t.closed_at || t.opened_at || new Date().toISOString()
    }));

    const { error } = await sbClient.from(TRADES_TABLE).upsert(payloads, { onConflict: 'external_ticket' });
    if (error) throw error;
    showToast(`${payloads.length} transaksi berhasil dikirim ke Cloud.`);
    await pullTradesFromCloud(false);
  } catch (err) {
    showToast('Gagal mengirim ke Cloud: ' + (err.message || err), true);
  }
}

function toggleDeleteDbConfirm(show, mode = 'ALL') {
  pendingDeleteMode = mode;
  const box = $('delete-db-confirm-box');
  if (!box) return;
  if (!show) { box.classList.add('hidden'); return; }

  const messages = {
    LOCAL_ONLY: 'Hapus cache transaksi di browser perangkat ini saja? Data di Cloud Supabase tetap aman.',
    OLD_1Y: 'Hapus seluruh riwayat transaksi yang berusia lebih dari 1 tahun (Lokal & Cloud)?',
    ALL: 'PERINGATAN: Hapus SEMUA riwayat transaksi di Lokal dan Cloud Supabase?'
  };
  setText('delete-db-confirm-text', messages[mode] || messages.ALL);
  box.classList.remove('hidden');
}

async function executeDatabaseWipe() {
  const mode = pendingDeleteMode;
  toggleDeleteDbConfirm(false);

  if (mode === 'LOCAL_ONLY') {
    allTrades = [];
    saveLocalTrades();
    populateDynamicFilterDropdowns();
    applyFilters();
    showToast('Cache transaksi lokal berhasil dibersihkan.');
    return;
  }

  if (mode === 'OLD_1Y') {
    const cutoffIso = new Date(Date.now() - 365 * 86400000).toISOString();
    allTrades = allTrades.filter((t) =>
      t?.symbol === 'ACCOUNT_BALANCE' || t?.external_ticket === 'MT5_ACCOUNT_META' || (t.closed_at || t.opened_at || '') >= cutoffIso
    );
    saveLocalTrades();
    let cloudOk = !(sbClient && currentUser);
    if (sbClient && currentUser) {
      const { error } = await sbClient
        .from(TRADES_TABLE)
        .delete()
        .eq('user_id', currentUser.id)
        .neq('symbol', 'ACCOUNT_BALANCE')
        .or(`closed_at.lt.${cutoffIso},and(closed_at.is.null,opened_at.lt.${cutoffIso})`);
      if (error) console.warn('Gagal menghapus transaksi lama di Cloud:', error);
      else cloudOk = true;
    }
    populateDynamicFilterDropdowns();
    applyFilters();
    showToast(
      cloudOk
        ? 'Transaksi lebih dari 1 tahun berhasil dihapus.'
        : 'Terhapus di Lokal, tetapi gagal hapus di Cloud (akan muncul lagi saat sync).',
      !cloudOk
    );
    return;
  }

  allTrades = [];
  saveLocalTrades();
  let cloudOk = !(sbClient && currentUser);
  if (sbClient && currentUser) {
    const { error } = await sbClient.from(TRADES_TABLE).delete().eq('user_id', currentUser.id);
    if (error) console.warn('Gagal menghapus seluruh transaksi di Cloud:', error);
    else cloudOk = true;
  }
  populateDynamicFilterDropdowns();
  applyFilters();
  showToast(
    cloudOk
      ? 'Seluruh data transaksi telah dihapus.'
      : 'Terhapus di Lokal, tetapi gagal hapus di Cloud (akan muncul lagi saat sync).',
    !cloudOk
  );
}

// ==================== IMPORT / EXPORT CSV, JSON & DEMO DATA ====================
function openImportModal() {
  $('import-modal')?.classList.remove('hidden');
  refreshIcons();
}

function closeImportModal() {
  $('import-modal')?.classList.add('hidden');
}

function triggerFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

function exportBackupJSON() {
  const validTrades = allTrades.filter((t) => t && t.symbol !== 'ACCOUNT_BALANCE');
  const checklistsArr = Array.from(checklistByIdMap.values());
  const payload = {
    app: 'Trade Jurnal',
    version: APP_VERSION,
    exported_at: new Date().toISOString(),
    user_id: currentUser?.id || null,
    starting_balance: startingBalance,
    mt5_actual_balance: mt5ActualBalance,
    day_start_hour: dayStartHour,
    guardrail_rules: guardrailRules,
    total_trades: validTrades.length,
    total_checklists: checklistsArr.length,
    checklists: checklistsArr,
    trades: validTrades.map((t) => ({
      ...t,
      notes: typeof t.notes === 'string' ? t.notes : JSON.stringify(t.notes || {}),
      linked_checklist: t.checklist_id ? (checklistByIdMap.get(String(t.checklist_id)) || null) : null
    }))
  };

  triggerFileDownload(`trade_jurnal_backup_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8;');
  showToast(`Backup JSON berhasil diunduh (${validTrades.length} transaksi & ${checklistsArr.length} checklist).`);
}

function exportCSV() {
  const trades = filterTrades(allTrades, {
    period: $('filter-period')?.value || 'ALL',
    symbol: $('filter-symbol')?.value || 'ALL',
    query: $('search-trades')?.value || ''
  }).sort((a, b) => new Date(b.closed_at || b.opened_at || 0) - new Date(a.closed_at || a.opened_at || 0));

  if (!trades.length) { showToast('Tidak ada data transaksi di Riwayat untuk di-export.', true); return; }

  const header = ['external_ticket', 'symbol', 'side', 'lot_size', 'entry_price', 'exit_price', 'pnl', 'commission', 'swap', 'session_name', 'setup_tag', 'emotion_tag', 'notes', 'opened_at', 'closed_at', 'checklist_id', 'checklist_status'];
  const rows = [
    header,
    ...trades.map((t) => {
      const openedIso = safeToIsoString(t.opened_at, '');
      return [
        t.external_ticket || `CSV_${t.id || Date.now()}`,
        String(t.symbol || '').toUpperCase().trim(),
        String(t.side || 'BUY').toUpperCase().trim(),
        Number(t.lot_size) || 0,
        Number(t.entry_price) || 0,
        Number(t.exit_price) || 0,
        Number(t.pnl) || 0,
        Number(t.commission) || 0,
        Number(t.swap) || 0,
        t.session_name || 'London',
        t.setup_tag || '',
        t.emotion_tag || 'Tenang & Disiplin',
        typeof t.notes === 'string' ? t.notes : JSON.stringify(t.notes || {}),
        openedIso,
        safeToIsoString(t.closed_at, openedIso),
        t.checklist_id || '',
        t.checklist_status || 'not_filled'
      ];
    })
  ];

  const csvContent = '\uFEFF' + rows.map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  triggerFileDownload(`supabase_trades_import_${new Date().toISOString().slice(0, 10)}.csv`, csvContent, 'text/csv;charset=utf-8;');
  showToast(`Export CSV Supabase selesai (${trades.length} transaksi siap impor).`);
}

function handleImportFileUpload(ev) {
  const file = ev.target?.files?.[0];
  if (!file) return;
  const isJson = String(file.name || '').toLowerCase().endsWith('.json');
  const reader = new FileReader();

  reader.onload = (e) => {
    const content = String(e.target?.result || '');
    if (isJson) {
      try {
        const parsed = JSON.parse(content);
        if (!parsed || typeof parsed !== 'object') {
          showToast('File JSON tidak berisi daftar transaksi yang valid.', true);
          return;
        }
        const rows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.trades) ? parsed.trades : []);
        if (!rows.length) { showToast('File JSON tidak berisi daftar transaksi yang valid.', true); return; }

        if (!Array.isArray(parsed)) {
          if (Array.isArray(parsed.checklists)) {
            parsed.checklists.forEach((chk) => { if (chk?.id) checklistByIdMap.set(String(chk.id), chk); });
            invalidateChecklistMatchCache();
          }
          if (Number(parsed.starting_balance) > 0) {
            startingBalance = Number(parsed.starting_balance);
            if ($('starting-balance-input')) $('starting-balance-input').value = String(startingBalance);
            try { localStorage.setItem(KEYS.BALANCE, String(startingBalance)); } catch (err) {}
          }
        }

        const { added, updated } = upsertTradesToLocal(rows, 'Backup Import');
        saveLocalTrades();
        populateDynamicFilterDropdowns();
        applyFilters();
        closeImportModal();
        showToast(`Restore JSON presisi selesai: ${added} baru, ${updated} diperbarui.`);
      } catch (err) {
        showToast('File JSON rusak atau format tidak dikenali: ' + (err.message || err), true);
      } finally {
        if (ev?.target) ev.target.value = '';
      }
    } else {
      processCsvTextImport(content, ev);
    }
  };
  reader.readAsText(file);
}

function parseCsvRowsProperly(csvText) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const nextCh = csvText[i + 1];
    if (ch === '"') {
      if (inQuotes && nextCh === '"') { cell += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || (ch === '\r' && nextCh === '\n')) && !inQuotes) {
      if (ch === '\r') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function buildValidatedLocalDate(y, m, d, hh = 0, mm = 0, ss = 0) {
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  const dt = new Date(y, m - 1, d, hh, mm, ss);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function parseFlexibleCsvDate(rawVal) {
  const str = String(rawVal || '').trim();
  if (!str) return null;
  const mt = str.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (mt) return buildValidatedLocalDate(Number(mt[1]), Number(mt[2]), Number(mt[3]), Number(mt[4] || 0), Number(mt[5] || 0), Number(mt[6] || 0));
  const dmy = str.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (dmy) return buildValidatedLocalDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]), Number(dmy[4] || 0), Number(dmy[5] || 0), Number(dmy[6] || 0));
  const fb = new Date(str);
  return !isNaN(fb.getTime()) ? fb : null;
}

function parseCsvNumericValue(rawVal, fallback = 0) {
  if (rawVal === null || rawVal === undefined) return fallback;
  let s = String(rawVal).trim().replace(/[$€£¥\s]/g, '');
  if (!s) return fallback;
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  s = s.replace(/[^0-9.,\-]/g, '');
  if (!s) return fallback;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaParts = s.split(',');
    if (commaParts.length > 2 || (/^-?[1-9]\d{0,2}(,\d{3})+$/.test(s))) {
      s = s.replace(/,/g, '');
    } else {
      s = s.replace(',', '.');
    }
  } else if (hasDot) {
    const dotParts = s.split('.');
    if (dotParts.length > 2) {
      s = s.replace(/\./g, '');
    }
  }

  const num = parseFloat(s);
  return Number.isFinite(num) ? num : fallback;
}

function processCsvTextImport(text, ev) {
  try {
  const parsedRows = parseCsvRowsProperly(text);
  if (parsedRows.length < 2) { showToast('File CSV kosong atau format tidak valid.', true); return; }

  const headers = parsedRows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_ ]/g, ''));
  const idxOf = (...names) => headers.findIndex((h) => names.includes(h));

  const idx = {
    ticket: idxOf('external_ticket', 'ticket', 'position', 'order', 'deal', 'id'),
    sym: idxOf('symbol', 'pair', 'item', 'aset', 'instrument'),
    side: idxOf('side', 'type', 'direction', 'aksi', 'posisi'),
    lot: idxOf('lot_size', 'lot', 'lots', 'volume', 'size'),
    entry: idxOf('entry_price', 'entry', 'open_price', 'open price', 'price'),
    exit: idxOf('exit_price', 'exit', 'close_price', 'close price'),
    sl: idxOf('sl', 'stop_loss', 'stop loss', 'stoploss'),
    tp: idxOf('tp', 'take_profit', 'take profit', 'takeprofit'),
    pnl: idxOf('pnl', 'profit', 'net_pnl', 'net pnl', 'hasil'),
    comm: idxOf('commission', 'comm', 'komisi'),
    swap: idxOf('swap'),
    session: idxOf('session_name', 'session', 'sesi'),
    setup: idxOf('setup_tag', 'setup', 'metode', 'strategy'),
    ref: idxOf('refinement'),
    conf: idxOf('confirmation', 'confirmation_type', 'konfirmasi'),
    emo: idxOf('emotion_tag', 'emotion', 'emosi', 'psikologi'),
    disc: idxOf('discipline', 'disiplin'),
    rule: idxOf('rulestatus', 'rule_status', 'rules'),
    notes: idxOf('notes', 'note', 'comment', 'catatan')
  };

  const timeIndices = headers.map((h, i) => (['time', 'date', 'datetime', 'timestamp', 'waktu'].includes(h) ? i : -1)).filter((i) => i >= 0);
  let iOpen = idxOf('opened_at', 'open_time', 'open time', 'entry_time', 'entry time', 'waktu open', 'waktu_open');
  let iClose = idxOf('closed_at', 'close_time', 'close time', 'exit_time', 'exit time', 'waktu close', 'waktu_close');
  if (iOpen < 0 && timeIndices.length > 0) iOpen = timeIndices[0];
  if (iClose < 0 && timeIndices.length > 1) iClose = timeIndices[1];
  if (iClose < 0 && iOpen >= 0) iClose = iOpen;

  const normalizedCsvRecords = [];
  for (let i = 1; i < parsedRows.length; i++) {
    const cols = parsedRows[i];
    const sym = (cols[idx.sym] || '').toUpperCase().trim();
    if (!sym || sym === 'ACCOUNT_BALANCE') continue;

    const openDt = (iOpen >= 0 ? parseFlexibleCsvDate(cols[iOpen]) : null) || new Date();
    const closeDt = (iClose >= 0 ? parseFlexibleCsvDate(cols[iClose]) : null) || openDt;
    const rawNotes = idx.notes >= 0 ? (cols[idx.notes] || '') : '';
    const confStr = idx.conf >= 0 ? (cols[idx.conf] || '') : '';

    let parsedNotesJson = null;
    if (rawNotes.trim().startsWith('{') && rawNotes.trim().endsWith('}')) {
      try {
        const obj = JSON.parse(rawNotes.trim());
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) parsedNotesJson = obj;
      } catch (e) {}
    }
    const notesStr = JSON.stringify({
      text: parsedNotesJson ? (parsedNotesJson.text || '') : rawNotes,
      sl: idx.sl >= 0 ? parseCsvNumericValue(cols[idx.sl], 0) : Number(parsedNotesJson?.sl || 0),
      tp: idx.tp >= 0 ? parseCsvNumericValue(cols[idx.tp], 0) : Number(parsedNotesJson?.tp || 0),
      refinement: (idx.ref >= 0 && cols[idx.ref]) ? cols[idx.ref] : (parsedNotesJson?.refinement || ''),
      confirmationType: confStr || parsedNotesJson?.confirmationType || 'Tanpa Konfirmasi',
      hasConfirmation: confStr ? confStr.toLowerCase() !== 'tanpa konfirmasi' : Boolean(parsedNotesJson?.hasConfirmation),
      discipline: idx.disc >= 0 ? parseCsvNumericValue(cols[idx.disc], 4) : Number(parsedNotesJson?.discipline || 4),
      ruleStatus: (idx.rule >= 0 && cols[idx.rule]) ? cols[idx.rule] : (parsedNotesJson?.ruleStatus || 'ON_PLAN'),
      ...(parsedNotesJson || {})
    });

    const utcH = openDt.getUTCHours();
    const inferredSession = utcH < 7 ? 'Asia' : (utcH < 12 ? 'London' : (utcH < 16 ? 'London-NY Overlap' : 'New York'));

    normalizedCsvRecords.push({
      id: `csv_${Date.now()}_${i}`,
      external_ticket: (idx.ticket >= 0 && cols[idx.ticket]) ? cols[idx.ticket] : `CSV_${Date.now()}_${i}`,
      symbol: sym,
      side: (cols[idx.side] || 'BUY').toUpperCase().includes('SELL') ? 'SELL' : 'BUY',
      lot_size: idx.lot >= 0 ? parseCsvNumericValue(cols[idx.lot], 0.1) : 0.1,
      entry_price: idx.entry >= 0 ? parseCsvNumericValue(cols[idx.entry], 0) : 0,
      exit_price: idx.exit >= 0 ? parseCsvNumericValue(cols[idx.exit], 0) : 0,
      pnl: idx.pnl >= 0 ? parseCsvNumericValue(cols[idx.pnl], 0) : 0,
      commission: idx.comm >= 0 ? parseCsvNumericValue(cols[idx.comm], 0) : 0,
      swap: idx.swap >= 0 ? parseCsvNumericValue(cols[idx.swap], 0) : 0,
      session_name: (idx.session >= 0 && cols[idx.session]) ? cols[idx.session] : inferredSession,
      setup_tag: (idx.setup >= 0 && cols[idx.setup]) ? cols[idx.setup] : 'CSV Import',
      emotion_tag: (idx.emo >= 0 && cols[idx.emo]) ? cols[idx.emo] : 'Tenang & Disiplin',
      notes: notesStr,
      opened_at: openDt.toISOString(),
      closed_at: closeDt.toISOString()
    });
  }

  const { added, updated } = upsertTradesToLocal(normalizedCsvRecords, 'CSV Import');
  saveLocalTrades();
  populateDynamicFilterDropdowns();
  applyFilters();
  closeImportModal();
  showToast(`Import selesai: ${added} transaksi baru ditambahkan, ${updated} transaksi diperbarui.`);
  } finally {
    if (ev?.target) ev.target.value = '';
  }
}

function loadDemoSampleTrades() {
  const pairs = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'BTCUSD'];
  const setups = ['SMC', 'ICT', 'Liquidity Sweep', 'Supply & Demand'];
  const sessions = ['Asia', 'London', 'London-NY Overlap', 'New York'];
  const now = Date.now();

  const demoList = Array.from({ length: 20 }, (_, i) => {
    const sym = pairs[i % pairs.length];
    const isWin = i % 3 !== 0;
    const side = i % 2 === 0 ? 'BUY' : 'SELL';
    const basePrice = sym === 'XAUUSD' ? 2640 : (sym === 'BTCUSD' ? 92000 : (sym === 'USDJPY' ? 152.5 : 1.085));
    const step = sym === 'XAUUSD' ? 5 : (sym === 'BTCUSD' ? 450 : (sym === 'USDJPY' ? 0.35 : 0.0025));
    const dec = (sym === 'XAUUSD' || sym === 'BTCUSD') ? 2 : 5;
    const entry = Number((basePrice + (i % 5) * step * 0.2).toFixed(dec));
    const sl = Number((side === 'BUY' ? entry - step : entry + step).toFixed(dec));
    const tp = Number((side === 'BUY' ? entry + step * 2 : entry - step * 2).toFixed(dec));
    const closeTs = now - i * 14 * 3600 * 1000;

    return {
      id: `demo_${now}_${i}`,
      external_ticket: `DEMO_${now}_${i}`,
      symbol: sym,
      side,
      lot_size: 0.2,
      entry_price: entry,
      exit_price: isWin ? tp : sl,
      pnl: isWin ? Number((120 + (i % 4) * 25).toFixed(2)) : Number((-65 - (i % 3) * 10).toFixed(2)),
      session_name: sessions[i % sessions.length],
      setup_tag: setups[i % setups.length],
      emotion_tag: isWin ? 'Tenang & Disiplin' : (i === 3 ? 'FOMO' : 'Tenang & Disiplin'),
      notes: JSON.stringify({
        text: `Demo Trade #${i + 1}`,
        sl, tp, riskUsd: 65, plannedRR: 2.0,
        discipline: isWin ? 5 : 3,
        ruleStatus: i === 3 ? 'OFF_PLAN' : 'ON_PLAN',
        refinement: 'FVG',
        confirmationType: 'CHoCH / MSS di Lower Timeframe (LTF)',
        hasConfirmation: true
      }),
      opened_at: new Date(closeTs - 2 * 3600 * 1000).toISOString(),
      closed_at: new Date(closeTs).toISOString()
    };
  });

  upsertTradesToLocal(demoList, 'Demo Setup');
  saveLocalTrades();
  populateDynamicFilterDropdowns();
  applyFilters();
  closeImportModal();
  showToast('20 data transaksi contoh berhasil dimuat.');
}

// ==================== KATALOG STRATEGI & FALLBACK SVG ====================
const STRATEGY_FRAMEWORK_CATALOG = [
  {
    method: 'SMC Weak Trend',
    refinements: ['OB + FVG (HTF)', 'OB', 'FVG', 'Liq Sweep'],
    confirmations: ['MSS + Impuls FVG', 'CHoCH / MSS (LTF)', 'CISD']
  },
  {
    method: 'SMC M5 Cont',
    refinements: ['FVG', 'Breaker', 'OB'],
    confirmations: ['Struktur M5 + MSS', 'CHoCH / MSS (LTF)', 'BOS LTF', 'CISD']
  },
  {
    method: 'Trend Re-entry',
    refinements: ['OB / FVG', 'Flip (RBS/SBR)', 'Retest / Inducement'],
    confirmations: ['CISD', 'CHoCH / MSS (LTF)', 'Wick Rejection', 'No Confirmation']
  },
  {
    method: 'Fibo / Wave',
    refinements: ['Golden Pocket (0.618–0.65)', 'OTE', 'End Wave 2 / 4'],
    confirmations: ['Fibo + MSS / Engulfing', 'Impuls Wave 3 / 5']
  },
  {
    method: 'Trendline',
    refinements: ['3rd Touch / Retest'],
    confirmations: ['Bounce (Pin Bar/Engulfing)', 'Close Breakout']
  },
  {
    method: 'Liq Sweep',
    refinements: ['EQH / EQL', 'BSL / SSL'],
    confirmations: ['Wick Rejection', 'Close Inside Range', 'MSS (LTF)']
  },
  {
    method: 'Fakeout Reclaim',
    refinements: ['Outer Range / SNR'],
    confirmations: ['Trap + Impulsive Reclaim']
  },
  {
    method: 'SnD Fresh',
    refinements: ['Fresh Zone', 'Decisional / Origin'],
    confirmations: ['Engulfing in Zone', 'Minor Break (LTF)']
  },
  {
    method: 'SNR Flip',
    refinements: ['Flip (RBS/SBR)', 'Major Level'],
    confirmations: ['Wick Rejection', 'Engulfing', 'Pin Bar']
  },
  {
    method: 'Break & Retest',
    refinements: ['Structure Retest'],
    confirmations: ['Retest Rejection', 'Breakout Continuation']
  },
  {
    method: 'Chart Pattern',
    refinements: ['Neckline', 'Pattern Border'],
    confirmations: ['Close Break + Retest']
  },
  {
    method: 'PA Rejection',
    refinements: ['SNR / SND / OB'],
    confirmations: ['Break High/Low Confirm Candle']
  }
];

const FALLBACK_SVG_PATHS = {
  'candlestick-chart': '<path d="M9 5v4"/><rect width="4" height="6" x="7" y="9" rx="1"/><path d="M9 15v2"/><path d="M17 3v2"/><rect width="4" height="8" x="15" y="5" rx="1"/><path d="M17 13v3"/><path d="M3 3v18h18"/>',
  'layout-dashboard': '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  'table-2': '<path d="M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18"/>',
  'radar': '<path d="M19.07 4.93A10 10 0 0 0 6.99 3.34"/><path d="M4 6h.01"/><path d="M2.29 9.62A10 10 0 1 0 21.31 8.35"/><path d="M16.24 7.76A6 6 0 1 0 8.23 16.67"/><path d="M12 18h.01"/><path d="M17.99 11.66A6 6 0 0 1 15.77 16.67"/><circle cx="12" cy="12" r="2"/><path d="m13.41 10.59 5.66-5.66"/>',
  'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  'moon': '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  'sunrise': '<path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
  'eye': '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  'cloud': '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  'upload': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  'file-code-2': '<path d="M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m5 12-3 3 3 3"/><path d="m9 18 3-3-3-3"/>',
  'plus': '<path d="M5 12h14"/><path d="M12 5v14"/>',
  'sliders-horizontal': '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  'shield-check': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  'shield-alert': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  'wallet': '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  'target': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  'scale': '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  'trending-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  'line-chart': '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
  'calendar-days': '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/><path d="M16 18h.01"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'award': '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
  'sparkles': '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  'hard-drive': '<line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/>',
  'history': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  'pencil': '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  'trash-2': '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  'play': '<polygon points="6 3 20 12 6 21 6 3"/>',
  'pause': '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  'play-circle': '<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>',
  'list-checks': '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  'git-merge': '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
};

// ==================== INISIALISASI APLIKASI ====================
async function initTradeJurnalApp() {
  applyVisualTheme(visualTheme);

  if ($('starting-balance-input')) $('starting-balance-input').value = String(startingBalance);
  if ($('filter-day-start-hour')) $('filter-day-start-hour').value = String(dayStartHour);
  setText('calendar-rollover-note', `Siklus buka hari ${String(dayStartHour).padStart(2, '0')}:00`);

try {
    const savedGr = JSON.parse(localStorage.getItem(KEYS.GUARDRAIL) || 'null');
    if (savedGr) {
      guardrailRules = { ...guardrailRules, ...savedGr };
      if ($('gr-max-trades')) $('gr-max-trades').value = guardrailRules.maxTradesPerDay;
      if ($('gr-max-daily-dd')) $('gr-max-daily-dd').value = guardrailRules.maxDailyDdPct;
      if ($('gr-max-total-dd')) $('gr-max-total-dd').value = guardrailRules.maxTotalDdPct;
    }
  } catch (e) {
    console.warn('Gagal membaca pengaturan guardrail lokal:', e);
  }

  const tradesTbody = $('trades-table-body');
  if (tradesTbody && !tradesTbody.dataset.delegated) {
    tradesTbody.dataset.delegated = '1';
    tradesTbody.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('button[data-trade-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-trade-action');
      const id = btn.getAttribute('data-trade-id');
      if (!id) return;
      if (action === 'replay') openReplayModal(id);
      else if (action === 'edit') openTradeModal(id);
      else if (action === 'delete') deleteTradeById(id);
    });
  }

  syncChartTimezoneDropdowns();
  loadLocalTrades();
  populateDynamicFilterDropdowns();
  applyFilters();

  if (window.supabase && typeof window.supabase.createClient === 'function') {
    try {
      sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      const { data } = await sbClient.auth.getSession();
      currentUser = data?.session?.user || null;
      updateCloudAuthUi();
      if (currentUser) {
        await pullTradesFromCloud(false);
      } else {
        await loadChecklistMapFromCloud();
        applyFilters();
      }
    } catch (e) {
      console.warn('Supabase init fallback ke Local Mode:', e);
    }
  }
  
  refreshIcons();

  window.addEventListener('online', () => {
    if (sbClient && currentUser) pullTradesFromCloud(false);
  });

  window.addEventListener('beforeunload', () => {
    if (typeof stopReplayTimer === 'function') stopReplayTimer();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTradeJurnalApp);
} else {
  initTradeJurnalApp();
}