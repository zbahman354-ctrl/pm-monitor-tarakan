(() => {
  const MONTHS_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  const DOW_MON = ["SEN", "SEL", "RAB", "KAM", "JUM", "SAB", "MIN"];

  const makeDefaultRecipients = (unit) => ([
    { label: `PIC 1 (${unit})`, phone: "" },
    { label: `PIC 2 (${unit})`, phone: "" },
    { label: `PIC 3 (${unit})`, phone: "" },
    { label: `PIC 4 (${unit})`, phone: "" }
  ]);

  const state = {
    raw: null,
    activeUnit: "SNT",
    activeView: "overview",
    calMode: "month",
    calDate: null,
    refDate: "",
    filters: { site: "ALL", equipment: "ALL", month: "ALL", status: "ALL", search: "" },
    overviewTab: "upcoming",
    overviewPage: 1,
    histFilter: "ALL",
    histPage: 1,
    notifFilter: "ALL",
    pageSize: 12,
    waConfig: {
      provider: "web_direct",
      sntRecipients: makeDefaultRecipients("SNT"),
      snlRecipients: makeDefaultRecipients("SNL"),
      reminderDaysBefore: 3
    },
    waLogs: [],
    customSchedules: [],
    deletedCustomIds: [],
    ghConfig: { repo: "", branch: "main", token: "" },
    selectedModalTask: null,
    broadcastCtx: null
  };

  function normalizePhone(num) {
    const digits = String(num || "").replace(/[^\d]/g, "");
    if (!digits) return "";
    return digits.startsWith("0") ? "62" + digits.slice(1) : digits;
  }

  function ensureMinRecipients(list, unit) {
    const arr = Array.isArray(list) ? list.map((x) => ({ label: String(x?.label || "").trim(), phone: String(x?.phone || "").trim() })) : [];
    while (arr.length < 4) arr.push({ label: `PIC ${arr.length + 1} (${unit})`, phone: "" });
    return arr;
  }

  function getUnitRecipients(unit) {
    const list = unit === "SNT" ? state.waConfig.sntRecipients : state.waConfig.snlRecipients;
    return ensureMinRecipients(list, unit)
      .map((r, i) => ({ label: r.label || `PIC ${i + 1} (${unit})`, phone: normalizePhone(r.phone), raw: r.phone }))
      .filter((r) => r.phone.length >= 8);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(successMsg)).catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast(successMsg); } catch (_) { toast("Gagal menyalin teks."); }
    ta.remove();
  }

  function isJsonResponse(resp) {
    return resp && resp.ok && (resp.headers.get("content-type") || "").includes("application/json");
  }

  function getTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseISO(str) {
    if (!str) return null;
    const [y, m, d] = str.split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  function toISO(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function diffDays(aISO, bISO) {
    const a = parseISO(aISO);
    const b = parseISO(bISO);
    if (!a || !b) return 9999;
    return Math.round((a.getTime() - b.getTime()) / 86400000);
  }

  function formatDateID(iso) {
    if (!iso) return "-";
    const d = parseISO(iso);
    if (!d) return iso;
    return `${d.getDate()} ${MONTHS_ID[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg) {
    const box = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function classifyTask(t, refISO) {
    if (t.pmStatus === "Done") {
      return t.timeliness === "Mundur" ? "DoneMundur" : "DoneOnTime";
    }
    if (!t.endDate) return "Scheduled";
    const endDiff = diffDays(t.endDate, refISO);
    if (endDiff < 0) return "Overdue";
    if (t.startDate && t.startDate <= refISO && t.endDate >= refISO) return "DueToday";
    if (endDiff <= 7) return "DueSoon";
    return "Scheduled";
  }

  function statusMeta(cat, t) {
    switch (cat) {
      case "Overdue": {
        const late = Math.abs(diffDays(t.endDate, state.refDate));
        return { label: `Overdue (${late}h)`, badge: "red", pill: "red", group: "Overdue" };
      }
      case "DueToday":
        return { label: "Jatuh Tempo / Aktif", badge: "amber", pill: "amber", group: "DueToday" };
      case "DueSoon":
        return { label: "Segera Jatuh Tempo", badge: "amber", pill: "amber", group: "DueSoon" };
      case "DoneOnTime":
        return { label: "Done • On time", badge: "green", pill: "green", group: "Done" };
      case "DoneMundur":
        return { label: "Done • Mundur", badge: "violet", pill: "violet", group: "Done" };
      default:
        return { label: "Terjadwal", badge: "blue", pill: "blue", group: "Scheduled" };
    }
  }

  function getUnitTasks(unit) {
    const deleted = new Set(state.deletedCustomIds || []);
    const base = state.raw ? (unit === "SNT" ? (state.raw.snt || []) : (state.raw.snl || [])) : [];
    const byId = new Map();
    for (const t of base) {
      if (!deleted.has(t.id)) byId.set(t.id, t);
    }
    for (const ct of (state.customSchedules || [])) {
      if (ct.unit === unit && !deleted.has(ct.id)) {
        byId.set(ct.id, { ...ct, isCustom: true });
      }
    }
    return Array.from(byId.values());
  }

  function computeWeekAndMonth(isoDate) {
    const d = parseISO(isoDate);
    if (!d) return { week: "", month: "" };
    const month = MONTHS_ID[d.getMonth()];
    const weeks = (state.raw && Array.isArray(state.raw.weeks)) ? state.raw.weeks : [];
    for (const w of weeks) {
      if (w.startDate && w.endDate && isoDate >= w.startDate && isoDate <= w.endDate) {
        return { week: w.week, month };
      }
    }
    // ISO week fallback
    const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
    return { week: `W${String(weekNo).padStart(2, "0")}`, month };
  }

  function getFilteredTasks(unit = state.activeUnit) {
    const f = state.filters;
    const q = f.search.trim().toLowerCase();
    return getUnitTasks(unit).filter((t) => {
      if (f.site !== "ALL" && (t.executor || "-") !== f.site) return false;
      if (f.equipment !== "ALL" && t.equipment !== f.equipment) return false;
      if (f.month !== "ALL" && t.month !== f.month) return false;
      const cat = classifyTask(t, state.refDate);
      const grp = statusMeta(cat, t).group;
      if (f.status !== "ALL" && grp !== f.status) return false;
      if (q) {
        const hay = `${t.task} ${t.siteCode} ${t.location} ${t.equipment} ${t.executor} ${t.week} ${t.reportNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function computeSummary(tasks) {
    const res = { total: tasks.length, overdue: 0, dueToday: 0, dueSoon: 0, scheduled: 0, done: 0, onTime: 0, mundur: 0, reschedule: 0 };
    for (const t of tasks) {
      const cat = classifyTask(t, state.refDate);
      if (cat === "Overdue") res.overdue++;
      else if (cat === "DueToday") res.dueToday++;
      else if (cat === "DueSoon") res.dueSoon++;
      else if (cat === "Scheduled") res.scheduled++;
      else {
        res.done++;
        if (cat === "DoneOnTime") res.onTime++;
        else res.mundur++;
      }
      if ((t.reschedule || "").toLowerCase() === "yes") res.reschedule++;
    }
    res.compliance = res.total ? Math.round((res.done / res.total) * 100) : 0;
    return res;
  }

  function populateFilterOptions() {
    const tasks = getUnitTasks(state.activeUnit);
    const execSet = [...new Set(tasks.map((t) => t.executor || "-"))].sort();
    const eqSet = [...new Set(tasks.map((t) => t.equipment).filter(Boolean))].sort();
    const monthSet = MONTHS_ID.filter((m) => tasks.some((t) => t.month === m));

    const fill = (id, items, defaultLabel) => {
      const el = document.getElementById(id);
      const prev = el.value;
      el.innerHTML = `<option value="ALL">${defaultLabel}</option>` + items.map((x) => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join("");
      if (items.includes(prev)) el.value = prev;
      else el.value = "ALL";
    };

    fill("filterSite", execSet, "Semua Eksekutor");
    fill("filterEquipment", eqSet, "Semua Perangkat");
    fill("filterMonth", monthSet, "Semua Bulan");
    state.filters.site = document.getElementById("filterSite").value;
    state.filters.equipment = document.getElementById("filterEquipment").value;
    state.filters.month = document.getElementById("filterMonth").value;
  }

  function renderHeaderAndDivisionCards() {
    const sntAll = computeSummary(getUnitTasks("SNT"));
    const snlAll = computeSummary(getUnitTasks("SNL"));

    document.getElementById("countBadgeSNT").textContent = sntAll.total;
    document.getElementById("countBadgeSNL").textContent = snlAll.total;

    document.getElementById("btnUnitSNT").classList.toggle("active", state.activeUnit === "SNT");
    document.getElementById("btnUnitSNL").classList.toggle("active", state.activeUnit === "SNL");
    document.getElementById("divCardSNT").classList.toggle("active-card", state.activeUnit === "SNT");
    document.getElementById("divCardSNL").classList.toggle("active-card", state.activeUnit === "SNL");

    document.getElementById("divMetaSNT").textContent = `Compliance ${sntAll.compliance}%`;
    document.getElementById("divStatsSNT").innerHTML =
      `<span>Done: <b>${sntAll.done}</b></span>` +
      `<span>Jatuh Tempo: <b>${sntAll.dueToday + sntAll.dueSoon}</b></span>` +
      `<span style="color:var(--red)">Overdue: <b>${sntAll.overdue}</b></span>`;

    document.getElementById("divMetaSNL").textContent = `Compliance ${snlAll.compliance}%`;
    document.getElementById("divStatsSNL").innerHTML =
      `<span>Done: <b>${snlAll.done}</b></span>` +
      `<span>Jatuh Tempo: <b>${snlAll.dueToday + snlAll.dueSoon}</b></span>` +
      `<span style="color:var(--red)">Overdue: <b>${snlAll.overdue}</b></span>`;

    document.querySelectorAll(".active-unit-label").forEach((el) => (el.textContent = state.activeUnit));

    const totalAlerts = sntAll.overdue + sntAll.dueToday + snlAll.overdue + snlAll.dueToday;
    document.getElementById("navNotifBadge").textContent = totalAlerts;
    document.getElementById("bellCount").textContent = totalAlerts;

    if (state.raw && state.raw.meta) {
      const m = state.raw.meta;
      const syncDt = m.lastSyncAt ? m.lastSyncAt.replace("T", " ").slice(0, 16) : "-";
      document.getElementById("syncStatusText").textContent = `Sync: ${syncDt}`;
      document.getElementById("linkSntAnchor").href = m.sntLink || "#";
      document.getElementById("linkSnlAnchor").href = m.snlLink || "#";
      document.getElementById("metaSntSync").textContent = `${m.sntCount || sntAll.total} jadwal • Terakhir sync ${syncDt}`;
      document.getElementById("metaSnlSync").textContent = `${m.snlCount || snlAll.total} jadwal • Terakhir sync ${syncDt}`;
    }
  }

  function renderOverview() {
    const filtered = getFilteredTasks(state.activeUnit);
    const sum = computeSummary(filtered);

    document.getElementById("kpiOverdue").textContent = sum.overdue;
    document.getElementById("kpiDue").textContent = sum.dueToday + sum.dueSoon;
    document.getElementById("kpiDueSub").textContent = `${sum.dueToday} minggu ini • ${sum.dueSoon} segera`;
    document.getElementById("kpiScheduled").textContent = sum.scheduled;
    document.getElementById("kpiDone").textContent = `${sum.compliance}%`;
    document.getElementById("kpiDoneSub").textContent = `${sum.done} dari ${sum.total} selesai`;

    // Table items
    let list = filtered;
    if (state.overviewTab === "upcoming") {
      list = filtered.filter((t) => t.pmStatus !== "Done");
      list.sort((a, b) => (a.endDate || "9999").localeCompare(b.endDate || "9999"));
    } else {
      list = [...filtered].sort((a, b) => (b.endDate || "").localeCompare(a.endDate || ""));
    }

    const totalRows = list.length;
    const totalPages = Math.max(1, Math.ceil(totalRows / state.pageSize));
    if (state.overviewPage > totalPages) state.overviewPage = totalPages;
    const start = (state.overviewPage - 1) * state.pageSize;
    const pageItems = list.slice(start, start + state.pageSize);

    document.getElementById("scheduleCountDesc").textContent =
      `Menampilkan ${totalRows} jadwal (${state.overviewTab === "upcoming" ? "belum selesai" : "seluruh data"})`;
    document.getElementById("overviewPageInfo").textContent =
      totalRows ? `Hal ${state.overviewPage} dari ${totalPages} (${totalRows} item)` : "Tidak ada data sesuai filter";

    const tbody = document.getElementById("overviewTableBody");
    const mList = document.getElementById("overviewMobileList");

    if (!pageItems.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-muted)">Tidak ada jadwal ditemukan untuk filter ini.</td></tr>`;
      mList.innerHTML = `<div style="text-align:center;padding:20px;color:var(--text-muted)">Tidak ada jadwal ditemukan.</div>`;
    } else {
      tbody.innerHTML = pageItems.map((t) => {
        const cat = classifyTask(t, state.refDate);
        const sm = statusMeta(cat, t);
        return `
          <tr>
            <td>
              <div class="task-title-cell" style="cursor:pointer" data-open-task="${escapeHtml(t.id)}">
                <span class="task-sq" style="background:var(--${sm.pill === 'blue' ? 'primary' : sm.pill})"></span>
                <div>
                  ${escapeHtml(t.task)}${t.isCustom ? `<span class="custom-tag">Custom</span>` : ""}
                  <span class="sub-line">Periode: ${escapeHtml(t.period || "-")}</span>
                </div>
              </div>
            </td>
            <td><strong>${escapeHtml(t.siteCode)}</strong><span class="sub-line">${escapeHtml(t.location)}</span></td>
            <td><span class="badge gray">${escapeHtml(t.equipment)}</span></td>
            <td><strong>${escapeHtml(t.week || "-")}</strong> (${escapeHtml(t.month)})<span class="sub-line">${formatDateID(t.startDate)} – ${formatDateID(t.endDate)}</span></td>
            <td>${escapeHtml(t.executor || "-")}</td>
            <td><span class="badge ${sm.badge}">${escapeHtml(sm.label)}</span></td>
            <td>
              <div style="display:flex;gap:6px">
                <button class="btn btn-outline btn-xs" data-open-task="${escapeHtml(t.id)}">Detail</button>
                <button class="btn btn-wa btn-xs" data-wa-task="${escapeHtml(t.id)}" title="Kirim WA">WA</button>
              </div>
            </td>
          </tr>`;
      }).join("");

      mList.innerHTML = pageItems.map((t) => {
        const cat = classifyTask(t, state.refDate);
        const sm = statusMeta(cat, t);
        return `
          <div class="m-task-card">
            <div class="m-task-top">
              <div>
                <strong>${escapeHtml(t.task)}${t.isCustom ? `<span class="custom-tag">Custom</span>` : ""}</strong>
                <div class="muted-text">${escapeHtml(t.siteCode)} • ${escapeHtml(t.location)} • ${escapeHtml(t.equipment)}</div>
              </div>
              <span class="badge ${sm.badge}">${escapeHtml(sm.label)}</span>
            </div>
            <div class="m-task-meta">
              <span>${escapeHtml(t.week)} (${formatDateID(t.startDate)} – ${formatDateID(t.endDate)})</span>
              <span>PIC: ${escapeHtml(t.executor || "-")}</span>
            </div>
            <div class="m-task-actions">
              <button class="btn btn-outline btn-xs" data-open-task="${escapeHtml(t.id)}">Detail</button>
              <button class="btn btn-wa btn-xs" data-wa-task="${escapeHtml(t.id)}">Kirim WA</button>
            </div>
          </div>`;
      }).join("");
    }

    // Right Column: Today's / Active Due Tasks
    const dueItems = getUnitTasks(state.activeUnit)
      .filter((t) => {
        const c = classifyTask(t, state.refDate);
        return c === "DueToday" || c === "Overdue" || c === "DueSoon";
      })
      .sort((a, b) => (a.endDate || "").localeCompare(b.endDate || ""));

    document.getElementById("todayTasksCount").textContent = dueItems.length;
    document.getElementById("todayTasksList").innerHTML = dueItems.slice(0, 8).map((t) => {
      const cat = classifyTask(t, state.refDate);
      const sm = statusMeta(cat, t);
      return `
        <div class="task-mini-item" data-open-task="${escapeHtml(t.id)}">
          <div class="task-mini-left">
            <span class="dot ${sm.pill}"></span>
            <div>
              <div class="task-mini-name">${escapeHtml(t.task)}</div>
              <div class="task-mini-meta">${escapeHtml(t.siteCode)} (${escapeHtml(t.location)}) • ${escapeHtml(t.week)}</div>
            </div>
          </div>
          <span class="badge ${sm.badge}">${formatDateID(t.endDate)}</span>
        </div>`;
    }).join("") || `<div class="muted-text" style="padding:12px;text-align:center">Semua jadwal aktif sudah selesai.</div>`;

    // Active Month Summary
    const refD = parseISO(state.refDate) || new Date();
    const curMonthName = state.filters.month !== "ALL" ? state.filters.month : MONTHS_ID[refD.getMonth()];
    document.getElementById("activeMonthLabel").textContent = curMonthName;
    const monthTasks = getUnitTasks(state.activeUnit).filter((t) => t.month === curMonthName);
    const mSum = computeSummary(monthTasks);
    document.getElementById("sumScheduled").textContent = mSum.total;
    document.getElementById("sumCompleted").textContent = mSum.done;
    document.getElementById("sumPending").textContent = mSum.dueToday + mSum.dueSoon + mSum.scheduled;
    document.getElementById("sumOverdue").textContent = mSum.overdue;

    // Progress Per Equipment (Tarakan)
    const byEquip = {};
    for (const t of getUnitTasks(state.activeUnit)) {
      const k = t.equipment || "General";
      if (!byEquip[k]) byEquip[k] = { total: 0, done: 0 };
      byEquip[k].total++;
      if (t.pmStatus === "Done") byEquip[k].done++;
    }
    const equipRows = Object.entries(byEquip).sort((a, b) => b[1].total - a[1].total);
    document.getElementById("siteLoadList").innerHTML = equipRows.map(([name, val]) => {
      const pct = val.total ? Math.round((val.done / val.total) * 100) : 0;
      return `
        <div class="site-load-row">
          <div class="site-load-top">
            <span>${escapeHtml(name)}</span>
            <span>${val.done}/${val.total} (${pct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>`;
    }).join("");

    // Bottom: PM Types / Frequency Breakdown
    const unitTasks = getUnitTasks(state.activeUnit);
    let freqMonthly = 0, freqBi = 0, freqQtr = 0, freqSemi = 0;
    for (const t of unitTasks) {
      const p = (t.period || "").toLowerCase();
      if (p.includes("of12")) freqMonthly++;
      else if (p.includes("of6")) freqBi++;
      else if (p.includes("of4")) freqQtr++;
      else freqSemi++;
    }
    document.getElementById("pmTypesGrid").innerHTML = `
      <div class="pm-type-card"><div class="pm-type-head c1">Bulanan (12x/thn)</div><div class="pm-type-body"><strong>${freqMonthly}</strong><span>Jadwal</span></div></div>
      <div class="pm-type-card"><div class="pm-type-head c2">2-Bulanan (6x/thn)</div><div class="pm-type-body"><strong>${freqBi}</strong><span>Jadwal</span></div></div>
      <div class="pm-type-card"><div class="pm-type-head c3">Triwulan (4x/thn)</div><div class="pm-type-body"><strong>${freqQtr}</strong><span>Jadwal</span></div></div>
      <div class="pm-type-card"><div class="pm-type-head c4">Semester / Khusus</div><div class="pm-type-body"><strong>${freqSemi}</strong><span>Jadwal</span></div></div>
    `;

    // Bottom: Compliance Trend SVG Chart
    renderComplianceChart(unitTasks);
  }

  function renderComplianceChart(tasks) {
    const monthly = MONTHS_ID.map((m) => {
      const arr = tasks.filter((t) => t.month === m);
      const done = arr.filter((t) => t.pmStatus === "Done").length;
      const pct = arr.length ? Math.round((done / arr.length) * 100) : 0;
      return { m: m.slice(0, 3), total: arr.length, done, pct };
    });

    const overall = computeSummary(tasks);
    document.getElementById("overallComplianceBadge").textContent = `${overall.compliance}% Total`;

    const w = 620, h = 190, padL = 48, padR = 20, padT = 22, padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const pts = monthly.map((d, i) => {
      const x = padL + (i / (monthly.length - 1)) * plotW;
      const y = padT + plotH - (d.pct / 100) * plotH;
      return { ...d, x, y };
    });

    const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${padT + plotH} L${pts[0].x.toFixed(1)},${padT + plotH} Z`;

    const gridLines = [0, 25, 50, 75, 100].map((v) => {
      const y = padT + plotH - (v / 100) * plotH;
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3" />
              <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${v}%</text>`;
    }).join("");

    const dots = pts.map((p) => `
      <circle cx="${p.x}" cy="${p.y}" r="4.2" fill="#10b981" stroke="#ffffff" stroke-width="1.5">
        <title>${p.m}: ${p.done}/${p.total} (${p.pct}%)</title>
      </circle>
      <text x="${p.x}" y="${Math.max(12, p.y - 8)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--text-main)">${p.pct}%</text>
      <text x="${p.x}" y="${h - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${p.m}</text>
    `).join("");

    document.getElementById("complianceChart").innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block">
        <defs>
          <linearGradient id="compGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#10b981" stop-opacity="0.35"/>
            <stop offset="100%" stop-color="#10b981" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        ${gridLines}
        <path d="${areaPath}" fill="url(#compGrad)" />
        <path d="${linePath}" fill="none" stroke="#10b981" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        ${dots}
      </svg>`;
  }

  function renderCalendar() {
    const tasks = getFilteredTasks(state.activeUnit);
    const area = document.getElementById("calendarRenderArea");
    const d = state.calDate;

    document.querySelectorAll(".mode-pill").forEach((b) => b.classList.toggle("active", b.dataset.calMode === state.calMode));

    if (state.calMode === "month") {
      const year = d.getFullYear();
      const month = d.getMonth();
      document.getElementById("calHeading").textContent = `${MONTHS_ID[month]} ${year}`;

      const first = new Date(year, month, 1);
      const startOffset = (first.getDay() + 6) % 7; // Monday=0
      const gridStart = new Date(year, month, 1 - startOffset);

      // Map tasks onto anchor date (realizationDate if done, else startDate)
      const byDay = {};
      for (const t of tasks) {
        const anchor = (t.pmStatus === "Done" && t.realizationDate) ? t.realizationDate : t.startDate;
        if (!anchor) continue;
        if (!byDay[anchor]) byDay[anchor] = [];
        byDay[anchor].push(t);
      }

      let html = `<div class="month-grid">` + DOW_MON.map((x) => `<div class="month-dow">${x}</div>`).join("");
      for (let i = 0; i < 42; i++) {
        const cur = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const iso = toISO(cur);
        const inMonth = cur.getMonth() === month;
        const isToday = iso === state.refDate;
        const dayTasks = byDay[iso] || [];

        const pills = dayTasks.slice(0, 3).map((t) => {
          const sm = statusMeta(classifyTask(t, state.refDate), t);
          return `<div class="cal-pill ${sm.pill}" data-open-task="${escapeHtml(t.id)}" title="${escapeHtml(t.siteCode + ' - ' + t.task)}">${escapeHtml(t.siteCode)}: ${escapeHtml(t.task)}</div>`;
        }).join("");

        const more = dayTasks.length > 3
          ? `<div class="cal-more" data-jump-day="${iso}">+${dayTasks.length - 3} lainnya</div>`
          : "";

        html += `
          <div class="month-cell ${inMonth ? "" : "other-month"} ${isToday ? "is-today" : ""}" data-cell-day="${iso}">
            <span class="day-num">${cur.getDate()}</span>
            ${pills}${more}
          </div>`;
      }
      html += `</div>`;
      area.innerHTML = html;
      return;
    }

    if (state.calMode === "week") {
      const dayOfWeek = (d.getDay() + 6) % 7;
      const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dayOfWeek);
      const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
      const monISO = toISO(mon), sunISO = toISO(sun);

      const wkMatch = (state.raw?.weeks || []).find((w) => w.startDate <= sunISO && w.endDate >= monISO);
      const wkLabel = wkMatch ? `${wkMatch.week} (${formatDateID(wkMatch.startDate)} – ${formatDateID(wkMatch.endDate)})` : `${formatDateID(monISO)} – ${formatDateID(sunISO)}`;
      document.getElementById("calHeading").textContent = wkLabel;

      const wkTasks = tasks.filter((t) => t.startDate && t.endDate && t.startDate <= sunISO && t.endDate >= monISO);
      const bySite = {};
      for (const t of wkTasks) {
        const key = `${t.siteCode} — ${t.location}`;
        if (!bySite[key]) bySite[key] = [];
        bySite[key].push(t);
      }

      const groups = Object.entries(bySite).sort((a, b) => a[0].localeCompare(b[0]));
      area.innerHTML = `<div class="agenda-container">` + (groups.length ? groups.map(([site, items]) => `
        <div class="agenda-group">
          <div class="agenda-group-head">
            <span>${escapeHtml(site)}</span>
            <span class="pill-count">${items.length} jadwal</span>
          </div>
          <div class="agenda-items">
            ${items.map((t) => renderAgendaRow(t)).join("")}
          </div>
        </div>`).join("") : `<div class="muted-text" style="text-align:center;padding:30px">Tidak ada jadwal pada minggu ini (${escapeHtml(wkLabel)}).</div>`) + `</div>`;
      return;
    }

    // Day mode (Harian)
    const dayISO = toISO(d);
    document.getElementById("calHeading").textContent = formatDateID(dayISO);
    const activeDayTasks = tasks.filter((t) => {
      const inPlan = t.startDate && t.endDate && t.startDate <= dayISO && t.endDate >= dayISO;
      const onReal = t.realizationDate === dayISO;
      return inPlan || onReal;
    });
    const overdueTasks = tasks.filter((t) => classifyTask(t, dayISO) === "Overdue");

    area.innerHTML = `
      <div class="agenda-container">
        <div class="agenda-group">
          <div class="agenda-group-head">
            <span>Jadwal Aktif Tanggal ${formatDateID(dayISO)}</span>
            <span class="pill-count">${activeDayTasks.length} tugas</span>
          </div>
          <div class="agenda-items">
            ${activeDayTasks.length ? activeDayTasks.map((t) => renderAgendaRow(t)).join("") : `<div class="muted-text" style="padding:16px">Tidak ada jadwal aktif tepat di tanggal ini.</div>`}
          </div>
        </div>
        <div class="agenda-group">
          <div class="agenda-group-head" style="color:var(--red)">
            <span>Backlog Overdue Per Tanggal ${formatDateID(dayISO)}</span>
            <span class="badge red">${overdueTasks.length} Overdue</span>
          </div>
          <div class="agenda-items">
            ${overdueTasks.slice(0, 20).map((t) => renderAgendaRow(t)).join("") || `<div class="muted-text" style="padding:16px">Tidak ada backlog overdue.</div>`}
          </div>
        </div>
      </div>`;
  }

  function renderAgendaRow(t) {
    const cat = classifyTask(t, state.refDate);
    const sm = statusMeta(cat, t);
    return `
      <div class="agenda-row">
        <div>
          <strong style="cursor:pointer" data-open-task="${escapeHtml(t.id)}">${escapeHtml(t.task)}</strong>
          <div class="muted-text">${escapeHtml(t.siteCode)} (${escapeHtml(t.location)}) • ${escapeHtml(t.equipment)} • ${escapeHtml(t.week)} (${formatDateID(t.startDate)} – ${formatDateID(t.endDate)}) • PIC: ${escapeHtml(t.executor || "-")}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="badge ${sm.badge}">${escapeHtml(sm.label)}</span>
          <button class="btn btn-wa btn-xs" data-wa-task="${escapeHtml(t.id)}">Kirim WA</button>
        </div>
      </div>`;
  }

  function buildWhatsAppText(t) {
    const cat = classifyTask(t, state.refDate);
    const sm = statusMeta(cat, t);
    return [
      `*[NOTIFIKASI MAINTENANCE TARAKAN - ${t.unit}]*`,
      `Status: *${sm.label}*`,
      `Gateway / Site: *${t.siteCode} - Tarakan*`,
      `Pekerjaan: *${t.task}*`,
      `Equipment: ${t.equipment} | Periode: ${t.period || "-"}`,
      `Jadwal: ${t.week} (${formatDateID(t.startDate)} s/d ${formatDateID(t.endDate)})`,
      `Eksekutor: ${t.executor || "-"}`,
      t.rescheduleNote ? `Catatan: ${t.rescheduleNote}` : null,
      ``,
      `Mohon segera ditindaklanjuti dan update status realisasi di Excel SharePoint.`
    ].filter(Boolean).join("\n");
  }

  function buildDigestText(unit) {
    const items = getUnitTasks(unit)
      .filter((t) => {
        const c = classifyTask(t, state.refDate);
        return c === "Overdue" || c === "DueToday" || c === "DueSoon";
      })
      .sort((a, b) => (a.endDate || "").localeCompare(b.endDate || ""));

    const lines = items.slice(0, 10).map((t, idx) => {
      const sm = statusMeta(classifyTask(t, state.refDate), t);
      return `${idx + 1}. [${t.siteCode}] ${t.task} — Batas ${formatDateID(t.endDate)} (${sm.label})`;
    });
    const extra = items.length > 10 ? `\n...dan ${items.length - 10} jadwal lainnya.` : "";
    return `*[RINGKASAN JATUH TEMPO GATEWAY TARAKAN - ${unit}]*\nTanggal: ${formatDateID(state.refDate)}\nTotal Perlu Tindak Lanjut: ${items.length} jadwal\n\n${lines.join("\n")}${extra}`;
  }

  function renderNotifications() {
    const remDays = Number(state.waConfig.reminderDaysBefore ?? 7);
    const tasks = getUnitTasks(state.activeUnit)
      .filter((t) => {
        if (t.pmStatus === "Done") return false;
        const c = classifyTask(t, state.refDate);
        if (state.notifFilter === "Overdue") return c === "Overdue";
        if (state.notifFilter === "DueSoon") {
          const diff = diffDays(t.endDate, state.refDate);
          return diff >= 0 && diff <= Math.max(7, remDays);
        }
        return c === "Overdue" || c === "DueToday" || c === "DueSoon";
      })
      .sort((a, b) => (a.endDate || "").localeCompare(b.endDate || ""));

    document.getElementById("notifQueueSubtitle").textContent =
      `${tasks.length} jadwal ${state.activeUnit} mendekati jatuh tempo / overdue`;

    const qEl = document.getElementById("notifQueueList");
    if (!tasks.length) {
      qEl.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center">Tidak ada jadwal jatuh tempo atau overdue untuk ${state.activeUnit}.</div>`;
    } else {
      qEl.innerHTML = tasks.slice(0, 60).map((t) => {
        const sm = statusMeta(classifyTask(t, state.refDate), t);
        return `
          <div class="notif-item">
            <div class="notif-item-top">
              <div>
                <strong>${escapeHtml(t.task)}</strong>
                <div class="muted-text">${escapeHtml(t.siteCode)} (${escapeHtml(t.location)}) • ${escapeHtml(t.equipment)} • ${escapeHtml(t.week)} (${formatDateID(t.startDate)} – ${formatDateID(t.endDate)})</div>
                <div class="muted-text">Eksekutor: ${escapeHtml(t.executor || "-")}</div>
              </div>
              <span class="badge ${sm.badge}">${escapeHtml(sm.label)}</span>
            </div>
            <div class="notif-item-actions">
              <button class="btn btn-outline btn-xs" data-load-composer="${escapeHtml(t.id)}">Muat ke Preview</button>
              <button class="btn btn-wa btn-xs" data-wa-task="${escapeHtml(t.id)}">Kirim WhatsApp</button>
              <button class="btn btn-outline btn-xs" data-open-task="${escapeHtml(t.id)}">Detail</button>
            </div>
          </div>`;
      }).join("");
    }

    // Composer default if empty
    const msgEl = document.getElementById("waComposerMsg");
    if (!msgEl.value.trim()) {
      msgEl.value = tasks.length ? buildWhatsAppText(tasks[0]) : buildDigestText(state.activeUnit);
    }

    const recips = getUnitRecipients(state.activeUnit);
    document.getElementById("waActiveNumCount").textContent = recips.length;
    const chipsEl = document.getElementById("waRecipientChips");
    if (chipsEl) {
      chipsEl.innerHTML = recips.length
        ? recips.map((r) => `<button type="button" class="wa-chip" data-chip-phone="${escapeHtml(r.phone)}" data-chip-label="${escapeHtml(r.label)}" title="Klik untuk kirim langsung ke ${escapeHtml(r.phone)}">${escapeHtml(r.label)} • ${escapeHtml(r.phone)}</button>`).join("")
        : `<span class="muted-text">Belum ada nomor penerima. Isi minimal 4 nomor di menu Sync &amp; WA.</span>`;
    }

    const providerLabels = {
      web_direct: `${recips.length} Penerima • WA Direct`
    };
    document.getElementById("waProviderBadge").textContent = providerLabels[state.waConfig.provider] || `${recips.length} Penerima`;

    // Delivery Logs
    document.getElementById("waLogCount").textContent = state.waLogs.length;
    const logBox = document.getElementById("waLogList");
    logBox.innerHTML = state.waLogs.slice(0, 40).map((l) => {
      const ok = String(l.status).startsWith("Sent");
      return `
        <div class="wa-log-item">
          <div class="wa-log-head">
            <span><span class="badge ${l.unit === "SNT" ? "blue" : "green"}">${escapeHtml(l.unit || "-")}</span> <strong>${escapeHtml(l.siteCode || "-")}</strong> • ${escapeHtml(l.target)}</span>
            <span class="badge ${ok ? "green" : "red"}">${escapeHtml(l.status)}</span>
          </div>
          <div class="muted-text">${escapeHtml(l.timestamp)} • ${escapeHtml(l.taskTitle || "")} (${escapeHtml(l.detail || "")})</div>
        </div>`;
    }).join("") || `<div class="muted-text" style="padding:16px;text-align:center">Belum ada riwayat notifikasi WhatsApp.</div>`;
  }

  function renderHistory() {
    const base = getFilteredTasks(state.activeUnit);
    const doneOrResched = base.filter((t) => {
      if (state.histFilter === "On time") return t.pmStatus === "Done" && t.timeliness === "On time";
      if (state.histFilter === "Mundur") return t.pmStatus === "Done" && t.timeliness === "Mundur";
      if (state.histFilter === "Reschedule") return (t.reschedule || "").toLowerCase() === "yes";
      return t.pmStatus === "Done";
    }).sort((a, b) => (b.realizationDate || b.endDate || "").localeCompare(a.realizationDate || a.endDate || ""));

    const unitDone = base.filter((t) => t.pmStatus === "Done");
    const onTimeCnt = unitDone.filter((t) => t.timeliness === "On time").length;
    const mundurCnt = unitDone.filter((t) => t.timeliness === "Mundur").length;
    const reschedCnt = base.filter((t) => (t.reschedule || "").toLowerCase() === "yes").length;

    document.getElementById("historySummaryStrip").innerHTML = `
      <div class="hist-stat">Total Selesai<strong>${unitDone.length}</strong></div>
      <div class="hist-stat">On Time<strong style="color:var(--green)">${onTimeCnt}</strong></div>
      <div class="hist-stat">Mundur<strong style="color:var(--violet)">${mundurCnt}</strong></div>
      <div class="hist-stat">Reschedule<strong style="color:var(--amber)">${reschedCnt}</strong></div>
    `;

    const totalPages = Math.max(1, Math.ceil(doneOrResched.length / state.pageSize));
    if (state.histPage > totalPages) state.histPage = totalPages;
    const start = (state.histPage - 1) * state.pageSize;
    const pageItems = doneOrResched.slice(start, start + state.pageSize);

    document.getElementById("historyPageInfo").textContent =
      doneOrResched.length ? `Hal ${state.histPage} dari ${totalPages} (${doneOrResched.length} riwayat)` : "Belum ada riwayat sesuai filter";

    document.getElementById("historyTableBody").innerHTML = pageItems.map((t) => {
      const badgeCls = t.timeliness === "On time" ? "green" : (t.timeliness === "Mundur" ? "violet" : "gray");
      return `
        <tr style="cursor:pointer" data-open-task="${escapeHtml(t.id)}">
          <td><strong>${formatDateID(t.realizationDate)}</strong></td>
          <td>${escapeHtml(t.week)}<span class="sub-line">${formatDateID(t.startDate)} – ${formatDateID(t.endDate)}</span></td>
          <td><strong>${escapeHtml(t.siteCode)}</strong><span class="sub-line">${escapeHtml(t.location)}</span></td>
          <td><strong>${escapeHtml(t.task)}</strong><span class="sub-line">${escapeHtml(t.equipment)} • ${escapeHtml(t.period)}</span></td>
          <td>${escapeHtml(t.executor || "-")}</td>
          <td><span class="badge ${badgeCls}">${escapeHtml(t.timeliness || t.pmStatus || "-")}</span></td>
          <td>${escapeHtml(t.reportNo || "-")}<span class="sub-line">${escapeHtml(t.rescheduleNote || t.notes || "")}</span></td>
        </tr>`;
    }).join("") || `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-muted)">Tidak ada data riwayat.</td></tr>`;

    document.getElementById("historyMobileList").innerHTML = pageItems.map((t) => `
      <div class="m-task-card" data-open-task="${escapeHtml(t.id)}">
        <div class="m-task-top">
          <div>
            <strong>${escapeHtml(t.task)}</strong>
            <div class="muted-text">${escapeHtml(t.siteCode)} (${escapeHtml(t.location)}) • Realisasi: ${formatDateID(t.realizationDate)}</div>
          </div>
          <span class="badge ${t.timeliness === "On time" ? "green" : "violet"}">${escapeHtml(t.timeliness || "Done")}</span>
        </div>
        <div class="m-task-meta">
          <span>Eksekutor: ${escapeHtml(t.executor || "-")}</span>
          <span>Report: ${escapeHtml(t.reportNo || "-")}</span>
        </div>
      </div>`).join("");
  }

  function renderAll() {
    if (!state.raw) return;
    renderHeaderAndDivisionCards();
    renderOverview();
    renderCalendar();
    renderNotifications();
    renderHistory();
  }

  function openTaskModal(taskId) {
    const all = [...getUnitTasks("SNT"), ...getUnitTasks("SNL")];
    const t = all.find((x) => x.id === taskId);
    if (!t) return;
    state.selectedModalTask = t;
    const sm = statusMeta(classifyTask(t, state.refDate), t);

    const badge = document.getElementById("modalUnitBadge");
    badge.textContent = `${t.unit} • ${t.siteCode}${t.isCustom ? " • Custom" : ""}`;
    badge.className = `badge ${t.unit === "SNT" ? "blue" : "green"}`;
    document.getElementById("modalTitle").textContent = t.task;
    const custActions = document.getElementById("modalCustomActions");
    if (custActions) custActions.hidden = !t.isCustom;

    document.getElementById("modalBody").innerHTML = `
      <div class="modal-field"><span>Lokasi / Kode</span><strong>${escapeHtml(t.location)} (${escapeHtml(t.siteCode)})</strong></div>
      <div class="modal-field"><span>Status Saat Ini</span><span class="badge ${sm.badge}">${escapeHtml(sm.label)}</span></div>
      <div class="modal-field"><span>Equipment &amp; Periode</span><strong>${escapeHtml(t.equipment)} • ${escapeHtml(t.period || "-")}</strong></div>
      <div class="modal-field"><span>Jadwal Plan</span><strong>${escapeHtml(t.week)} (${formatDateID(t.startDate)} – ${formatDateID(t.endDate)})</strong></div>
      <div class="modal-field"><span>Eksekutor</span><strong>${escapeHtml(t.executor || "-")}</strong></div>
      <div class="modal-field"><span>Realisasi &amp; Ketepatan</span><strong>${formatDateID(t.realizationDate)} (${escapeHtml(t.timeliness || "-")})</strong></div>
      <div class="modal-field"><span>No. Report</span><strong>${escapeHtml(t.reportNo || "-")}</strong></div>
      <div class="modal-field"><span>Reschedule / Nextcloud</span><strong>${escapeHtml(t.reschedule || "No")} • Nextcloud: ${t.nextcloud === "1" ? "Uploaded" : "Belum"}</strong></div>
      ${t.rescheduleNote || t.notes ? `<div class="modal-field full"><span>Catatan / Reschedule Note</span><strong>${escapeHtml(t.rescheduleNote || t.notes)}</strong></div>` : ""}
    `;
    document.getElementById("taskModal").hidden = false;
  }

  function dispatchWhatsApp(target, message, unit, siteCode, taskId, taskTitle, recipientLabel = "") {
    const norm = normalizePhone(target);
    const waUrl = norm ? `https://wa.me/${norm}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`;
    const targetDisplay = norm ? (recipientLabel ? `${recipientLabel} (${norm})` : norm) : "WhatsApp Web/App";
    const entry = {
      id: "WA-" + Date.now() + "-" + Math.floor(Math.random() * 999),
      timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
      unit, siteCode, taskId, taskTitle,
      target: targetDisplay,
      provider: "web_direct",
      status: "Sent (WA Direct)",
      detail: "Dibuka via WhatsApp Web/App",
      message,
      waUrl
    };

    state.waLogs.unshift(entry);
    try { localStorage.setItem("pm_wa_logs_local", JSON.stringify(state.waLogs.slice(0, 150))); } catch (_) {}
    renderNotifications();

    window.open(entry.waUrl, "_blank", "noopener");
    toast(`WhatsApp dibuka ke ${targetDisplay}`);
  }

  function openBroadcastModal(unit, siteCode, taskId, taskTitle, message) {
    const recips = getUnitRecipients(unit);
    state.broadcastCtx = { unit, siteCode, taskId, taskTitle, sentPhones: new Set() };
    const badge = document.getElementById("bcastUnitBadge");
    badge.textContent = `${unit} • ${recips.length} Penerima`;
    badge.className = `badge ${unit === "SNT" ? "blue" : "green"}`;
    document.getElementById("bcastTitle").textContent = `Broadcast WA — ${taskTitle}`;
    document.getElementById("bcastMessage").value = message;
    renderBroadcastList();
    document.getElementById("waBroadcastModal").hidden = false;
  }

  function renderBroadcastList() {
    const ctx = state.broadcastCtx;
    if (!ctx) return;
    const recips = getUnitRecipients(ctx.unit);
    const el = document.getElementById("bcastList");
    if (!recips.length) {
      el.innerHTML = `
        <div class="broadcast-item">
          <div class="broadcast-item-info">
            <strong>Belum ada nomor WA terdaftar untuk ${escapeHtml(ctx.unit)}</strong>
            <span>Tambahkan minimal 4 nomor di menu Sync &amp; WA agar bisa kirim ke banyak PIC sekaligus.</span>
          </div>
          <button type="button" class="btn btn-primary btn-xs" id="btnBcastGoCfg">Atur Nomor</button>
        </div>`;
      const goBtn = document.getElementById("btnBcastGoCfg");
      if (goBtn) goBtn.addEventListener("click", () => {
        document.getElementById("waBroadcastModal").hidden = true;
        switchView("settings");
      });
      return;
    }
    el.innerHTML = recips.map((r, idx) => {
      const sent = ctx.sentPhones.has(r.phone);
      return `
        <div class="broadcast-item ${sent ? "sent" : ""}">
          <div class="broadcast-item-info">
            <strong>${idx + 1}. ${escapeHtml(r.label)}</strong>
            <span>${escapeHtml(r.phone)}</span>
          </div>
          <button type="button" class="btn ${sent ? "btn-outline" : "btn-wa"} btn-xs" data-bcast-send="${escapeHtml(r.phone)}" data-bcast-label="${escapeHtml(r.label)}">${sent ? "Terkirim ✓ (Kirim Ulang)" : "Kirim WA"}</button>
        </div>`;
    }).join("");
  }

  function renderWaNumberInputs(unit) {
    const listId = unit === "SNT" ? "cfgSntNumbersList" : "cfgSnlNumbersList";
    const arr = ensureMinRecipients(unit === "SNT" ? state.waConfig.sntRecipients : state.waConfig.snlRecipients, unit);
    if (unit === "SNT") state.waConfig.sntRecipients = arr;
    else state.waConfig.snlRecipients = arr;
    const container = document.getElementById(listId);
    if (!container) return;
    container.innerHTML = arr.map((item, idx) => `
      <div class="wa-num-row" data-unit="${unit}" data-idx="${idx}">
        <input type="text" class="wa-inp-label" value="${escapeHtml(item.label)}" placeholder="Nama / Jabatan ${idx + 1}" />
        <input type="text" class="wa-inp-phone" value="${escapeHtml(item.phone)}" placeholder="0812xxxx / 62812xxxx" />
        <button type="button" class="btn btn-outline btn-xs" data-rm-recip="${unit}:${idx}" title="${arr.length <= 4 ? "Kosongkan" : "Hapus baris"}">${arr.length <= 4 ? "×" : "Hapus"}</button>
      </div>
    `).join("");
  }

  function readWaNumbersFromDom(unit) {
    const listId = unit === "SNT" ? "cfgSntNumbersList" : "cfgSnlNumbersList";
    const rows = document.querySelectorAll(`#${listId} .wa-num-row`);
    const out = [];
    rows.forEach((row, i) => {
      out.push({
        label: row.querySelector(".wa-inp-label").value.trim() || `PIC ${i + 1} (${unit})`,
        phone: row.querySelector(".wa-inp-phone").value.trim()
      });
    });
    return ensureMinRecipients(out, unit);
  }

  function saveCustomSchedulesLocal() {
    try { localStorage.setItem("pm_custom_schedules_v1", JSON.stringify(state.customSchedules)); } catch (_) {}
    try { localStorage.setItem("pm_deleted_custom_ids_v1", JSON.stringify(state.deletedCustomIds)); } catch (_) {}
    updateCustomScheduleUI();
  }

  function updateCustomScheduleUI() {
    const el = document.getElementById("customScheduleCount");
    if (el) el.textContent = state.customSchedules.length;
  }

  function populateEquipmentDatalist() {
    const dl = document.getElementById("equipmentDatalist");
    if (!dl) return;
    const eqs = [...new Set([...getUnitTasks("SNT"), ...getUnitTasks("SNL")].map((t) => t.equipment).filter(Boolean))].sort();
    dl.innerHTML = eqs.map((e) => `<option value="${escapeHtml(e)}"></option>`).join("");
  }

  function updateSchedWeekPreview() {
    const sd = document.getElementById("schedStartDate").value;
    const prev = document.getElementById("schedWeekPreview");
    if (!sd) {
      prev.textContent = "Week & Bulan akan terhitung otomatis dari tanggal mulai.";
      return;
    }
    const { week, month } = computeWeekAndMonth(sd);
    prev.innerHTML = `Otomatis terpetakan ke: <strong>${escapeHtml(week)}</strong> • Bulan <strong>${escapeHtml(month)}</strong>`;
  }

  function openScheduleModal(existing = null) {
    populateEquipmentDatalist();
    const isEdit = !!existing;
    document.getElementById("schedId").value = isEdit ? existing.id : "";
    document.getElementById("schedModalBadge").textContent = isEdit ? "Edit Jadwal" : "Jadwal Baru";
    document.getElementById("schedModalTitle").textContent = isEdit ? "Edit Jadwal PM" : "Tambah Jadwal PM Baru";

    const unit = isEdit ? existing.unit : state.activeUnit;
    document.getElementById("schedUnit").value = unit;
    document.getElementById("schedSiteCode").value = isEdit ? (existing.siteCode || "") : (unit === "SNT" ? "GW05" : "TRK");
    document.getElementById("schedLocation").value = isEdit ? (existing.location || "Tarakan") : "Tarakan";
    document.getElementById("schedTask").value = isEdit ? (existing.task || "") : "";
    document.getElementById("schedEquipment").value = isEdit ? (existing.equipment || "") : "";
    document.getElementById("schedPeriod").value = isEdit ? (existing.period || "") : "Ad-hoc";
    const today = state.refDate || getTodayISO();
    document.getElementById("schedStartDate").value = isEdit ? (existing.startDate || today) : today;
    document.getElementById("schedEndDate").value = isEdit ? (existing.endDate || today) : today;
    document.getElementById("schedExecutor").value = isEdit ? (existing.executor || "") : "";
    document.getElementById("schedShift").value = isEdit ? (existing.shift ?? "1") : "1";
    document.getElementById("schedPmStatus").value = isEdit ? (existing.pmStatus || "") : "";
    document.getElementById("schedRealDate").value = isEdit ? (existing.realizationDate || "") : "";
    document.getElementById("schedReportNo").value = isEdit ? (existing.reportNo || "") : "";
    document.getElementById("schedNotes").value = isEdit ? (existing.notes || "") : "";
    document.getElementById("schedSendWaAfter").checked = !isEdit;
    updateSchedWeekPreview();
    document.getElementById("scheduleModal").hidden = false;
  }

  function exportCustomSchedulesJson() {
    const json = JSON.stringify(state.customSchedules, null, 2);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "custom-schedules.json";
    a.click();
    URL.revokeObjectURL(url);
    toast("custom-schedules.json diunduh. Upload ke folder data/ di GitHub agar tampil di semua perangkat.");
  }

  function importCustomSchedulesJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target.result);
        if (!Array.isArray(parsed)) throw new Error("Format harus array JSON");
        const byId = new Map(state.customSchedules.map((x) => [x.id, x]));
        for (const item of parsed) {
          if (item && item.id && item.task) byId.set(item.id, { ...item, isCustom: true });
        }
        state.customSchedules = Array.from(byId.values());
        saveCustomSchedulesLocal();
        populateFilterOptions();
        renderAll();
        toast(`Import berhasil! Total ${state.customSchedules.length} jadwal custom aktif.`);
      } catch (err) {
        toast("Gagal import JSON: " + err.message);
      }
    };
    reader.readAsText(file, "UTF-8");
  }

  function toBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin);
  }

  async function pushCustomSchedulesToGitHub(silentIfUnset = false) {
    const repo = (state.ghConfig.repo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/|\/$/g, "");
    const branch = (state.ghConfig.branch || "main").trim();
    const token = (state.ghConfig.token || "").trim();
    if (!repo || !token) {
      if (!silentIfUnset) toast("Isi Repository (owner/repo) dan GitHub Token terlebih dahulu.");
      return false;
    }

    const apiUrl = `https://api.github.com/repos/${repo}/contents/data/custom-schedules.json`;
    const headers = {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json"
    };
    try {
      let sha = undefined;
      const getResp = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
      if (getResp.ok) {
        const meta = await getResp.json();
        sha = meta.sha;
      } else if (getResp.status !== 404) {
        throw new Error(`HTTP ${getResp.status} saat cek file di GitHub`);
      }

      const contentStr = JSON.stringify(state.customSchedules, null, 2);
      const putBody = {
        message: `chore: update custom PM schedules from website (${getTodayISO()})`,
        content: toBase64Utf8(contentStr),
        branch
      };
      if (sha) putBody.sha = sha;

      const putResp = await fetch(apiUrl, { method: "PUT", headers, body: JSON.stringify(putBody) });
      if (!putResp.ok) {
        const errJson = await putResp.json().catch(() => ({}));
        throw new Error(errJson.message || `HTTP ${putResp.status}`);
      }
      toast("Jadwal custom tersinkron ke GitHub! GitHub Actions akan memperbarui Pages & auto-kirim WA.");
      return true;
    } catch (err) {
      toast("Gagal sync ke GitHub: " + err.message);
      return false;
    }
  }

  async function syncFromSharePoint() {
    const btn = document.getElementById("btnSyncNow");
    btn.classList.add("spinning");
    btn.disabled = true;
    toast("Memuat ulang data terbaru hasil auto-sync SharePoint...");

    try {
      const resp = await fetch(`data/pm-data.json?t=${Date.now()}`, { cache: "no-store" });
      if (!isJsonResponse(resp)) throw new Error("data json unavailable");
      state.raw = await resp.json();
      populateFilterOptions();
      renderAll();
      const dt = (state.raw.meta && state.raw.meta.lastSyncAt) ? state.raw.meta.lastSyncAt.replace("T", " ").slice(0, 16) : "-";
      toast(`Data terbaru dimuat (Sync: ${dt}) — SNT: ${state.raw.meta.sntCount}, SNL: ${state.raw.meta.snlCount}`);
    } catch (_) {
      toast("Tidak dapat memuat data/pm-data.json. Gunakan Upload Excel di menu Sync & WA atau jalankan GitHub Actions.");
    } finally {
      btn.classList.remove("spinning");
      btn.disabled = false;
    }
  }

  function loadWaState() {
    try {
      const c = localStorage.getItem("pm_wa_config_local");
      if (c) {
        const parsed = JSON.parse(c);
        state.waConfig.reminderDaysBefore = parsed.reminderDaysBefore ?? 3;
        if (Array.isArray(parsed.sntRecipients)) {
          state.waConfig.sntRecipients = ensureMinRecipients(parsed.sntRecipients, "SNT");
        } else if (parsed.sntDefaultNumber) {
          state.waConfig.sntRecipients = ensureMinRecipients([{ label: "PIC 1 (SNT)", phone: parsed.sntDefaultNumber }], "SNT");
        }
        if (Array.isArray(parsed.snlRecipients)) {
          state.waConfig.snlRecipients = ensureMinRecipients(parsed.snlRecipients, "SNL");
        } else if (parsed.snlDefaultNumber) {
          state.waConfig.snlRecipients = ensureMinRecipients([{ label: "PIC 1 (SNL)", phone: parsed.snlDefaultNumber }], "SNL");
        }
      }
      const l = localStorage.getItem("pm_wa_logs_local");
      if (l) state.waLogs = JSON.parse(l);

      const cs = localStorage.getItem("pm_custom_schedules_v1");
      if (cs) {
        const arr = JSON.parse(cs);
        if (Array.isArray(arr)) state.customSchedules = arr;
      }
      const del = localStorage.getItem("pm_deleted_custom_ids_v1");
      if (del) {
        const arr = JSON.parse(del);
        if (Array.isArray(arr)) state.deletedCustomIds = arr;
      }
      const gh = localStorage.getItem("pm_gh_config_local");
      if (gh) state.ghConfig = { ...state.ghConfig, ...JSON.parse(gh) };
    } catch (_) {}
    applyConfigToForm();
    updateCustomScheduleUI();
  }

  function applyConfigToForm() {
    renderWaNumberInputs("SNT");
    renderWaNumberInputs("SNL");
    document.getElementById("cfgRemDays").value = state.waConfig.reminderDaysBefore ?? 3;
    document.getElementById("ghRepo").value = state.ghConfig.repo || "";
    document.getElementById("ghBranch").value = state.ghConfig.branch || "main";
    document.getElementById("ghToken").value = state.ghConfig.token || "";
  }

  function handleClientExcelUpload(file, unit) {
    if (!file || typeof XLSX === "undefined") {
      toast("Library pembaca Excel belum termuat.");
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target.result), { type: "array" });
        const targetSheet = unit === "SNT" ? "GW05" : "TRK";
        const tasks = [];
        const monthMap = {
          January: "Januari", February: "Februari", March: "Maret",
          April: "April", May: "Mei", June: "Juni",
          July: "Juli", August: "Agustus", September: "September",
          October: "Oktober", November: "November", December: "Desember"
        };
        const excelToISO = (val) => {
          if (!val || val === "#N/A" || val === "-") return "";
          if (typeof val === "number" && val > 40000) {
            const dt = new Date(Math.round((val - 25569) * 86400 * 1000));
            return dt.toISOString().slice(0, 10);
          }
          const s = String(val).trim();
          const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
          if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
          return "";
        };

        for (const sName of wb.SheetNames) {
          if (sName !== targetSheet) continue;
          const rows = XLSX.utils.sheet_to_json(wb.Sheets[sName], { header: 1, defval: "" });
          const headerB = String((rows[0] && rows[0][1]) || "").toLowerCase();
          const is2027 = headerB.includes("pekerjaan");
          for (let r = is2027 ? 1 : 2; r < rows.length; r++) {
            const row = rows[r];
            if (is2027) {
              const taskName = String(row[1] || "").trim();
              if (!taskName || taskName === "#N/A") continue;
              const resched = String(row[26] || "No").trim();
              let sd = excelToISO(row[13]), ed = excelToISO(row[14]);
              if (resched === "Yes") {
                sd = excelToISO(row[29]) || sd;
                ed = excelToISO(row[30]) || ed;
              }
              if (!sd && !ed) continue;
              const mRaw = String(row[10] || "").trim();
              const execName = String(row[32] || "").trim();
              const execGrp = String(row[21] || row[20] || "").trim();
              tasks.push({
                id: `${unit}-${sName.replace(/\s+/g, "")}-${r + 1}`,
                unit, sheet: sName,
                task: taskName,
                period: String(row[3] || row[2] || "").trim(),
                equipment: String(row[4] || "General").trim(),
                month: monthMap[mRaw] || mRaw,
                week: String((resched === "Yes" && row[28]) ? row[28] : (row[11] || "")).trim().toUpperCase(),
                startDate: sd, endDate: ed,
                location: String(row[16] || "Tarakan").trim(),
                siteCode: String(row[17] || sName).trim(),
                reschedule: resched,
                rescheduleNote: String(row[27] || "").trim(),
                executor: (execName && execName !== "-") ? execName : execGrp,
                realizationDate: excelToISO(row[33]),
                timeliness: String(row[34] || "").trim(),
                reportNo: String(row[25] || "").trim(),
                nextcloud: String(row[36] || "").trim(),
                pmStatus: String(row[37] || "").trim(),
                notes: String(row[38] || "").trim()
              });
            } else {
              if (!row[0] || row[0] === "#N/A") continue;
              const sd = excelToISO(row[6]), ed = excelToISO(row[7]);
              if (!sd && !ed) continue;
              const isSnt = unit === "SNT";
              const exec1 = isSnt ? "" : String(row[13] || "").trim();
              const exec2 = isSnt ? String(row[13] || "").trim() : String(row[14] || "").trim();
              tasks.push({
                id: `${unit}-${sName.replace(/\s+/g, "")}-${r + 1}`,
                unit, sheet: sName,
                task: String(row[0]).trim(),
                period: String(row[1] || "").trim(),
                equipment: String(row[2] || "General").trim(),
                month: String(row[3] || "").trim(),
                week: String(row[4] || "").trim().toUpperCase(),
                startDate: sd, endDate: ed,
                location: String(row[8] || sName).trim(),
                siteCode: String(row[9] || sName).trim(),
                reschedule: String(row[10] || "No").trim(),
                rescheduleNote: String(row[11] || "").trim(),
                executor: exec1 && exec2 ? `${exec1} - ${exec2}` : (exec2 || exec1),
                realizationDate: excelToISO(isSnt ? row[14] : row[15]),
                timeliness: String((isSnt ? row[15] : row[16]) || "").trim(),
                reportNo: String((isSnt ? row[17] : row[18]) || "").trim(),
                nextcloud: String((isSnt ? row[18] : row[19]) || "").trim(),
                pmStatus: String((isSnt ? row[19] : row[20]) || "").trim(),
                notes: String((isSnt ? row[25] : row[21]) || "").trim()
              });
            }
          }
        }
        if (unit === "SNT") { state.raw.snt = tasks; state.raw.meta.sntCount = tasks.length; }
        else { state.raw.snl = tasks; state.raw.meta.snlCount = tasks.length; }
        state.raw.meta.lastSyncAt = new Date().toISOString().slice(0, 19);
        populateFilterOptions();
        renderAll();
        toast(`Import Excel ${unit} berhasil: ${tasks.length} jadwal dimuat!`);
      } catch (err) {
        toast("Gagal membaca file Excel: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function exportFilteredCsv() {
    const rows = getFilteredTasks(state.activeUnit);
    const header = ["Unit", "Kode", "Lokasi", "Pekerjaan", "Equipment", "Period", "Bulan", "Week", "Start Date", "End Date", "Eksekutor", "Realisasi", "Ketepatan", "PM Status", "No Report"];
    const csvLines = [header.join(",")].concat(rows.map((t) => [
      t.unit, t.siteCode, t.location, t.task, t.equipment, t.period, t.month, t.week,
      t.startDate, t.endDate, t.executor, t.realizationDate, t.timeliness, t.pmStatus, t.reportNo
    ].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")));
    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `PM_${state.activeUnit}_${state.refDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function switchView(view) {
    state.activeView = view;
    document.querySelectorAll(".view-section").forEach((el) => el.classList.toggle("active", el.id === `view-${view}`));
    document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.getElementById("filterBar").style.display = (view === "settings" || view === "notifications") ? "none" : "grid";
  }

  function switchUnit(unit) {
    state.activeUnit = unit;
    state.overviewPage = 1;
    state.histPage = 1;
    document.getElementById("waComposerMsg").value = "";
    populateFilterOptions();
    renderAll();
  }

  function bindEvents() {
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.getElementById("btnUnitSNT").addEventListener("click", () => switchUnit("SNT"));
    document.getElementById("btnUnitSNL").addEventListener("click", () => switchUnit("SNL"));
    document.getElementById("divCardSNT").addEventListener("click", () => switchUnit("SNT"));
    document.getElementById("divCardSNL").addEventListener("click", () => switchUnit("SNL"));
    document.getElementById("btnBellNotif").addEventListener("click", () => switchView("notifications"));

    const toggleTheme = () => {
      const root = document.documentElement;
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      localStorage.setItem("pm_theme", next);
    };
    document.getElementById("themeToggleDesktop").addEventListener("click", toggleTheme);
    document.getElementById("themeToggleMobile").addEventListener("click", toggleTheme);

    // Filters
    ["filterSite", "filterEquipment", "filterMonth", "filterStatus"].forEach((id) => {
      document.getElementById(id).addEventListener("change", (e) => {
        const key = id.replace("filter", "").toLowerCase();
        state.filters[key] = e.target.value;
        state.overviewPage = 1;
        state.histPage = 1;
        renderAll();
      });
    });
    document.getElementById("filterSearch").addEventListener("input", (e) => {
      state.filters.search = e.target.value;
      state.overviewPage = 1;
      state.histPage = 1;
      renderAll();
    });
    document.getElementById("refDateInput").addEventListener("change", (e) => {
      if (e.target.value) {
        state.refDate = e.target.value;
        state.calDate = parseISO(state.refDate) || new Date();
        renderAll();
      }
    });

    // KPI quick filter
    document.querySelectorAll("[data-quick-filter]").forEach((card) => {
      card.addEventListener("click", () => {
        const st = card.dataset.quickFilter;
        document.getElementById("filterStatus").value = st;
        state.filters.status = st;
        state.overviewTab = st === "Done" ? "all" : "upcoming";
        document.querySelectorAll("[data-schedule-tab]").forEach((b) => b.classList.toggle("active", b.dataset.scheduleTab === state.overviewTab));
        state.overviewPage = 1;
        renderAll();
      });
    });

    document.querySelectorAll("[data-schedule-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        state.overviewTab = b.dataset.scheduleTab;
        document.querySelectorAll("[data-schedule-tab]").forEach((x) => x.classList.toggle("active", x === b));
        state.overviewPage = 1;
        renderOverview();
      });
    });

    document.getElementById("btnPrevPage").addEventListener("click", () => { if (state.overviewPage > 1) { state.overviewPage--; renderOverview(); } });
    document.getElementById("btnNextPage").addEventListener("click", () => { state.overviewPage++; renderOverview(); });
    document.getElementById("btnHistPrev").addEventListener("click", () => { if (state.histPage > 1) { state.histPage--; renderHistory(); } });
    document.getElementById("btnHistNext").addEventListener("click", () => { state.histPage++; renderHistory(); });

    document.querySelectorAll("[data-hist-filter]").forEach((b) => {
      b.addEventListener("click", () => {
        state.histFilter = b.dataset.histFilter;
        state.histPage = 1;
        document.querySelectorAll("[data-hist-filter]").forEach((x) => x.classList.toggle("active", x === b));
        renderHistory();
      });
    });

    document.querySelectorAll("[data-notif-filter]").forEach((b) => {
      b.addEventListener("click", () => {
        state.notifFilter = b.dataset.notifFilter;
        document.querySelectorAll("[data-notif-filter]").forEach((x) => x.classList.toggle("active", x === b));
        renderNotifications();
      });
    });

    // Calendar navigation
    document.querySelectorAll(".mode-pill").forEach((b) => {
      b.addEventListener("click", () => { state.calMode = b.dataset.calMode; renderCalendar(); });
    });
    document.getElementById("calToday").addEventListener("click", () => {
      state.calDate = parseISO(state.refDate) || new Date();
      renderCalendar();
    });
    const shiftCal = (dir) => {
      const d = state.calDate;
      if (state.calMode === "month") state.calDate = new Date(d.getFullYear(), d.getMonth() + dir, 1);
      else if (state.calMode === "week") state.calDate = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir * 7);
      else state.calDate = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir);
      renderCalendar();
    };
    document.getElementById("calPrev").addEventListener("click", () => shiftCal(-1));
    document.getElementById("calNext").addEventListener("click", () => shiftCal(1));

    // Delegated clicks for task modal & WA buttons
    document.body.addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-open-task]");
      if (openBtn) { openTaskModal(openBtn.dataset.openTask); return; }

      const waBtn = e.target.closest("[data-wa-task]");
      if (waBtn) {
        const all = [...getUnitTasks("SNT"), ...getUnitTasks("SNL")];
        const t = all.find((x) => x.id === waBtn.dataset.waTask);
        if (t) openBroadcastModal(t.unit, t.siteCode, t.id, t.task, buildWhatsAppText(t));
        return;
      }

      const chipBtn = e.target.closest("[data-chip-phone]");
      if (chipBtn) {
        const msg = document.getElementById("waComposerMsg").value.trim() || buildDigestText(state.activeUnit);
        dispatchWhatsApp(chipBtn.dataset.chipPhone, msg, state.activeUnit, "DIRECT", "CHIP-" + Date.now(), "Kirim ke " + chipBtn.dataset.chipLabel, chipBtn.dataset.chipLabel);
        return;
      }

      const bcastSend = e.target.closest("[data-bcast-send]");
      if (bcastSend && state.broadcastCtx) {
        const phone = bcastSend.dataset.bcastSend;
        const label = bcastSend.dataset.bcastLabel;
        const msg = document.getElementById("bcastMessage").value.trim();
        if (!msg) return toast("Pesan WhatsApp kosong.");
        state.broadcastCtx.sentPhones.add(phone);
        dispatchWhatsApp(phone, msg, state.broadcastCtx.unit, state.broadcastCtx.siteCode, state.broadcastCtx.taskId, state.broadcastCtx.taskTitle, label);
        renderBroadcastList();
        return;
      }

      const rmRecip = e.target.closest("[data-rm-recip]");
      if (rmRecip) {
        const [unit, idxStr] = rmRecip.dataset.rmRecip.split(":");
        const idx = Number(idxStr);
        const cur = readWaNumbersFromDom(unit);
        if (cur.length <= 4) {
          cur[idx].phone = "";
          cur[idx].label = `PIC ${idx + 1} (${unit})`;
        } else {
          cur.splice(idx, 1);
        }
        if (unit === "SNT") state.waConfig.sntRecipients = cur;
        else state.waConfig.snlRecipients = cur;
        renderWaNumberInputs(unit);
        return;
      }

      const loadBtn = e.target.closest("[data-load-composer]");
      if (loadBtn) {
        const all = [...getUnitTasks("SNT"), ...getUnitTasks("SNL")];
        const t = all.find((x) => x.id === loadBtn.dataset.loadComposer);
        if (t) {
          document.getElementById("waComposerMsg").value = buildWhatsAppText(t);
          toast("Pesan dimuat ke Preview WhatsApp");
        }
        return;
      }

      const jumpDay = e.target.closest("[data-jump-day]");
      if (jumpDay) {
        state.calDate = parseISO(jumpDay.dataset.jumpDay) || new Date();
        state.calMode = "day";
        renderCalendar();
      }
    });

    // Add Schedule Buttons & Modal
    ["btnAddScheduleTop", "btnAddScheduleOverview", "btnAddScheduleCal", "btnAddScheduleSettings"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", () => openScheduleModal(null));
    });
    document.getElementById("btnCloseSchedModal").addEventListener("click", () => (document.getElementById("scheduleModal").hidden = true));
    document.getElementById("btnCancelSchedModal").addEventListener("click", () => (document.getElementById("scheduleModal").hidden = true));
    document.getElementById("schedUnit").addEventListener("change", (e) => {
      if (!document.getElementById("schedId").value) {
        document.getElementById("schedSiteCode").value = e.target.value === "SNT" ? "GW05" : "TRK";
      }
    });
    document.getElementById("schedStartDate").addEventListener("change", (e) => {
      const ed = document.getElementById("schedEndDate");
      if (!ed.value || ed.value < e.target.value) ed.value = e.target.value;
      updateSchedWeekPreview();
    });
    document.getElementById("scheduleForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const existingId = document.getElementById("schedId").value.trim();
      const unit = document.getElementById("schedUnit").value;
      const startDate = document.getElementById("schedStartDate").value;
      const endDate = document.getElementById("schedEndDate").value;
      if (endDate < startDate) return toast("Tanggal Batas tidak boleh lebih awal dari Tanggal Mulai.");

      const { week, month } = computeWeekAndMonth(startDate);
      const pmStatus = document.getElementById("schedPmStatus").value;
      const realDate = document.getElementById("schedRealDate").value;
      let timeliness = "";
      if (pmStatus === "Done") {
        timeliness = (realDate && realDate > endDate) ? "Mundur" : "On time";
      }

      const item = {
        id: existingId || `CUSTOM-${unit}-${Date.now()}`,
        unit,
        sheet: unit === "SNT" ? "GW05" : "TRK",
        task: document.getElementById("schedTask").value.trim(),
        period: document.getElementById("schedPeriod").value.trim() || "Ad-hoc",
        equipment: document.getElementById("schedEquipment").value.trim() || "General",
        month,
        week,
        startDate,
        endDate,
        location: document.getElementById("schedLocation").value.trim() || "Tarakan",
        siteCode: document.getElementById("schedSiteCode").value.trim() || (unit === "SNT" ? "GW05" : "TRK"),
        reschedule: "No",
        rescheduleNote: "",
        shift: document.getElementById("schedShift").value,
        executor1: "",
        executor2: document.getElementById("schedExecutor").value.trim(),
        executor: document.getElementById("schedExecutor").value.trim(),
        realizationDate: realDate,
        timeliness,
        reportType: "Internal",
        reportNo: document.getElementById("schedReportNo").value.trim(),
        nextcloud: "",
        pmStatus,
        notes: document.getElementById("schedNotes").value.trim(),
        isCustom: true
      };

      const idx = state.customSchedules.findIndex((x) => x.id === item.id);
      if (idx >= 0) state.customSchedules[idx] = item;
      else state.customSchedules.unshift(item);
      state.deletedCustomIds = (state.deletedCustomIds || []).filter((x) => x !== item.id);
      saveCustomSchedulesLocal();

      state.activeUnit = unit;
      document.getElementById("scheduleModal").hidden = true;
      populateFilterOptions();
      renderAll();
      toast(existingId ? "Jadwal PM berhasil diperbarui!" : "Jadwal PM baru ditambahkan ke dashboard!");

      const sendAfter = document.getElementById("schedSendWaAfter").checked;
      if (state.ghConfig.repo && state.ghConfig.token) {
        pushCustomSchedulesToGitHub(true);
      }
      if (sendAfter) {
        openBroadcastModal(item.unit, item.siteCode, item.id, item.task, buildWhatsAppText(item));
      }
    });

    // Modal close, Edit, Delete & modal WA
    document.getElementById("btnCloseModal").addEventListener("click", () => (document.getElementById("taskModal").hidden = true));
    document.getElementById("btnModalClose2").addEventListener("click", () => (document.getElementById("taskModal").hidden = true));
    document.getElementById("btnModalSendWa").addEventListener("click", () => {
      if (state.selectedModalTask) {
        const t = state.selectedModalTask;
        openBroadcastModal(t.unit, t.siteCode, t.id, t.task, buildWhatsAppText(t));
      }
    });
    document.getElementById("btnModalEditTask").addEventListener("click", () => {
      if (state.selectedModalTask && state.selectedModalTask.isCustom) {
        document.getElementById("taskModal").hidden = true;
        openScheduleModal(state.selectedModalTask);
      }
    });
    document.getElementById("btnModalDeleteTask").addEventListener("click", () => {
      const t = state.selectedModalTask;
      if (!t || !t.isCustom) return;
      if (!confirm(`Hapus jadwal custom "${t.task}"?`)) return;
      state.customSchedules = state.customSchedules.filter((x) => x.id !== t.id);
      if (!state.deletedCustomIds.includes(t.id)) state.deletedCustomIds.push(t.id);
      saveCustomSchedulesLocal();
      document.getElementById("taskModal").hidden = true;
      populateFilterOptions();
      renderAll();
      toast("Jadwal custom dihapus.");
      if (state.ghConfig.repo && state.ghConfig.token) pushCustomSchedulesToGitHub(true);
    });

    // Broadcast Modal Actions
    document.getElementById("btnCloseBcastModal").addEventListener("click", () => (document.getElementById("waBroadcastModal").hidden = true));
    document.getElementById("btnCloseBcastModal2").addEventListener("click", () => (document.getElementById("waBroadcastModal").hidden = true));
    document.getElementById("btnBcastCopy").addEventListener("click", () => copyText(document.getElementById("bcastMessage").value, "Pesan notifikasi disalin!"));
    document.getElementById("btnBcastNoNum").addEventListener("click", () => {
      const ctx = state.broadcastCtx;
      const msg = document.getElementById("bcastMessage").value.trim();
      if (!msg) return;
      dispatchWhatsApp("", msg, ctx ? ctx.unit : state.activeUnit, ctx ? ctx.siteCode : "MANUAL", ctx ? ctx.taskId : "MANUAL-" + Date.now(), ctx ? ctx.taskTitle : "WA Direct");
    });

    // Composer & Digest WA
    document.getElementById("btnGoWaSettings").addEventListener("click", () => switchView("settings"));
    document.getElementById("btnEditRecipientsInline").addEventListener("click", () => switchView("settings"));
    document.getElementById("btnWaBroadcastAll").addEventListener("click", () => {
      const msg = document.getElementById("waComposerMsg").value.trim();
      if (!msg) return toast("Pesan WhatsApp masih kosong.");
      openBroadcastModal(state.activeUnit, "ALL", "BCAST-" + Date.now(), `Broadcast WA ${state.activeUnit}`, msg);
    });
    document.getElementById("btnWaOpenDirect").addEventListener("click", () => {
      const target = document.getElementById("waComposerTarget").value.trim();
      const msg = document.getElementById("waComposerMsg").value.trim();
      if (!msg) return toast("Pesan WhatsApp masih kosong.");
      dispatchWhatsApp(target, msg, state.activeUnit, "MANUAL", "DIRECT-" + Date.now(), "WA Direct " + state.activeUnit);
    });
    document.getElementById("btnWaCopyMsg").addEventListener("click", () => {
      const msg = document.getElementById("waComposerMsg").value.trim();
      if (!msg) return toast("Pesan masih kosong.");
      copyText(msg, "Pesan WhatsApp disalin!");
    });
    document.getElementById("btnSendDigestUnit").addEventListener("click", () => {
      const msg = buildDigestText(state.activeUnit);
      document.getElementById("waComposerMsg").value = msg;
      openBroadcastModal(state.activeUnit, "ALL", `DIGEST-${state.activeUnit}-${state.refDate}`, `Digest Jatuh Tempo ${state.activeUnit}`, msg);
    });
    document.getElementById("btnRunDueCheck").addEventListener("click", () => {
      renderNotifications();
      toast("Daftar jatuh tempo diperbarui.");
    });

    // Custom schedules JSON & GitHub sync
    document.getElementById("btnExportCustomJson").addEventListener("click", exportCustomSchedulesJson);
    document.getElementById("importCustomJson").addEventListener("change", (e) => {
      importCustomSchedulesJson(e.target.files[0]);
      e.target.value = "";
    });
    document.getElementById("btnSaveGhCfg").addEventListener("click", () => {
      state.ghConfig = {
        repo: document.getElementById("ghRepo").value.trim(),
        branch: document.getElementById("ghBranch").value.trim() || "main",
        token: document.getElementById("ghToken").value.trim()
      };
      try { localStorage.setItem("pm_gh_config_local", JSON.stringify(state.ghConfig)); } catch (_) {}
      toast("Koneksi GitHub tersimpan di browser ini.");
    });
    document.getElementById("btnPushCustomToGh").addEventListener("click", () => {
      state.ghConfig = {
        repo: document.getElementById("ghRepo").value.trim(),
        branch: document.getElementById("ghBranch").value.trim() || "main",
        token: document.getElementById("ghToken").value.trim()
      };
      try { localStorage.setItem("pm_gh_config_local", JSON.stringify(state.ghConfig)); } catch (_) {}
      pushCustomSchedulesToGitHub(false);
    });

    // Multi-number WA buttons
    document.getElementById("btnAddNumSnt").addEventListener("click", () => {
      state.waConfig.sntRecipients = readWaNumbersFromDom("SNT");
      state.waConfig.sntRecipients.push({ label: `PIC ${state.waConfig.sntRecipients.length + 1} (SNT)`, phone: "" });
      renderWaNumberInputs("SNT");
    });
    document.getElementById("btnAddNumSnl").addEventListener("click", () => {
      state.waConfig.snlRecipients = readWaNumbersFromDom("SNL");
      state.waConfig.snlRecipients.push({ label: `PIC ${state.waConfig.snlRecipients.length + 1} (SNL)`, phone: "" });
      renderWaNumberInputs("SNL");
    });
    document.getElementById("btnCopySecretSnt").addEventListener("click", () => {
      const nums = readWaNumbersFromDom("SNT").map((r) => normalizePhone(r.phone)).filter((n) => n.length >= 8);
      if (!nums.length) return toast("Isi nomor WA SNT terlebih dahulu.");
      copyText(nums.join(","), `${nums.length} nomor SNT disalin! Tempel ke GitHub Secret WA_SNT_NUMBERS.`);
    });
    document.getElementById("btnCopySecretSnl").addEventListener("click", () => {
      const nums = readWaNumbersFromDom("SNL").map((r) => normalizePhone(r.phone)).filter((n) => n.length >= 8);
      if (!nums.length) return toast("Isi nomor WA SNL terlebih dahulu.");
      copyText(nums.join(","), `${nums.length} nomor SNL disalin! Tempel ke GitHub Secret WA_SNL_NUMBERS.`);
    });

    // Sync & Export & Upload
    document.getElementById("btnSyncNow").addEventListener("click", syncFromSharePoint);
    document.getElementById("btnSyncSettings").addEventListener("click", syncFromSharePoint);
    document.getElementById("btnExportCsv").addEventListener("click", exportFilteredCsv);
    document.getElementById("uploadSntFile").addEventListener("change", (e) => handleClientExcelUpload(e.target.files[0], "SNT"));
    document.getElementById("uploadSnlFile").addEventListener("change", (e) => handleClientExcelUpload(e.target.files[0], "SNL"));

    // Save WA Settings
    document.getElementById("waConfigForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const sntList = readWaNumbersFromDom("SNT");
      const snlList = readWaNumbersFromDom("SNL");
      state.waConfig = {
        provider: "web_direct",
        sntRecipients: sntList,
        snlRecipients: snlList,
        reminderDaysBefore: Number(document.getElementById("cfgRemDays").value || 3)
      };
      try { localStorage.setItem("pm_wa_config_local", JSON.stringify(state.waConfig)); } catch (_) {}
      const sntValid = getUnitRecipients("SNT").length;
      const snlValid = getUnitRecipients("SNL").length;
      toast(`Tersimpan! Penerima aktif: SNT ${sntValid} nomor, SNL ${snlValid} nomor.`);
      renderNotifications();
    });
  }

  async function init() {
    const savedTheme = localStorage.getItem("pm_theme");
    if (savedTheme) document.documentElement.setAttribute("data-theme", savedTheme);

    state.refDate = getTodayISO();
    state.calDate = parseISO(state.refDate) || new Date();
    document.getElementById("refDateInput").value = state.refDate;

    bindEvents();

    // Load fresh JSON data directly from static hosting (GitHub Pages + GitHub Actions auto-sync)
    if (window.location.protocol !== "file:") {
      try {
        const resp = await fetch(`data/pm-data.json?t=${Date.now()}`, { cache: "no-store" });
        if (isJsonResponse(resp)) state.raw = await resp.json();
      } catch (_) {}
    }

    if (!state.raw && window.__PM_INITIAL_DATA__) {
      state.raw = window.__PM_INITIAL_DATA__;
    }

    loadWaState();
    populateFilterOptions();
    renderAll();
  }

  init();
})();
