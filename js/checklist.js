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

function normalizeBrokerSymbol(sym) {
  return String(sym || "")
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/(MICRO|PRO|ECN|RAW|STD|CENT|M|C|I)$/i, (m, suffix, offset, full) => {
      return full.length - suffix.length >= 6 ? "" : m;
    });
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
}

function togglePageTheme() {
  applyPageTheme(isWarmLightTheme ? "soft-dark" : "warm-light");
}

// ==================== MANAJEMEN TRADE YANG DIABAIKAN ====================
function getIgnoredTradeIdsSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORED_TRADES_STORAGE_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map(x => String(x)) : []);
  } catch (_) {
    return new Set();
  }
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
  const ignoredSet = getIgnoredTradeIdsSet();
  if (countEl) countEl.textContent = String(ignoredSet.size);
  if (banner) {
    banner.classList.toggle("hidden", ignoredSet.size === 0 || activeHistoryFilter !== "pending");
  }
}

function ignoreSelectedTradeForChecklist(checklistId) {
  const selectEl = document.getElementById("tradeSelect_" + checklistId);
  const tradeId = selectEl ? String(selectEl.value || "").trim() : "";
  if (!tradeId) {
    setFeedback("Pilih dulu transaksi pada dropdown yang ingin disembunyikan dari daftar sinkronisasi.", "warning");
    return;
  }
  const ignoredSet = getIgnoredTradeIdsSet();
  ignoredSet.add(tradeId);
  saveIgnoredTradeIdsSet(ignoredSet);
  renderFilteredRecentList();
  setFeedback("Transaksi tersebut ditandai tanpa checklist dan tidak akan dimunculkan lagi di pilihan sinkronisasi.", "info");
}

function restoreAllIgnoredTrades() {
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
      <button type="button" onclick="pickQuickSymbol('${escapeHtml(s)}')" class="px-2 py-0.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-[10px] font-bold num-mono text-slate-300 border border-slate-700/60 transition">
        ${escapeHtml(s)}
      </button>
    `).join("");
  }
}

function pickQuickSymbol(sym) {
  const el = document.getElementById("inputSymbol");
  if (el) el.value = sym;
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
      badgeEl.className = "px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40";
      badgeEl.textContent = "Complete (100% Siap Entry)";
    } else if (sum.status === "partial") {
      badgeEl.className = "px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40";
      badgeEl.textContent = `Partial (${sum.pct}% Terpenuhi)`;
    } else {
      badgeEl.className = "px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-slate-300 border border-slate-700";
      badgeEl.textContent = "Empty (Belum Diisi)";
    }
  }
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
    const allDone = catDone === catTotal && catTotal > 0;

    return `
      <div class="glass-sub rounded-xl p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold ${allDone ? "text-emerald-300" : "text-white"}">${escapeHtml(cat)}</span>
          <span class="text-[11px] num-mono font-bold px-2 py-0.5 rounded-full ${
            allDone
              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35"
              : "bg-slate-800 text-slate-300 border border-slate-700/70"
          }">${catDone}/${catTotal}</span>
        </div>
        <div class="space-y-1.5">
          ${entries.map(({ item, idx }) => `
            <div onclick="toggleChecklistItem(${idx})" class="flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition select-none ${
              item.checked
                ? "bg-teal-500/10 border-teal-500/35 text-white"
                : "bg-slate-900/50 border-slate-800/80 text-slate-300 hover:border-slate-700"
            }">
              <input type="checkbox" ${item.checked ? "checked" : ""} onclick="event.stopPropagation(); toggleChecklistItem(${idx});" class="mt-0.5 w-4 h-4 rounded accent-teal-500 cursor-pointer shrink-0" />
              <span class="text-xs leading-snug flex-1">${escapeHtml(item.label)}</span>
              ${item.custom ? `<button type="button" onclick="event.stopPropagation(); removeCustomChecklistItem(${idx});" title="Hapus item kustom" class="text-slate-500 hover:text-rose-400 text-xs px-1">✕</button>` : ""}
            </div>
          `).join("")}
        </div>
      </div>
    `;
  }).join("");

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
    id: "custom_" + Date.now(),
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

function resetCurrentChecklist() {
  currentItems = cloneDefaultItems();
  const symEl = document.getElementById("inputSymbol");
  const entryEl = document.getElementById("inputPlannedEntry");
  const noteEl = document.getElementById("inputPlanNote");
  const newItemEl = document.getElementById("newItemLabel");
  if (symEl) symEl.value = "";
  if (entryEl) entryEl.value = "";
  if (noteEl) noteEl.value = "";
  if (newItemEl) newItemEl.value = "";
  selectPlannedSide("");
  setFeedback("");
  renderChecklistGroups();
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
    const plannedEntryRaw = document.getElementById("inputPlannedEntry")?.value;
    const plannedEntry = plannedEntryRaw !== "" && plannedEntryRaw !== null ? Number(plannedEntryRaw) : null;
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

    const basePayload = {
      symbol: symbol || null,
      side: side || null,
      plan_note: planNoteWithPrice || null,
      checklist_items: currentItems,
      total_items: sum.total,
      checked_items: sum.checked,
      score_pct: sum.pct,
      status: checklistTableStatus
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
        if (missingMatch && missingMatch[1] && Object.prototype.hasOwnProperty.call(candidate, missingMatch[1])) {
          delete candidate[missingMatch[1]];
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
      const { error } = await executeWriteWithColumnFallback(
        (payload) => db.from("pre_entry_checklists").update(payload).eq("id", editingChecklistId),
        fullPayload
      );
      if (error) throw error;

      await db
        .from("trades")
        .update({ checklist_status: tradeChecklistStatus })
        .eq("checklist_id", editingChecklistId);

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
    .replace(/\s*@[0-9]+(?:\.[0-9]+)?\s*$/, "")
    .trim();

  const symEl = document.getElementById("inputSymbol");
  const entryEl = document.getElementById("inputPlannedEntry");
  const noteEl = document.getElementById("inputPlanNote");
  if (symEl) symEl.value = row.symbol || "";
  if (entryEl) entryEl.value = extractedEntry !== null ? extractedEntry : "";
  if (noteEl) noteEl.value = cleanedNote;
  selectPlannedSide(row.side || "");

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
    await db
      .from("trades")
      .update({ checklist_id: null, checklist_status: "not_filled" })
      .eq("checklist_id", checklistId);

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
  let score = 0;

  const chkSym = chk?.symbol ? normalizeBrokerSymbol(chk.symbol) : "";
  const trSym = tr?.symbol ? normalizeBrokerSymbol(tr.symbol) : "";
  if (chkSym && trSym && chkSym !== trSym) {
    return { score: -1, reasons: ["Pair berbeda"] };
  }

  const chkSide = String(chk?.side || "").toUpperCase();
  const trSide = String(tr?.side || "").toUpperCase();
  if ((chkSide === "BUY" || chkSide === "SELL") && (trSide === "BUY" || trSide === "SELL") && chkSide !== trSide) {
    return { score: -1, reasons: ["Arah berbeda"] };
  }

  if (chkSym && trSym && chkSym === trSym) {
    score += 25;
    reasons.push("Pair sama");
  } else if (!chkSym) {
    score += 10;
  }

  if ((chkSide === "BUY" || chkSide === "SELL") && chkSide === trSide) {
    score += 15;
    reasons.push("Arah " + trSide);
  } else if (!chkSide) {
    score += 6;
  }

  const plannedEntry = extractPlannedEntryFromChecklist(chk);
  const actualEntry = Number(tr?.entry_price);
  if (plannedEntry && Number.isFinite(actualEntry) && actualEntry > 0) {
    const relDiffPct = (Math.abs(actualEntry - plannedEntry) / actualEntry) * 100;
    if (relDiffPct <= 0.05) {
      score += 35;
      reasons.push("Harga entry presisi");
    } else if (relDiffPct <= 0.20) {
      score += 26;
      reasons.push("Harga entry dekat");
    } else if (relDiffPct <= 0.60) {
      score += 15;
      reasons.push("Harga searah zona");
    } else {
      score -= 10;
    }
  }

  const chkMs = new Date(chk?.created_at || 0).getTime();
  const openMs = new Date(tr?.opened_at || tr?.closed_at || 0).getTime();
  if (Number.isFinite(chkMs) && Number.isFinite(openMs) && openMs > 0) {
    const diffMin = (openMs - chkMs) / 60000;
    if (diffMin >= -60 && diffMin <= 1440) {
      const absMin = Math.abs(diffMin);
      if (absMin <= 20) {
        score += 20;
        reasons.push("Waktu ≤ 20m");
      } else if (absMin <= 90) {
        score += 14;
        reasons.push("Waktu ≤ 1.5j");
      } else {
        score += 7;
        reasons.push("Hari yang sama");
      }
    } else {
      score -= 15;
    }
  }

  return { score: Math.max(0, Math.min(100, score)), reasons };
}

async function fetchCandidateTrades() {
  if (!db) return [];
  let query = db
    .from("trades")
    .select("id, external_ticket, symbol, side, lot_size, entry_price, exit_price, pnl, session_name, setup_tag, notes, opened_at, closed_at, checklist_id")
    .order("closed_at", { ascending: false })
    .limit(500);

  if (currentUser && currentUser.id) {
    query = query.or(`user_id.eq.${currentUser.id},user_id.is.null`);
  }

  const { data, error } = await query;
  if (error) throw error;

  availableTradesCache = (Array.isArray(data) ? data : [])
    .filter(t => t && t.symbol && t.symbol !== "ACCOUNT_BALANCE");
  return availableTradesCache;
}

function formatTradeOptionLabel(tr, matchEval) {
  const dt = tr.opened_at || tr.closed_at;
  const dtText = dt
    ? new Date(dt).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
    : "-";
  const pnlNum = Number(tr.pnl) || 0;
  const pnlText = `${pnlNum >= 0 ? "+" : ""}$${pnlNum.toFixed(2)}`;
  const scoreTag = matchEval && matchEval.score >= 30 ? ` [${matchEval.score}%]` : "";
  return `${tr.symbol} ${tr.side || ""} @${tr.entry_price ?? "-"} • ${pnlText} • ${dtText}${scoreTag}`;
}

async function linkChecklistToSelectedTrade(checklistId) {
  if (!db || !checklistId) return;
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

  if (selectEl) selectEl.disabled = true;

  try {
    const tradeKey = String(tr.external_ticket || tr.id);
    const summary = computeChecklistSummary(chk.checklist_items);
    const mappedStatus = summary.status === "empty" ? "not_filled" : summary.status;

    await db
      .from("trades")
      .update({
        checklist_id: null,
        checklist_status: "not_filled"
      })
      .eq("checklist_id", chk.id)
      .neq("id", tr.id);

if (tr.checklist_id && String(tr.checklist_id) !== String(chk.id)) {
      await db
        .from("pre_entry_checklists")
        .update({
          match_status: "pending",
          matched_trade_key: null,
          matched_at: null
        })
        .eq("id", tr.checklist_id);
    }

    await db
      .from("pre_entry_checklists")
      .update({
        match_status: "pending",
        matched_trade_key: null,
        matched_at: null
      })
      .eq("matched_trade_key", tradeKey)
      .neq("id", chk.id);

    const { error: chkErr } = await db
      .from("pre_entry_checklists")
      .update({
        match_status: "matched",
        matched_trade_key: tradeKey,
        matched_at: new Date().toISOString()
      })
      .eq("id", chk.id);
    if (chkErr) throw chkErr;

    const { error: trdErr } = await db
      .from("trades")
      .update({
        checklist_id: chk.id,
        checklist_status: mappedStatus
      })
      .eq("id", tr.id);
    if (trdErr) throw trdErr;

    const ignoredSet = getIgnoredTradeIdsSet();
    if (ignoredSet.has(String(tr.id))) {
      ignoredSet.delete(String(tr.id));
      saveIgnoredTradeIdsSet(ignoredSet);
    }

    if (String(editingMatchedLinkId) === String(checklistId)) {
      editingMatchedLinkId = null;
    }

    await loadRecentChecklists();
    setFeedback("Checklist " + (chk.symbol || "ANY") + " berhasil dipasangkan ke trade " + tr.symbol + " (" + tradeKey + ").", "success");
  } catch (err) {
    setFeedback("Gagal memasangkan checklist ke trade: " + (err && err.message ? err.message : err), "error");
  } finally {
    if (selectEl) selectEl.disabled = false;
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

    const candidatePairs = [];
    for (const chk of pendingList) {
      for (const tr of tradesRows) {
        const evalRes = evaluateChecklistTradeMatch(chk, tr);
        if (evalRes.score >= 30) {
          candidatePairs.push({ chk, tr, score: evalRes.score });
        }
      }
    }

    candidatePairs.sort((a, b) => b.score - a.score);

    const usedChecklistIds = new Set();
    const usedTradeIds = new Set();
    let matchedCount = 0;

    for (const pair of candidatePairs) {
      const chkKey = String(pair.chk.id);
      const trKey = String(pair.tr.id);
      if (usedChecklistIds.has(chkKey) || usedTradeIds.has(trKey)) continue;

      usedChecklistIds.add(chkKey);
      usedTradeIds.add(trKey);

      const tradeKey = String(pair.tr.external_ticket || pair.tr.id);
      const summary = computeChecklistSummary(pair.chk.checklist_items);
      const mappedStatus = summary.status === "empty" ? "not_filled" : summary.status;

      const { error: chkErr } = await db
        .from("pre_entry_checklists")
        .update({
          match_status: "matched",
          matched_trade_key: tradeKey,
          matched_at: new Date().toISOString()
        })
        .eq("id", pair.chk.id);
      if (chkErr) throw chkErr;

      const { error: trdErr } = await db
        .from("trades")
        .update({
          checklist_id: pair.chk.id,
          checklist_status: mappedStatus
        })
        .eq("id", pair.tr.id);
      if (trdErr) throw trdErr;

      matchedCount++;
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
  const pendingCount = recentRowsCache.filter(r => r.match_status === "pending").length;
  const matchedCount = recentRowsCache.filter(r => r.match_status === "matched").length;
  const avgScore = total > 0
    ? Math.round(recentRowsCache.reduce((acc, r) => acc + (Number(r.score_pct) || computeChecklistSummary(r.checklist_items).pct), 0) / total)
    : 0;

  const pBadge = document.getElementById("countPendingBadge");
  const mBadge = document.getElementById("countMatchedBadge");
  if (pBadge) pBadge.textContent = String(pendingCount);
  if (mBadge) mBadge.textContent = String(matchedCount);

  statsEl.innerHTML = `
    <div class="glass-sub rounded-xl py-2 px-2">
      <div class="text-[10px] text-slate-400">Pending</div>
      <div class="text-sm font-extrabold text-amber-300">${pendingCount}</div>
    </div>
    <div class="glass-sub rounded-xl py-2 px-2">
      <div class="text-[10px] text-slate-400">Matched</div>
      <div class="text-sm font-extrabold text-emerald-300">${matchedCount}</div>
    </div>
    <div class="glass-sub rounded-xl py-2 px-2">
      <div class="text-[10px] text-slate-400">Rata-rata Skor</div>
      <div class="text-sm font-extrabold text-cyan-300">${avgScore}%</div>
    </div>
  `;
}

function renderFilteredRecentList() {
  const box = document.getElementById("recentList");
  const sub = document.getElementById("historySubtitle");
  const pagerBar = document.getElementById("recentPaginationBar");
  const pageInfo = document.getElementById("recentPageInfo");
  const prevBtn = document.getElementById("recentPrevPageBtn");
  const nextBtn = document.getElementById("recentNextPageBtn");
  if (!box) return;

  updateIgnoredTradesBanner();

  const isMatchedView = activeHistoryFilter === "matched";
  if (sub) {
    sub.innerHTML = isMatchedView
      ? `Menampilkan checklist yang sudah <code class="text-emerald-300">matched</code> (klik Ubah Match untuk edit/lepas)`
      : `Menampilkan checklist berstatus <code class="text-amber-300">pending</code>`;
  }

  const filtered = recentRowsCache.filter(r => r.match_status === activeHistoryFilter);

  if (!filtered.length) {
    recentCurrentPage = 1;
    if (pagerBar) pagerBar.classList.add("hidden");
    box.innerHTML = `<div class="glass-sub rounded-xl p-4 text-center text-xs text-slate-400">${
      isMatchedView ? "Belum ada checklist yang berstatus matched." : "Tidak ada checklist pending saat ini."
    }</div>`;
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / recentPageSize));
  if (recentCurrentPage > totalPages) recentCurrentPage = totalPages;
  if (recentCurrentPage < 1) recentCurrentPage = 1;

  const startIdx = (recentCurrentPage - 1) * recentPageSize;
  const pagedRows = filtered.slice(startIdx, startIdx + recentPageSize);

  if (pagerBar) {
    pagerBar.classList.toggle("hidden", filtered.length <= 5);
  }
  if (pageInfo) {
    pageInfo.textContent = `Hal ${recentCurrentPage} / ${totalPages} (${filtered.length} data)`;
  }
  if (prevBtn) prevBtn.disabled = recentCurrentPage <= 1;
  if (nextBtn) nextBtn.disabled = recentCurrentPage >= totalPages;

  const ignoredSet = getIgnoredTradeIdsSet();

  box.innerHTML = pagedRows.map(row => {
    const sum = computeChecklistSummary(row.checklist_items);
    const createdText = row.created_at
      ? new Date(row.created_at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
      : "-";

    const statusBadge = isMatchedView
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Matched</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">Pending</span>`;

    const sideBadge = row.side
      ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold num-mono ${row.side === "BUY" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}">${escapeHtml(row.side)}</span>`
      : "";

    const plannedEntryVal = extractPlannedEntryFromChecklist(row);
    const entryBadge = plannedEntryVal !== null
      ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold num-mono bg-sky-500/15 text-sky-300 border border-sky-500/30">@${escapeHtml(String(plannedEntryVal))}</span>`
      : "";

    let manualLinkHtml = "";
    if (!isMatchedView) {
      const candidatePool = availableTradesCache.filter(tr => !tr.checklist_id && !ignoredSet.has(String(tr.id)));

      const scoredTrades = candidatePool
        .map(tr => ({ tr, evalRes: evaluateChecklistTradeMatch(row, tr) }))
        .sort((a, b) => b.evalRes.score - a.evalRes.score);

      const bestSuggested = scoredTrades.length && scoredTrades[0].evalRes.score >= 45 ? scoredTrades[0] : null;

      const optionsHtml = scoredTrades.length
        ? `<option value="">-- Pilih trade (${scoredTrades.length} tersedia) --</option>` +
          scoredTrades.map(item => {
            const isSelected = bestSuggested && String(item.tr.id) === String(bestSuggested.tr.id) ? " selected" : "";
            return `<option value="${escapeHtml(item.tr.id)}"${isSelected}>${escapeHtml(formatTradeOptionLabel(item.tr, item.evalRes))}</option>`;
          }).join("")
        : `<option value="">Tidak ada trade baru tanpa checklist</option>`;

      const hintHtml = bestSuggested
        ? `<div class="text-[10px] text-emerald-300/90 mt-1">Saran terbaik (${bestSuggested.evalRes.score}%): ${escapeHtml(bestSuggested.evalRes.reasons.join(" • "))}</div>`
        : "";

      manualLinkHtml = `
        <div class="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <select id="tradeSelect_${escapeHtml(row.id)}" class="flex-1 min-w-[160px] bg-slate-900/90 border border-slate-700/70 rounded-lg px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-teal-400">
              ${optionsHtml}
            </select>
            <button type="button" onclick="linkChecklistToSelectedTrade('${escapeHtml(row.id)}')" class="px-2.5 py-1 rounded-lg bg-teal-600/85 hover:bg-teal-500 text-white text-[11px] font-semibold shrink-0 transition">
              Pasangkan
            </button>
            <button type="button" onclick="ignoreSelectedTradeForChecklist('${escapeHtml(row.id)}')" title="Tandai transaksi terpilih pada dropdown sebagai tanpa checklist agar tidak muncul lagi di pilihan sinkronisasi" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-amber-950/70 text-amber-300 border border-slate-700/70 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 transition">
              <i data-lucide="eye-off" class="w-3 h-3"></i>
              <span>Abaikan Trade</span>
            </button>
          </div>
          ${hintHtml}
        </div>
      `;
    } else {
      const linkedTrade = availableTradesCache.find(
        tr => String(tr.checklist_id) === String(row.id) || String(tr.external_ticket || tr.id) === String(row.matched_trade_key || "")
      );
      const linkedInfoText = linkedTrade
        ? `${linkedTrade.symbol} ${linkedTrade.side || ""} @${linkedTrade.entry_price || "-"} (${Number(linkedTrade.pnl) >= 0 ? "+" : ""}$${Number(linkedTrade.pnl || 0).toFixed(2)})`
        : (row.matched_trade_key ? `Trade #${row.matched_trade_key}` : "Terhubung ke transaksi");

      const isEditingThisLink = String(editingMatchedLinkId) === String(row.id);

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
            <div class="text-[10px] text-amber-300 font-semibold">Ganti pasangan transaksi atau lepas sinkronisasi:</div>
            <div class="flex flex-wrap items-center gap-1.5">
              <select id="tradeSelect_${escapeHtml(row.id)}" class="flex-1 min-w-[160px] bg-slate-900/90 border border-slate-700/70 rounded-lg px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-teal-400">
                ${relinkOptions}
              </select>
              <button type="button" onclick="linkChecklistToSelectedTrade('${escapeHtml(row.id)}')" class="px-2.5 py-1 rounded-lg bg-teal-600/85 hover:bg-teal-500 text-white text-[11px] font-semibold shrink-0 transition">
                Simpan Ganti
              </button>
              <button type="button" onclick="unmatchChecklist('${escapeHtml(row.id)}')" class="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/35 text-[11px] font-semibold shrink-0 transition">
                Lepas Match
              </button>
            </div>
          </div>
        `;
      }

      manualLinkHtml = `
        <div class="mt-1.5 pt-1.5 border-t border-slate-800/70 flex items-center justify-between gap-2 text-[11px]">
          <span class="text-emerald-300/90 truncate num-mono">Terhubung: ${escapeHtml(linkedInfoText)}</span>
          <button type="button" onclick="toggleEditMatchedLink('${escapeHtml(row.id)}')" class="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700/70 text-[10px] font-semibold shrink-0 transition">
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
              <span class="font-bold text-white num-mono">${escapeHtml(row.symbol || "ANY PAIR")}</span>
              ${sideBadge}
              ${entryBadge}
              ${statusBadge}
              <span class="num-mono text-[11px] font-semibold text-cyan-300">${sum.pct}% (${sum.checked}/${sum.total})</span>
            </div>
            <p class="text-[11px] text-slate-300 truncate">${escapeHtml(row.plan_note || "Tanpa catatan rencana")}</p>
            <div class="text-[10px] text-slate-500 num-mono">${escapeHtml(createdText)}${row.matched_trade_key ? ` • Trade #${escapeHtml(row.matched_trade_key)}` : ""}</div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" onclick="startEditChecklist('${escapeHtml(row.id)}')" title="Edit isi checklist" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" onclick="deleteChecklist('${escapeHtml(row.id)}')" title="Hapus checklist" class="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/70 text-rose-300 transition">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>
        ${manualLinkHtml}
      </div>
    `;
  }).join("");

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

    const [{ data, error }] = await Promise.all([
      chkQuery,
      fetchCandidateTrades().catch(() => [])
    ]);
    if (error) throw error;

    recentRowsCache = Array.isArray(data) ? data : [];

    if (currentUser && currentUser.id) {
      const orphanIds = recentRowsCache.filter(r => !r.user_id).map(r => r.id);
      if (orphanIds.length > 0) {
        db.from("pre_entry_checklists")
          .update({ user_id: currentUser.id })
          .in("id", orphanIds)
          .then(() => {})
          .catch(() => {});
      }
    }

    renderSymbolSuggestions();
    renderRecentStats();
    renderFilteredRecentList();
  } catch (err) {
    if (box) {
      box.textContent = "Gagal memuat riwayat checklist: " + (err && err.message ? err.message : err);
    }
  }
}

// ==================== INISIALISASI HALAMAN ====================
async function initChecklistPage() {
  const savedTheme = localStorage.getItem(STORAGE_KEY_THEME) || "soft-dark";
  applyPageTheme(savedTheme);
  renderChecklistGroups();
  renderSymbolSuggestions();

  document.querySelectorAll("#historyFilterPills .pill-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#historyFilterPills .pill-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activeHistoryFilter = btn.getAttribute("data-filter") || "pending";
      recentCurrentPage = 1;
      editingMatchedLinkId = null;
      renderFilteredRecentList();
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

document.addEventListener("DOMContentLoaded", initChecklistPage);