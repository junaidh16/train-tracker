const state = {
  corridors: [],
  activeCorridorId: 'HWH-ASN',
  stationCode: 'ASN',
  drawerTrainNo: null,
  drawerStartDate: null,
  drawerShowWtt: false,
}

const el = (id) => document.getElementById(id)

function esc(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function delayPill(minutes, label) {
  if (minutes === null || minutes === undefined) {
    return `<span class="pill pill-muted">${esc(label || '--')}</span>`
  }
  if (minutes < 0) {
    return `<span class="pill pill-early">${esc(label || `${minutes}m`)} Early</span>`
  }
  if (minutes === 0) {
    return `<span class="pill pill-ok">On Time</span>`
  }
  if (minutes <= 15) {
    return `<span class="pill pill-warn">${esc(label || `+${minutes}m`)}</span>`
  }
  return `<span class="pill pill-bad">${esc(label || `+${minutes}m`)}</span>`
}

function statusPill(status) {
  const s = String(status || '')
  if (s === 'Running') return '<span class="pill pill-brand">Running</span>'
  if (s === 'Arrived') return '<span class="pill pill-ok">Arrived</span>'
  if (s === 'Not Started / Scheduled') return '<span class="pill pill-muted">Not Started / Scheduled</span>'
  if (s === 'Live Unavailable') return '<span class="pill pill-warn">Live Unavailable</span>'
  return `<span class="pill pill-muted">${esc(s)}</span>`
}

async function parseJsonOrFlag(res) {
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (!ct.includes('application/json')) {
    return { notJson: true, status: res.status }
  }
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.detail || data.error || `HTTP ${res.status}`)
  }
  return { notJson: false, data }
}

async function fetchJson(url) {
  const onFastApiOrigin = window.location.protocol !== 'file:' && window.location.port === '8000'
  if (onFastApiOrigin) {
    const out = await parseJsonOrFlag(await fetch(url))
    if (!out.notJson) return out.data
    throw new Error(`Unexpected server response (HTTP ${out.status}).`)
  }

  // If opened via Live Server (:5500), old Vite (:5173), or file://,
  // try current origin first (unless file://), then fall back to FastAPI on 127.0.0.1:8000.
  if (window.location.protocol !== 'file:') {
    try {
      const first = await parseJsonOrFlag(await fetch(url))
      if (!first.notJson) return first.data
    } catch {
      // fall through to 127.0.0.1:8000
    }
  }

  try {
    const fb = await parseJsonOrFlag(await fetch(`http://127.0.0.1:8000${url}`))
    if (!fb.notJson) return fb.data
  } catch (err) {
    throw new Error(
      `Cannot reach FastAPI backend at http://127.0.0.1:8000 (${err.message}). Open http://127.0.0.1:8000 directly after running: .venv\\Scripts\\python.exe -m uvicorn src.app:app --host 127.0.0.1 --port 8000`,
    )
  }

  throw new Error('Backend did not return JSON. Open http://127.0.0.1:8000 directly.')
}

// ---------------------------------------------------------------------------
// Navigation Tabs
// ---------------------------------------------------------------------------

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab
    document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b === btn))
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`))
    if (target === 'station' && !el('station-board-wrap').innerHTML) {
      loadStationBoard()
    }
  })
})

// ---------------------------------------------------------------------------
// Corridors & Journey Picker
// ---------------------------------------------------------------------------

async function loadCorridors() {
  const data = await fetchJson('/api/corridors')
  state.corridors = data.corridors || []
  renderCorridorPills()
  applyCorridorStations(state.activeCorridorId, true)
}

function renderCorridorPills() {
  el('corridor-pills').innerHTML = state.corridors
    .map(
      (c) =>
        `<button type="button" class="corridor-btn ${c.id === state.activeCorridorId ? 'active' : ''}" onclick="selectCorridor('${esc(c.id)}')">${esc(c.name)}</button>`,
    )
    .join('')
}

function applyCorridorStations(corridorId, autoSearch = false) {
  const corr = state.corridors.find((c) => c.id === corridorId) || state.corridors[0]
  if (!corr) return

  state.activeCorridorId = corr.id
  renderCorridorPills()

  const opts = corr.stations
    .map((s) => `<option value="${esc(s.code)}">${esc(s.code)} — ${esc(s.name)}</option>`)
    .join('')

  el('from-select').innerHTML = opts
  el('to-select').innerHTML = opts

  // Sensible defaults for each pilot corridor
  if (corr.id === 'HWH-ASN') {
    el('from-select').value = 'DGR'
    el('to-select').value = 'ASN'
    state.stationCode = 'ASN'
  } else {
    el('from-select').value = corr.stations[0].code
    el('to-select').value = corr.stations[corr.stations.length - 1].code
    state.stationCode = corr.stations[corr.stations.length - 1].code
  }

  el('station-code-input').value = state.stationCode
  el('station-quick-chips').innerHTML = corr.stations
    .map(
      (s) =>
        `<button type="button" class="chip ${s.code === state.stationCode ? 'active' : ''}" onclick="pickQuickStation('${esc(s.code)}')">${esc(s.code)} · ${esc(s.name)}</button>`,
    )
    .join('')

  if (autoSearch) {
    loadCorridorTrains(false)
  }
}

window.selectCorridor = (id) => {
  applyCorridorStations(id, true)
  if (el('tab-station').classList.contains('active')) {
    loadStationBoard()
  }
}

el('swap-btn').addEventListener('click', () => {
  const a = el('from-select').value
  el('from-select').value = el('to-select').value
  el('to-select').value = a
})

el('journey-form').addEventListener('submit', (e) => {
  e.preventDefault()
  loadCorridorTrains(false)
})

el('refresh-trains-btn').addEventListener('click', () => loadCorridorTrains(true))
el('nearby-toggle').addEventListener('change', () => loadCorridorTrains(false))

// ---------------------------------------------------------------------------
// Live Trains Between Stations + Fastest Summary
// ---------------------------------------------------------------------------

async function loadCorridorTrains(refresh = false) {
  const fromStn = el('from-select').value
  const toStn = el('to-select').value
  const includeNearby = el('nearby-toggle').checked

  const errBox = el('corridor-error')
  errBox.classList.add('hidden')
  el('fastest-card').classList.add('hidden')
  el('trains-table-wrap').innerHTML = `
    <div class="card muted">
      Fetching live NTES trains from <strong>${esc(fromStn)}</strong> to <strong>${esc(toStn)}</strong>...
    </div>
  `
  el('check-trains-btn').disabled = true

  try {
    const qs = new URLSearchParams({
      from_station: fromStn,
      to_station: toStn,
      include_nearby: includeNearby ? 'true' : 'false',
    })
    if (refresh) qs.set('refresh', 'true')
    const data = await fetchJson(`/api/trains?${qs}`)
    renderCorridorResults(data)
  } catch (err) {
    el('trains-table-wrap').innerHTML = ''
    errBox.textContent = err.message
    errBox.classList.remove('hidden')
  } finally {
    el('check-trains-btn').disabled = false
  }
}

function renderCorridorResults(data) {
  const nearbyText =
    data.nearby_count > 0
      ? `${data.nearby_count} city-group train${data.nearby_count > 1 ? 's' : ''} from ${data.nearby_stations.join(', ')} ${
          data.include_nearby ? 'shown' : 'filtered out'
        }`
      : 'Exact station match'
  el('nearby-meta').textContent = `${data.exact_count} exact trains · ${nearbyText}`

  const fastest = data.fastest_train
  if (fastest) {
    const card = el('fastest-card')
    card.className = 'fastest-card'
    card.innerHTML = `
      <div class="fastest-head">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span class="pill pill-ok">Current Fastest — Baseline</span>
            <span class="pill pill-brand mono">${esc(fastest.train_number)}</span>
            <strong style="font-size:17px;">${esc(fastest.train_name)}</strong>
            ${statusPill(fastest.status)}
            ${delayPill(fastest.delay_minutes, fastest.delay_label)}
          </div>
          <div class="muted" style="margin-top:4px;">
            Expected to reach <strong>${esc(fastest.drop_station)}</strong> earliest among live-checked boardable trains
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" onclick="openRouteDrawer('${esc(fastest.train_number)}', '${esc(fastest.start_date || '')}')">
          Inspect Route &amp; Pass-Throughs
        </button>
      </div>

      <div class="fastest-metrics">
        <div class="metric-box">
          <div class="metric-label">Current Position</div>
          <div class="metric-val">${esc(fastest.current_station || '--')}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Expected Boarding (${esc(fastest.boarding_station)})</div>
          <div class="metric-val mono">
            ${esc(fastest.expected_boarding_time)}
            ${fastest.expected_boarding_time !== fastest.scheduled_boarding_time ? `<span class="strike">${esc(fastest.scheduled_boarding_time)}</span>` : ''}
            <span class="pf-badge">PF ${esc(fastest.boarding_platform)}</span>
          </div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Expected Drop (${esc(fastest.drop_station)})</div>
          <div class="metric-val mono">
            ${esc(fastest.expected_drop_time)}
            ${fastest.expected_drop_time !== fastest.scheduled_drop_time ? `<span class="strike">${esc(fastest.scheduled_drop_time)}</span>` : ''}
            <span class="pf-badge">PF ${esc(fastest.drop_platform)}</span>
          </div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Duration &amp; Stops</div>
          <div class="metric-val mono">${esc(fastest.travel_time)}</div>
          <div class="muted">${fastest.pass_through_count} pass-through WTT stations</div>
        </div>
      </div>
    `
  }

  const rows = (data.trains || [])
    .map((t) => {
      const dim = t.already_departed_boarding ? 'row-dim' : ''
      return `
        <tr class="clickable ${dim}" onclick="openRouteDrawer('${esc(t.train_number)}', '${esc(t.start_date || '')}')">
          <td>
            <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
              <span class="pill pill-brand mono">${esc(t.train_number)}</span>
              <strong>${esc(t.train_name)}</strong>
              ${t.is_nearby_station ? `<span class="pill pill-warn">From ${esc(t.boarding_station)}</span>` : ''}
            </div>
            <div class="muted">${esc(t.train_type_desc || t.train_type)} · ${esc(t.days_of_run)}</div>
          </td>
          <td>
            ${statusPill(t.status)}
            ${t.already_departed_boarding ? '<div class="muted">Departed boarding</div>' : ''}
          </td>
          <td>${esc(t.current_station)}</td>
          <td>${delayPill(t.delay_minutes, t.delay_label)}</td>
          <td class="mono">
            <div><strong>${esc(t.expected_boarding_time)}</strong></div>
            ${t.expected_boarding_time !== t.scheduled_boarding_time ? `<div class="strike">${esc(t.scheduled_boarding_time)}</div>` : ''}
          </td>
          <td class="mono">
            <div><strong>${esc(t.expected_drop_time)}</strong></div>
            ${t.expected_drop_time !== t.scheduled_drop_time ? `<div class="strike">${esc(t.scheduled_drop_time)}</div>` : ''}
          </td>
          <td class="mono">
            <span class="pf-badge">PF ${esc(t.boarding_platform)}</span>
          </td>
        </tr>
      `
    })
    .join('')

  el('trains-table-wrap').innerHTML = `
    <div class="table-card">
      <div class="table-header">
        <div>
          <strong>Live Trains: ${esc(data.from_station)} → ${esc(data.to_station)}</strong>
          <span class="muted"> · Click any train row for full halts &amp; pass-through WTTSTNS</span>
        </div>
        <span class="muted">Live checked: ${data.live_checked_count} / ${(data.trains || []).length} trains</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Train No &amp; Name</th>
              <th>Status</th>
              <th>Current Station</th>
              <th>Signed Delay</th>
              <th>Boarding (Exp / Sch)</th>
              <th>Drop (Exp / Sch)</th>
              <th>PF</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="7" class="muted">No trains found for this station pair.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `
}

// ---------------------------------------------------------------------------
// Expandable Route & Pass-Through Drawer
// ---------------------------------------------------------------------------

window.openRouteDrawer = async (trainNo, startDate = '', refresh = false) => {
  state.drawerTrainNo = trainNo
  state.drawerStartDate = startDate
  el('drawer-backdrop').classList.remove('hidden')
  el('route-drawer').classList.remove('hidden')
  el('drawer-title').textContent = `Train ${trainNo}`
  el('drawer-sub').textContent = 'Fetching full NTES route & WTT pass-throughs...'
  el('drawer-body').innerHTML = '<div class="muted">Loading live status from NTES...</div>'

  try {
    const qs = new URLSearchParams()
    if (startDate) qs.set('start_date', startDate)
    if (refresh) qs.set('refresh', 'true')
    const queryStr = qs.toString() ? `?${qs}` : ''
    const data = await fetchJson(`/api/train/${encodeURIComponent(trainNo)}${queryStr}`)
    renderRouteDrawer(data)
  } catch (err) {
    el('drawer-body').innerHTML = `<div class="alert">${esc(err.message)}</div>`
  }
}

function renderRouteDrawer(d) {
  el('drawer-title').innerHTML = `<span class="mono">${esc(d.train_number)}</span> · ${esc(d.train_name)}`
  el('drawer-sub').textContent = `${d.source_name || d.source_code} → ${d.dest_name || d.dest_code} · Start: ${d.start_date}`

  const coachHtml = d.coach_position
    ? `
      <div class="card" style="padding:12px;">
        <div class="field-label" style="margin-bottom:6px;">Coach Position</div>
        <div class="coach-strip">
          ${d.coach_position
            .split('-')
            .filter(Boolean)
            .map((c) => `<span class="coach-pill mono">${esc(c)}</span>`)
            .join('')}
        </div>
      </div>
    `
    : ''

  const stopsHtml = (d.stops || [])
    .map((s) => {
      const isCur = s.code === d.current_station_code && d.status === 'Running'
      const cls = isCur ? 'current' : s.arrived ? 'done' : ''
      const wtt = s.pass_through || []
      const wttHtml =
        wtt.length > 0
          ? `
            <details style="margin-top:6px;">
              <summary class="muted" style="cursor:pointer;">${wtt.length} pass-through WTT stations</summary>
              <div class="wtt-list">
                ${wtt
                  .map(
                    (w) => `
                  <div class="wtt-row">
                    <span><strong class="mono">${esc(w.code)}</strong> ${esc(w.name)}</span>
                    <span class="mono">${w.distance_km} km · ${esc(w.scheduled_time)}</span>
                  </div>
                `,
                  )
                  .join('')}
              </div>
            </details>
          `
          : ''

      return `
        <div class="stop-item ${cls}">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
            <div>
              <strong class="mono">${esc(s.code)}</strong>
              <strong>${esc(s.name)}</strong>
              <span class="pf-badge mono">PF ${esc(s.platform)}</span>
              <span class="muted">${s.distance_km} km</span>
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              ${s.arrival_delay_min !== null ? delayPill(s.arrival_delay_min, s.arrival_delay_label) : ''}
            </div>
          </div>
          <div class="muted mono" style="margin-top:4px;">
            Arr: <strong>${esc(s.expected_arrival)}</strong> (Sch ${esc(s.scheduled_arrival)}) ·
            Dep: <strong>${esc(s.expected_departure)}</strong> (Sch ${esc(s.scheduled_departure)})
          </div>
          ${wttHtml}
        </div>
      `
    })
    .join('')

  el('drawer-body').innerHTML = `
    <div class="card" style="padding:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <div style="display:flex; gap:8px; align-items:center;">
          ${statusPill(d.status)}
          ${delayPill(d.delay_minutes, d.delay_label)}
        </div>
        <span class="muted">Updated: ${esc(d.last_updated || '--')}</span>
      </div>
      <div style="margin-top:8px; font-weight:600; font-size:14px;">${esc(d.status_summary)}</div>
      <div class="muted" style="margin-top:4px;">
        Distance: ${d.covered_distance_km} / ${d.total_distance_km} km
        ${d.next_station_code ? ` · Next halt: ${esc(d.next_station_name)} (${esc(d.next_station_code)})` : ''}
      </div>
    </div>

    ${d.alert_msg ? `<div class="alert">${esc(d.alert_msg)}</div>` : ''}
    ${coachHtml}

    <div class="card" style="padding:14px;">
      <div class="field-label" style="margin-bottom:10px;">Station-by-Station Route (${(d.stops || []).length} halts)</div>
      <div>${stopsHtml || '<div class="muted">No stops available.</div>'}</div>
    </div>
  `
}

function closeRouteDrawer() {
  el('drawer-backdrop').classList.add('hidden')
  el('route-drawer').classList.add('hidden')
}

el('drawer-close-btn').addEventListener('click', closeRouteDrawer)
el('drawer-backdrop').addEventListener('click', closeRouteDrawer)
el('drawer-refresh-btn').addEventListener('click', () => {
  if (state.drawerTrainNo) {
    openRouteDrawer(state.drawerTrainNo, state.drawerStartDate || '', true)
  }
})

// ---------------------------------------------------------------------------
// Live Station Board Tab
// ---------------------------------------------------------------------------

window.pickQuickStation = (code) => {
  state.stationCode = code
  el('station-code-input').value = code
  document.querySelectorAll('#station-quick-chips .chip').forEach((c) => {
    c.classList.toggle('active', c.textContent.startsWith(code + ' '))
  })
  loadStationBoard()
}

el('station-form').addEventListener('submit', (e) => {
  e.preventDefault()
  loadStationBoard(true)
})

async function loadStationBoard(refresh = false) {
  const code = (el('station-code-input').value || 'ASN').trim().toUpperCase()
  const hours = el('station-hours-select').value
  state.stationCode = code

  const errBox = el('station-error')
  errBox.classList.add('hidden')
  el('station-board-wrap').innerHTML = `<div class="card muted">Fetching live station board for ${esc(code)}...</div>`

  try {
    const qs = new URLSearchParams({ hours })
    if (refresh) qs.set('refresh', 'true')
    const data = await fetchJson(`/api/station/${encodeURIComponent(code)}?${qs}`)
    renderStationBoard(data)
  } catch (err) {
    el('station-board-wrap').innerHTML = ''
    errBox.textContent = err.message
    errBox.classList.remove('hidden')
  }
}

function renderStationBoard(d) {
  const rows = (d.trains || [])
    .map((t) => {
      const badge = t.cancelled
        ? '<span class="pill pill-bad">Cancelled</span>'
        : t.diverted
          ? '<span class="pill pill-warn">Diverted</span>'
          : t.departed
            ? '<span class="pill pill-ok">Departed</span>'
            : t.arrived
              ? '<span class="pill pill-brand">At Station</span>'
              : '<span class="pill pill-muted">Expected</span>'

      return `
        <tr class="clickable" onclick="openRouteDrawer('${esc(t.train_number)}', '${esc(t.start_date || '')}')">
          <td>
            <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
              <span class="pill pill-brand mono">${esc(t.train_number)}</span>
              <strong>${esc(t.train_name)}</strong>
            </div>
            <div class="muted">${esc(t.source)} → ${esc(t.destination)} · ${esc(t.train_type_desc || t.train_type)}</div>
          </td>
          <td class="mono">
            <div><strong>${esc(t.expected_arrival)}</strong></div>
            ${t.expected_arrival !== t.scheduled_arrival ? `<div class="strike">${esc(t.scheduled_arrival)}</div>` : ''}
          </td>
          <td class="mono">
            <div><strong>${esc(t.expected_departure)}</strong></div>
            ${t.expected_departure !== t.scheduled_departure ? `<div class="strike">${esc(t.scheduled_departure)}</div>` : ''}
          </td>
          <td>${delayPill(t.arrival_delay_min ?? t.departure_delay_min, t.arrival_delay_min !== null ? t.arrival_delay_label : t.departure_delay_label)}</td>
          <td class="mono"><span class="pf-badge">PF ${esc(t.platform)}</span></td>
          <td>${badge}</td>
        </tr>
      `
    })
    .join('')

  el('station-board-wrap').innerHTML = `
    <div class="table-card">
      <div class="table-header">
        <div>
          <strong>${esc(d.station_name)} (${esc(d.station_code)})</strong>
          <span class="muted"> · Click any train to view full live route</span>
        </div>
        <span class="muted">${d.count} trains</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Train</th>
              <th>Arr (Exp / Sch)</th>
              <th>Dep (Exp / Sch)</th>
              <th>Signed Delay</th>
              <th>PF</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="6" class="muted">No trains in this window.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `
}

// Boot
loadCorridors().catch((err) => {
  const errBox = el('corridor-error')
  errBox.textContent = err.message
  errBox.classList.remove('hidden')
})
