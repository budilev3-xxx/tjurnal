// ==================== KONFIGURASI SUPABASE & TEMPLATE CHECKLIST ====================
const SUPABASE_URL = "https://tmttmwvhfzpmxcighjpj.supabase.co";
const SUPABASE_KEY = "sb_publishable_yscQ6sEimvAGJUPlNrqFcA_L9CFBaq1";
const STORAGE_KEY_THEME = "tradevault_pro_visual_theme_v1";
const SYMBOL_STORAGE_KEY = "trade_jurnal_checklist_symbols_v1";
const IGNORED_TRADES_STORAGE_KEY = "trade_jurnal_ignored_sync_trades_v1";

const DEFAULT_CHECKLIST_ITEMS = [
  // Struktur & Setup
  { id: "htf_bias", category: "Struktur & Setup", label: "Bias arah Higher Timeframe (H4/Daily) sudah jelas & searah", checked: false },
  { id: "poi_zone", category: "Struktur & Setup", label: "Harga berada di zona POI valid (OB / FVG / SnD / SnR)", checked: false },
  { id: "liquidity_sweep", category: "Struktur & Setup", label: "Terjadi liquidity sweep / inducement sebelum masuk zona", checked: false },
  { id: "setup_a_plus", category: "Struktur & Setup", label: "Setup memenuhi seluruh kriteria A+ sesuai trading plan", checked: false },

  // Konfirmasi & Timing
  { id: "ltf_confirmation", category: "Konfirmasi & Timing", label: "Ada konfirmasi LTF valid (CHoCH / MSS / Rejection kuat)", checked: false },
  { id: "killzone_session", category: "Konfirmasi & Timing", label: "Entry dilakukan pada jam sesi aktif (London / NY Killzone)", checked: false },
  { id: "not_chasing", category: "Konfirmasi & Timing", label: "Tidak mengejar harga (FOMO) setelah candle impulsif jauh", checked: false },

  // Risiko & Eksekusi
  { id: "sl_structural", category: "Risiko & Eksekusi", label: "Stop Loss diletakkan di balik struktur invalidasi yang logis", checked: false },
  { id: "rr_minimum", category: "Risiko & Eksekusi", label: "Potensi Risk : Reward minimal 1:2 ke target likuiditas terdekat", checked: false },
  { id: "lot_calculated", category: "Risiko & Eksekusi", label: "Ukuran lot sudah dihitung sesuai batas risiko harian (<= 1-2%)", checked: false },
  { id: "spread_ok", category: "Risiko & Eksekusi", label: "Spread & biaya transaksi berada dalam batas normal", checked: false },

  // Konteks & Mental
  { id: "no_red_news", category: "Konteks & Mental", label: "Sudah cek kalender ekonomi (tidak ada High Impact News mendadak)", checked: false },
  { id: "calm_mindset", category: "Konteks & Mental", label: "Kondisi mental tenang, fokus, dan tidak sedang revenge trading", checked: false },
  { id: "accept_risk", category: "Konteks & Mental", label: "Siap menerima risiko SL sepenuhnya tanpa menggeser SL menjauh", checked: false }
];

let db = null;
let currentUser = null;
let currentItems = cloneDefaultItems();
let recentRowsCache = [];
let exactPendingTotal = null;
let exactMatchedTotal = null;
let availableTradesCache = [];
let activeHistoryFilter = "pending";
let recentCurrentPage = 1;
let recentPageSize = 15;
let editingChecklistId = null;
let editingMatchedLinkId = null;
let isWarmLightTheme = false;

function cloneDefaultItems() {
  return DEFAULT_CHECKLIST_ITEMS.map(item => ({ ...item, checked: false }));
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const BASE_3CHAR_SYMBOLS = new Set(["BTC", "ETH", "XAU", "XAG", "WTI", "BCH", "LTC", "XRP", "ADA", "SOL", "DOT", "ZEC", "EOS", "XMR", "TRX", "BNB", "TON", "SUI", "APT", "UNI", "ARB"]);

function normalizeBrokerSymbol(sym) {
  return String(sym || "")
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/(MICRO|PRO|ECN|RAW|STD|CENT|M|C|I)$/, (m, suffix, offset, full) => {
      const base = full.slice(0, full.length - suffix.length);
      if (base.length >= 4) return "";
      if (BASE_3CHAR_SYMBOLS.has(base) && /^[MCI]$/.test(suffix)) return "";
      return m;
    });
}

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

let tvChecklistChartVisible = true;
let tvChecklistRefreshTimer = null;
let tvChecklistLastKey = "";
let tvChecklistWidgetInstance = null;
let tvChecklistRetryCount = 0;
let tvChecklistRetryTimer = null;

function splitChecklistTags(val) {
  return String(val || "").split(",").map(s => s.trim()).filter(Boolean);
}

const ALL_CATALOG_REFINEMENTS = new Set(
  STRATEGY_FRAMEWORK_CATALOG.flatMap(item => (item.refinements || []).map(r => r.toLowerCase()))
);
const ALL_CATALOG_CONFIRMATIONS = new Set(
  STRATEGY_FRAMEWORK_CATALOG.flatMap(item => (item.confirmations || []).map(c => c.toLowerCase()))
);

function getMatchedStrategyCatalogItems(setupValue) {
  const selectedSetupsLower = splitChecklistTags(setupValue).map(s => s.toLowerCase());
  return STRATEGY_FRAMEWORK_CATALOG.filter(item => {
    const mLower = item.method.toLowerCase();
    return selectedSetupsLower.some(sel =>
      sel === mLower ||
      sel.includes(mLower) ||
      (sel.length >= 2 && mLower.includes(sel))
    );
  });
}

function pruneStrategyChildInputs() {
  const setupEl = document.getElementById("inputSetupTag");
  const refEl = document.getElementById("inputRefinement");
  const confEl = document.getElementById("inputConfirmation");
  const matched = getMatchedStrategyCatalogItems(setupEl?.value);

  const allowedRefs = new Set(
    matched.flatMap(item => (item.refinements || []).map(r => r.toLowerCase()))
  );
  const allowedConfs = new Set(
    matched.flatMap(item => (item.confirmations || []).map(c => c.toLowerCase()))
  );

  if (refEl) {
    const filteredRefs = splitChecklistTags(refEl.value).filter(tag => {
      const low = tag.toLowerCase();
      return !ALL_CATALOG_REFINEMENTS.has(low) || allowedRefs.has(low);
    });
    refEl.value = filteredRefs.join(", ");
  }

  if (confEl) {
    const filteredConfs = splitChecklistTags(confEl.value).filter(tag => {
      const low = tag.toLowerCase();
      return !ALL_CATALOG_CONFIRMATIONS.has(low) || allowedConfs.has(low);
    });
    confEl.value = filteredConfs.join(", ");
  }
}

function toggleChecklistTagValue(inputId, tagValue) {
  const el = document.getElementById(inputId);
  if (!el) return;
  const list = splitChecklistTags(el.value);
  const idx = list.findIndex(x => x.toLowerCase() === tagValue.toLowerCase());
  if (idx >= 0) list.splice(idx, 1);
  else list.push(tagValue);
  el.value = list.join(", ");
  if (inputId === "inputSetupTag") {
    pruneStrategyChildInputs();
  }
  renderChecklistStrategyPickers();
}

function setChecklistNoConfirmation() {
  const el = document.getElementById("inputConfirmation");
  if (el) el.value = "Tanpa Konfirmasi";
  renderChecklistStrategyPickers();
}

function renderChecklistStrategyPickers(pruneChildren = false) {
  if (pruneChildren) {
    pruneStrategyChildInputs();
  }
  const setupEl = document.getElementById("inputSetupTag");
  const refEl = document.getElementById("inputRefinement");
  const confEl = document.getElementById("inputConfirmation");
  const setupBox = document.getElementById("chkSetupChips");
  const refBox = document.getElementById("chkRefinementChips");
  const confBox = document.getElementById("chkConfirmChips");
  if (!setupBox || !refBox || !confBox) return;

  const selectedSetups = splitChecklistTags(setupEl?.value);
  const selectedSetupsLower = selectedSetups.map(s => s.toLowerCase());
  const selectedRefsLower = splitChecklistTags(refEl?.value).map(s => s.toLowerCase());
  const selectedConfsLower = splitChecklistTags(confEl?.value).map(s => s.toLowerCase());

  setupBox.innerHTML = STRATEGY_FRAMEWORK_CATALOG.map(item => {
    const active = selectedSetupsLower.includes(item.method.toLowerCase());
    const cls = active
      ? "px-2 py-0.5 rounded-md text-xs font-bold bg-teal-500/25 text-emerald-300 border border-teal-400/60 transition"
      : "px-2 py-0.5 rounded-md text-xs font-medium bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/60 transition";
    return `<button type="button" data-chk-target="inputSetupTag" data-chk-val="${escapeHtml(item.method)}" class="${cls}">${active ? "✓ " : ""}${escapeHtml(item.method)}</button>`;
  }).join("");

  const matched = getMatchedStrategyCatalogItems(setupEl?.value);

  if (!matched.length) {
    refBox.innerHTML = '<span class="text-xs text-slate-400 italic">Pilih Metode di atas...</span>';
    confBox.innerHTML = '<span class="text-xs text-slate-400 italic">Pilih Metode di atas...</span>';
    return;
  }

  const buildChips = (key, targetId, activeLower, activeCls) => {
    const seen = new Set();
    const out = [];
    matched.forEach(grp => {
      (grp[key] || []).forEach(lbl => {
        const k = lbl.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        const isAct = activeLower.includes(k);
        const cls = isAct
          ? activeCls
          : "px-2 py-0.5 rounded-md text-xs font-medium bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/60 transition";
        out.push(`<button type="button" data-chk-target="${targetId}" data-chk-val="${escapeHtml(lbl)}" class="${cls}">${isAct ? "✓ " : ""}${escapeHtml(lbl)}</button>`);
      });
    });
    return out.join("");
  };

  refBox.innerHTML = buildChips("refinements", "inputRefinement", selectedRefsLower, "px-2 py-0.5 rounded-md text-xs font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-400/60 transition");
  confBox.innerHTML = buildChips("confirmations", "inputConfirmation", selectedConfsLower, "px-2 py-0.5 rounded-md text-xs font-bold bg-teal-500/25 text-emerald-300 border border-teal-400/60 transition");
}

function mapSymbolToTradingView(rawSym) {
  let clean = normalizeBrokerSymbol(rawSym || "XAUUSD");
  if (!clean) clean = "XAUUSD";
  if (clean.startsWith("XAU")) return "OANDA:XAUUSD";
  if (clean.startsWith("XAG")) return "OANDA:XAGUSD";
  if (clean.includes("US30") || clean.includes("DJ30")) return "CAPITALCOM:US30";
  if (clean.includes("NAS100") || clean.includes("USTEC") || clean.includes("US100")) return "CAPITALCOM:US100";
  if (clean.includes("SPX500") || clean.includes("US500") || clean.includes("SP500") || clean.includes("SPX")) return "OANDA:SPX500USD";
  if (clean.startsWith("BTC")) return "BITSTAMP:BTCUSD";
  if (clean.startsWith("ETH")) return "BITSTAMP:ETHUSD";
  if (clean.endsWith("USDC") && clean.length >= 7) clean = clean.slice(0, -1);
  const cryptoBases = new Set(["SOL", "XRP", "ADA", "BNB", "LTC", "BCH", "DOT", "ZEC", "EOS", "XMR", "TRX", "TON", "SUI", "APT", "UNI", "ARB", "DOGE", "AVAX", "LINK", "MATIC", "POL", "SHIB", "PEPE", "PEOPLE", "WIF", "BONK", "FLOKI", "NEAR", "FET", "INJ", "OP", "SEI", "TIA", "RUNE", "AAVE", "ATOM", "FTM"]);
  if (clean.length === 6 && clean.endsWith("USD") && cryptoBases.has(clean.slice(0, 3))) {
    return `BINANCE:${clean}T`;
  }
  if (clean.length > 6 && (clean.endsWith("USDT") || clean.endsWith("USD"))) {
    const base = clean.endsWith("USDT") ? clean.slice(0, -4) : clean.slice(0, -3);
    if (cryptoBases.has(base)) return `BINANCE:${base}USDT`;
  }
  if (clean.length === 6) return `FX:${clean}`;
  return clean;
}

function renderChecklistTradingView(force = false) {
  clearTimeout(tvChecklistRetryTimer);
  if (!tvChecklistChartVisible) return;
  const container = document.getElementById("tvChecklistContainer");
  if (!container) return;

  const rawSym = document.getElementById("inputSymbol")?.value || "XAUUSD";
  const tvSymbol = mapSymbolToTradingView(rawSym);
  const interval = document.getElementById("tvChecklistInterval")?.value || "15";
  const theme = isWarmLightTheme ? "light" : "dark";
  const key = `${tvSymbol}|${interval}|${theme}|${checklistTimezoneMode}`;

  const badge = document.getElementById("tvChecklistSymbolBadge");
  if (badge) badge.textContent = tvSymbol;

  if (!window.TradingView || typeof window.TradingView.widget !== "function") {
    tvChecklistLastKey = "";
    if (tvChecklistRetryCount < 20) {
      container.innerHTML = '<div class="h-full flex items-center justify-center text-xs text-slate-400">Memuat widget TradingView...</div>';
      tvChecklistRetryCount++;
      tvChecklistRetryTimer = setTimeout(() => renderChecklistTradingView(true), 500);
    } else {
      container.innerHTML = '<div class="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-400"><span>Widget TradingView gagal dimuat (koneksi lambat).</span><button type="button" onclick="tvChecklistRetryCount=0; renderChecklistTradingView(true);" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 font-semibold transition">Muat Ulang Chart</button></div>';
    }
    return;
  }

  if (!force && key === tvChecklistLastKey) return;
  tvChecklistLastKey = key;
  tvChecklistRetryCount = 0;

  if (tvChecklistWidgetInstance && typeof tvChecklistWidgetInstance.remove === "function") {
    try { tvChecklistWidgetInstance.remove(); } catch (_) {}
  }
  tvChecklistWidgetInstance = null;
  container.innerHTML = "";

  const tvTz = (() => {
    if (checklistTimezoneMode === "UTC") return "Etc/UTC";
    const offsetMin = -new Date().getTimezoneOffset();
    if (offsetMin === 480) return "Asia/Singapore";
    if (offsetMin === 420) return "Asia/Jakarta";
    if (offsetMin === 540) return "Asia/Tokyo";
    try {
      const iana = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (iana === "UTC") return "Etc/UTC";
      if (iana) return iana;
    } catch (_) {}
    return "Etc/UTC";
  })();

  requestAnimationFrame(() => {
    tvChecklistWidgetInstance = new window.TradingView.widget({
      autosize: true,
      symbol: tvSymbol,
      interval: interval,
      timezone: tvTz,
      theme: theme,
      style: "1",
      locale: "id",
      enable_publishing: false,
      allow_symbol_change: true,
      hide_side_toolbar: false,
      container_id: "tvChecklistContainer"
    });
  });
}

function scheduleChecklistChartRefresh() {
  clearTimeout(tvChecklistRefreshTimer);
  tvChecklistRefreshTimer = setTimeout(() => renderChecklistTradingView(), 380);
}

function selectChecklistChartInterval(tfVal) {
  const input = document.getElementById("tvChecklistInterval");
  if (input) input.value = String(tfVal || "15");
  document.querySelectorAll(".tv-chk-tf-btn").forEach(btn => {
    const active = btn.getAttribute("data-tv-tf") === String(tfVal);
    btn.className = active
      ? "tv-chk-tf-btn px-2 py-0.5 rounded-lg bg-teal-500/20 text-emerald-300 border border-teal-500/40 transition"
      : "tv-chk-tf-btn px-2 py-0.5 rounded-lg text-slate-300 hover:text-white transition";
  });
  renderChecklistTradingView(true);
}

function onChecklistChartIntervalChange() {
  renderChecklistTradingView(true);
}

function toggleChecklistChart() {
  tvChecklistChartVisible = !tvChecklistChartVisible;
  const body = document.getElementById("tvChecklistBody");
  const btn = document.getElementById("tvChecklistToggleBtn");
  if (body) body.classList.toggle("hidden", !tvChecklistChartVisible);
  if (btn) btn.textContent = tvChecklistChartVisible ? "Sembunyikan Chart" : "Tampilkan Chart";
  if (tvChecklistChartVisible) renderChecklistTradingView(true);
}

// ==================== TEMA WARNA (DARK / WARM LIGHT) ====================
function applyPageTheme(themeName) {
  isWarmLightTheme = themeName === "warm-light";
  document.body.classList.toggle("theme-warm-light", isWarmLightTheme);
  document.documentElement.classList.toggle("dark", !isWarmLightTheme);
  try {
    localStorage.setItem(STORAGE_KEY_THEME, isWarmLightTheme ? "warm-light" : "soft-dark");
  } catch (_) {}

  const icon = document.getElementById("themeToggleIcon");
  const label = document.getElementById("themeToggleLabel");
  if (icon) icon.setAttribute("data-lucide", isWarmLightTheme ? "moon" : "sun");
  if (label) label.textContent = isWarmLightTheme ? "Mode Gelap" : "Mode Terang";

  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
  if (typeof renderChecklistTradingView === "function") {
    renderChecklistTradingView();
  }
}

const CHART_TZ_STORAGE_KEY = "trade_jurnal_chart_tz_v1";
let checklistTimezoneMode = (function () {
  try { return localStorage.getItem(CHART_TZ_STORAGE_KEY) === "UTC" ? "UTC" : "LOCAL"; } catch (_) { return "LOCAL"; }
})();

function getChecklistLocalTzShort() {
  const offsetMin = -new Date().getTimezoneOffset();
  if (offsetMin === 480) return "WITA";
  if (offsetMin === 420) return "WIB";
  if (offsetMin === 540) return "WIT";
  const sign = offsetMin >= 0 ? "+" : "-";
  const h = Math.floor(Math.abs(offsetMin) / 60);
  return `UTC${sign}${h}`;
}

function syncChecklistTimezoneButton() {
  const lbl = document.getElementById("chkTzToggleLabel");
  const btn = document.getElementById("chkTzToggleBtn");
  const icon = document.getElementById("chkTzToggleIcon");
  const isUtc = checklistTimezoneMode === "UTC";
  if (lbl) {
    lbl.textContent = isUtc ? "UTC+0" : getChecklistLocalTzShort();
  }
  if (btn) {
    btn.classList.toggle("text-amber-300", isUtc);
    btn.classList.toggle("text-slate-100", !isUtc);
  }
  if (icon) {
    icon.classList.toggle("text-amber-300", isUtc);
    icon.classList.toggle("text-cyan-300", !isUtc);
  }
}

function toggleChecklistTimezoneMode() {
  checklistTimezoneMode = checklistTimezoneMode === "UTC" ? "LOCAL" : "UTC";
  try { localStorage.setItem(CHART_TZ_STORAGE_KEY, checklistTimezoneMode); } catch (_) {}
  syncChecklistTimezoneButton();
  document.getElementById("chkTzToggleBtn")?.blur();
  renderFilteredRecentList();
  renderChecklistTradingView(true);
  const modal = document.getElementById("ignoredTradesModal");
  if (modal && !modal.classList.contains("hidden")) {
    renderIgnoredTradesModalTable();
  }
}

function formatChecklistDateTime(rawDt) {
  if (!rawDt) return "-";
  const d = new Date(rawDt);
  if (isNaN(d.getTime())) return "-";
  const opts = { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" };
  if (checklistTimezoneMode === "UTC") opts.timeZone = "UTC";
  const txt = d.toLocaleString("id-ID", opts);
  return checklistTimezoneMode === "UTC" ? `${txt} UTC` : txt;
}

function togglePageTheme() {
  applyPageTheme(isWarmLightTheme ? "soft-dark" : "warm-light");
}

// ==================== MANAJEMEN TRADE YANG DIABAIKAN ====================
function getLocalIgnoredTradeIdsSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORED_TRADES_STORAGE_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map(x => String(x)) : []);
  } catch (_) {
    return new Set();
  }
}

function getIgnoredTradeIdsSet() {
  const merged = getLocalIgnoredTradeIdsSet();
  availableTradesCache.forEach(tr => {
    if (tr && !tr.checklist_id && String(tr.checklist_status || "").toLowerCase() === "ignored") {
      merged.add(String(tr.id));
    }
  });
  return merged;
}

function saveIgnoredTradeIdsSet(setObj) {
  try {
    localStorage.setItem(IGNORED_TRADES_STORAGE_KEY, JSON.stringify(Array.from(setObj)));
  } catch (_) {}
  updateIgnoredTradesBanner();
}

function updateIgnoredTradesBanner() {
  const banner = document.getElementById("ignoredTradesBanner");
  const countEl = document.getElementById("ignoredTradesCount");
  const restoreBtn = document.getElementById("restoreAllIgnoredBtn");
  const ignoredSet = getIgnoredTradeIdsSet();
  const hasUnlinkedTrades = availableTradesCache.some(tr => tr && !tr.checklist_id);
  const isDualPane = Boolean(document.getElementById("recentPendingList") && document.getElementById("recentMatchedList"));
  if (countEl) countEl.textContent = String(ignoredSet.size);
  if (restoreBtn) {
    restoreBtn.classList.toggle("hidden", ignoredSet.size === 0);
  }
  if (banner) {
    const showInTab = isDualPane || activeHistoryFilter === "pending";
    banner.classList.toggle("hidden", !showInTab || (ignoredSet.size === 0 && !hasUnlinkedTrades));
  }
}

let ignoredModalDraftSet = new Set();
let ignoredModalInitialSet = new Set();
let ignoredModalFilter = "all";

function openIgnoredTradesModal(initialFilter = "all") {
  const modal = document.getElementById("ignoredTradesModal");
  if (!modal) return;
  ignoredModalInitialSet = getIgnoredTradeIdsSet();
  ignoredModalDraftSet = new Set(ignoredModalInitialSet);
  ignoredModalFilter = (initialFilter === "ignored" && ignoredModalInitialSet.size === 0)
    ? "all"
    : (initialFilter || "all");

  const searchEl = document.getElementById("ignoredModalSearch");
  if (searchEl) searchEl.value = "";

  setIgnoredModalFilter(ignoredModalFilter);
  modal.classList.remove("hidden");
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

function closeIgnoredTradesModal() {
  const modal = document.getElementById("ignoredTradesModal");
  if (modal) modal.classList.add("hidden");
}

function setIgnoredModalFilter(filterVal) {
  ignoredModalFilter = filterVal || "all";
  const wrap = document.getElementById("ignoredModalFilterPills");
  if (wrap) {
    wrap.querySelectorAll("[data-modal-filter]").forEach(btn => {
      const isAct = btn.getAttribute("data-modal-filter") === ignoredModalFilter;
      btn.classList.toggle("active", isAct);
    });
  }
  renderIgnoredTradesModalTable();
}

function getFilteredTradesForIgnoredModal() {
  const searchEl = document.getElementById("ignoredModalSearch");
  const q = String(searchEl?.value || "").trim().toLowerCase();

  return availableTradesCache
    .filter(tr => tr && !tr.checklist_id)
    .slice()
    .sort((a, b) => {
      const ta = new Date(a.opened_at || a.closed_at || 0).getTime() || 0;
      const tb = new Date(b.opened_at || b.closed_at || 0).getTime() || 0;
      return tb - ta;
    })
    .filter(tr => {
      const id = String(tr.id);
      const isHidden = ignoredModalDraftSet.has(id);
      if (ignoredModalFilter === "ignored" && !isHidden) return false;
      if (ignoredModalFilter === "active" && isHidden) return false;
      if (!q) return true;
      const hay = `${tr.symbol || ""} ${tr.side || ""} ${tr.external_ticket || ""} ${tr.entry_price ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
}

function updateIgnoredModalSummaryAndSelectAll(visibleTrades) {
  const allUnlinked = availableTradesCache.filter(tr => tr && !tr.checklist_id);
  let hiddenCount = 0;
  allUnlinked.forEach(tr => {
    if (ignoredModalDraftSet.has(String(tr.id))) hiddenCount++;
  });
  const activeCount = Math.max(0, allUnlinked.length - hiddenCount);

  const sumEl = document.getElementById("ignoredModalSummary");
  if (sumEl) {
    sumEl.textContent = `${hiddenCount} disembunyikan • ${activeCount} aktif (total ${allUnlinked.length})`;
  }

  const selectAllEl = document.getElementById("ignoredModalSelectAll");
  if (selectAllEl) {
    if (!visibleTrades.length) {
      selectAllEl.checked = false;
      selectAllEl.indeterminate = false;
    } else {
      const checkedVisible = visibleTrades.filter(tr => ignoredModalDraftSet.has(String(tr.id))).length;
      selectAllEl.checked = checkedVisible === visibleTrades.length;
      selectAllEl.indeterminate = checkedVisible > 0 && checkedVisible < visibleTrades.length;
    }
  }
}

function toggleIgnoredModalRow(tradeId, forceVal) {
  const id = String(tradeId);
  const next = typeof forceVal === "boolean" ? forceVal : !ignoredModalDraftSet.has(id);
  if (next) ignoredModalDraftSet.add(id);
  else ignoredModalDraftSet.delete(id);
  renderIgnoredTradesModalTable();
}

function toggleAllVisibleIgnoredModal(checked) {
  const visible = getFilteredTradesForIgnoredModal();
  visible.forEach(tr => {
    const id = String(tr.id);
    if (checked) ignoredModalDraftSet.add(id);
    else ignoredModalDraftSet.delete(id);
  });
  renderIgnoredTradesModalTable();
}

function uncheckAllIgnoredModal() {
  ignoredModalDraftSet.clear();
  renderIgnoredTradesModalTable();
}

function renderIgnoredTradesModalTable() {
  const tbody = document.getElementById("ignoredModalTbody");
  if (!tbody) return;
  const rows = getFilteredTradesForIgnoredModal();
  updateIgnoredModalSummaryAndSelectAll(rows);

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-8 text-center text-slate-400">Tidak ada transaksi tanpa checklist yang sesuai filter.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(tr => {
    const id = String(tr.id);
    const isHidden = ignoredModalDraftSet.has(id);
    const sideUpper = String(tr.side || "").toUpperCase();
    const sideBadge = sideUpper === "BUY"
      ? '<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-xs">BUY</span>'
      : sideUpper === "SELL"
        ? '<span class="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold text-xs">SELL</span>'
        : '<span class="text-slate-400 text-xs">-</span>';

    const hasPnl = tr.pnl !== null && tr.pnl !== undefined && tr.pnl !== "";
    const pnlRaw = hasPnl ? Number(tr.pnl) : NaN;
    const pnlVal = Number.isFinite(pnlRaw) ? (Math.abs(pnlRaw) < 0.005 ? 0 : pnlRaw) : null;
    const pnlHtml = pnlVal === null
      ? '<span class="text-slate-400">-</span>'
      : pnlVal > 0
        ? `<span class="text-emerald-400 font-semibold">+$${pnlVal.toFixed(2)}</span>`
        : pnlVal < 0
          ? `<span class="text-rose-400 font-semibold">-$${Math.abs(pnlVal).toFixed(2)}</span>`
          : '<span class="text-slate-300">$0.00</span>';

    const rawDt = tr.opened_at || tr.closed_at;
    const dtText = formatChecklistDateTime(rawDt);
    const statusBadge = isHidden
      ? '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/35">Disembunyikan</span>'
      : '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Aktif</span>';

    return `
      <tr class="hover:bg-slate-800/40 cursor-pointer transition ${isHidden ? "bg-amber-500/5" : ""}" onclick="if(event.target.type!=='checkbox') toggleIgnoredModalRow('${escapeHtml(id)}')">
        <td class="py-2 pl-4 pr-2">
          <input type="checkbox" ${isHidden ? "checked" : ""} onchange="toggleIgnoredModalRow('${escapeHtml(id)}', this.checked)" class="w-4 h-4 rounded accent-amber-500 cursor-pointer" />
        </td>
        <td class="py-2 px-2 text-slate-300 num-mono whitespace-nowrap">${escapeHtml(dtText)}</td>
        <td class="py-2 px-2 whitespace-nowrap">
          <span class="font-bold text-white num-mono mr-1.5">${escapeHtml(tr.symbol || "-")}</span>
          ${sideBadge}
        </td>
        <td class="py-2 px-2 text-right text-slate-200 num-mono">${tr.entry_price ?? "-"}</td>
        <td class="py-2 px-2 text-right num-mono">${pnlHtml}</td>
        <td class="py-2 pl-2 pr-4 text-right whitespace-nowrap">${statusBadge}</td>
      </tr>
    `;
  }).join("");
}

async function saveIgnoredTradesModalChanges() {
  const toHide = [];
  const toShow = [];

  ignoredModalDraftSet.forEach(id => {
    if (!ignoredModalInitialSet.has(id)) toHide.push(id);
  });
  ignoredModalInitialSet.forEach(id => {
    if (!ignoredModalDraftSet.has(id)) toShow.push(id);
  });

  if (!toHide.length && !toShow.length) {
    closeIgnoredTradesModal();
    return;
  }

  const saveBtn = document.getElementById("saveIgnoredModalBtn");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Menyimpan...";
  }

  let cloudOkHide = true;
  let cloudOkShow = true;
  try {
    if (db) {
      if (toHide.length) {
        const { error } = await db
          .from("trades")
          .update({ checklist_status: "ignored" })
          .in("id", toHide);
        if (error) cloudOkHide = false;
      }
      if (toShow.length) {
        const { error } = await db
          .from("trades")
          .update({ checklist_status: "not_filled" })
          .in("id", toShow);
        if (error) cloudOkShow = false;
      }
    } else {
      cloudOkHide = false;
      cloudOkShow = false;
    }

    const toHideSet = new Set(toHide);
    const toShowSet = new Set(toShow);
    availableTradesCache.forEach(tr => {
      const id = String(tr.id);
      if (toHideSet.has(id) && cloudOkHide) tr.checklist_status = "ignored";
      else if (toShowSet.has(id) && cloudOkShow) tr.checklist_status = "not_filled";
    });

    const localSet = getLocalIgnoredTradeIdsSet();
    if (cloudOkHide) {
      toHide.forEach(id => localSet.delete(id));
    } else {
      toHide.forEach(id => localSet.add(id));
    }
    if (cloudOkShow) {
      toShow.forEach(id => localSet.delete(id));
    }
    saveIgnoredTradeIdsSet(localSet);

    updateIgnoredTradesBanner();
    renderFilteredRecentList();
    closeIgnoredTradesModal();

    if ((!cloudOkShow && toShow.length) || (!cloudOkHide && toHide.length)) {
      const failParts = [];
      if (!cloudOkHide && toHide.length) failParts.push(`hide ${toHide.length} trade`);
      if (!cloudOkShow && toShow.length) failParts.push(`tampilkan ${toShow.length} trade`);
      setFeedback(
        `Gagal menyimpan ke Supabase (${failParts.join(", ")}). Perubahan hide disimpan lokal; coba lagi untuk sinkronisasi cloud.`,
        "error"
      );
    } else {
      const parts = [];
      if (toHide.length) parts.push(`${toHide.length} disembunyikan`);
      if (toShow.length) parts.push(`${toShow.length} ditampilkan ulang`);
      setFeedback(`Daftar hide diperbarui (${parts.join(", ")}) di Supabase.`, "success");
    }
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Simpan Perubahan";
    }
  }
}

async function ignoreSelectedTradeForChecklist(checklistId) {
  const selectEl = document.getElementById("tradeSelect_" + checklistId);
  const multiChecked = Array.from(document.querySelectorAll(`input[name="multiTrade_${checklistId}"]:checked`))
    .map(cb => String(cb.value || "").trim())
    .filter(Boolean);
  const tradeIds = (selectEl && selectEl.value)
    ? [String(selectEl.value).trim()]
    : Array.from(new Set(multiChecked));
  if (!tradeIds.length) {
    setFeedback("Pilih atau centang dulu transaksi yang ingin disembunyikan dari daftar sinkronisasi.", "warning");
    return;
  }

  let savedToCloud = false;
  if (db) {
    try {
      const { error } = await db
        .from("trades")
        .update({ checklist_status: "ignored" })
        .in("id", tradeIds);
      if (!error) {
        savedToCloud = true;
        const idSet = new Set(tradeIds);
        availableTradesCache.forEach(t => {
          if (idSet.has(String(t.id))) t.checklist_status = "ignored";
        });
      }
    } catch (_) {}
  }

  if (!savedToCloud) {
    const localSet = getLocalIgnoredTradeIdsSet();
    tradeIds.forEach(id => localSet.add(id));
    saveIgnoredTradeIdsSet(localSet);
  } else {
    updateIgnoredTradesBanner();
  }

  renderFilteredRecentList();
  setFeedback(
    savedToCloud
      ? `${tradeIds.length} transaksi ditandai ignored di Supabase dan disembunyikan dari kandidat sinkronisasi.`
      : `${tradeIds.length} transaksi disembunyikan secara lokal dari kandidat sinkronisasi.`,
    "info"
  );
}

async function restoreAllIgnoredTrades() {
  if (!window.confirm("Tampilkan ulang seluruh transaksi yang sebelumnya diabaikan di daftar sinkronisasi?")) return;

  let cloudOk = true;
  if (db) {
    try {
      let q = db
        .from("trades")
        .update({ checklist_status: "not_filled" })
        .eq("checklist_status", "ignored");
      if (currentUser && currentUser.id) {
        q = q.or(`user_id.eq.${currentUser.id},user_id.is.null`);
      }
      const { error } = await q;
      if (error) {
        cloudOk = false;
      } else {
        availableTradesCache.forEach(tr => {
          if (String(tr.checklist_status || "").toLowerCase() === "ignored") {
            tr.checklist_status = "not_filled";
          }
        });
      }
    } catch (_) {
      cloudOk = false;
    }
  }

  if (db && !cloudOk) {
    setFeedback("Gagal memulihkan daftar hide di Supabase. Data lokal dipertahankan — silakan coba lagi.", "error");
    return;
  }

  saveIgnoredTradeIdsSet(new Set());
  renderFilteredRecentList();
  setFeedback("Seluruh transaksi yang sebelumnya diabaikan telah dimunculkan kembali di daftar pilihan.", "success");
}

// ==================== RIWAYAT SIMBOL CEPAT & PILIHAN ARAH ====================
function getSavedSymbols() {
  try {
    const raw = JSON.parse(localStorage.getItem(SYMBOL_STORAGE_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return Array.from(new Set(raw.map(s => String(s || "").toUpperCase().trim()).filter(Boolean)));
  } catch (_) {
    return [];
  }
}

function rememberSymbol(sym) {
  const clean = String(sym || "").toUpperCase().trim();
  if (!clean) return;
  const list = [clean, ...getSavedSymbols().filter(s => s !== clean)].slice(0, 12);
  try {
    localStorage.setItem(SYMBOL_STORAGE_KEY, JSON.stringify(list));
  } catch (_) {}
  renderSymbolSuggestions();
}

function renderSymbolSuggestions() {
  const toUpperClean = (s) => String(s || "").toUpperCase().trim();
  const fromSaved = getSavedSymbols().map(toUpperClean).filter(Boolean);
  const fromCache = recentRowsCache.map(r => toUpperClean(r.symbol)).filter(Boolean);
  const fromTrades = availableTradesCache.map(t => toUpperClean(t.symbol)).filter(Boolean);
  const merged = Array.from(new Set([...fromSaved, ...fromCache, ...fromTrades])).slice(0, 16);

  const dl = document.getElementById("symbolHistoryList");
  if (dl) {
    dl.innerHTML = merged.map(s => `<option value="${escapeHtml(s)}"></option>`).join("");
  }

  const chips = document.getElementById("recentSymbolChips");
  if (chips) {
    chips.innerHTML = merged.slice(0, 7).map(s => `
      <button type="button" onclick="pickQuickSymbol('${escapeHtml(s)}')" class="px-2 py-0.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-xs font-bold num-mono text-slate-300 border border-slate-700/60 transition">
        ${escapeHtml(s)}
      </button>
    `).join("");
  }
}

function pickQuickSymbol(sym) {
  const el = document.getElementById("inputSymbol");
  if (el) el.value = sym;
  renderChecklistTradingView();
}

function selectPlannedSide(sideVal) {
  const hidden = document.getElementById("inputSide");
  if (hidden) hidden.value = sideVal;
  document.querySelectorAll(".side-choice-btn").forEach(btn => {
    const val = btn.getAttribute("data-side") || "";
    btn.classList.remove("active-auto", "active-buy", "active-sell");
    if (val === sideVal) {
      if (val === "BUY") btn.classList.add("active-buy");
      else if (val === "SELL") btn.classList.add("active-sell");
      else btn.classList.add("active-auto");
    }
  });
  updateChecklistLivePlanRR();
}

function computeChecklistPlannedRR() {
  const entry = Number(document.getElementById("inputPlannedEntry")?.value) || 0;
  const sl = Number(document.getElementById("inputPlannedSl")?.value) || 0;
  const tp = Number(document.getElementById("inputPlannedTp")?.value) || 0;
  if (entry <= 0 || sl <= 0 || tp <= 0 || sl === entry) return null;

  const side = String(document.getElementById("inputSide")?.value || "").toUpperCase();
  if (side === "BUY" && !(sl < entry && tp > entry)) return null;
  if (side === "SELL" && !(sl > entry && tp < entry)) return null;
  if (!side && !((sl < entry && tp > entry) || (sl > entry && tp < entry))) return null;

  const risk = Math.abs(entry - sl);
  const reward = Math.abs(tp - entry);
  if (risk <= 0 || reward <= 0) return null;
  return reward / risk;
}

function getSymbolPriceRange(symHint) {
  const sym = normalizeBrokerSymbol(symHint || "");
  if (!sym) return null;
  if (sym.startsWith("XAU")) return { min: 500, max: 10000 };
  if (sym.startsWith("XAG")) return { min: 10, max: 200 };
  if (sym.startsWith("BTC")) return { min: 5000, max: 300000 };
  if (sym.startsWith("ETH")) return { min: 100, max: 20000 };
  if (sym.includes("US30") || sym.includes("DJ30")) return { min: 10000, max: 100000 };
  if (sym.includes("NAS100") || sym.includes("USTEC") || sym.includes("US100") || sym.includes("SPX") || sym.includes("US500")) {
    return { min: 1000, max: 50000 };
  }
  if (sym.includes("JPY")) return { min: 50, max: 300 };
  if (sym.length === 6) return { min: 0.05, max: 60 };
  return null;
}

function parseClipboardPriceText(rawText, symbolHint = "") {
  let s = String(rawText || "").trim();
  if (!s) return NaN;
  s = s.replace(/[^0-9.,-]/g, "");
  if (!s) return NaN;

  if (!s.includes(".") && !s.includes(",")) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : NaN;
  }

  // Jika ada kedua pemisah (. dan ,), posisi pemisah terakhir adalah desimal
  if (s.includes(",") && s.includes(".")) {
    const normalized = s.lastIndexOf(".") > s.lastIndexOf(",")
      ? s.replace(/,/g, "")
      : s.replace(/\./g, "").replace(",", ".");
    const n = Number(normalized);
    return Number.isFinite(n) && n > 0 ? n : NaN;
  }

  // Hanya ada satu jenis pemisah (. atau ,): cek range harga simbol terlebih dahulu
  const range = getSymbolPriceRange(symbolHint);
  const asThousands = Number(s.replace(/[.,]/g, ""));
  const asDecimal = Number(s.replace(",", "."));
  const validThousands = Number.isFinite(asThousands) && asThousands > 0;
  const validDecimal = Number.isFinite(asDecimal) && asDecimal > 0;

  if (range && validThousands && validDecimal) {
    const decInRange = asDecimal >= range.min && asDecimal <= range.max;
    const thoInRange = asThousands >= range.min && asThousands <= range.max;
    if (decInRange && !thoInRange) return asDecimal;
    if (thoInRange && !decInRange) return asThousands;
  }

  // Fallback sesuai locale browser
  const locale = navigator.language || "en-US";
  const usesCommaDecimal = new Intl.NumberFormat(locale).format(1.1).includes(",");
  if (s.includes(",")) {
    const parts = s.split(",");
    if (usesCommaDecimal && parts.length === 2 && parts[1].length <= 5) return validDecimal ? asDecimal : NaN;
    return validThousands ? asThousands : NaN;
  }
  if (usesCommaDecimal && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    return validThousands ? asThousands : NaN;
  }
  return validDecimal ? asDecimal : NaN;
}

async function pastePriceToInput(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
    el.focus();
    setFeedback("Browser memblokir akses clipboard otomatis. Tekan Ctrl+V / Cmd+V langsung di kolom input.", "warning");
    return;
  }
  try {
    const clip = await navigator.clipboard.readText();
    const symHint = document.getElementById("inputSymbol")?.value || "";
    const num = parseClipboardPriceText(clip, symHint);
    if (!Number.isFinite(num)) {
      setFeedback("Isi clipboard bukan angka harga yang valid. Copy harga dari chart TradingView terlebih dahulu.", "warning");
      el.focus();
      return;
    }
    el.value = String(num);
    updateChecklistLivePlanRR();
  } catch (err) {
    el.focus();
    setFeedback("Izin clipboard ditolak browser. Tekan Ctrl+V / Cmd+V langsung di kolom input.", "warning");
  }
}

function getPriceDecimals(val) {
  const str = String(val || "");
  if (!str.includes(".")) return 2;
  return Math.min(5, Math.max(2, str.split(".")[1].length));
}

function autoFillTpByRR(ratio = 2) {
  const entry = Number(document.getElementById("inputPlannedEntry")?.value) || 0;
  const sl = Number(document.getElementById("inputPlannedSl")?.value) || 0;
  const tpEl = document.getElementById("inputPlannedTp");
  if (!tpEl) return;
  if (entry <= 0 || sl <= 0 || sl === entry) {
    setFeedback("Isi Harga Entry dan SL terlebih dahulu untuk menghitung TP otomatis.", "warning");
    return;
  }
  const side = String(document.getElementById("inputSide")?.value || "").toUpperCase();
  const risk = Math.abs(entry - sl);
  const inferredBuy = side ? side === "BUY" : sl < entry;
  if ((side === "BUY" && sl >= entry) || (side === "SELL" && sl <= entry)) {
    setFeedback(`Posisi SL tidak sesuai dengan arah ${side}.`, "warning");
    return;
  }
  const tp = inferredBuy ? entry + risk * ratio : entry - risk * ratio;
  const dec = Math.max(
    getPriceDecimals(document.getElementById("inputPlannedEntry")?.value),
    getPriceDecimals(document.getElementById("inputPlannedSl")?.value)
  );
  tpEl.value = tp.toFixed(dec);
  updateChecklistLivePlanRR();
}

function updateChecklistLivePlanRR() {
  const badge = document.getElementById("chkLivePlanRR");
  const detail = document.getElementById("chkLiveRiskRewardDetail");
  if (!badge) return;

  const entry = Number(document.getElementById("inputPlannedEntry")?.value) || 0;
  const sl = Number(document.getElementById("inputPlannedSl")?.value) || 0;
  const tp = Number(document.getElementById("inputPlannedTp")?.value) || 0;

  if (detail) {
    if (entry > 0 && sl > 0 && sl !== entry) {
      const dec = Math.max(
        getPriceDecimals(document.getElementById("inputPlannedEntry")?.value),
        getPriceDecimals(document.getElementById("inputPlannedSl")?.value)
      );
      const riskDist = Math.abs(entry - sl).toFixed(dec);
      if (tp > 0 && tp !== entry) {
        const rewardDist = Math.abs(tp - entry).toFixed(dec);
        detail.textContent = `SL Δ${riskDist} • TP Δ${rewardDist}`;
      } else {
        detail.textContent = `SL Δ${riskDist}`;
      }
    } else {
      detail.textContent = "";
    }
  }

  const rr = computeChecklistPlannedRR();
  if (rr === null) {
    badge.textContent = "R:R -";
    badge.className = "px-2 py-0.5 rounded-full text-xs font-bold num-mono bg-slate-800/80 text-slate-400 border border-slate-700/60";
    return;
  }
  badge.textContent = `R:R 1:${rr.toFixed(2)}`;
  badge.className = rr >= 2
    ? "px-2 py-0.5 rounded-full text-xs font-bold num-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/35"
    : "px-2 py-0.5 rounded-full text-xs font-bold num-mono bg-amber-500/15 text-amber-300 border border-amber-500/35";
}

function resetPsychologyBannerClass(box) {
  if (!box) return;
  box.classList.remove(
    "border-rose-500/45", "bg-rose-950/55", "text-rose-200",
    "border-amber-500/45", "bg-amber-950/45", "text-amber-200"
  );
}

function updatePsychologyWarningBanner() {
  const emo = String(document.getElementById("inputEmotion")?.value || "");
  const targets = [
    {
      box: document.getElementById("psychologyInlineAlert"),
      txt: document.getElementById("psychologyInlineAlertText")
    },
    {
      box: document.getElementById("psychologyWarningBanner"),
      txt: document.getElementById("psychologyWarningText")
    }
  ];

  targets.forEach(({ box, txt }) => {
    if (!box || !txt) return;
    resetPsychologyBannerClass(box);
    if (emo === "FOMO" || emo === "Revenge" || emo === "Serakah (Greedy)") {
      box.classList.add("border-rose-500/45", "bg-rose-950/55", "text-rose-200");
      txt.textContent = `Peringatan Psikologi (${emo}): Kondisi emosi berisiko tinggi memicu pelanggaran rules. Pertimbangkan jeda 10–15 menit sebelum eksekusi order.`;
      box.classList.remove("hidden");
    } else if (emo === "Ragu-ragu") {
      box.classList.add("border-amber-500/45", "bg-amber-950/45", "text-amber-200");
      txt.textContent = "Catatan Psikologi (Ragu-ragu): Pastikan semua syarat checklist dan Plan R:R sudah jelas; jika masih ragu, lebih baik menunggu setup berikutnya.";
      box.classList.remove("hidden");
    } else {
      box.classList.add("hidden");
    }
  });
}

// ==================== PERHITUNGAN SKOR & RENDER FORM CHECKLIST ====================
function computeChecklistSummary(items) {
  const list = Array.isArray(items) ? items : [];
  const total = list.length;
  const checked = list.filter(i => Boolean(i.checked)).length;
  const pct = total > 0 ? Math.round((checked / total) * 100) : 0;
  let status = "empty";
  if (checked > 0 && checked === total) status = "complete";
  else if (checked > 0) status = "partial";
  return { total, checked, pct, status };
}

function renderReadinessScore() {
  const sum = computeChecklistSummary(currentItems);
  const pctEl = document.getElementById("scorePercent");
  const cntEl = document.getElementById("scoreCounter");
  const barEl = document.getElementById("scoreProgressBar");
  const badgeEl = document.getElementById("readinessBadge");

  if (pctEl) pctEl.textContent = sum.pct + "%";
  if (cntEl) cntEl.textContent = `${sum.checked} / ${sum.total} poin terpenuhi`;
  if (barEl) barEl.style.width = sum.pct + "%";

  if (badgeEl) {
    if (sum.status === "complete") {
      badgeEl.className = "px-2.5 py-1 rounded-full text-[13px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40";
      badgeEl.textContent = "Complete (100% Siap Entry)";
    } else if (sum.status === "partial") {
      badgeEl.className = "px-2.5 py-1 rounded-full text-[13px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40";
      badgeEl.textContent = `Partial (${sum.pct}% Terpenuhi)`;
    } else {
      badgeEl.className = "px-2.5 py-1 rounded-full text-[13px] font-bold bg-slate-800 text-slate-300 border border-slate-700";
      badgeEl.textContent = "Empty (Belum Diisi)";
    }
  }
}

const CHECKLIST_CATEGORY_META = {
  "Struktur & Setup": { icon: "compass", accent: "text-emerald-400", borderDone: "border-emerald-500/40", bar: "bg-emerald-400" },
  "Konfirmasi & Timing": { icon: "crosshair", accent: "text-cyan-400", borderDone: "border-cyan-500/40", bar: "bg-cyan-400" },
  "Risiko & Eksekusi": { icon: "shield-check", accent: "text-amber-400", borderDone: "border-amber-500/40", bar: "bg-amber-400" },
  "Konteks & Mental": { icon: "brain", accent: "text-violet-400", borderDone: "border-violet-500/40", bar: "bg-violet-400" }
};

function toggleCategoryChecklist(catName) {
  const targets = currentItems.filter(i => (i.category || "Umum") === catName);
  if (!targets.length) return;
  const allChecked = targets.every(i => Boolean(i.checked));
  targets.forEach(i => { i.checked = !allChecked; });
  renderChecklistGroups();
}

function setAllChecklistItems(checked) {
  currentItems.forEach(i => { i.checked = Boolean(checked); });
  renderChecklistGroups();
}

function renderChecklistGroups() {
  const container = document.getElementById("checklistGroupsContainer");
  if (!container) return;

  const grouped = new Map();
  currentItems.forEach((item, idx) => {
    const cat = item.category || "Umum";
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat).push({ item, idx });
  });

  container.innerHTML = Array.from(grouped.entries()).map(([cat, entries]) => {
    const catDone = entries.filter(e => e.item.checked).length;
    const catTotal = entries.length;
    const catPct = catTotal > 0 ? Math.round((catDone / catTotal) * 100) : 0;
    const allDone = catDone === catTotal && catTotal > 0;
    const meta = CHECKLIST_CATEGORY_META[cat] || { icon: "check-square", accent: "text-teal-400", borderDone: "border-teal-500/40", bar: "bg-teal-400" };


    return `
      <div class="glass-sub rounded-2xl p-3.5 space-y-2.5 border transition ${allDone ? meta.borderDone : "border-slate-700/50"}">
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <i data-lucide="${meta.icon}" class="w-4 h-4 ${meta.accent} shrink-0"></i>
              <span class="text-sm font-bold truncate ${allDone ? "text-emerald-300" : "text-white"}">${escapeHtml(cat)}</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-chk-cat="${escapeHtml(cat)}" class="text-xs font-semibold text-slate-400 hover:text-cyan-300 transition">
                ${allDone ? "Batal" : "Semua"}
              </button>
              <span class="text-[13px] num-mono font-bold px-2 py-0.5 rounded-full ${
                allDone
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35"
                  : "bg-slate-800 text-slate-300 border border-slate-700/70"
              }">${catDone}/${catTotal}</span>
            </div>
          </div>
          <div class="w-full h-1 rounded-full bg-slate-800/90 overflow-hidden">
            <div class="h-full ${meta.bar} transition-all duration-200" style="width:${catPct}%"></div>
          </div>
        </div>
        <div class="space-y-1.5">
          ${entries.map(({ item, idx }) => `
            <div onclick="toggleChecklistItem(${idx})" class="group flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition select-none ${
              item.checked
                ? "bg-teal-500/12 border-teal-500/40 text-white shadow-sm"
                : "bg-slate-900/55 border-slate-800/80 text-slate-300 hover:border-slate-600/80 hover:bg-slate-900/80"
            }">
              <span class="mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                item.checked
                  ? "bg-emerald-500 border-emerald-400 text-slate-950 font-black"
                  : "bg-slate-950/70 border-slate-700 text-transparent group-hover:border-slate-500"
              }">
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
              </span>
              <div class="flex-1 min-w-0 leading-snug">
                <span class="text-xs num-mono font-bold mr-1 ${item.checked ? "text-emerald-300" : "text-slate-500"}">${String(idx + 1).padStart(2, "0")}</span>
                <span class="text-sm leading-snug">${escapeHtml(item.label)}</span>
              </div>
              ${item.custom ? `<button type="button" onclick="event.stopPropagation(); removeCustomChecklistItem(${idx});" title="Hapus item kustom" class="text-slate-500 hover:text-rose-400 text-xs px-1">✕</button>` : ""}
            </div>
          `).join("")}
        </div>
      </div>
    `;
  }).join("");

  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
  renderReadinessScore();
}

function toggleChecklistItem(idx) {
  if (!currentItems[idx]) return;
  currentItems[idx].checked = !currentItems[idx].checked;
  renderChecklistGroups();
}

function addCustomChecklistItem() {
  const catEl = document.getElementById("newItemCategory");
  const labelEl = document.getElementById("newItemLabel");
  const label = labelEl ? labelEl.value.trim() : "";
  if (!label) {
    setFeedback("Tulis label aturan validasi baru terlebih dahulu.", "warning");
    return;
  }
  currentItems.push({
    id: "custom_" + (window.crypto && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : (Date.now() + "_" + Math.random().toString(36).slice(2, 7))),
    category: catEl ? catEl.value : "Struktur & Setup",
    label,
    checked: true,
    custom: true
  });
  if (labelEl) labelEl.value = "";
  renderChecklistGroups();
}

function removeCustomChecklistItem(idx) {
  currentItems.splice(idx, 1);
  renderChecklistGroups();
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

function getChecklistLayerConfig(chk) {
  let m = chk?.meta;
  if (typeof m === "string") {
    try { m = JSON.parse(m); } catch (_) { m = {}; }
  }
  if (!m || typeof m !== "object") m = {};
  const maxLayers = Math.max(1, Math.min(20, Math.round(Number(m.max_layers) || 1)));
  const mode = MATCH_MODE_CONFIG[m.mode] ? m.mode : "intraday";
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
  const numOrDef = (val, def) => (val !== null && val !== undefined && val !== "" && Number.isFinite(Number(val))) ? Number(val) : def;
  return {
    maxLayers,
    mode,
    maxBehindMin: numOrDef(m.max_behind_min, modeDefaults.behindMin),
    maxAheadMin: numOrDef(m.max_ahead_min, modeDefaults.aheadMin),
    maxExpiryMin: numOrDef(m.max_expiry_min, modeDefaults.expiryMin),
    maxLayerSpanMin: numOrDef(m.max_layer_span_min, modeDefaults.layerSpanMin),
    rangeMin,
    rangeMax,
    entryRangeMarginPct: Number.isFinite(Number(m.entry_range_margin_pct)) ? Number(m.entry_range_margin_pct) : 0.05,
    correlationToken: String(m.correlation_token || chk?.correlation_token || "").trim()
  };
}

function onMaxLayersChanged() {
  const el = document.getElementById("inputMaxLayers");
  const wrap = document.getElementById("entryRangeInputsWrap");
  const hint = document.getElementById("layerHintBadge");
  const val = Math.max(1, Math.min(20, Math.round(Number(el?.value) || 1)));
  const isMulti = val > 1;
  if (wrap) wrap.classList.toggle("hidden", !isMulti);
  if (hint) hint.classList.toggle("hidden", !isMulti);
  if (isMulti) {
    const minEl = document.getElementById("inputEntryRangeMin");
    const entryEl = document.getElementById("inputPlannedEntry");
    if (minEl && !minEl.value && entryEl && entryEl.value) {
      minEl.value = entryEl.value;
    }
  }
}

function setPresetMaxLayers(n) {
  const el = document.getElementById("inputMaxLayers");
  if (el) el.value = String(Math.max(1, Math.min(20, Number(n) || 1)));
  onMaxLayersChanged();
}

function resetCurrentChecklist() {
  currentItems = cloneDefaultItems();
  const symEl = document.getElementById("inputSymbol");
  const entryEl = document.getElementById("inputPlannedEntry");
  const noteEl = document.getElementById("inputPlanNote");
  const newItemEl = document.getElementById("newItemLabel");
  if (symEl) symEl.value = "";
  if (entryEl) entryEl.value = "";
  if (document.getElementById("inputPlannedSl")) document.getElementById("inputPlannedSl").value = "";
  if (document.getElementById("inputPlannedTp")) document.getElementById("inputPlannedTp").value = "";
  if (noteEl) noteEl.value = "";
  if (newItemEl) newItemEl.value = "";
  if (document.getElementById("inputEmotion")) document.getElementById("inputEmotion").value = "Tenang & Disiplin";
  if (document.getElementById("inputTrend")) document.getElementById("inputTrend").value = "With Trend";
  if (document.getElementById("inputNewsImpact")) document.getElementById("inputNewsImpact").value = "Normal";
  if (document.getElementById("inputSetupTag")) document.getElementById("inputSetupTag").value = "";
  if (document.getElementById("inputRefinement")) document.getElementById("inputRefinement").value = "";
  if (document.getElementById("inputConfirmation")) document.getElementById("inputConfirmation").value = "";
  if (document.getElementById("inputEntryReason")) document.getElementById("inputEntryReason").value = "";
  if (document.getElementById("inputTradeMode")) document.getElementById("inputTradeMode").value = "intraday";
  if (document.getElementById("inputMaxLayers")) document.getElementById("inputMaxLayers").value = "1";
  if (document.getElementById("inputEntryRangeMin")) document.getElementById("inputEntryRangeMin").value = "";
  if (document.getElementById("inputEntryRangeMax")) document.getElementById("inputEntryRangeMax").value = "";
  onMaxLayersChanged();
  selectPlannedSide("");
  setFeedback("");
  updateChecklistLivePlanRR();
  updatePsychologyWarningBanner();
  renderChecklistStrategyPickers();
  renderChecklistGroups();
  renderChecklistTradingView(true);
}

function setFeedback(msg, type = "info") {
  const el = document.getElementById("feedbackMsg");
  if (!el) return;
  if (!msg) {
    el.classList.add("hidden");
    return;
  }
  const styles = {
    success: "bg-emerald-950/70 border-emerald-500/40 text-emerald-200",
    warning: "bg-amber-950/70 border-amber-500/40 text-amber-200",
    error: "bg-rose-950/70 border-rose-500/40 text-rose-200",
    info: "bg-sky-950/70 border-sky-500/40 text-sky-200"
  };
  el.className = "text-xs rounded-xl px-3.5 py-2.5 border " + (styles[type] || styles.info);
  el.textContent = msg;
  el.classList.remove("hidden");
}

// ==================== SIMPAN / EDIT / HAPUS CHECKLIST DI SUPABASE ====================
async function saveChecklist() {
  if (!db) {
    setFeedback("Koneksi Supabase belum siap.", "error");
    return;
  }

  const btn = document.getElementById("saveChecklistBtn");
  if (btn) btn.disabled = true;

  try {
    const symbol = String(document.getElementById("inputSymbol")?.value || "").toUpperCase().trim();
    const side = String(document.getElementById("inputSide")?.value || "").toUpperCase().trim();
    const maxLayers = Math.max(1, Math.min(20, Math.round(Number(document.getElementById("inputMaxLayers")?.value) || 1)));
    const rMinRaw = document.getElementById("inputEntryRangeMin")?.value;
    const rMaxRaw = document.getElementById("inputEntryRangeMax")?.value;
    let entryRangeMin = (rMinRaw !== "" && rMinRaw !== null && Number.isFinite(Number(rMinRaw)) && Number(rMinRaw) > 0) ? Number(rMinRaw) : null;
    let entryRangeMax = (rMaxRaw !== "" && rMaxRaw !== null && Number.isFinite(Number(rMaxRaw)) && Number(rMaxRaw) > 0) ? Number(rMaxRaw) : null;
    if (entryRangeMin !== null && entryRangeMax !== null && entryRangeMin > entryRangeMax) {
      const tmp = entryRangeMin;
      entryRangeMin = entryRangeMax;
      entryRangeMax = tmp;
    }

    const plannedEntryRaw = document.getElementById("inputPlannedEntry")?.value;
    let plannedEntry = plannedEntryRaw !== "" && plannedEntryRaw !== null ? Number(plannedEntryRaw) : null;
    if ((!Number.isFinite(plannedEntry) || plannedEntry <= 0) && entryRangeMin !== null && entryRangeMax !== null) {
      plannedEntry = Number(((entryRangeMin + entryRangeMax) / 2).toFixed(4));
    } else if ((!Number.isFinite(plannedEntry) || plannedEntry <= 0) && (entryRangeMin !== null || entryRangeMax !== null)) {
      plannedEntry = entryRangeMin !== null ? entryRangeMin : entryRangeMax;
    }
    const hasValidPlannedEntry = Number.isFinite(plannedEntry) && plannedEntry > 0;
    const rawNote = String(document.getElementById("inputPlanNote")?.value || "").trim();

    let planNoteWithPrice = rawNote;
    if (hasValidPlannedEntry && !/@[0-9]/.test(rawNote)) {
      planNoteWithPrice = rawNote ? `${rawNote} @${plannedEntry}` : `@${plannedEntry}`;
    }

    const sum = computeChecklistSummary(currentItems);
    const checklistTableStatus = sum.status;
    const tradeChecklistStatus = sum.status === "empty" ? "not_filled" : sum.status;

    if (symbol) rememberSymbol(symbol);

    const setupTagVal = String(document.getElementById("inputSetupTag")?.value || "").trim();
    const refinementVal = String(document.getElementById("inputRefinement")?.value || "").trim();
    const confVal = String(document.getElementById("inputConfirmation")?.value || "").trim();
    const emotionVal = String(document.getElementById("inputEmotion")?.value || "Tenang & Disiplin").trim();
    const trendVal = String(document.getElementById("inputTrend")?.value || "With Trend").trim();
    const newsVal = String(document.getElementById("inputNewsImpact")?.value || "Normal").trim();
    const entryReasonVal = String(document.getElementById("inputEntryReason")?.value || "").trim();

    const plannedSlRaw = document.getElementById("inputPlannedSl")?.value;
    const plannedTpRaw = document.getElementById("inputPlannedTp")?.value;
    const plannedSl = plannedSlRaw !== "" && plannedSlRaw !== null ? Number(plannedSlRaw) : null;
    const plannedTp = plannedTpRaw !== "" && plannedTpRaw !== null ? Number(plannedTpRaw) : null;
    const plannedRr = computeChecklistPlannedRR();

    const tradeModeVal = MATCH_MODE_CONFIG[document.getElementById("inputTradeMode")?.value] ? document.getElementById("inputTradeMode").value : "intraday";
    const modeCfg = MATCH_MODE_CONFIG[tradeModeVal];
    const existingRowForToken = editingChecklistId ? recentRowsCache.find(r => String(r.id) === String(editingChecklistId)) : null;
    const existingToken = existingRowForToken ? getChecklistLayerConfig(existingRowForToken).correlationToken : "";
    const correlationToken = existingToken || ("chk-" + Date.now().toString(36));

    const metaPayload = {
      mode: tradeModeVal,
      max_behind_min: modeCfg.behindMin,
      max_ahead_min: modeCfg.aheadMin,
      max_expiry_min: modeCfg.expiryMin,
      max_layer_span_min: modeCfg.layerSpanMin,
      entry_range_margin_pct: 0.05,
      correlation_token: correlationToken,
      max_layers: maxLayers,
      entry_range_min: maxLayers > 1 ? entryRangeMin : null,
      entry_range_max: maxLayers > 1 ? entryRangeMax : null,
      planned_sl: (Number.isFinite(plannedSl) && plannedSl > 0) ? plannedSl : null,
      planned_tp: (Number.isFinite(plannedTp) && plannedTp > 0) ? plannedTp : null,
      planned_rr: (plannedRr !== null && Number.isFinite(plannedRr)) ? Number(plannedRr.toFixed(2)) : null,
      setup_tag: setupTagVal,
      refinement: refinementVal,
      confirmationType: confVal || "Tanpa Konfirmasi",
      hasConfirmation: Boolean(confVal) && !["tanpa konfirmasi", "no confirmation"].includes(confVal.toLowerCase()),
      emotion_tag: emotionVal,
      trendAlign: trendVal,
      newsImpact: newsVal,
      entry_reason: entryReasonVal
    };

    const basePayload = {
      symbol: symbol || null,
      side: side || null,
      plan_note: planNoteWithPrice || null,
      checklist_items: currentItems,
      total_items: sum.total,
      checked_items: sum.checked,
      score_pct: sum.pct,
      status: checklistTableStatus,
      meta: metaPayload
    };

    if (currentUser && currentUser.id) {
      basePayload.user_id = currentUser.id;
    }

    const fullPayload = {
      ...basePayload,
      planned_entry_price: hasValidPlannedEntry ? plannedEntry : null
    };

    const executeWriteWithColumnFallback = async (writeFn, initialObj) => {
      const candidate = { ...initialObj };
      const maxRetries = 12;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const res = await writeFn(candidate);
        if (!res || !res.error) return res;
        const errMsg = String(res.error.message || res.error || "");
        const missingMatch = errMsg.match(/Could not find the '([^']+)' column/i) ||
                             errMsg.match(/column "([^"]+)" of relation/i);
        const optionalCols = new Set(["planned_entry_price", "meta", "matched_trade_key", "side", "plan_note", "score_pct", "readiness_status", "status", "total_items", "checked_items", "user_id"]);
        const missingColLower = missingMatch && missingMatch[1] ? String(missingMatch[1]).toLowerCase() : "";
        const matchedCandidateKey = missingColLower ? Object.keys(candidate).find(k => k.toLowerCase() === missingColLower) : null;
        if (missingColLower && optionalCols.has(missingColLower) && matchedCandidateKey) {
          delete candidate[matchedCandidateKey];
          continue;
        }
        if (/violates check constraint/i.test(errMsg) && candidate.status === "empty") {
          candidate.status = "not_filled";
          continue;
        }
        return res;
      }
      return await writeFn(candidate);
    };

    if (editingChecklistId) {
      const linkedForEdit = availableTradesCache.filter(t => String(t.checklist_id) === String(editingChecklistId));
      const editMatchStatus = linkedForEdit.length >= maxLayers ? "matched" : "pending";
      const editPayload = {
        ...fullPayload,
        match_status: editMatchStatus,
        matched_at: linkedForEdit.length > 0 ? (existingRowForToken?.matched_at || new Date().toISOString()) : null,
        matched_trade_key: linkedForEdit.length > 0 ? String(linkedForEdit[0].external_ticket || linkedForEdit[0].id) : null
      };
      const { data: updatedRows, error } = await executeWriteWithColumnFallback(
        (payload) => db.from("pre_entry_checklists").update(payload).eq("id", editingChecklistId).select("id"),
        editPayload
      );
      if (error) throw error;
      if (!updatedRows || updatedRows.length === 0) {
        cancelEditChecklist();
        await loadRecentChecklists();
        setFeedback("Checklist tidak ditemukan — kemungkinan sudah dihapus.", "warning");
        return;
      }

      const { error: trdUpdErr } = await db
        .from("trades")
        .update({ checklist_status: tradeChecklistStatus })
        .eq("checklist_id", editingChecklistId);
      if (trdUpdErr) throw trdUpdErr;

      cancelEditChecklist();
      setFeedback("Perubahan checklist berhasil disimpan.", "success");
    } else {
      const { error } = await executeWriteWithColumnFallback(
        (payload) => db.from("pre_entry_checklists").insert(payload),
        { ...fullPayload, match_status: "pending" }
      );
      if (error) throw error;

      resetCurrentChecklist();
      setFeedback("Checklist pre-entry tersimpan (pending) dan siap disinkronkan dengan transaksi MT5.", "success");
    }

    await loadRecentChecklists();
  } catch (err) {
    setFeedback("Gagal menyimpan checklist: " + (err && err.message ? err.message : err), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function startEditChecklist(checklistId) {
  const row = recentRowsCache.find(r => String(r.id) === String(checklistId));
  if (!row) return;

  editingChecklistId = row.id;
  currentItems = Array.isArray(row.checklist_items) && row.checklist_items.length
    ? row.checklist_items.map(it => ({ ...it }))
    : cloneDefaultItems();

  const extractedEntry = extractPlannedEntryFromChecklist(row);
  const cleanedNote = String(row.plan_note || "")
    .replace(/(?:\s*@[0-9]+(?:\.[0-9]+)?)+\s*$/g, "")
    .trim();

  const symEl = document.getElementById("inputSymbol");
  const entryEl = document.getElementById("inputPlannedEntry");
  const noteEl = document.getElementById("inputPlanNote");
  if (symEl) symEl.value = row.symbol || "";
  if (entryEl) entryEl.value = extractedEntry !== null ? extractedEntry : "";
  if (noteEl) noteEl.value = cleanedNote;
  selectPlannedSide(row.side || "");

  let m = row.meta;
  if (typeof m === "string") {
    try { m = JSON.parse(m); } catch (_) { m = {}; }
  }
  if (!m || typeof m !== "object") m = {};
  if (document.getElementById("inputEmotion")) document.getElementById("inputEmotion").value = m.emotion_tag || "Tenang & Disiplin";
  if (document.getElementById("inputTrend")) document.getElementById("inputTrend").value = m.trendAlign || "With Trend";
  if (document.getElementById("inputNewsImpact")) document.getElementById("inputNewsImpact").value = m.newsImpact || "Normal";
  if (document.getElementById("inputSetupTag")) document.getElementById("inputSetupTag").value = m.setup_tag || "";
  if (document.getElementById("inputRefinement")) document.getElementById("inputRefinement").value = m.refinement || "";
  if (document.getElementById("inputConfirmation")) document.getElementById("inputConfirmation").value = m.confirmationType || "";
  if (document.getElementById("inputPlannedSl")) document.getElementById("inputPlannedSl").value = m.planned_sl || "";
  if (document.getElementById("inputPlannedTp")) document.getElementById("inputPlannedTp").value = m.planned_tp || "";
  if (document.getElementById("inputEntryReason")) document.getElementById("inputEntryReason").value = m.entry_reason || "";
  const layerCfg = getChecklistLayerConfig(row);
  if (document.getElementById("inputTradeMode")) document.getElementById("inputTradeMode").value = layerCfg.mode;
  if (document.getElementById("inputMaxLayers")) document.getElementById("inputMaxLayers").value = String(layerCfg.maxLayers);
  if (document.getElementById("inputEntryRangeMin")) document.getElementById("inputEntryRangeMin").value = layerCfg.rangeMin !== null ? layerCfg.rangeMin : "";
  if (document.getElementById("inputEntryRangeMax")) document.getElementById("inputEntryRangeMax").value = layerCfg.rangeMax !== null ? layerCfg.rangeMax : "";
  onMaxLayersChanged();
  updateChecklistLivePlanRR();
  updatePsychologyWarningBanner();
  renderChecklistStrategyPickers();
  renderChecklistTradingView(true);

  document.getElementById("editModeIndicator")?.classList.remove("hidden");
  document.getElementById("cancelEditBtn")?.classList.remove("hidden");
  const lbl = document.getElementById("saveChecklistLabel");
  if (lbl) lbl.textContent = "Simpan Perubahan Checklist";

  renderChecklistGroups();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function cancelEditChecklist() {
  editingChecklistId = null;
  document.getElementById("editModeIndicator")?.classList.add("hidden");
  document.getElementById("cancelEditBtn")?.classList.add("hidden");
  const lbl = document.getElementById("saveChecklistLabel");
  if (lbl) lbl.textContent = "Simpan Checklist Sebelum Entry";
  resetCurrentChecklist();
}

async function deleteChecklist(checklistId) {
  if (!db || !checklistId) return;
  if (!window.confirm("Hapus checklist ini secara permanen? Relasi pada transaksi terkait juga akan dilepas.")) return;
  try {
    const { error: trdErr } = await db
      .from("trades")
      .update({ checklist_id: null, checklist_status: "not_filled" })
      .eq("checklist_id", checklistId);
    if (trdErr) throw trdErr;

    const { error } = await db
      .from("pre_entry_checklists")
      .delete()
      .eq("id", checklistId);
    if (error) throw error;

    if (String(editingChecklistId) === String(checklistId)) {
      cancelEditChecklist();
    }
    await loadRecentChecklists();
    setFeedback("Checklist berhasil dihapus.", "info");
  } catch (err) {
    setFeedback("Gagal menghapus checklist: " + (err && err.message ? err.message : err), "error");
  }
}

// ==================== UBAH / LEPAS SINKRONISASI MATCHED ====================
function toggleEditMatchedLink(checklistId) {
  if (String(editingMatchedLinkId) === String(checklistId)) {
    editingMatchedLinkId = null;
  } else {
    editingMatchedLinkId = checklistId;
  }
  renderFilteredRecentList();
}

async function unmatchChecklist(checklistId) {
  if (!db || !checklistId) return;
  const chk = recentRowsCache.find(r => String(r.id) === String(checklistId));
  if (!chk) return;

  try {
    const { error: trdErr } = await db
      .from("trades")
      .update({
        checklist_id: null,
        checklist_status: "not_filled"
      })
      .eq("checklist_id", chk.id);
    if (trdErr) throw trdErr;

    const { error: chkErr } = await db
      .from("pre_entry_checklists")
      .update({
        match_status: "pending",
        matched_trade_key: null,
        matched_at: null
      })
      .eq("id", chk.id);
    if (chkErr) throw chkErr;

    if (String(editingMatchedLinkId) === String(checklistId)) {
      editingMatchedLinkId = null;
    }
    await loadRecentChecklists();
    setFeedback("Sinkronisasi checklist dilepas dan dikembalikan ke tab Pending.", "success");
  } catch (err) {
    setFeedback("Gagal melepas sinkronisasi: " + (err && err.message ? err.message : err), "error");
  }
}

async function unmatchSingleTradeFromChecklist(checklistId, tradeId) {
  if (!db || !checklistId || !tradeId) return;
  const chk = recentRowsCache.find(r => String(r.id) === String(checklistId));
  if (!chk) return;
  const layerCfg = getChecklistLayerConfig(chk);

  try {
    const { error: trdErr } = await db
      .from("trades")
      .update({ checklist_id: null, checklist_status: "not_filled" })
      .eq("id", tradeId);
    if (trdErr) throw trdErr;

    try {
      await db.from("trade_checklist_matches").delete()
        .eq("checklist_id", chk.id)
        .eq("trade_id", tradeId);
    } catch (_) {}

    const remainingTrades = availableTradesCache.filter(
      tr => String(tr.checklist_id) === String(chk.id) && String(tr.id) !== String(tradeId)
    );
    const remCount = remainingTrades.length;
    const nextStatus = remCount >= layerCfg.maxLayers ? "matched" : "pending";
    const lastTr = remCount > 0 ? remainingTrades[remCount - 1] : null;
    const nextKey = lastTr ? String(lastTr.external_ticket || lastTr.id) : null;

    let { error: chkErr } = await db
      .from("pre_entry_checklists")
      .update({
        match_status: nextStatus,
        linked_count: remCount,
        matched_trade_key: nextKey,
        matched_at: remCount > 0 ? (chk.matched_at || new Date().toISOString()) : null
      })
      .eq("id", chk.id);

    if (chkErr && /linked_count|column/i.test(String(chkErr.message || ""))) {
      ({ error: chkErr } = await db
        .from("pre_entry_checklists")
        .update({
          match_status: nextStatus,
          matched_trade_key: nextKey,
          matched_at: remCount > 0 ? (chk.matched_at || new Date().toISOString()) : null
        })
        .eq("id", chk.id));
    }
    if (chkErr) throw chkErr;

    await loadRecentChecklists();
    setFeedback(`1 layer trade dilepas (${remCount}/${layerCfg.maxLayers} tersisa).`, "info");
  } catch (err) {
    setFeedback("Gagal melepas layer trade: " + (err && err.message ? err.message : err), "error");
  }
}

async function finishPartialChecklistMatch(checklistId) {
  if (!db || !checklistId) return;
  const chk = recentRowsCache.find(r => String(r.id) === String(checklistId));
  if (!chk) return;
  const linked = availableTradesCache.filter(tr => String(tr.checklist_id) === String(chk.id));
  if (!linked.length) {
    setFeedback("Belum ada transaksi yang terpasang pada checklist ini.", "warning");
    return;
  }

  try {
    let m = chk.meta;
    if (typeof m === "string") {
      try { m = JSON.parse(m); } catch (_) { m = {}; }
    }
    if (!m || typeof m !== "object") m = {};

    const finalLayers = linked.length;
    const nextMeta = {
      ...m,
      max_layers: finalLayers,
      entry_range_min: finalLayers > 1 ? (m.entry_range_min ?? null) : null,
      entry_range_max: finalLayers > 1 ? (m.entry_range_max ?? null) : null
    };
    const tradeKey = String(linked[0].external_ticket || linked[0].id);

    const { error } = await db
      .from("pre_entry_checklists")
      .update({
        meta: nextMeta,
        match_status: "matched",
        matched_trade_key: chk.matched_trade_key || tradeKey,
        matched_at: chk.matched_at || new Date().toISOString()
      })
      .eq("id", chk.id);
    if (error) throw error;

    await loadRecentChecklists();
    setFeedback(`Checklist ditandai matched dengan ${finalLayers} transaksi.`, "success");
  } catch (err) {
    setFeedback("Gagal menyelesaikan match checklist: " + (err && err.message ? err.message : err), "error");
  }
}

async function linkMultiSelectedTradesToChecklist(checklistId) {
  if (!db || !checklistId) return;
  if (isLinkingChecklistTrade) {
    setFeedback("Proses pemasangan sedang berjalan, mohon tunggu sebentar...", "info");
    return;
  }

  const chk = recentRowsCache.find(r => String(r.id) === String(checklistId));
  if (!chk) return;
  const layerCfg = getChecklistLayerConfig(chk);
  const existingLinked = availableTradesCache.filter(t => String(t.checklist_id) === String(chk.id));
  const remainingSlots = Math.max(0, layerCfg.maxLayers - existingLinked.length);

  const checkboxes = Array.from(document.querySelectorAll(`input[name="multiTrade_${checklistId}"]:checked`));
  const selectedIds = checkboxes.map(cb => String(cb.value)).filter(Boolean);
  if (!selectedIds.length) {
    setFeedback("Centang minimal 1 transaksi terlebih dahulu untuk dipasangkan.", "warning");
    return;
  }
  if (selectedIds.length > remainingSlots) {
    setFeedback(`Maksimal ${remainingSlots} layer lagi untuk checklist ini (Anda mencentang ${selectedIds.length}).`, "warning");
    return;
  }

  isLinkingChecklistTrade = true;
  try {
    const summary = computeChecklistSummary(chk.checklist_items);
    const mappedStatus = summary.status === "empty" ? "not_filled" : summary.status;
    let linkedNow = 0;
    let currentCount = existingLinked.length;

    for (const tid of selectedIds) {
      const tr = availableTradesCache.find(t => String(t.id) === tid);
      if (!tr) continue;
      const tradeKey = String(tr.external_ticket || tr.id);

      let rpcOk = false;
      try {
        const { data: rpcRes, error: rpcErr } = await db.rpc("apply_trade_checklist_match", {
          p_checklist_id: chk.id,
          p_trade_id: tr.id,
          p_checklist_status: mappedStatus,
          p_trade_key: tradeKey,
          p_layer_index: currentCount + 1,
          p_match_method: "manual",
          p_match_score: Math.round(evaluateChecklistTradeMatch(chk, tr).score || 0),
          p_tie_broken: false,
          p_reason: "manual_multi_layer"
        });
        if (!rpcErr && rpcRes && rpcRes.ok) {
          rpcOk = true;
          currentCount = Number(rpcRes.linked_count || (currentCount + 1));
          linkedNow++;
        }
      } catch (_) {}

      if (!rpcOk) {
        const { error: trdErr } = await db
          .from("trades")
          .update({ checklist_id: chk.id, checklist_status: mappedStatus })
          .eq("id", tr.id);
        if (trdErr) throw trdErr;

        currentCount++;
        const nextStatus = currentCount >= layerCfg.maxLayers ? "matched" : "pending";
        const { error: chkErr } = await db
          .from("pre_entry_checklists")
          .update({
            match_status: nextStatus,
            matched_trade_key: tradeKey,
            matched_at: new Date().toISOString()
          })
          .eq("id", chk.id);
        if (chkErr) throw chkErr;
        linkedNow++;
      }

      const localSet = getLocalIgnoredTradeIdsSet();
      if (localSet.has(tid)) {
        localSet.delete(tid);
        saveIgnoredTradeIdsSet(localSet);
      }
    }

    await loadRecentChecklists();
    setFeedback(`${linkedNow} transaksi berhasil dipasangkan ke checklist (${currentCount}/${layerCfg.maxLayers} Layer).`, "success");
  } catch (err) {
    setFeedback("Gagal memasangkan multi-layer: " + (err && err.message ? err.message : err), "error");
  } finally {
    isLinkingChecklistTrade = false;
  }
}

// ==================== EVALUASI KECOCOKAN CHECKLIST <-> TRADE ====================
function extractPlannedEntryFromChecklist(chk) {
  if (!chk) return null;
  const direct = Number(chk.planned_entry_price ?? chk.entry_price);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const note = String(chk.plan_note || "");
  const m = note.match(/(?:\bentry\b|\bdi\b|@|\bharga\b)\s*[:=@]?\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (m) {
    const parsed = parseFloat(m[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function evaluateChecklistTradeMatch(chk, tr) {
  const reasons = [];
  const cfg = getChecklistLayerConfig(chk);

  const chkAcc = String(chk?.account_id || "").trim();
  const trAcc = String(tr?.account_id || "").trim();
  if (chkAcc && trAcc && chkAcc !== trAcc) {
    return { score: -1, reasons: ["Akun berbeda"], rejectReason: "account_mismatch", method: "rejected" };
  }

  const chkSym = chk?.symbol ? normalizeBrokerSymbol(chk.symbol) : "";
  const trSym = tr?.symbol ? normalizeBrokerSymbol(tr.symbol) : "";
  if (chkSym && trSym && chkSym !== trSym) {
    return { score: -1, reasons: ["Pair berbeda"], rejectReason: "symbol_mismatch", method: "rejected" };
  }

  const chkSide = String(chk?.side || "").toUpperCase();
  const trSide = String(tr?.side || "").toUpperCase();
  if ((chkSide === "BUY" || chkSide === "SELL") && (trSide === "BUY" || trSide === "SELL") && chkSide !== trSide) {
    return { score: -1, reasons: ["Arah berbeda"], rejectReason: "direction_mismatch", method: "rejected" };
  }

  const chkMs = getChecklistCreatedMs(chk);
  const openMs = getTradeOpenMs(tr);
  let diffMin = 0;
  if (chkMs > 0 && openMs > 0) {
    diffMin = (openMs - chkMs) / 60000;
    if (diffMin < -cfg.maxBehindMin) {
      return { score: -1, reasons: ["Trade dibuka terlalu jauh sebelum checklist"], rejectReason: "too_early", method: "rejected" };
    }
    if (diffMin > cfg.maxAheadMin) {
      return { score: -1, reasons: ["Melewati batas waktu mode " + cfg.mode], rejectReason: "too_late", method: "rejected" };
    }
  }

  const actualEntry = Number(tr?.entry_price);
  if (cfg.rangeMin !== null && cfg.rangeMax !== null && Number.isFinite(actualEntry) && actualEntry > 0) {
    const margin = cfg.entryRangeMarginPct / 100;
    const lo = cfg.rangeMin * (1 - margin);
    const hi = cfg.rangeMax * (1 + margin);
    const floorActual = Math.floor(actualEntry);
    const inFloorRange = Number.isInteger(cfg.rangeMin) && Number.isInteger(cfg.rangeMax) && floorActual >= cfg.rangeMin && floorActual <= cfg.rangeMax;
    if (!inFloorRange && (actualEntry < lo || actualEntry > hi)) {
      return { score: -1, reasons: ["Di luar rentang entry"], rejectReason: "outside_range", method: "rejected" };
    }
  }

  // Correlation ID short-circuit
  const trComment = String(tr?.comment || "").trim();
  if (cfg.correlationToken && trComment && trComment.includes(cfg.correlationToken)) {
    reasons.push("Correlation ID cocok");
    return { score: 100, reasons, method: "correlation_id", breakdown: { price: 0, sl: 0, tp: 0, time: 0 } };
  }

  if (chkSym && trSym && chkSym === trSym) reasons.push("Pair sama");
  if ((chkSide === "BUY" || chkSide === "SELL") && chkSide === trSide) reasons.push("Arah " + trSide);

  const isFloorMatchFn = (planned, actual) => {
    if (!Number.isInteger(planned) || Math.floor(actual) !== planned) return false;
    const rawPct = (Math.abs(actual - planned) / actual) * 100;
    return rawPct <= 0.25;
  };

  // 1. Price Penalty (max 40)
  let pPenalty = 0;
  const plannedEntry = extractPlannedEntryFromChecklist(chk);
  if (cfg.rangeMin !== null && cfg.rangeMax !== null) {
    pPenalty = 0;
    reasons.push("Dalam rentang entry");
  } else if (plannedEntry && Number.isFinite(actualEntry) && actualEntry > 0) {
    if (isFloorMatchFn(plannedEntry, actualEntry)) {
      pPenalty = 0.05;
      reasons.push("Harga entry presisi (floor)");
    } else {
      const rawPct = (Math.abs(actualEntry - plannedEntry) / actualEntry) * 100;
      if (rawPct <= 0.05) {
        pPenalty = rawPct * 20;
        reasons.push("Harga entry presisi");
      } else {
        pPenalty = Math.min(1, rawPct) * MATCH_WEIGHTS.price;
        if (rawPct <= 0.25) reasons.push("Harga entry dekat");
      }
    }
  } else if (!plannedEntry) {
    pPenalty = MATCH_WEIGHTS.price * 0.25;
  }

  let chkMeta = chk?.meta;
  if (typeof chkMeta === "string") {
    try { chkMeta = JSON.parse(chkMeta); } catch (_) { chkMeta = {}; }
  }
  let trNotesObj = {};
  const rawTrNotes = String(tr?.notes || "").trim();
  if (rawTrNotes.startsWith("{")) {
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

  // 2. SL Penalty (max 15)
  let sPenalty = 0;
  const plannedSl = pickPosNum(chkMeta?.planned_sl, chk?.planned_sl);
  const actualSl = pickPosNum(trNotesObj.sl, trNotesObj.stop_loss, trNotesObj.stopLoss, trNotesObj.SL);
  if (plannedSl > 0 && actualSl > 0) {
    if (isFloorMatchFn(plannedSl, actualSl)) {
      sPenalty = 0.05;
      reasons.push("SL presisi");
    } else {
      const slPct = (Math.abs(actualSl - plannedSl) / actualSl) * 100;
      if (slPct <= 0.05) {
        sPenalty = 0;
        reasons.push("SL presisi");
      } else {
        sPenalty = Math.min(1, slPct / 0.5) * MATCH_WEIGHTS.sl;
        if (slPct <= 0.25) reasons.push("SL dekat");
      }
    }
  }

  // 3. TP Penalty (max 15; mode multi-layer bebas TP)
  let tPenalty = 0;
  const plannedTp = pickPosNum(chkMeta?.planned_tp, chk?.planned_tp);
  const actualTp = pickPosNum(trNotesObj.tp, trNotesObj.take_profit, trNotesObj.takeProfit, trNotesObj.TP);
  if (cfg.maxLayers > 1) {
    if (plannedTp > 0 && actualTp > 0) {
      const tpPct = isFloorMatchFn(plannedTp, actualTp) ? 0 : (Math.abs(actualTp - plannedTp) / actualTp) * 100;
      tPenalty = Math.min(2, tpPct * 5);
    }
  } else if (plannedTp > 0 && actualTp > 0) {
    if (isFloorMatchFn(plannedTp, actualTp)) {
      tPenalty = 0.05;
      reasons.push("TP presisi");
    } else {
      const tpPct = (Math.abs(actualTp - plannedTp) / actualTp) * 100;
      if (tpPct <= 0.05) {
        tPenalty = 0;
        reasons.push("TP presisi");
      } else {
        tPenalty = Math.min(1, tpPct / 0.5) * MATCH_WEIGHTS.tp;
        if (tpPct <= 0.25) reasons.push("TP dekat");
      }
    }
  }

  // 4. Time Penalty (hybrid linear + kuadratik, max 30 + 5 jika dibuat sesudah entry)
  let wPenalty = 0;
  if (chkMs > 0 && openMs > 0) {
    const windowMin = diffMin < 0 ? cfg.maxBehindMin : cfg.maxAheadMin;
    const ratio = windowMin > 0 ? Math.min(1, Math.abs(diffMin) / windowMin) : 1;
    wPenalty = (0.3 * ratio + 0.7 * ratio * ratio) * MATCH_WEIGHTS.time;
    if (diffMin < 0) {
      wPenalty += 5;
      reasons.push("Checklist sesudah entry");
    } else if (Math.abs(diffMin) <= 20) {
      reasons.push("Waktu ≤ 20m");
    } else {
      reasons.push("Mode " + cfg.mode);
    }
    wPenalty = Math.min(MATCH_WEIGHTS.time + 5, wPenalty);
  }

  const totalPenalty = pPenalty + sPenalty + tPenalty + wPenalty;
  const score = Math.max(-5, Math.min(100, Number((100 - totalPenalty).toFixed(4))));
  return {
    score,
    reasons,
    method: "hungarian",
    breakdown: {
      price: Number(pPenalty.toFixed(3)),
      sl: Number(sPenalty.toFixed(3)),
      tp: Number(tPenalty.toFixed(3)),
      time: Number(wPenalty.toFixed(3))
    }
  };
}

async function fetchCandidateTrades() {
  if (!db) return [];
  const buildQuery = (cols) => {
    let q = db
      .from("trades")
      .select(cols)
      .order("closed_at", { ascending: false })
      .limit(1000);
    if (currentUser && currentUser.id) {
      q = q.or(`user_id.eq.${currentUser.id},user_id.is.null`);
    }
    return q;
  };

  let { data, error } = await buildQuery("id, external_ticket, symbol, side, lot_size, entry_price, exit_price, pnl, session_name, setup_tag, notes, opened_at, closed_at, open_ms, close_ms, account_id, position_id, comment, checklist_id, checklist_status");
  if (error && /column|does not exist|schema cache/i.test(String(error.message || ""))) {
    ({ data, error } = await buildQuery("id, external_ticket, symbol, side, lot_size, entry_price, exit_price, pnl, session_name, setup_tag, notes, opened_at, closed_at, checklist_id, checklist_status"));
  }
  if (error) throw error;

  availableTradesCache = (Array.isArray(data) ? data : [])
    .filter(t => t && t.symbol && t.symbol !== "ACCOUNT_BALANCE");
  return availableTradesCache;
}

function formatTradeOptionLabel(tr, matchEval) {
  const dt = tr.opened_at || tr.closed_at;
  const dtText = formatChecklistDateTime(dt);
  const pnlNum = Number(tr.pnl) || 0;
  const pnlAbs = Math.abs(pnlNum);
  const pnlSign = pnlAbs < 0.005 ? "" : (pnlNum < 0 ? "-" : "+");
  const pnlText = `${pnlSign}$${pnlAbs.toFixed(2)}`;
  const scoreTag = matchEval ? (matchEval.score >= 0 ? ` [${Math.round(matchEval.score)}%]` : ` [0% • ${(matchEval.reasons || []).join(", ")}]`) : "";
  return `${tr.symbol} ${tr.side || ""} @${tr.entry_price ?? "-"} • ${pnlText} • ${dtText}${scoreTag}`;
}

let isLinkingChecklistTrade = false;

async function linkChecklistToSelectedTrade(checklistId) {
  if (!db || !checklistId || isLinkingChecklistTrade) return;
  const selectEl = document.getElementById("tradeSelect_" + checklistId);
  const tradeId = selectEl ? selectEl.value : "";
  if (!tradeId) {
    setFeedback("Pilih dulu trade yang ingin dipasangkan dengan checklist ini.", "warning");
    return;
  }

  const chk = recentRowsCache.find(r => String(r.id) === String(checklistId));
  const tr = availableTradesCache.find(t => String(t.id) === String(tradeId));
  if (!chk || !tr) {
    setFeedback("Data checklist atau trade tidak ditemukan. Coba muat ulang riwayat.", "error");
    return;
  }

  isLinkingChecklistTrade = true;
  const rowContainer = selectEl ? selectEl.closest(".glass-sub") : null;
  const actionBtns = rowContainer ? Array.from(rowContainer.querySelectorAll("button")) : [];
  if (selectEl) selectEl.disabled = true;
  actionBtns.forEach(b => { b.disabled = true; });

  try {
    const tradeKey = String(tr.external_ticket || tr.id);
    const summary = computeChecklistSummary(chk.checklist_items);
    const mappedStatus = summary.status === "empty" ? "not_filled" : summary.status;

    const layerCfg = getChecklistLayerConfig(chk);
    const existingLinkedForChk = availableTradesCache.filter(
      t => String(t.checklist_id) === String(chk.id) && String(t.id) !== String(tr.id)
    );
    const isReplacingSingle = layerCfg.maxLayers <= 1;
    const oldLinkedTrade = isReplacingSingle ? existingLinkedForChk[0] : null;

    if (isReplacingSingle && existingLinkedForChk.length > 0) {
      const { error: clrOldTrdErr } = await db
        .from("trades")
        .update({
          checklist_id: null,
          checklist_status: "not_filled"
        })
        .eq("checklist_id", chk.id)
        .neq("id", tr.id);
      if (clrOldTrdErr) throw clrOldTrdErr;
    }

    const prevChecklistId = tr.checklist_id ? String(tr.checklist_id) : null;
    const prevChecklistStatus = tr.checklist_status || "not_filled";
    const prevChecklistRow = prevChecklistId
      ? recentRowsCache.find(r => String(r.id) === prevChecklistId)
      : null;
    const prevMatchedAt = prevChecklistRow?.matched_at || new Date().toISOString();
    const chkOriginalMatchedAt = chk.matched_at || new Date().toISOString();
    const chkOriginalMatchStatus = chk.match_status || "matched";

    const restoreOldLinkedTrade = async () => {
      if (!oldLinkedTrade) return;
      const oldKey = String(oldLinkedTrade.external_ticket || oldLinkedTrade.id);
      await db
        .from("trades")
        .update({
          checklist_id: chk.id,
          checklist_status: oldLinkedTrade.checklist_status || mappedStatus
        })
        .eq("id", oldLinkedTrade.id);
      await db
        .from("pre_entry_checklists")
        .update({
          match_status: chkOriginalMatchStatus,
          matched_trade_key: oldKey,
          matched_at: chkOriginalMatchedAt
        })
        .eq("id", chk.id);
    };

    const { error: trdErr } = await db
      .from("trades")
      .update({
        checklist_id: chk.id,
        checklist_status: mappedStatus
      })
      .eq("id", tr.id);
    if (trdErr) {
      await restoreOldLinkedTrade().catch(() => {});
      throw trdErr;
    }

    if (prevChecklistId && prevChecklistId !== String(chk.id)) {
      const remPrevTrades = availableTradesCache.filter(
        t => String(t.checklist_id) === prevChecklistId && String(t.id) !== String(tr.id)
      );
      const prevCfg = prevChecklistRow ? getChecklistLayerConfig(prevChecklistRow) : { maxLayers: 1 };
      const prevNextStatus = remPrevTrades.length >= prevCfg.maxLayers ? "matched" : "pending";
      const prevNextKey = remPrevTrades.length > 0 ? String(remPrevTrades[0].external_ticket || remPrevTrades[0].id) : null;
      const { error: clrPrevChkErr } = await db
        .from("pre_entry_checklists")
        .update({
          match_status: prevNextStatus,
          matched_trade_key: prevNextKey,
          matched_at: remPrevTrades.length > 0 ? prevMatchedAt : null
        })
        .eq("id", prevChecklistId);
      if (clrPrevChkErr) throw clrPrevChkErr;
    }

    const dupKeyChecklists = recentRowsCache.filter(
      r => String(r.matched_trade_key || "") === tradeKey && String(r.id) !== String(chk.id)
    );
    for (const dupRow of dupKeyChecklists) {
      const remDupTrades = availableTradesCache.filter(
        t => String(t.checklist_id) === String(dupRow.id) && String(t.id) !== String(tr.id)
      );
      const dupCfg = getChecklistLayerConfig(dupRow);
      const dupNextStatus = remDupTrades.length >= dupCfg.maxLayers ? "matched" : "pending";
      const dupNextKey = remDupTrades.length > 0 ? String(remDupTrades[0].external_ticket || remDupTrades[0].id) : null;
      const { error: clrDupKeyErr } = await db
        .from("pre_entry_checklists")
        .update({
          match_status: dupNextStatus,
          matched_trade_key: dupNextKey,
          matched_at: remDupTrades.length > 0 ? (dupRow.matched_at || new Date().toISOString()) : null
        })
        .eq("id", dupRow.id);
      if (clrDupKeyErr) throw clrDupKeyErr;
    }

    const newTotalForChk = (isReplacingSingle ? 0 : existingLinkedForChk.length) + 1;
    const nextMatchStatus = newTotalForChk >= layerCfg.maxLayers ? "matched" : "pending";
    const { error: chkErr } = await db
      .from("pre_entry_checklists")
      .update({
        match_status: nextMatchStatus,
        matched_trade_key: tradeKey,
        matched_at: new Date().toISOString()
      })
      .eq("id", chk.id);

    if (chkErr) {
      await db
        .from("trades")
        .update({
          checklist_id: prevChecklistId,
          checklist_status: prevChecklistStatus
        })
        .eq("id", tr.id);
      if (prevChecklistId && prevChecklistId !== String(chk.id)) {
        await db
          .from("pre_entry_checklists")
          .update({
            match_status: "matched",
            matched_trade_key: tradeKey,
            matched_at: prevMatchedAt
          })
          .eq("id", prevChecklistId);
      }
      if (oldLinkedTrade) {
        const oldKey = String(oldLinkedTrade.external_ticket || oldLinkedTrade.id);
        await db
          .from("trades")
          .update({
            checklist_id: chk.id,
            checklist_status: oldLinkedTrade.checklist_status || mappedStatus
          })
          .eq("id", oldLinkedTrade.id);
        await db
          .from("pre_entry_checklists")
          .update({
            match_status: "matched",
            matched_trade_key: oldKey,
            matched_at: chkOriginalMatchedAt
          })
          .eq("id", chk.id);
      }
      throw chkErr;
    }

    const localSet = getLocalIgnoredTradeIdsSet();
    if (localSet.has(String(tr.id))) {
      localSet.delete(String(tr.id));
      saveIgnoredTradeIdsSet(localSet);
    }

    if (String(editingMatchedLinkId) === String(checklistId)) {
      editingMatchedLinkId = null;
    }

    await loadRecentChecklists();
    setFeedback("Checklist " + (chk.symbol || "ANY") + " berhasil dipasangkan ke trade " + tr.symbol + " (" + tradeKey + ").", "success");
  } catch (err) {
    setFeedback("Gagal memasangkan checklist ke trade: " + (err && err.message ? err.message : err), "error");
  } finally {
    isLinkingChecklistTrade = false;
    if (selectEl) selectEl.disabled = false;
    actionBtns.forEach(b => { b.disabled = false; });
  }
}

async function syncChecklistsManually() {
  if (!db) {
    setFeedback("Koneksi Supabase belum siap.", "error");
    return;
  }

  const btn = document.getElementById("syncManualBtn");
  if (btn) btn.disabled = true;

  try {
    await loadRecentChecklists().catch(() => {});
    const pendingList = recentRowsCache.filter(r => r.match_status === "pending");
    if (!pendingList.length) {
      setFeedback("Tidak ada checklist pending untuk disinkronkan.", "info");
      return;
    }

    const allTrades = await fetchCandidateTrades();
    const ignoredSet = getIgnoredTradeIdsSet();
    const tradesRows = allTrades.filter(t => !t.checklist_id && !ignoredSet.has(String(t.id)));

    if (!tradesRows.length) {
      setFeedback("Tidak ditemukan transaksi baru tanpa checklist untuk dicocokkan.", "info");
      return;
    }

    const linkedCountByChk = new Map();
    const linkedTradesByChk = new Map();
    for (const t of allTrades) {
      if (t && t.checklist_id) {
        const cid = String(t.checklist_id);
        linkedCountByChk.set(cid, (linkedCountByChk.get(cid) || 0) + 1);
        if (!linkedTradesByChk.has(cid)) linkedTradesByChk.set(cid, []);
        linkedTradesByChk.get(cid).push(t);
      }
    }

    // Urutkan trade berdasarkan open_ms agar batch close bersamaan tidak salah prioritas
    const sortedTradesRows = [...tradesRows].sort((a, b) => getTradeOpenMs(a) - getTradeOpenMs(b));
    const nowMs = Date.now();

    const solveOptimalChecklistMatching = (allChks, allUnmatchedTrades) => {
      const activeChkSlots = [];
      const activeTradeSet = new Set();
      const pairEvalMap = new Map();

      const tradesBySym = new Map();
      for (const tr of allUnmatchedTrades) {
        const s = tr?.symbol ? normalizeBrokerSymbol(tr.symbol) : "";
        if (!tradesBySym.has(s)) tradesBySym.set(s, []);
        tradesBySym.get(s).push(tr);
      }

      for (const chk of allChks) {
        const layerCfg = getChecklistLayerConfig(chk);
        const createdMs = getChecklistCreatedMs(chk);
        const existingCnt = linkedCountByChk.get(String(chk.id)) || 0;
        const remainingSlots = Math.max(0, layerCfg.maxLayers - existingCnt);
        if (remainingSlots <= 0) continue;

        const chkSym = chk?.symbol ? normalizeBrokerSymbol(chk.symbol) : "";
        const chkSide = String(chk?.side || "").toUpperCase();
        const candidateTrades = chkSym ? (tradesBySym.get(chkSym) || []) : allUnmatchedTrades;
        let hasCandidate = false;
        for (const tr of candidateTrades) {
          const trSide = String(tr?.side || "").toUpperCase();
          if ((chkSide === "BUY" || chkSide === "SELL") && (trSide === "BUY" || trSide === "SELL") && chkSide !== trSide) {
            continue;
          }
          // Jangan blokir trade retrospektif (hold lama) jika open_ms masih dalam window mode
          const openMs = getTradeOpenMs(tr);
          const isExpiredAndTooLate = createdMs > 0 && (nowMs - createdMs) > (layerCfg.maxExpiryMin * 60000) && (openMs - createdMs) > (layerCfg.maxAheadMin * 60000);
          if (isExpiredAndTooLate) continue;

          const ev = evaluateChecklistTradeMatch(chk, tr);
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
      let rawAssigned = [];

      if (nRows * nCols > 250000 || size > 500) {
        const pairs = [];
        const uniqueChks = Array.from(new Map(activeChkSlots.map(s => [String(s.chk.id), s.chk])).values());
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
      let matches = [];
      const seenTradeIds = new Set();
      for (const item of rawAssigned) {
        if (seenTradeIds.has(String(item.tr.id))) continue;
        seenTradeIds.add(String(item.tr.id));
        if (item.ev.score >= SCORE_MIN_CANDIDATE) {
          matches.push({ chk: item.chk, tr: item.tr, score: item.ev.score, method: item.ev.method || "hungarian", reasons: item.ev.reasons || [] });
        } else {
          reviewQueue.push({ chk: item.chk, tr: item.tr, score: item.ev.score, reason: "low_confidence" });
        }
      }

      // Monotonic constraint: pisahkan hanya pasangan yang bersilangan (tidak membuang satu grup penuh)
      const monoGroups = new Map();
      for (const m of matches) {
        const cfg = getChecklistLayerConfig(m.chk);
        const key = `${m.chk.account_id || ""}|${normalizeBrokerSymbol(m.chk.symbol || "")}|${String(m.chk.side || "").toUpperCase()}|${cfg.mode}`;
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
            reviewQueue.push({ chk: m.chk, tr: m.tr, score: m.score, reason: "monotonic_conflict" });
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
            reviewQueue.push({ chk: m.chk, tr: m.tr, score: m.score, reason: "layer_span_exceeded" });
            continue;
          }
          layerCounter++;
          m.layerIndex = layerCounter;
          finalMatches.push(m);
        }
      }

      return { matches: finalMatches, reviewQueue };
    };

    const { matches: optimalPairs, reviewQueue } = solveOptimalChecklistMatching(pendingList, sortedTradesRows);
    let matchedCount = 0;

    for (const pair of optimalPairs) {
      const cid = String(pair.chk.id);
      const layerCfg = getChecklistLayerConfig(pair.chk);
      const tradeKey = String(pair.tr.external_ticket || pair.tr.id);
      const summary = computeChecklistSummary(pair.chk.checklist_items);
      const mappedStatus = summary.status === "empty" ? "not_filled" : summary.status;

      let appliedViaRpc = false;
      try {
        const { data: rpcRes, error: rpcErr } = await db.rpc("apply_trade_checklist_match", {
          p_checklist_id: pair.chk.id,
          p_trade_id: pair.tr.id,
          p_checklist_status: mappedStatus,
          p_trade_key: tradeKey,
          p_layer_index: pair.layerIndex || 1,
          p_match_method: pair.method || "hungarian",
          p_match_score: pair.score || 0,
          p_tie_broken: false,
          p_reason: (pair.reasons || []).join(", ")
        });
        if (!rpcErr && rpcRes && rpcRes.ok) {
          appliedViaRpc = true;
          linkedCountByChk.set(cid, Number(rpcRes.linked_count || ((linkedCountByChk.get(cid) || 0) + 1)));
          matchedCount++;
        } else if (!rpcErr && rpcRes && !rpcRes.ok) {
          continue; // Sudah di-lock / penuh oleh proses lain
        }
      } catch (_) {}

      if (!appliedViaRpc) {
        const { error: trdErr } = await db
          .from("trades")
          .update({
            checklist_id: pair.chk.id,
            checklist_status: mappedStatus
          })
          .eq("id", pair.tr.id);
        if (trdErr) {
          console.warn("Skip sync trade update:", pair.tr.id, trdErr);
          continue;
        }

        const nextCount = (linkedCountByChk.get(cid) || 0) + 1;
        const nextStatus = nextCount >= layerCfg.maxLayers ? "matched" : "pending";
        const { error: chkErr } = await db
          .from("pre_entry_checklists")
          .update({
            match_status: nextStatus,
            matched_trade_key: tradeKey,
            matched_at: new Date().toISOString()
          })
          .eq("id", pair.chk.id);
        if (chkErr) {
          console.warn("Rollback trade link karena update checklist gagal:", pair.chk.id, chkErr);
          await db
            .from("trades")
            .update({ checklist_id: null, checklist_status: "not_filled" })
            .eq("id", pair.tr.id);
          continue;
        }

        linkedCountByChk.set(cid, nextCount);
        matchedCount++;
      }
    }

    if (reviewQueue.length > 0) {
      for (const rq of reviewQueue) {
        try {
          await db.from("trade_checklist_matches").upsert({
            user_id: currentUser?.id || null,
            checklist_id: rq.chk.id,
            trade_id: rq.tr.id,
            layer_index: 0,
            match_method: "suggested",
            match_score: rq.score,
            review_status: "pending_review",
            reason: rq.reason || "needs_review"
          }, { onConflict: "checklist_id,trade_id" });
        } catch (_) {}
      }
    }

    await loadRecentChecklists();
    if (matchedCount > 0) {
      setFeedback(`Sinkronisasi selesai: ${matchedCount} checklist berhasil dipasangkan otomatis dengan transaksi.`, "success");
    } else {
      setFeedback("Belum ada pasangan yang cukup cocok otomatis. Anda dapat memilih transaksi secara manual pada dropdown.", "warning");
    }
  } catch (err) {
    setFeedback("Gagal menjalankan sinkronisasi manual: " + (err && err.message ? err.message : err), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ==================== STATISTIK, FILTER & RENDER RIWAYAT (PAGING) ====================
function renderRecentStats() {
  const statsEl = document.getElementById("recentStats");
  if (!statsEl) return;

  const total = recentRowsCache.length;
  const pendingCount = exactPendingTotal !== null ? exactPendingTotal : recentRowsCache.filter(r => r.match_status === "pending").length;
  const matchedCount = exactMatchedTotal !== null ? exactMatchedTotal : recentRowsCache.filter(r => r.match_status === "matched").length;
  const avgScore = total > 0
    ? Math.round(recentRowsCache.reduce((acc, r) => {
        const hasScore = r.score_pct !== null && r.score_pct !== undefined && r.score_pct !== "" && Number.isFinite(Number(r.score_pct));
        return acc + (hasScore ? Number(r.score_pct) : computeChecklistSummary(r.checklist_items).pct);
      }, 0) / total)
    : 0;

  const pBadge = document.getElementById("countPendingBadge");
  const mBadge = document.getElementById("countMatchedBadge");
  if (pBadge) pBadge.textContent = String(pendingCount);
  if (mBadge) mBadge.textContent = String(matchedCount);

  statsEl.innerHTML = `
    <div class="glass-sub rounded-xl py-2 px-2">
      <div class="text-xs text-slate-400">Pending</div>
      <div class="text-base font-extrabold text-amber-300">${pendingCount}</div>
    </div>
    <div class="glass-sub rounded-xl py-2 px-2">
      <div class="text-xs text-slate-400">Matched</div>
      <div class="text-base font-extrabold text-emerald-300">${matchedCount}</div>
    </div>
    <div class="glass-sub rounded-xl py-2 px-2">
      <div class="text-xs text-slate-400">Rata-rata Skor</div>
      <div class="text-base font-extrabold text-cyan-300">${avgScore}%</div>
    </div>
  `;
}

function buildChecklistHistoryCardHtml(row, isMatchedView, ignoredSet) {
  const sum = computeChecklistSummary(row.checklist_items);
  const createdText = formatChecklistDateTime(row.created_at);

  const statusBadge = isMatchedView
    ? `<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Matched</span>`
    : `<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">Pending</span>`;

  const sideBadge = row.side
    ? `<span class="px-1.5 py-0.5 rounded text-xs font-bold num-mono ${row.side === "BUY" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}">${escapeHtml(row.side)}</span>`
    : "";

  const layerCfg = getChecklistLayerConfig(row);
  const linkedTradesForRow = availableTradesCache.filter(tr => String(tr.checklist_id) === String(row.id));
  const plannedEntryVal = extractPlannedEntryFromChecklist(row);
  const entryBadgeText = (layerCfg.rangeMin !== null && layerCfg.rangeMax !== null)
    ? `@${layerCfg.rangeMin}–${layerCfg.rangeMax}`
    : (plannedEntryVal !== null ? `@${plannedEntryVal}` : "");
  const entryBadge = entryBadgeText
    ? `<span class="px-1.5 py-0.5 rounded text-xs font-semibold num-mono bg-sky-500/15 text-sky-300 border border-sky-500/30">${escapeHtml(entryBadgeText)}</span>`
    : "";
  const layerBadge = layerCfg.maxLayers > 1
    ? `<span class="px-1.5 py-0.5 rounded text-xs font-semibold num-mono bg-violet-500/15 text-violet-300 border border-violet-500/30">${linkedTradesForRow.length}/${layerCfg.maxLayers} Layer</span>`
    : "";

  const formatLinkedChip = (tr, idx) => {
    const lp = Number(tr?.pnl || 0);
    const lpAbs = Math.abs(lp);
    const lpSign = lpAbs < 0.005 ? "" : (lp < 0 ? "-" : "+");
    const lpText = `${lpSign}$${lpAbs.toFixed(2)}`;
    const prefix = layerCfg.maxLayers > 1 ? `L${idx + 1}: ` : "";
    return `
      <div class="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-emerald-950/35 border border-emerald-500/25 text-[13px]">
        <span class="text-emerald-300/95 truncate num-mono">${escapeHtml(prefix)}${escapeHtml(tr.symbol || "-")} ${escapeHtml(tr.side || "")} @${escapeHtml(String(tr.entry_price ?? "-"))} (${escapeHtml(lpText)})</span>
        <button type="button" data-chk-action="unmatch-trade" data-chk-id="${escapeHtml(row.id)}" data-trade-id="${escapeHtml(tr.id)}" class="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 border border-rose-500/30 text-xs font-semibold shrink-0 transition">
          Lepas
        </button>
      </div>
    `;
  };

  const linkedListHtml = linkedTradesForRow.length > 0
    ? `<div class="mt-2 pt-2 border-t border-slate-800/70 space-y-1">${linkedTradesForRow.map((tr, i) => formatLinkedChip(tr, i)).join("")}</div>`
    : "";

  let manualLinkHtml = "";
  if (!isMatchedView) {
    const candidatePool = availableTradesCache.filter(tr => !tr.checklist_id && !ignoredSet.has(String(tr.id)));
    const scoredTrades = candidatePool
      .map(tr => ({ tr, evalRes: evaluateChecklistTradeMatch(row, tr) }))
      .sort((a, b) => b.evalRes.score - a.evalRes.score);

    const remainingSlots = Math.max(0, layerCfg.maxLayers - linkedTradesForRow.length);

    if (layerCfg.maxLayers > 1) {
      const topList = scoredTrades.slice(0, 15);
      const checkboxesHtml = topList.length
        ? `<div class="max-h-36 overflow-y-auto space-y-1 pr-1">` +
          topList.map((item, idx) => {
            const autoCheck = idx < remainingSlots && item.evalRes.score >= SCORE_MIN_CANDIDATE ? " checked" : "";
            return `
              <label class="flex items-center gap-2 px-2 py-1 rounded-lg bg-slate-900/80 border border-slate-800 hover:border-cyan-500/40 cursor-pointer text-[13px]">
                <input type="checkbox" name="multiTrade_${escapeHtml(row.id)}" value="${escapeHtml(item.tr.id)}"${autoCheck} class="rounded border-slate-600 bg-slate-950 text-teal-500 focus:ring-0" />
                <span class="truncate text-slate-200 num-mono">${escapeHtml(formatTradeOptionLabel(item.tr, item.evalRes))}</span>
              </label>
            `;
          }).join("") + `</div>`
        : `<div class="text-[13px] text-slate-400 italic">Tidak ada trade baru tanpa checklist.</div>`;

      manualLinkHtml = `
        ${linkedListHtml}
        <div class="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5">
          <div class="flex items-center justify-between text-xs text-cyan-300 font-semibold">
            <span>Pilih hingga ${remainingSlots} layer lagi:</span>
            <span class="text-slate-400">${scoredTrades.length} tersedia</span>
          </div>
          ${checkboxesHtml}
          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button type="button" data-chk-action="link-multi" data-chk-id="${escapeHtml(row.id)}" class="px-2.5 py-1 rounded-lg bg-teal-600/85 hover:bg-teal-500 text-white text-[13px] font-semibold shrink-0 transition">
              Pasangkan Terpilih
            </button>
            ${linkedTradesForRow.length > 0 ? `
              <button type="button" data-chk-action="finish-partial" data-chk-id="${escapeHtml(row.id)}" class="px-2.5 py-1 rounded-lg bg-emerald-600/85 hover:bg-emerald-500 text-white text-[13px] font-semibold shrink-0 transition">
                Cukup ${linkedTradesForRow.length} Layer (Selesai)
              </button>
            ` : ""}
            <button type="button" data-chk-action="ignore" data-chk-id="${escapeHtml(row.id)}" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-amber-950/70 text-amber-300 border border-slate-700/70 text-[13px] font-semibold inline-flex items-center gap-1 shrink-0 transition">
              <i data-lucide="eye-off" class="w-3 h-3"></i>
              <span>Abaikan Terpilih</span>
            </button>
          </div>
        </div>
      `;
    } else {
      const bestSuggested = scoredTrades.length && scoredTrades[0].evalRes.score >= 45 ? scoredTrades[0] : null;
      const optionsHtml = scoredTrades.length
        ? `<option value="">-- Pilih trade (${scoredTrades.length} tersedia) --</option>` +
          scoredTrades.map(item => {
            const isSelected = bestSuggested && String(item.tr.id) === String(bestSuggested.tr.id) ? " selected" : "";
            return `<option value="${escapeHtml(item.tr.id)}"${isSelected}>${escapeHtml(formatTradeOptionLabel(item.tr, item.evalRes))}</option>`;
          }).join("")
        : `<option value="">Tidak ada trade baru tanpa checklist</option>`;

      const hintHtml = bestSuggested
        ? `<div class="text-xs text-emerald-300/90 mt-1">Saran terbaik (${Math.round(bestSuggested.evalRes.score)}%): ${escapeHtml(bestSuggested.evalRes.reasons.join(" • "))}</div>`
        : "";

      manualLinkHtml = `
        ${linkedListHtml}
        <div class="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <select id="tradeSelect_${escapeHtml(row.id)}" class="flex-1 min-w-[160px] bg-slate-900/90 border border-slate-700/70 rounded-lg px-2 py-1 text-[13px] text-slate-200 focus:outline-none focus:border-teal-400">
              ${optionsHtml}
            </select>
            <button type="button" data-chk-action="link" data-chk-id="${escapeHtml(row.id)}" class="px-2.5 py-1 rounded-lg bg-teal-600/85 hover:bg-teal-500 text-white text-[13px] font-semibold shrink-0 transition">
              Pasangkan
            </button>
            ${linkedTradesForRow.length > 0 ? `
              <button type="button" data-chk-action="finish-partial" data-chk-id="${escapeHtml(row.id)}" class="px-2.5 py-1 rounded-lg bg-emerald-600/85 hover:bg-emerald-500 text-white text-[13px] font-semibold shrink-0 transition">
                Tandai Matched
              </button>
            ` : ""}
            <button type="button" data-chk-action="ignore" data-chk-id="${escapeHtml(row.id)}" title="Tandai transaksi terpilih pada dropdown sebagai tanpa checklist agar tidak muncul lagi di pilihan sinkronisasi" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-amber-950/70 text-amber-300 border border-slate-700/70 text-[13px] font-semibold inline-flex items-center gap-1 shrink-0 transition">
              <i data-lucide="eye-off" class="w-3 h-3"></i>
              <span>Abaikan Trade</span>
            </button>
          </div>
          ${hintHtml}
        </div>
      `;
    }
  } else {
    const isEditingThisLink = String(editingMatchedLinkId) === String(row.id);
    const linkedTrade = linkedTradesForRow[0] || availableTradesCache.find(
      tr => String(tr.external_ticket || tr.id) === String(row.matched_trade_key || "")
    );

    let relinkDrawerHtml = "";
    if (isEditingThisLink) {
      const relinkPool = availableTradesCache.filter(
        tr => (!tr.checklist_id || String(tr.checklist_id) === String(row.id)) && !ignoredSet.has(String(tr.id))
      );
      const scoredRelink = relinkPool
        .map(tr => ({ tr, evalRes: evaluateChecklistTradeMatch(row, tr) }))
        .sort((a, b) => b.evalRes.score - a.evalRes.score);

      const relinkOptions = scoredRelink.length
        ? `<option value="">-- Pilih transaksi pengganti --</option>` +
          scoredRelink.map(item => {
            const isCurrent = linkedTrade && String(item.tr.id) === String(linkedTrade.id) ? " selected" : "";
            return `<option value="${escapeHtml(item.tr.id)}"${isCurrent}>${escapeHtml(formatTradeOptionLabel(item.tr, item.evalRes))}</option>`;
          }).join("")
        : `<option value="">Tidak ada transaksi tersedia</option>`;

      relinkDrawerHtml = `
        <div class="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5">
          <div class="text-xs text-amber-300 font-semibold">${layerCfg.maxLayers > 1 ? "Lepas per layer di atas, atau lepas semua sekaligus:" : "Ganti pasangan transaksi atau lepas sinkronisasi:"}</div>
          <div class="flex flex-wrap items-center gap-1.5">
            ${layerCfg.maxLayers <= 1 ? `
              <select id="tradeSelect_${escapeHtml(row.id)}" class="flex-1 min-w-[160px] bg-slate-900/90 border border-slate-700/70 rounded-lg px-2 py-1 text-[13px] text-slate-200 focus:outline-none focus:border-teal-400">
                ${relinkOptions}
              </select>
              <button type="button" data-chk-action="link" data-chk-id="${escapeHtml(row.id)}" class="px-2.5 py-1 rounded-lg bg-teal-600/85 hover:bg-teal-500 text-white text-[13px] font-semibold shrink-0 transition">
                Simpan Ganti
              </button>
            ` : ""}
            <button type="button" data-chk-action="unmatch" data-chk-id="${escapeHtml(row.id)}" class="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/35 text-[13px] font-semibold shrink-0 transition">
              ${layerCfg.maxLayers > 1 ? "Lepas Semua Layer" : "Lepas Match"}
            </button>
          </div>
        </div>
      `;
    }

    const fallbackBadge = !linkedTradesForRow.length
      ? `<span class="text-emerald-300/90 truncate num-mono">Terhubung: ${escapeHtml(row.matched_trade_key ? `Trade #${row.matched_trade_key}` : "Transaksi")}</span>`
      : `<span class="text-emerald-300/90 text-xs font-semibold">${linkedTradesForRow.length} transaksi terhubung</span>`;

    manualLinkHtml = `
      ${linkedListHtml}
      <div class="mt-1.5 pt-1.5 border-t border-slate-800/70 flex items-center justify-between gap-2 text-[13px]">
        ${fallbackBadge}
        <button type="button" data-chk-action="toggle-link" data-chk-id="${escapeHtml(row.id)}" class="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700/70 text-xs font-semibold shrink-0 transition">
          ${isEditingThisLink ? "Tutup" : "Ubah Match"}
        </button>
      </div>
      ${relinkDrawerHtml}
    `;
  }

  return `
    <div class="glass-sub rounded-xl p-3 space-y-1">
      <div class="flex items-center justify-between gap-2.5">
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-sm sm:text-base font-bold text-white num-mono">${escapeHtml(row.symbol || "ANY PAIR")}</span>
            ${sideBadge}
            ${entryBadge}
            ${layerBadge}
            ${statusBadge}
            <span class="num-mono text-[13px] font-semibold text-cyan-300">${sum.pct}% (${sum.checked}/${sum.total})</span>
          </div>
          <p class="text-[13px] text-slate-300 truncate">${escapeHtml(row.plan_note || "Tanpa catatan rencana")}</p>
          <div class="text-xs text-slate-500 num-mono">${escapeHtml(createdText)}${row.matched_trade_key ? ` • Trade #${escapeHtml(row.matched_trade_key)}` : ""}</div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" data-chk-action="edit" data-chk-id="${escapeHtml(row.id)}" title="Edit isi checklist" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition">
            <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
          </button>
          <button type="button" data-chk-action="delete" data-chk-id="${escapeHtml(row.id)}" title="Hapus checklist" class="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/70 text-rose-300 transition">
            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      </div>
      ${manualLinkHtml}
    </div>
  `;
}

function renderFilteredRecentList() {
  const pendingBox = document.getElementById("recentPendingList");
  const matchedBox = document.getElementById("recentMatchedList");
  const legacyBox = document.getElementById("recentList");
  const sub = document.getElementById("historySubtitle");
  const pagerBar = document.getElementById("recentPaginationBar");
  const pageInfo = document.getElementById("recentPageInfo");
  const prevBtn = document.getElementById("recentPrevPageBtn");
  const nextBtn = document.getElementById("recentNextPageBtn");

  updateIgnoredTradesBanner();
  const ignoredSet = getIgnoredTradeIdsSet();

  if (pendingBox && matchedBox) {
    if (sub) {
      sub.innerHTML = `Menampilkan checklist <code class="text-amber-300">pending</code> (kiri) &amp; <code class="text-emerald-300">matched</code> (kanan) secara langsung`;
    }

    const pendingRows = recentRowsCache.filter(r => r.match_status === "pending");
    const matchedRows = recentRowsCache.filter(r => r.match_status === "matched");
    const maxLen = Math.max(pendingRows.length, matchedRows.length);
    const totalPages = Math.max(1, Math.ceil(maxLen / recentPageSize));
    if (recentCurrentPage > totalPages) recentCurrentPage = totalPages;
    if (recentCurrentPage < 1) recentCurrentPage = 1;

    const startIdx = (recentCurrentPage - 1) * recentPageSize;
    const pagedPending = pendingRows.slice(startIdx, startIdx + recentPageSize);
    const pagedMatched = matchedRows.slice(startIdx, startIdx + recentPageSize);

    if (pagerBar) pagerBar.classList.toggle("hidden", maxLen <= recentPageSize);
    if (pageInfo) pageInfo.textContent = `Hal ${recentCurrentPage} / ${totalPages}`;
    if (prevBtn) prevBtn.disabled = recentCurrentPage <= 1;
    if (nextBtn) nextBtn.disabled = recentCurrentPage >= totalPages;

    pendingBox.innerHTML = pagedPending.length
      ? pagedPending.map(row => buildChecklistHistoryCardHtml(row, false, ignoredSet)).join("")
      : `<div class="glass-sub rounded-xl p-4 text-center text-xs text-slate-400">${pendingRows.length ? "Tidak ada pending di halaman ini." : "Tidak ada checklist pending saat ini."}</div>`;

    matchedBox.innerHTML = pagedMatched.length
      ? pagedMatched.map(row => buildChecklistHistoryCardHtml(row, true, ignoredSet)).join("")
      : `<div class="glass-sub rounded-xl p-4 text-center text-xs text-slate-400">${matchedRows.length ? "Tidak ada matched di halaman ini." : "Belum ada checklist yang berstatus matched."}</div>`;

    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
    return;
  }

  if (!legacyBox) return;
  const isMatchedView = activeHistoryFilter === "matched";
  const filtered = recentRowsCache.filter(r => r.match_status === activeHistoryFilter);
  if (!filtered.length) {
    recentCurrentPage = 1;
    if (pagerBar) pagerBar.classList.add("hidden");
    legacyBox.innerHTML = `<div class="glass-sub rounded-xl p-4 text-center text-xs text-slate-400">${
      isMatchedView ? "Belum ada checklist yang berstatus matched." : "Tidak ada checklist pending saat ini."
    }</div>`;
    return;
  }
  const totalPages = Math.max(1, Math.ceil(filtered.length / recentPageSize));
  if (recentCurrentPage > totalPages) recentCurrentPage = totalPages;
  if (recentCurrentPage < 1) recentCurrentPage = 1;
  const startIdx = (recentCurrentPage - 1) * recentPageSize;
  const pagedRows = filtered.slice(startIdx, startIdx + recentPageSize);
  if (pagerBar) pagerBar.classList.toggle("hidden", filtered.length <= recentPageSize);
  if (pageInfo) pageInfo.textContent = `Hal ${recentCurrentPage} / ${totalPages} (${filtered.length} data)`;
  if (prevBtn) prevBtn.disabled = recentCurrentPage <= 1;
  if (nextBtn) nextBtn.disabled = recentCurrentPage >= totalPages;
  legacyBox.innerHTML = pagedRows.map(row => buildChecklistHistoryCardHtml(row, isMatchedView, ignoredSet)).join("");
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

function changeRecentPage(delta) {
  recentCurrentPage += delta;
  renderFilteredRecentList();
}

function changeRecentPageSize(newSize) {
  const parsed = parseInt(newSize, 10);
  recentPageSize = Number.isFinite(parsed) && parsed > 0 ? parsed : 15;
  recentCurrentPage = 1;
  renderFilteredRecentList();
}

async function loadRecentChecklists() {
  const box = document.getElementById("recentList");
  if (!db) {
    if (box) box.textContent = "Supabase belum terhubung.";
    return;
  }

  try {
    let chkQuery = db
      .from("pre_entry_checklists")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(300);

    if (currentUser && currentUser.id) {
      chkQuery = chkQuery.or(`user_id.eq.${currentUser.id},user_id.is.null`);
    }

    let pCntQuery = db.from("pre_entry_checklists").select("id", { count: "exact", head: true }).eq("match_status", "pending");
    let mCntQuery = db.from("pre_entry_checklists").select("id", { count: "exact", head: true }).eq("match_status", "matched");
    if (currentUser && currentUser.id) {
      pCntQuery = pCntQuery.or(`user_id.eq.${currentUser.id},user_id.is.null`);
      mCntQuery = mCntQuery.or(`user_id.eq.${currentUser.id},user_id.is.null`);
    }

    const [{ data, error }, _, pCntRes, mCntRes] = await Promise.all([
      chkQuery,
      fetchCandidateTrades().catch(() => []),
      pCntQuery,
      mCntQuery
    ]);
    exactPendingTotal = Number.isFinite(pCntRes?.count) ? pCntRes.count : null;
    exactMatchedTotal = Number.isFinite(mCntRes?.count) ? mCntRes.count : null;
    if (error) throw error;

    recentRowsCache = Array.isArray(data) ? data : [];

    if (currentUser && currentUser.id) {
      const orphanIds = recentRowsCache.filter(r => !r.user_id).map(r => r.id);
      if (orphanIds.length > 0) {
        db.from("pre_entry_checklists")
          .update({ user_id: currentUser.id })
          .in("id", orphanIds)
          .is("user_id", null)
          .then(({ error: orphErr }) => {
            if (orphErr) console.warn("Orphan claim skip:", orphErr.message);
          })
          .catch(() => {});
      }
    }

    renderSymbolSuggestions();
    renderRecentStats();
    renderFilteredRecentList();
  } catch (err) {
    const msg = "Gagal memuat riwayat checklist: " + (err && err.message ? err.message : err);
    if (box) box.textContent = msg;
    const pBox = document.getElementById("recentPendingList");
    const mBox = document.getElementById("recentMatchedList");
    if (pBox) pBox.textContent = msg;
    if (mBox) mBox.textContent = msg;
  }
}

// ==================== INISIALISASI HALAMAN ====================
async function initChecklistPage() {
  syncChecklistTimezoneButton();
  const savedTheme = localStorage.getItem(STORAGE_KEY_THEME) || "soft-dark";
  applyPageTheme(savedTheme);
  renderChecklistStrategyPickers();
  renderChecklistGroups();
  renderSymbolSuggestions();
  renderChecklistTradingView();

  const emoSelect = document.getElementById("inputEmotion");
  if (emoSelect) {
    emoSelect.addEventListener("change", updatePsychologyWarningBanner);
    updatePsychologyWarningBanner();
  }

  const symInput = document.getElementById("inputSymbol");
  if (symInput) {
    symInput.addEventListener("input", scheduleChecklistChartRefresh);
    symInput.addEventListener("change", () => renderChecklistTradingView());
  }

  const grpContainer = document.getElementById("checklistGroupsContainer");
  if (grpContainer && !grpContainer.dataset.delegatedBound) {
    grpContainer.dataset.delegatedBound = "1";
    grpContainer.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-chk-cat]");
      if (!btn) return;
      const catName = btn.getAttribute("data-chk-cat");
      if (catName !== null) toggleCategoryChecklist(catName);
    });
  }

  ["chkSetupChips", "chkRefinementChips", "chkConfirmChips"].forEach(id => {
    const box = document.getElementById(id);
    if (!box) return;
    box.addEventListener("click", (ev) => {
      const btn = ev.target?.closest?.("button[data-chk-target]");
      if (!btn) return;
      toggleChecklistTagValue(btn.getAttribute("data-chk-target"), btn.getAttribute("data-chk-val"));
    });
  });

  const isDualPane = Boolean(document.getElementById("recentPendingList") && document.getElementById("recentMatchedList"));
  const pillsWrap = document.getElementById("historyFilterPills");
  if (pillsWrap && isDualPane) {
    pillsWrap.classList.add("hidden");
  } else if (pillsWrap) {
    pillsWrap.querySelectorAll(".pill-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        pillsWrap.querySelectorAll(".pill-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        activeHistoryFilter = btn.getAttribute("data-filter") || "pending";
        recentCurrentPage = 1;
        editingMatchedLinkId = null;
        renderFilteredRecentList();
      });
    });
  }

  ["recentPendingList", "recentMatchedList", "recentList"].forEach(listId => {
    const listEl = document.getElementById(listId);
    if (!listEl) return;
    listEl.addEventListener("click", (ev) => {
      const btn = ev.target?.closest?.("button[data-chk-action]");
      if (!btn) return;
      const action = btn.dataset.chkAction || "";
      const id = btn.dataset.chkId || "";
      const allowedActions = new Set(["link", "link-multi", "finish-partial", "ignore", "unmatch", "unmatch-trade", "toggle-link", "edit", "delete"]);
      if (!id || !allowedActions.has(action)) return;
      if (action === "link") linkChecklistToSelectedTrade(id);
      else if (action === "link-multi") linkMultiSelectedTradesToChecklist(id);
      else if (action === "finish-partial") finishPartialChecklistMatch(id);
      else if (action === "ignore") ignoreSelectedTradeForChecklist(id);
      else if (action === "unmatch") unmatchChecklist(id);
      else if (action === "unmatch-trade") unmatchSingleTradeFromChecklist(id, btn.dataset.tradeId || "");
      else if (action === "toggle-link") toggleEditMatchedLink(id);
      else if (action === "edit") startEditChecklist(id);
      else if (action === "delete") deleteChecklist(id);
    });
  });

  const dotEl = document.getElementById("cloudDot");
  const txtEl = document.getElementById("cloudText");

  try {
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("Library Supabase gagal dimuat");
    }
    db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

    const { data: sessionData } = await db.auth.getSession();
    currentUser = sessionData?.session?.user || null;

    if (dotEl) dotEl.className = "w-1.5 h-1.5 rounded-full bg-emerald-400";
    if (txtEl) txtEl.textContent = currentUser ? `Cloud Aktif (${currentUser.email})` : "Cloud Siap (Anon/Session)";

    await loadRecentChecklists();
  } catch (err) {
    if (dotEl) dotEl.className = "w-1.5 h-1.5 rounded-full bg-rose-400";
    if (txtEl) txtEl.textContent = "Offline / Gagal Koneksi";
    setFeedback("Gagal menghubungkan Supabase: " + (err && err.message ? err.message : err), "error");
  }

  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initChecklistPage);
} else {
  initChecklistPage();
}