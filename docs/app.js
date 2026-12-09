import {
  PRESET_DEFINITIONS,
  exportAuditReport,
  simulateScenario,
} from "./yuma-engine.mjs";

const state = {
  preset: "healthy",
  kappa: PRESET_DEFINITIONS.healthy.defaultKappa,
  alpha: PRESET_DEFINITIONS.healthy.defaultAlpha,
  cabalStake: PRESET_DEFINITIONS.healthy.defaultCabalStake,
  epochs: PRESET_DEFINITIONS.healthy.defaultEpochs,
  epochIndex: PRESET_DEFINITIONS.healthy.defaultEpochs - 1,
  barMode: "miners",
  tableTab: "miners",
  playing: false,
  playTimer: null,
  simResult: null,
  hoveredNode: null, // { type: 'validator'|'miner', uid: number }
  nodePositions: { validators: [], miners: [] },
  particles: [],
  lastFrameTime: 0,
};

const els = {
  hdrScore: document.getElementById("hdr-health-score"),
  hdrBand: document.getElementById("hdr-health-band"),
  presetStrip: document.getElementById("preset-strip"),
  presetDesc: document.getElementById("preset-description"),
  sliderKappa: document.getElementById("slider-kappa"),
  sliderAlpha: document.getElementById("slider-alpha"),
  sliderCabal: document.getElementById("slider-cabal"),
  sliderEpochs: document.getElementById("slider-epochs"),
  sliderEpochScrub: document.getElementById("slider-epoch-scrub"),
  valKappa: document.getElementById("val-kappa"),
  valAlpha: document.getElementById("val-alpha"),
  valCabal: document.getElementById("val-cabal"),
  valEpochs: document.getElementById("val-epochs"),
  valEpochScrub: document.getElementById("val-epoch-scrub"),
  epochReadout: document.getElementById("epoch-readout"),
  btnPlay: document.getElementById("btn-play-epoch"),
  btnExportMd: document.getElementById("btn-export-md"),
  btnExportJson: document.getElementById("btn-export-json"),
  kpiHealth: document.getElementById("kpi-health"),
  kpiHealthBand: document.getElementById("kpi-health-band"),
  kpiSybil: document.getElementById("kpi-sybil"),
  kpiSybilLeak: document.getElementById("kpi-sybil-leak"),
  kpiGini: document.getElementById("kpi-gini"),
  kpiClipped: document.getElementById("kpi-clipped"),
  kpiHhi: document.getElementById("kpi-hhi"),
  kpiHhiNorm: document.getElementById("kpi-hhi-norm"),
  kpiCosine: document.getElementById("kpi-cosine"),
  kpiClones: document.getElementById("kpi-clones"),
  kpiActiveStake: document.getElementById("kpi-active-stake"),
  kpiDropouts: document.getElementById("kpi-dropouts"),
  alertsList: document.getElementById("alerts-list"),
  alertCountBadge: document.getElementById("alert-count-badge"),
  drilldownContainer: document.getElementById("drilldown-container"),
  barModeTabs: document.getElementById("bar-mode-tabs"),
  tableTabs: document.getElementById("table-tabs"),
  metagraphCanvas: document.getElementById("metagraph-canvas"),
  barsCanvas: document.getElementById("bars-canvas"),
  trajectoryCanvas: document.getElementById("trajectory-canvas"),
  tooltip: document.getElementById("node-tooltip"),
  modal: document.getElementById("report-modal"),
  modalTitle: document.getElementById("modal-title"),
  modalContent: document.getElementById("modal-report-content"),
  btnCloseModal: document.getElementById("btn-close-modal"),
  btnCopyReport: document.getElementById("btn-copy-report"),
};

function currentEpochData() {
  const traj = state.simResult.trajectory;
  const idx = Math.min(Math.max(0, state.epochIndex), traj.length - 1);
  return traj[idx];
}

function syncSlidersToUI() {
  els.sliderKappa.value = state.kappa.toFixed(2);
  els.valKappa.textContent = state.kappa.toFixed(2);

  els.sliderAlpha.value = state.alpha.toFixed(2);
  els.valAlpha.textContent = state.alpha.toFixed(2);

  els.sliderCabal.value = state.cabalStake.toFixed(2);
  els.valCabal.textContent = state.cabalStake.toFixed(2);

  els.sliderEpochs.value = String(state.epochs);
  els.valEpochs.textContent = String(state.epochs);

  els.sliderEpochScrub.max = String(state.epochs - 1);
  els.sliderEpochScrub.value = String(state.epochIndex);
  els.valEpochScrub.textContent = String(state.epochIndex);
  els.epochReadout.textContent = `Epoch ${state.epochIndex} / ${state.epochs - 1}`;
}

function seedParticles() {
  const ep = currentEpochData();
  const particles = [];
  const V = ep.stakes.length;
  const M = ep.incentives.length;

  for (let i = 0; i < V; i++) {
    if (!ep.activeValidators[i]) continue;
    for (let j = 0; j < M; j++) {
      const bond = ep.bonds[i][j];
      const w = ep.weights[i][j];
      if (bond > 0.025 || w > 0.08) {
        const count = bond > 0.1 ? 2 : 1;
        for (let k = 0; k < count; k++) {
          particles.push({
            v: i,
            m: j,
            t: (i * 0.13 + j * 0.17 + k * 0.5) % 1,
            speed: 0.18 + Math.min(0.45, bond * 1.4 + ep.incentives[j] * 0.8),
          });
        }
      }
    }
  }
  state.particles = particles;
}

function recomputeSimulation(jumpToEnd = false) {
  state.simResult = simulateScenario({
    preset: state.preset,
    epochs: state.epochs,
    kappa: state.kappa,
    alpha: state.alpha,
    cabalStake: state.cabalStake,
    seed: 2026,
  });

  if (jumpToEnd || state.epochIndex >= state.epochs) {
    state.epochIndex = state.epochs - 1;
  }

  syncSlidersToUI();
  seedParticles();
  renderAll();
}

function selectPreset(presetName) {
  const def = PRESET_DEFINITIONS[presetName];
  if (!def) return;
  stopPlayback();
  state.preset = presetName;
  state.kappa = def.defaultKappa;
  state.alpha = def.defaultAlpha;
  state.cabalStake = def.defaultCabalStake;
  state.epochs = def.defaultEpochs;
  state.epochIndex = def.defaultEpochs - 1;

  for (const btn of els.presetStrip.querySelectorAll(".preset-btn")) {
    btn.classList.toggle("active", btn.dataset.preset === presetName);
  }
  els.presetDesc.textContent = def.description;
  recomputeSimulation(true);
}

function renderKPIs() {
  const ep = currentEpochData();
  const d = ep.diagnostics;

  els.hdrScore.textContent = d.healthIndex.toFixed(1);
  els.hdrBand.textContent = d.healthBand;
  els.hdrBand.className = `band-badge band-${d.healthBand}`;

  els.kpiHealth.textContent = d.healthIndex.toFixed(1);
  els.kpiHealth.className = `kpi-value ${
    d.healthBand === "HEALTHY"
      ? "text-emerald"
      : d.healthBand === "DEGRADED"
      ? "text-amber"
      : "text-crimson"
  }`;
  els.kpiHealthBand.textContent = `Band: ${d.healthBand}`;

  els.kpiSybil.textContent = d.sybilResilience.toFixed(1);
  els.kpiSybil.className = `kpi-value ${
    d.sybilResilience >= 75 ? "text-teal" : d.sybilResilience >= 50 ? "text-amber" : "text-crimson"
  }`;
  els.kpiSybilLeak.textContent = `Sybil emission: ${(d.sybilEmissionShare * 100).toFixed(1)}%`;

  els.kpiGini.textContent = d.gini.toFixed(3);
  els.kpiClipped.textContent = `Clipped weight: ${(d.clippedFraction * 100).toFixed(1)}%`;

  els.kpiHhi.textContent = d.hhi.toFixed(3);
  els.kpiHhiNorm.textContent = `Norm HHI: ${d.hhiNormalized.toFixed(3)}`;

  els.kpiCosine.textContent = d.maxCosineSimilarity.toFixed(4);
  els.kpiCosine.className = `kpi-value ${
    d.maxCosineSimilarity >= 0.985 ? "text-crimson" : "text-primary"
  }`;
  els.kpiClones.textContent = `Cloned pairs: ${d.clonedPairs.length}`;

  els.kpiActiveStake.textContent = `${(d.activeStake * 100).toFixed(1)}%`;
  els.kpiActiveStake.className = `kpi-value ${
    d.activeStake >= 0.9 ? "text-teal" : d.activeStake >= 0.7 ? "text-amber" : "text-crimson"
  }`;
  els.kpiDropouts.textContent = `Offline UIDs: ${d.dropoutValidators.length}`;
}

function renderAlerts() {
  const ep = currentEpochData();
  const alerts = ep.diagnostics.alerts;
  els.alertCountBadge.textContent = `${alerts.length} Alert${alerts.length === 1 ? "" : "s"}`;

  if (alerts.length === 0) {
    els.alertsList.innerHTML = `
      <div class="alert-card info">
        <div class="alert-head">
          <span class="alert-code text-emerald">NOMINAL_CONSENSUS</span>
          <span class="sev-pill sev-info">OK</span>
        </div>
        <div class="alert-detail">No anomaly signatures detected at epoch ${ep.epoch}. Validator weights, clipping threshold κ, and emission distribution are healthy.</div>
      </div>`;
    return;
  }

  els.alertsList.innerHTML = alerts
    .map(
      (a) => `
      <div class="alert-card ${a.severity}">
        <div class="alert-head">
          <span class="alert-code">${a.code}</span>
          <span class="sev-pill sev-${a.severity}">${a.severity}</span>
        </div>
        <div class="alert-detail"><strong>${a.title}:</strong> ${a.detail}</div>
      </div>`
    )
    .join("");
}

function renderDrilldownTable() {
  const ep = currentEpochData();
  const diag = ep.diagnostics;

  if (state.tableTab === "miners") {
    const rows = ep.minerMeta
      .map((m, j) => ({
        uid: m.uid,
        name: m.name,
        role: m.role,
        clip: ep.consensus[j],
        trust: ep.trust[j],
        incentive: ep.incentives[j],
      }))
      .sort((a, b) => b.incentive - a.incentive);

    els.drilldownContainer.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>UID</th>
            <th>Miner</th>
            <th>Role</th>
            <th>Clip C_j</th>
            <th>Trust T_j</th>
            <th>Incentive I_j</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r) => {
              const chip =
                r.role === "sybil"
                  ? `<span class="status-chip chip-bad">SYBIL</span>`
                  : `<span class="status-chip chip-ok">HONEST</span>`;
              return `
                <tr>
                  <td>${r.uid}</td>
                  <td>${r.name}</td>
                  <td>${chip}</td>
                  <td>${r.clip.toFixed(4)}</td>
                  <td>${(r.trust * 100).toFixed(1)}%</td>
                  <td class="${r.role === "sybil" && r.incentive > 0.05 ? "text-crimson" : "text-teal"}">${(
                r.incentive * 100
              ).toFixed(2)}%</td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>`;
  } else if (state.tableTab === "validators") {
    els.drilldownContainer.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>UID</th>
            <th>Validator</th>
            <th>Role</th>
            <th>Stake S_i</th>
            <th>Dividend D_i</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${ep.validatorMeta
            .map((v, i) => {
              const active = ep.activeValidators[i];
              const cloned = diag.flaggedValidators.includes(i);
              const statusChip = !active
                ? `<span class="status-chip chip-bad">OFFLINE</span>`
                : cloned
                ? `<span class="status-chip chip-warn">CLONE_FLAG</span>`
                : `<span class="status-chip chip-ok">ACTIVE</span>`;
              return `
                <tr>
                  <td>${v.uid}</td>
                  <td>${v.name}</td>
                  <td>${v.role}</td>
                  <td>${(ep.stakes[i] * 100).toFixed(2)}%</td>
                  <td class="text-amber">${(ep.dividends[i] * 100).toFixed(2)}%</td>
                  <td>${statusChip}</td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>`;
  } else {
    const pairs = diag.clonedPairs;
    if (pairs.length === 0) {
      els.drilldownContainer.innerHTML = `<div style="padding:14px;color:var(--text-secondary);font-family:var(--font-mono);font-size:0.78rem;">No cloned validator pairs detected above cosine threshold 0.9850 (max observed: ${diag.maxCosineSimilarity.toFixed(4)}).</div>`;
      return;
    }
    els.drilldownContainer.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>Validator A</th>
            <th>Validator B</th>
            <th>Cosine Similarity</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${pairs
            .map(
              (p) => `
              <tr>
                <td>${ep.validatorMeta[p.v1].name}</td>
                <td>${ep.validatorMeta[p.v2].name}</td>
                <td class="text-crimson">${p.similarity.toFixed(6)}</td>
                <td><span class="status-chip chip-bad">CLONE_PAIR</span></td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>`;
  }
}

function sizeCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(300, Math.floor(rect.width));
  const h = Math.max(180, Math.floor(rect.height));
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function renderBarsChart() {
  const { ctx, w, h } = sizeCanvas(els.barsCanvas);
  const ep = currentEpochData();

  ctx.clearRect(0, 0, w, h);
  const pad = { top: 24, right: 16, bottom: 34, left: 44 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  // Gridlines
  ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
  ctx.lineWidth = 1;
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillStyle = "#64748b";
  for (let tick = 0; tick <= 4; tick++) {
    const y = pad.top + (plotH * tick) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    const labelVal = ((4 - tick) / 4) * 100;
    ctx.textAlign = "right";
    ctx.fillText(`${labelVal.toFixed(0)}%`, pad.left - 6, y + 3);
  }

  if (state.barMode === "miners") {
    const M = ep.incentives.length;
    const maxVal = Math.max(0.22, ...ep.incentives, ...ep.consensus);
    const groupW = plotW / M;
    const barW = Math.max(4, groupW * 0.34);

    // Rescale axis labels to maxVal
    ctx.clearRect(0, 0, pad.left - 2, h);
    ctx.fillStyle = "#64748b";
    for (let tick = 0; tick <= 4; tick++) {
      const y = pad.top + (plotH * tick) / 4;
      const pct = ((4 - tick) / 4) * maxVal * 100;
      ctx.textAlign = "right";
      ctx.fillText(`${pct.toFixed(0)}%`, pad.left - 6, y + 3);
    }

    for (let j = 0; j < M; j++) {
      const cx = pad.left + j * groupW + groupW / 2;
      const incH = (ep.incentives[j] / maxVal) * plotH;
      const clipH = (ep.consensus[j] / maxVal) * plotH;
      const isSybil = ep.minerMeta[j].role === "sybil";

      ctx.fillStyle = isSybil ? "#f43f5e" : "#14b8a6";
      ctx.fillRect(cx - barW - 1, pad.top + plotH - incH, barW, incH);

      ctx.fillStyle = "rgba(245, 158, 11, 0.78)";
      ctx.fillRect(cx + 1, pad.top + plotH - clipH, barW, clipH);

      ctx.fillStyle = isSybil ? "#fda4af" : "#94a3b8";
      ctx.textAlign = "center";
      ctx.fillText(`M${j}`, cx, h - 14);
    }

    ctx.textAlign = "left";
    ctx.fillStyle = "#14b8a6";
    ctx.fillText("■ Incentive I_j", pad.left, 14);
    ctx.fillStyle = "#f59e0b";
    ctx.fillText("■ Clip Bound C_j", pad.left + 95, 14);
  } else {
    const V = ep.stakes.length;
    const maxVal = Math.max(0.28, ...ep.stakes, ...ep.dividends);
    const groupW = plotW / V;
    const barW = Math.max(6, groupW * 0.34);

    ctx.clearRect(0, 0, pad.left - 2, h);
    ctx.fillStyle = "#64748b";
    for (let tick = 0; tick <= 4; tick++) {
      const y = pad.top + (plotH * tick) / 4;
      const pct = ((4 - tick) / 4) * maxVal * 100;
      ctx.textAlign = "right";
      ctx.fillText(`${pct.toFixed(0)}%`, pad.left - 6, y + 3);
    }

    for (let i = 0; i < V; i++) {
      const cx = pad.left + i * groupW + groupW / 2;
      const sH = (ep.stakes[i] / maxVal) * plotH;
      const dH = (ep.dividends[i] / maxVal) * plotH;
      const active = ep.activeValidators[i];
      const cloned = ep.diagnostics.flaggedValidators.includes(i);

      ctx.fillStyle = "rgba(100, 116, 139, 0.75)";
      ctx.fillRect(cx - barW - 1, pad.top + plotH - sH, barW, sH);

      ctx.fillStyle = !active ? "#475569" : cloned ? "#f43f5e" : "#f59e0b";
      ctx.fillRect(cx + 1, pad.top + plotH - dH, barW, dH);

      ctx.fillStyle = !active ? "#64748b" : "#94a3b8";
      ctx.textAlign = "center";
      ctx.fillText(`V${i}`, cx, h - 14);
    }

    ctx.textAlign = "left";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("■ Stake S_i", pad.left, 14);
    ctx.fillStyle = "#f59e0b";
    ctx.fillText("■ Dividend D_i", pad.left + 80, 14);
  }
}

function renderTrajectoryChart() {
  const { ctx, w, h } = sizeCanvas(els.trajectoryCanvas);
  const traj = state.simResult.trajectory;
  ctx.clearRect(0, 0, w, h);

  const pad = { top: 20, right: 16, bottom: 30, left: 40 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
  ctx.lineWidth = 1;
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillStyle = "#64748b";
  for (let tick = 0; tick <= 4; tick++) {
    const y = pad.top + (plotH * tick) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText(String(100 - tick * 25), pad.left - 6, y + 3);
  }

  const N = traj.length;
  const xFor = (idx) => (N <= 1 ? pad.left + plotW / 2 : pad.left + (idx / (N - 1)) * plotW);
  const yFor = (val) => pad.top + plotH * (1 - Math.min(100, Math.max(0, val)) / 100);

  // Active epoch cursor line
  const curX = xFor(state.epochIndex);
  ctx.strokeStyle = "rgba(226, 232, 240, 0.35)";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(curX, pad.top);
  ctx.lineTo(curX, pad.top + plotH);
  ctx.stroke();
  ctx.setLineDash([]);

  const series = [
    { color: "#10b981", get: (e) => e.diagnostics.healthIndex },
    { color: "#14b8a6", get: (e) => e.diagnostics.sybilResilience },
    { color: "#f59e0b", get: (e) => e.diagnostics.gini * 100 },
  ];

  for (const s of series) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    traj.forEach((ep, idx) => {
      const x = xFor(idx);
      const y = yFor(s.get(ep));
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const activeEp = traj[state.epochIndex];
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(curX, yFor(s.get(activeEp)), 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#64748b";
  ctx.textAlign = "center";
  const step = Math.max(1, Math.ceil(N / 8));
  for (let idx = 0; idx < N; idx += step) {
    ctx.fillText(`t=${idx}`, xFor(idx), h - 10);
  }
}

function getValidatorColor(ep, idx) {
  if (!ep.activeValidators[idx]) return "#64748b";
  if (ep.diagnostics.flaggedValidators.includes(idx)) return "#f59e0b";
  const role = ep.validatorMeta[idx].role;
  if (role === "sybil_ally" || role === "outlier") return "#f43f5e";
  return "#14b8a6";
}

function getMinerColor(ep, idx) {
  if (ep.minerMeta[idx].role === "sybil") return "#f43f5e";
  if (ep.incentives[idx] > 0.08) return "#10b981";
  return "#14b8a6";
}

function drawMetagraphFrame(timestamp) {
  if (!state.lastFrameTime) state.lastFrameTime = timestamp;
  const dt = Math.min(0.05, (timestamp - state.lastFrameTime) / 1000);
  state.lastFrameTime = timestamp;

  const { ctx, w, h } = sizeCanvas(els.metagraphCanvas);
  const ep = currentEpochData();
  const V = ep.stakes.length;
  const M = ep.incentives.length;

  ctx.clearRect(0, 0, w, h);

  const leftX = 116;
  const rightX = w - 110;
  const topPad = 34;
  const botPad = 24;
  const usableH = h - topPad - botPad;

  const valPos = [];
  for (let i = 0; i < V; i++) {
    const y = topPad + ((i + 0.5) / V) * usableH;
    const radius = 10 + Math.sqrt(ep.stakes[i]) * 22;
    valPos.push({ x: leftX, y, r: radius, uid: i });
  }

  const minPos = [];
  for (let j = 0; j < M; j++) {
    const y = topPad + ((j + 0.5) / M) * usableH;
    const radius = 8 + Math.sqrt(Math.max(0.01, ep.incentives[j])) * 20;
    minPos.push({ x: rightX, y, r: radius, uid: j });
  }
  state.nodePositions = { validators: valPos, miners: minPos };

  // Column headers
  ctx.font = "600 10px ui-monospace, monospace";
  ctx.fillStyle = "#64748b";
  ctx.textAlign = "center";
  ctx.fillText("VALIDATORS (S_i / D_i)", leftX, 18);
  ctx.fillText("MINERS (C_j / I_j)", rightX, 18);

  const hover = state.hoveredNode;

  // Draw EMA bond curves & clipped warning arcs
  for (let i = 0; i < V; i++) {
    if (!ep.activeValidators[i]) continue;
    const vp = valPos[i];
    const vColor = getValidatorColor(ep, i);

    for (let j = 0; j < M; j++) {
      const bond = ep.bonds[i][j];
      const rawW = ep.weights[i][j];
      const clipW = ep.clippedWeights[i][j];
      if (bond < 0.015 && rawW < 0.05) continue;

      const mp = minPos[j];
      const isFocused =
        !hover ||
        (hover.type === "validator" && hover.uid === i) ||
        (hover.type === "miner" && hover.uid === j);

      const cx1 = leftX + (rightX - leftX) * 0.38;
      const cx2 = leftX + (rightX - leftX) * 0.62;

      ctx.beginPath();
      ctx.moveTo(vp.x + vp.r, vp.y);
      ctx.bezierCurveTo(cx1, vp.y, cx2, mp.y, mp.x - mp.r, mp.y);

      const wasClipped = rawW - clipW > 0.04;
      const alpha = isFocused ? Math.min(0.75, 0.1 + bond * 2.4) : 0.04;

      if (wasClipped && ep.minerMeta[j].role === "sybil") {
        ctx.strokeStyle = `rgba(244, 63, 94, ${Math.max(0.18, alpha)})`;
        ctx.setLineDash([4, 4]);
      } else if (vColor === "#f59e0b") {
        ctx.strokeStyle = `rgba(245, 158, 11, ${alpha})`;
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = `rgba(20, 184, 166, ${alpha})`;
        ctx.setLineDash([]);
      }
      ctx.lineWidth = Math.max(0.8, bond * 11);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Animate emission particles along active bond arcs
  for (const p of state.particles) {
    p.t = (p.t + dt * p.speed) % 1;
    const isFocused =
      !hover ||
      (hover.type === "validator" && hover.uid === p.v) ||
      (hover.type === "miner" && hover.uid === p.m);
    if (!isFocused) continue;

    const vp = valPos[p.v];
    const mp = minPos[p.m];
    if (!vp || !mp) continue;

    const x0 = vp.x + vp.r;
    const y0 = vp.y;
    const x3 = mp.x - mp.r;
    const y3 = mp.y;
    const x1 = leftX + (rightX - leftX) * 0.38;
    const y1 = y0;
    const x2 = leftX + (rightX - leftX) * 0.62;
    const y2 = y3;

    const u = 1 - p.t;
    const px =
      u * u * u * x0 + 3 * u * u * p.t * x1 + 3 * u * p.t * p.t * x2 + p.t * p.t * p.t * x3;
    const py =
      u * u * u * y0 + 3 * u * u * p.t * y1 + 3 * u * p.t * p.t * y2 + p.t * p.t * p.t * y3;

    const isSybil = ep.minerMeta[p.m].role === "sybil";
    ctx.fillStyle = isSybil ? "#fb7185" : "#5eead4";
    ctx.beginPath();
    ctx.arc(px, py, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw Validator nodes
  for (let i = 0; i < V; i++) {
    const vp = valPos[i];
    const color = getValidatorColor(ep, i);
    const isHovered = hover?.type === "validator" && hover.uid === i;

    ctx.beginPath();
    ctx.arc(vp.x, vp.y, vp.r, 0, Math.PI * 2);
    ctx.fillStyle = "#0b121e";
    ctx.fill();
    ctx.lineWidth = isHovered ? 3 : 2;
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.font = "700 10px ui-monospace, monospace";
    ctx.fillStyle = "#e2e8f0";
    ctx.textAlign = "center";
    ctx.fillText(`V${i}`, vp.x, vp.y + 3);

    ctx.textAlign = "right";
    ctx.fillStyle = color;
    ctx.font = "10px ui-monospace, monospace";
    const statusText = ep.activeValidators[i]
      ? `D ${(ep.dividends[i] * 100).toFixed(1)}%`
      : "OFFLINE";
    ctx.fillText(statusText, vp.x - vp.r - 8, vp.y + 3);
  }

  // Draw Miner nodes
  for (let j = 0; j < M; j++) {
    const mp = minPos[j];
    const color = getMinerColor(ep, j);
    const isHovered = hover?.type === "miner" && hover.uid === j;

    ctx.beginPath();
    ctx.arc(mp.x, mp.y, mp.r, 0, Math.PI * 2);
    ctx.fillStyle = "#0b121e";
    ctx.fill();
    ctx.lineWidth = isHovered ? 3 : 2;
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.font = "700 9.5px ui-monospace, monospace";
    ctx.fillStyle = "#e2e8f0";
    ctx.textAlign = "center";
    ctx.fillText(`M${j}`, mp.x, mp.y + 3);

    ctx.textAlign = "left";
    ctx.fillStyle = ep.minerMeta[j].role === "sybil" ? "#fda4af" : "#94a3b8";
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(`I ${(ep.incentives[j] * 100).toFixed(1)}%`, mp.x + mp.r + 8, mp.y + 3);
  }

  window.requestAnimationFrame(drawMetagraphFrame);
}

function renderAll() {
  renderKPIs();
  renderAlerts();
  renderDrilldownTable();
  renderBarsChart();
  renderTrajectoryChart();
}

function stopPlayback() {
  if (state.playTimer) {
    window.clearInterval(state.playTimer);
    state.playTimer = null;
  }
  state.playing = false;
  els.btnPlay.textContent = "▶ Play Epochs";
}

function togglePlayback() {
  if (state.playing) {
    stopPlayback();
    return;
  }
  state.playing = true;
  els.btnPlay.textContent = "⏸ Pause";
  if (state.epochIndex >= state.epochs - 1) {
    state.epochIndex = 0;
  }
  state.playTimer = window.setInterval(() => {
    state.epochIndex = (state.epochIndex + 1) % state.epochs;
    syncSlidersToUI();
    seedParticles();
    renderAll();
  }, 650);
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function openAuditExport(format) {
  const content = exportAuditReport(state.simResult, { format });
  const ext = format === "json" ? "json" : "md";
  const mime = format === "json" ? "application/json" : "text/markdown";
  triggerDownload(`taoforge-${state.preset}-audit.${ext}`, content, mime);

  els.modalTitle.textContent = `Audit Report (${format.toUpperCase()}) — ${state.preset}`;
  els.modalContent.textContent = content;
  els.modal.classList.add("open");
}

function handleCanvasHover(evt) {
  const rect = els.metagraphCanvas.getBoundingClientRect();
  const x = evt.clientX - rect.left;
  const y = evt.clientY - rect.top;
  const ep = currentEpochData();

  let found = null;
  for (const vp of state.nodePositions.validators) {
    if (Math.hypot(x - vp.x, y - vp.y) <= vp.r + 5) {
      found = { type: "validator", uid: vp.uid };
      break;
    }
  }
  if (!found) {
    for (const mp of state.nodePositions.miners) {
      if (Math.hypot(x - mp.x, y - mp.y) <= mp.r + 5) {
        found = { type: "miner", uid: mp.uid };
        break;
      }
    }
  }

  state.hoveredNode = found;
  if (!found) {
    els.tooltip.style.display = "none";
    return;
  }

  if (found.type === "validator") {
    const i = found.uid;
    const meta = ep.validatorMeta[i];
    els.tooltip.innerHTML = `
      <strong>${meta.name}</strong><br/>
      Role: ${meta.role}<br/>
      Stake S_${i}: ${(ep.stakes[i] * 100).toFixed(2)}%<br/>
      Dividend D_${i}: ${(ep.dividends[i] * 100).toFixed(2)}%<br/>
      Status: ${ep.activeValidators[i] ? "ACTIVE" : "OFFLINE"}
    `;
  } else {
    const j = found.uid;
    const meta = ep.minerMeta[j];
    els.tooltip.innerHTML = `
      <strong>${meta.name}</strong><br/>
      Role: ${meta.role}<br/>
      Incentive I_${j}: ${(ep.incentives[j] * 100).toFixed(2)}%<br/>
      Clip Bound C_${j}: ${ep.consensus[j].toFixed(4)}<br/>
      Trust T_${j}: ${(ep.trust[j] * 100).toFixed(1)}%
    `;
  }

  els.tooltip.style.display = "block";
  els.tooltip.style.left = `${Math.min(rect.width - 195, x + 14)}px`;
  els.tooltip.style.top = `${Math.max(8, y - 16)}px`;
}

// Event Listeners
els.presetStrip.addEventListener("click", (e) => {
  const btn = e.target.closest(".preset-btn");
  if (btn?.dataset.preset) selectPreset(btn.dataset.preset);
});

els.sliderKappa.addEventListener("input", (e) => {
  state.kappa = Number(e.target.value);
  recomputeSimulation(false);
});

els.sliderAlpha.addEventListener("input", (e) => {
  state.alpha = Number(e.target.value);
  recomputeSimulation(false);
});

els.sliderCabal.addEventListener("input", (e) => {
  state.cabalStake = Number(e.target.value);
  recomputeSimulation(false);
});

els.sliderEpochs.addEventListener("input", (e) => {
  state.epochs = Number(e.target.value);
  state.epochIndex = state.epochs - 1;
  recomputeSimulation(true);
});

els.sliderEpochScrub.addEventListener("input", (e) => {
  stopPlayback();
  state.epochIndex = Number(e.target.value);
  syncSlidersToUI();
  seedParticles();
  renderAll();
});

els.btnPlay.addEventListener("click", togglePlayback);
els.btnExportMd.addEventListener("click", () => openAuditExport("markdown"));
els.btnExportJson.addEventListener("click", () => openAuditExport("json"));
els.btnCloseModal.addEventListener("click", () => els.modal.classList.remove("open"));
els.modal.addEventListener("click", (e) => {
  if (e.target === els.modal) els.modal.classList.remove("open");
});
els.btnCopyReport.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.modalContent.textContent || "");
    els.btnCopyReport.textContent = "Copied!";
    window.setTimeout(() => {
      els.btnCopyReport.textContent = "Copy";
    }, 1200);
  } catch {
    // Clipboard unavailable in restricted contexts
  }
});

els.barModeTabs.addEventListener("click", (e) => {
  const btn = e.target.closest(".tab-btn");
  if (!btn?.dataset.barmode) return;
  state.barMode = btn.dataset.barmode;
  for (const el of els.barModeTabs.querySelectorAll(".tab-btn")) {
    el.classList.toggle("active", el.dataset.barmode === state.barMode);
  }
  renderBarsChart();
});

els.tableTabs.addEventListener("click", (e) => {
  const btn = e.target.closest(".tab-btn");
  if (!btn?.dataset.table) return;
  state.tableTab = btn.dataset.table;
  for (const el of els.tableTabs.querySelectorAll(".tab-btn")) {
    el.classList.toggle("active", el.dataset.table === state.tableTab);
  }
  renderDrilldownTable();
});

els.metagraphCanvas.addEventListener("mousemove", handleCanvasHover);
els.metagraphCanvas.addEventListener("mouseleave", () => {
  state.hoveredNode = null;
  els.tooltip.style.display = "none";
});

window.addEventListener("resize", () => {
  renderBarsChart();
  renderTrajectoryChart();
});

// Deterministic interactive walkthrough hook
window.__taoforgeDemo = function taoforgeDemo(presetName = "healthy") {
  selectPreset(presetName);
  const ep = currentEpochData();
  return {
    preset: state.preset,
    epoch: ep.epoch,
    summary: state.simResult.summary,
    alertCodes: ep.diagnostics.alerts.map((a) => a.code),
  };
};

// Boot
selectPreset("healthy");
window.requestAnimationFrame(drawMetagraphFrame);
