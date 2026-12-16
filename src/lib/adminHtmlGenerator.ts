export function generateAdminPanelHtml(defaultServerUrl = ''): string {
  const safeDefaultUrl = (defaultServerUrl || '').trim().replace(/\/+$/, '');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>PredictorBot Admin Panel</title>
  <style>
    :root {
      --bg: #f1f5f9;
      --surface: #ffffff;
      --ink: #0f172a;
      --muted: #64748b;
      --border: #e2e8f0;
      --brand: #0284c7;
      --brand-dark: #0369a1;
      --green: #16a34a;
      --green-dark: #15803d;
      --red: #dc2626;
      --amber: #d97706;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--ink);
      padding-bottom: 76px;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 30;
      background: #0f172a;
      color: #fff;
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.16);
    }
    .brand-title { font-size: 15px; font-weight: 700; line-height: 1.2; }
    .brand-sub { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .header-actions { display: flex; align-items: center; gap: 6px; }
    .status-dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #94a3b8;
      margin-right: 4px;
    }
    .status-dot.online { background: #22c55e; }
    .status-dot.offline { background: #ef4444; }
    .icon-btn {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .icon-btn:active { opacity: 0.8; }
    main { max-width: 720px; margin: 0 auto; padding: 12px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin-bottom: 12px;
    }
    .kpi {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px;
      text-align: center;
    }
    .kpi-num { font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .kpi-lbl { font-size: 11px; color: var(--muted); margin-top: 2px; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
      margin-bottom: 12px;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
    }
    .card-title { font-size: 15px; font-weight: 700; margin: 0 0 4px; }
    .card-sub { font-size: 12px; color: var(--muted); margin: 0 0 12px; line-height: 1.4; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .pill-row { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 10px; }
    .pill {
      border: 1px solid var(--border);
      background: #fff;
      color: #475569;
      border-radius: 9px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
    }
    .pill.active { background: var(--brand); border-color: var(--brand); color: #fff; }
    .badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
    }
    .b-pending { background: #fef3c7; color: #b45309; }
    .b-approved { background: #dcfce7; color: #15803d; }
    .b-rejected { background: #fee2e2; color: #b91c1c; }
    .b-tg { background: #e0f2fe; color: #0369a1; }
    .b-sim { background: #f1f5f9; color: #475569; }
    label.field { display: block; margin-bottom: 10px; }
    label.field span { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 4px; }
    input[type="text"], input[type="url"], input[type="number"], textarea, select {
      width: 100%;
      padding: 10px 11px;
      font-size: 14px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #f8fafc;
      color: var(--ink);
      font-family: inherit;
    }
    input:focus, textarea:focus, select:focus {
      outline: none;
      border-color: var(--brand);
      background: #fff;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      border: none;
      border-radius: 10px;
      padding: 10px 14px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary { background: var(--brand); color: #fff; }
    .btn-green { background: var(--green); color: #fff; }
    .btn-red { background: #fff; color: var(--red); border: 1px solid #fecaca; }
    .btn-ghost { background: #f1f5f9; color: #334155; border: 1px solid var(--border); }
    .btn-block { width: 100%; }
    .btn-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
    .shot-img {
      width: 100%;
      max-height: 240px;
      object-fit: contain;
      background: #f8fafc;
      border: 1px solid var(--border);
      border-radius: 10px;
      margin-top: 8px;
      cursor: zoom-in;
    }
    .utr-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      background: #f8fafc;
      border: 1px dashed #94a3b8;
      border-radius: 8px;
      padding: 8px 10px;
      margin-top: 8px;
      font-family: monospace;
      font-size: 13px;
      font-weight: 700;
    }
    .chat-box {
      max-height: 250px;
      overflow-y: auto;
      background: #f8fafc;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px;
      margin: 10px 0;
    }
    .turn { margin-bottom: 8px; font-size: 13px; line-height: 1.45; }
    .turn-c { color: #0f172a; }
    .turn-b { color: #334155; }
    .quick-chips { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 6px; }
    .chip {
      background: #e0f2fe;
      color: #0369a1;
      border: 1px solid #bae6fd;
      border-radius: 8px;
      padding: 5px 9px;
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
    }
    .bottom-nav {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 40;
      background: #fff;
      border-top: 1px solid var(--border);
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      height: 62px;
      box-shadow: 0 -2px 10px rgba(15, 23, 42, 0.06);
    }
    .nav-btn {
      background: transparent;
      border: none;
      color: var(--muted);
      font-size: 11px;
      font-weight: 600;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      cursor: pointer;
      position: relative;
    }
    .nav-btn.active { color: var(--brand); }
    .nav-ico { font-size: 16px; line-height: 1; }
    .nav-count {
      position: absolute;
      top: 5px;
      right: 14%;
      background: var(--red);
      color: #fff;
      font-size: 10px;
      font-weight: 800;
      padding: 1px 5px;
      border-radius: 999px;
    }
    .hidden { display: none !important; }
    .toast {
      position: fixed;
      bottom: 74px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 60;
      background: #0f172a;
      color: #fff;
      padding: 9px 14px;
      border-radius: 10px;
      font-size: 12px;
      font-weight: 600;
      max-width: 92vw;
      text-align: center;
      box-shadow: 0 6px 18px rgba(15, 23, 42, 0.25);
    }
    .modal {
      position: fixed;
      inset: 0;
      z-index: 70;
      background: rgba(15, 23, 42, 0.88);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal img { max-width: 100%; max-height: 86vh; border-radius: 10px; }
    .empty { text-align: center; padding: 26px 12px; color: var(--muted); font-size: 13px; }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="brand-title" id="hdrTitle">PredictorBot Admin</div>
      <div class="brand-sub">
        <span class="status-dot" id="connDot"></span>
        <span id="connText">Connecting...</span>
      </div>
    </div>
    <div class="header-actions">
      <button type="button" class="icon-btn" onclick="toggleSound()" id="soundBtn">Alert ON</button>
      <button type="button" class="icon-btn" onclick="refreshAll(true)">Refresh</button>
    </div>
  </header>

  <main>
    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-num" style="color: var(--amber)" id="kpiPending">0</div>
        <div class="kpi-lbl">Pending Pay</div>
      </div>
      <div class="kpi">
        <div class="kpi-num" style="color: var(--brand)" id="kpiTg">0</div>
        <div class="kpi-lbl">Telegram Users</div>
      </div>
      <div class="kpi">
        <div class="kpi-num" style="color: var(--green)" id="kpiApproved">0</div>
        <div class="kpi-lbl">Approved</div>
      </div>
    </div>

    <!-- TAB 1: PAYMENT APPROVALS -->
    <section id="tab-approvals">
      <div class="pill-row">
        <button type="button" class="pill active" onclick="setPayFilter('pending', this)">Pending</button>
        <button type="button" class="pill" onclick="setPayFilter('approved', this)">Approved</button>
        <button type="button" class="pill" onclick="setPayFilter('rejected', this)">Rejected</button>
        <button type="button" class="pill" onclick="setPayFilter('all', this)">All</button>
      </div>
      <div id="paymentsList"></div>
    </section>

    <!-- TAB 2: CUSTOMERS & DIRECT REPLY -->
    <section id="tab-leads" class="hidden">
      <div class="card" style="padding: 10px 12px;">
        <input type="text" id="leadSearch" placeholder="Customer naam, @username ya message search karein..." oninput="renderLeads()" />
        <div class="pill-row" style="margin-top: 8px; margin-bottom: 0;">
          <button type="button" class="pill active" onclick="setLeadFilter('telegram', this)">Live Telegram</button>
          <button type="button" class="pill" onclick="setLeadFilter('ready_to_buy', this)">QR Sent</button>
          <button type="button" class="pill" onclick="setLeadFilter('payment_pending', this)">Pay Pending</button>
          <button type="button" class="pill" onclick="setLeadFilter('approved', this)">Approved</button>
          <button type="button" class="pill" onclick="setLeadFilter('all', this)">All Chats</button>
        </div>
      </div>
      <div id="leadsList"></div>
      <div id="leadDetailCard" class="hidden"></div>
    </section>

    <!-- TAB 3: BROADCAST -->
    <section id="tab-broadcast" class="hidden">
      <div class="card">
        <h2 class="card-title">Telegram Broadcast (Offer / Alert)</h2>
        <p class="card-sub">Ek click me sabhi Telegram users ya sirf Unpaid leads ko Photo + Text + Link button bhejein.</p>
        <label class="field">
          <span>Kisko Bhejna Hai?</span>
          <select id="bcAudience">
            <option value="unpaid">Sirf Unpaid Leads (Jinhone abhi buy nahi kiya)</option>
            <option value="all">Sabhi Telegram Users</option>
            <option value="approved">Sirf Approved Customers (App Update)</option>
          </select>
        </label>
        <label class="field">
          <span>Message Text</span>
          <textarea id="bcText" rows="4" placeholder="Bhai aaj VIP Predictor par special offer chal raha hai..."></textarea>
        </label>
        <label class="field">
          <span>Image Upload (Optional)</span>
          <input type="file" id="bcImageFile" accept="image/png,image/jpeg,image/webp" onchange="readBcImage(this)" />
        </label>
        <div class="btn-grid2" style="margin-top: 0; margin-bottom: 10px;">
          <label class="field" style="margin:0;">
            <span>Button Name (Optional)</span>
            <input type="text" id="bcLinkLabel" placeholder="Join Channel / Buy Now" />
          </label>
          <label class="field" style="margin:0;">
            <span>Button Link URL (Optional)</span>
            <input type="url" id="bcLinkUrl" placeholder="https://t.me/..." />
          </label>
        </div>
        <div class="btn-grid2">
          <button type="button" class="btn btn-ghost" onclick="sendBroadcast(true)">Test Owner Telegram</button>
          <button type="button" class="btn btn-primary" onclick="sendBroadcast(false)">Send Broadcast</button>
        </div>
      </div>
      <div id="bcHistory"></div>
    </section>

    <!-- TAB 4: QUICK PLANS, UPI & APP LINK -->
    <section id="tab-settings" class="hidden">
      <div class="card">
        <h2 class="card-title">UPI, App Link &amp; Seller Settings</h2>
        <p class="card-sub">Yahan badlaav karke Save dabayein — live bot turant update ho jayega.</p>
        <label class="field">
          <span>Bot Name</span>
          <input type="text" id="cfgBotName" />
        </label>
        <label class="field">
          <span>UPI ID (QR &amp; Pay Now Button ke liye)</span>
          <input type="text" id="cfgUpiId" placeholder="yourname@okaxis" />
        </label>
        <label class="field">
          <span>App Download Link (Approval ke baad automatic jata hai)</span>
          <input type="url" id="cfgAppUrl" placeholder="https://..." />
        </label>
        <label class="field">
          <span>App Delivery Message</span>
          <textarea id="cfgAppMsg" rows="2"></textarea>
        </label>
        <label class="field">
          <span>Owner Telegram @Handle</span>
          <input type="text" id="cfgOwnerHandle" />
        </label>
        <label class="field">
          <span>Discount Policy / Bargaining Rule</span>
          <textarea id="cfgDiscount" rows="2"></textarea>
        </label>
        <button type="button" class="btn btn-primary btn-block" onclick="saveBasicConfig()">Save &amp; Sync Live Bot</button>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom: 10px;">
          <h3 class="card-title" style="margin:0;">Active Plans</h3>
          <button type="button" class="btn btn-ghost" style="padding: 6px 10px; font-size: 12px;" onclick="addNewPlan()">+ Add Plan</button>
        </div>
        <div id="plansEditor"></div>
      </div>
    </section>

    <!-- TAB 5: SERVER, VERCEL / RENDER CHECK & WEBHOOK -->
    <section id="tab-server" class="hidden">
      <div class="card">
        <h2 class="card-title">Bot Server Connection (Vercel / Render URL)</h2>
        <p class="card-sub">Apna live server link yahan daalein (jaise https://your-app.onrender.com ya Vercel URL). HopWeb app isi server se live requests fetch karega.</p>
        <label class="field">
          <span>Server Base URL</span>
          <input type="url" id="serverUrlInput" placeholder="https://your-bot-server.onrender.com" />
        </label>
        <div class="btn-grid2">
          <button type="button" class="btn btn-primary" onclick="saveServerUrl()">Connect &amp; Test</button>
          <button type="button" class="btn btn-ghost" onclick="runFollowupsNow()">Send QR Follow-ups</button>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">Live Server Health &amp; 24/7 Webhook</h2>
        <div id="serverHealthBox" style="font-size: 13px; color: #334155; line-height: 1.6;">Checking...</div>
        <div style="margin-top: 12px;">
          <button type="button" class="btn btn-green btn-block" onclick="enableWebhookHere()">Enable 24/7 Webhook on This URL</button>
        </div>
        <p style="font-size: 11px; color: var(--muted); margin: 10px 0 0; line-height: 1.45;">
          <strong>Important:</strong> Agar aapne Vercel par deploy kiya hai, to upar Webhook ON karna zaroori hai — bina Webhook ke Vercel par background polling sleep ho jati hai. Sabse best 24/7 free hosting ke liye Render.com + UptimeRobot (/health) use karein.
        </p>
      </div>
    </section>
  </main>

  <nav class="bottom-nav">
    <button type="button" class="nav-btn active" onclick="switchTab('approvals', this)">
      <span class="nav-ico">&#9989;</span>
      <span>Requests</span>
      <span class="nav-count hidden" id="navPendingBadge">0</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('leads', this)">
      <span class="nav-ico">&#128172;</span>
      <span>Chats</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('broadcast', this)">
      <span class="nav-ico">&#128227;</span>
      <span>Broadcast</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('settings', this)">
      <span class="nav-ico">&#128179;</span>
      <span>Plans/UPI</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('server', this)">
      <span class="nav-ico">&#9881;</span>
      <span>Server</span>
    </button>
  </nav>

  <div id="imgModal" class="modal hidden" onclick="this.classList.add('hidden')">
    <img id="modalImg" src="" alt="Screenshot Preview" />
  </div>
  <div id="toast" class="toast hidden"></div>

  <script>
    const DEFAULT_SERVER_URL = ${JSON.stringify(safeDefaultUrl)};
    const STORAGE_URL_KEY = 'predictor_admin_server_url_v1';

    let SERVER_URL = '';
    if (localStorage.getItem(STORAGE_URL_KEY)) {
      SERVER_URL = localStorage.getItem(STORAGE_URL_KEY).replace(/\\/+$/, '');
    } else if (location.protocol === 'http:' || location.protocol === 'https:') {
      SERVER_URL = location.origin.replace(/\\/+$/, '');
    } else {
      SERVER_URL = DEFAULT_SERVER_URL;
    }

    let state = {
      payments: [],
      leads: [],
      broadcasts: [],
      config: null,
      status: null,
      health: null,
      payFilter: 'pending',
      leadFilter: 'telegram',
      selectedLeadId: null,
      bcImageDataUrl: '',
      soundOn: true,
      knownPendingIds: new Set(),
      firstLoadDone: false
    };

    function esc(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function resolveMediaUrl(u) {
      if (!u) return '';
      if (u.startsWith('data:') || u.startsWith('http://') || u.startsWith('https://')) return u;
      return (SERVER_URL || '') + (u.startsWith('/') ? u : '/' + u);
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
    }

    function playAlertTone() {
      if (!state.soundOn) return;
      try {
        if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.18);
      } catch (e) {}
    }

    function toggleSound() {
      state.soundOn = !state.soundOn;
      document.getElementById('soundBtn').textContent = state.soundOn ? 'Alert ON' : 'Alert OFF';
      showToast(state.soundOn ? 'New payment alert sound ON' : 'Alert sound muted');
    }

    async function api(path, opts) {
      if (!SERVER_URL) throw new Error('Pehle Server tab me apna live Server URL save karein.');
      const res = await fetch(SERVER_URL + path, {
        ...(opts || {}),
        headers: {
          'Content-Type': 'application/json',
          ...((opts && opts.headers) || {})
        }
      });
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch (e) { throw new Error('Server ne valid JSON nahi diya (' + res.status + ').'); }
      if (!res.ok) throw new Error(data.error || ('Request failed: ' + res.status));
      return data;
    }

    function switchTab(tab, btn) {
      ['approvals', 'leads', 'broadcast', 'settings', 'server'].forEach(t => {
        document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
      });
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      if (btn) btn.classList.add('active');
    }

    function setPayFilter(f, btn) {
      state.payFilter = f;
      btn.parentElement.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      renderPayments();
    }

    function setLeadFilter(f, btn) {
      state.leadFilter = f;
      btn.parentElement.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      renderLeads();
    }

    function fmtTime(iso) {
      try {
        return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      } catch (e) { return ''; }
    }

    function copyText(txt) {
      if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
      showToast('Copied: ' + txt);
    }

    function zoomImage(url) {
      document.getElementById('modalImg').src = url;
      document.getElementById('imgModal').classList.remove('hidden');
    }

    async function reviewPay(id, decision) {
      try {
        const res = await api('/api/bot/payments/' + encodeURIComponent(id) + '/review', {
          method: 'POST',
          body: JSON.stringify({ decision })
        });
        if (res.request) {
          state.payments = state.payments.map(p => p.id === id ? res.request : p);
        }
        showToast(decision === 'approved' ? 'Approved! App customer ko bhej diya gaya.' : 'Rejected! Customer ko bata diya gaya.');
        await refreshAll(false);
      } catch (err) {
        showToast(err.message);
      }
    }

    function renderPayments() {
      const box = document.getElementById('paymentsList');
      const items = state.payments.filter(p => state.payFilter === 'all' || p.status === state.payFilter);
      if (!items.length) {
        box.innerHTML = '<div class="card empty">Abhi is filter me koi payment request nahi hai.</div>';
        return;
      }
      box.innerHTML = items.map(p => {
        const badgeCls = p.status === 'approved' ? 'b-approved' : p.status === 'rejected' ? 'b-rejected' : 'b-pending';
        const shot = resolveMediaUrl(p.screenshotUrl);
        return '<div class="card">' +
          '<div class="row-between">' +
            '<div><strong>' + esc(p.customerName) + '</strong> <span style="font-size:12px;color:#64748b">' + esc(p.customerHandle) + '</span>' +
            '<div style="font-size:12px;color:#334155;margin-top:2px;">Plan: <b>' + esc(p.planTitle || 'Plan') + '</b> &middot; ' + esc(fmtTime(p.createdAt)) + '</div></div>' +
            '<span class="badge ' + badgeCls + '">' + esc(p.status.toUpperCase()) + '</span>' +
          '</div>' +
          (p.utrNumber ? '<div class="utr-box"><span>UTR: ' + esc(p.utrNumber) + '</span><button type="button" class="pill" onclick="copyText(' + esc(JSON.stringify(p.utrNumber)) + ')">Copy UTR</button></div>' : '') +
          (shot ? '<img class="shot-img" src="' + esc(shot) + '" onclick="zoomImage(' + esc(JSON.stringify(shot)) + ')" alt="Screenshot" />' : '') +
          (p.status === 'pending'
            ? '<div class="btn-grid2">' +
                '<button type="button" class="btn btn-red" onclick="reviewPay(' + esc(JSON.stringify(p.id)) + ', &quot;rejected&quot;)">Reject</button>' +
                '<button type="button" class="btn btn-green" onclick="reviewPay(' + esc(JSON.stringify(p.id)) + ', &quot;approved&quot;)">Approve &amp; Send App</button>' +
              '</div>'
            : '') +
        '</div>';
      }).join('');
    }

    function renderLeads() {
      const q = (document.getElementById('leadSearch').value || '').trim().toLowerCase();
      const box = document.getElementById('leadsList');
      const items = state.leads.filter(l => {
        if (state.leadFilter === 'telegram' && l.channel !== 'telegram') return false;
        if (['ready_to_buy', 'payment_pending', 'approved'].includes(state.leadFilter) && l.status !== state.leadFilter) return false;
        if (q && !(l.customerName + ' ' + l.customerHandle + ' ' + l.lastMessage + ' ' + l.interestedPlan).toLowerCase().includes(q)) return false;
        return true;
      });
      if (!items.length) {
        box.innerHTML = '<div class="card empty">Koi customer chat nahi mili.</div>';
        return;
      }
      box.innerHTML = items.map(l => {
        const chBadge = l.channel === 'telegram' ? '<span class="badge b-tg">Telegram</span>' : '<span class="badge b-sim">Test</span>';
        const stBadge = l.isBlocked ? '<span class="badge b-rejected">Blocked</span>' : '<span class="badge b-sim">' + esc(l.status) + '</span>';
        return '<div class="card" style="cursor:pointer;" onclick="openLeadDetail(' + esc(JSON.stringify(l.id)) + ')">' +
          '<div class="row-between">' +
            '<div><strong>' + esc(l.customerName) + '</strong> <span style="font-size:12px;color:#64748b">' + esc(l.customerHandle) + '</span></div>' +
            '<div>' + chBadge + ' ' + stBadge + '</div>' +
          '</div>' +
          '<div style="font-size:12px;color:#0f172a;margin-top:6px;">' + esc(l.lastMessage) + '</div>' +
          '<div class="row-between" style="margin-top:6px;font-size:11px;color:#64748b;">' +
            '<span>Plan: <b>' + esc(l.interestedPlan || 'Chatting') + '</b></span>' +
            '<span>' + esc(String(l.messageCount || 1)) + ' msgs &middot; ' + esc(fmtTime(l.updatedAt)) + '</span>' +
          '</div>' +
        '</div>';
      }).join('');

      if (state.selectedLeadId) {
        renderLeadDetail(state.selectedLeadId);
      }
    }

    function openLeadDetail(id) {
      state.selectedLeadId = id;
      renderLeadDetail(id);
      document.getElementById('leadDetailCard').scrollIntoView({ behavior: 'smooth' });
    }

    function renderLeadDetail(id) {
      const lead = state.leads.find(l => l.id === id);
      const card = document.getElementById('leadDetailCard');
      if (!lead) { card.classList.add('hidden'); return; }
      card.classList.remove('hidden');
      const turns = Array.isArray(lead.transcript) ? lead.transcript : [];
      const quickTemplates = [
        'Bhai scanner par payment karke screenshot aur 12-digit UTR bhej do, turant app de dunga.',
        'Aaj special discount active hai, jaldi plan confirm kar lo bhai.',
        'Bhai payment verify ho gayi hai, app check kar lo!'
      ];
      card.className = 'card';
      card.innerHTML =
        '<div class="row-between">' +
          '<div><h3 class="card-title" style="margin:0;">' + esc(lead.customerName) + '</h3>' +
          '<div style="font-size:12px;color:#64748b;">' + esc(lead.customerHandle) + ' &middot; ' + esc(lead.interestedPlan || 'General') + '</div></div>' +
          '<button type="button" class="btn ' + (lead.isBlocked ? 'btn-green' : 'btn-red') + '" style="padding:7px 11px;font-size:12px;" onclick="toggleBlockLead(' + esc(JSON.stringify(lead.id)) + ', ' + (!lead.isBlocked) + ')">' + (lead.isBlocked ? 'Unblock' : 'Block User') + '</button>' +
        '</div>' +
        '<div class="chat-box">' +
          (turns.length
            ? turns.map(t => '<div class="turn ' + (t.role === 'customer' ? 'turn-c' : 'turn-b') + '"><b>' + (t.role === 'customer' ? 'Customer: ' : 'Bot: ') + '</b>' + esc(t.voiceTranscript || t.text) + '</div>').join('')
            : '<div style="font-size:12px;color:#64748b;">Last msg: ' + esc(lead.lastMessage) + '</div>') +
        '</div>' +
        '<div class="quick-chips">' +
          quickTemplates.map((tpl, idx) => '<button type="button" class="chip" onclick="useQuickReply(' + idx + ')">Quick Msg ' + (idx + 1) + '</button>').join('') +
        '</div>' +
        '<div style="display:flex;gap:8px;">' +
          '<input type="text" id="directReplyInput" placeholder="Telegram par seedha reply bhejein..." />' +
          '<button type="button" class="btn btn-primary" onclick="sendDirectReply(' + esc(JSON.stringify(lead.id)) + ')">Send</button>' +
        '</div>';
      window.__quickTemplates = quickTemplates;
    }

    function useQuickReply(idx) {
      const inp = document.getElementById('directReplyInput');
      if (inp && window.__quickTemplates) inp.value = window.__quickTemplates[idx] || '';
    }

    async function sendDirectReply(leadId) {
      const inp = document.getElementById('directReplyInput');
      const txt = (inp && inp.value || '').trim();
      if (!txt) return;
      try {
        const res = await api('/api/bot/leads/' + encodeURIComponent(leadId) + '/reply', {
          method: 'POST',
          body: JSON.stringify({ text: txt })
        });
        if (inp) inp.value = '';
        if (res.lead) {
          state.leads = state.leads.map(l => l.id === leadId ? res.lead : l);
          renderLeads();
        }
        showToast(res.deliveredToTelegram ? 'Telegram par message bhej diya gaya!' : 'Saved in chat history.');
      } catch (err) { showToast(err.message); }
    }

    async function toggleBlockLead(leadId, blocked) {
      try {
        const res = await api('/api/bot/leads/' + encodeURIComponent(leadId) + '/block', {
          method: 'POST',
          body: JSON.stringify({ blocked })
        });
        if (res.lead) {
          state.leads = state.leads.map(l => l.id === leadId ? res.lead : l);
          renderLeads();
        }
        showToast(blocked ? 'User blocked.' : 'User unblocked.');
      } catch (err) { showToast(err.message); }
    }

    function readBcImage(input) {
      const f = input.files && input.files[0];
      if (!f) { state.bcImageDataUrl = ''; return; }
      const r = new FileReader();
      r.onload = () => { state.bcImageDataUrl = typeof r.result === 'string' ? r.result : ''; };
      r.readAsDataURL(f);
    }

    async function sendBroadcast(testOnly) {
      const text = (document.getElementById('bcText').value || '').trim();
      const audience = document.getElementById('bcAudience').value;
      const linkLabel = (document.getElementById('bcLinkLabel').value || '').trim();
      const linkUrl = (document.getElementById('bcLinkUrl').value || '').trim();
      if (!text && !state.bcImageDataUrl) {
        showToast('Broadcast text ya image daalein.');
        return;
      }
      try {
        const res = await api('/api/bot/broadcast', {
          method: 'POST',
          body: JSON.stringify({ audience, text, linkLabel, linkUrl, imageDataUrl: state.bcImageDataUrl, testOnly })
        });
        showToast(testOnly ? 'Test broadcast aapke Telegram par gaya!' : 'Broadcast bhej diya gaya (' + (res.broadcast?.sentCount || 0) + ' sent)');
        await refreshAll(false);
      } catch (err) { showToast(err.message); }
    }

    function renderBroadcasts() {
      const box = document.getElementById('bcHistory');
      if (!state.broadcasts.length) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="card"><h3 class="card-title">Recent Broadcasts</h3>' +
        state.broadcasts.slice(0, 5).map(b =>
          '<div style="padding:8px 0;border-top:1px solid var(--border);font-size:12px;">' +
            '<b>' + esc(b.audience.toUpperCase()) + '</b> &middot; Sent: ' + esc(String(b.sentCount)) + '/' + esc(String(b.totalTargets)) +
            '<div style="color:#475569;margin-top:2px;">' + esc((b.text || '').slice(0, 120)) + '</div>' +
          '</div>'
        ).join('') + '</div>';
    }

    function populateConfigForm() {
      if (!state.config) return;
      const p = state.config.profile || {};
      document.getElementById('hdrTitle').textContent = (p.botName || 'PredictorBot') + ' Admin';
      document.getElementById('cfgBotName').value = p.botName || '';
      document.getElementById('cfgUpiId').value = p.upiId || '';
      document.getElementById('cfgAppUrl').value = p.appDownloadUrl || '';
      document.getElementById('cfgAppMsg').value = p.appDeliveryMessage || '';
      document.getElementById('cfgOwnerHandle').value = p.ownerTelegramHandle || '';
      document.getElementById('cfgDiscount').value = p.discountPolicy || '';
      renderPlansEditor();
    }

    function renderPlansEditor() {
      const box = document.getElementById('plansEditor');
      const plans = (state.config && state.config.plans) || [];
      box.innerHTML = plans.map((pl, idx) =>
        '<div style="padding:10px;border:1px solid var(--border);border-radius:10px;margin-bottom:8px;background:#f8fafc;">' +
          '<div class="btn-grid2" style="margin:0 0 6px;">' +
            '<input type="text" value="' + esc(pl.title) + '" onchange="updatePlanField(' + idx + ', &quot;title&quot;, this.value)" placeholder="Plan Title" />' +
            '<input type="number" value="' + esc(String(pl.priceInr)) + '" onchange="updatePlanField(' + idx + ', &quot;priceInr&quot;, Number(this.value))" placeholder="Price ₹" />' +
          '</div>' +
          '<div class="row-between">' +
            '<input type="text" style="width:55%;" value="' + esc(pl.duration) + '" onchange="updatePlanField(' + idx + ', &quot;duration&quot;, this.value)" placeholder="Duration" />' +
            '<label style="font-size:12px;font-weight:600;"><input type="checkbox" ' + (pl.active ? 'checked' : '') + ' onchange="updatePlanField(' + idx + ', &quot;active&quot;, this.checked)" /> Active</label>' +
            '<button type="button" class="pill" style="color:#dc2626;" onclick="removePlan(' + idx + ')">Del</button>' +
          '</div>' +
        '</div>'
      ).join('');
    }

    function updatePlanField(idx, key, val) {
      if (!state.config || !state.config.plans[idx]) return;
      state.config.plans[idx][key] = val;
    }

    function addNewPlan() {
      if (!state.config) return;
      state.config.plans.push({
        id: 'plan_' + Date.now(),
        title: 'New Plan',
        targetAudience: 'All Users',
        duration: '30 Days',
        priceInr: 499,
        features: ['Full Access'],
        highlighted: false,
        active: true,
        sortOrder: state.config.plans.length + 1
      });
      renderPlansEditor();
    }

    function removePlan(idx) {
      if (!state.config) return;
      state.config.plans.splice(idx, 1);
      renderPlansEditor();
    }

    async function saveBasicConfig() {
      if (!state.config) return;
      state.config.profile.botName = document.getElementById('cfgBotName').value.trim() || state.config.profile.botName;
      state.config.profile.upiId = document.getElementById('cfgUpiId').value.trim();
      state.config.profile.appDownloadUrl = document.getElementById('cfgAppUrl').value.trim();
      state.config.profile.appDeliveryMessage = document.getElementById('cfgAppMsg').value.trim();
      state.config.profile.ownerTelegramHandle = document.getElementById('cfgOwnerHandle').value.trim();
      state.config.profile.discountPolicy = document.getElementById('cfgDiscount').value.trim();
      try {
        await api('/api/bot/config', { method: 'POST', body: JSON.stringify(state.config) });
        showToast('Settings & Plans live bot par sync ho gaye!');
        await refreshAll(false);
      } catch (err) { showToast(err.message); }
    }

    function saveServerUrl() {
      const val = (document.getElementById('serverUrlInput').value || '').trim().replace(/\\/+$/, '');
      if (!val.startsWith('http')) {
        showToast('Valid https:// server URL daalein.');
        return;
      }
      SERVER_URL = val;
      localStorage.setItem(STORAGE_URL_KEY, val);
      refreshAll(true);
    }

    async function runFollowupsNow() {
      try {
        const res = await api('/api/bot/followups/run', { method: 'POST', body: '{}' });
        showToast('QR Follow-ups sent: ' + (res.sentCount || 0));
      } catch (err) { showToast(err.message); }
    }

    async function enableWebhookHere() {
      const target = (document.getElementById('serverUrlInput').value || SERVER_URL || '').trim();
      if (!target.startsWith('https://')) {
        showToast('Webhook ke liye https:// URL zaroori hai.');
        return;
      }
      try {
        await api('/api/bot/webhook/enable', { method: 'POST', body: JSON.stringify({ baseUrl: target }) });
        showToast('24/7 Webhook active ho gaya!');
        await refreshAll(false);
      } catch (err) { showToast(err.message); }
    }

    function renderServerHealth() {
      const box = document.getElementById('serverHealthBox');
      const dot = document.getElementById('connDot');
      const connText = document.getElementById('connText');
      if (!state.health || !state.status) {
        dot.className = 'status-dot offline';
        connText.textContent = 'Server Offline / URL Check Karein';
        box.innerHTML = '<span style="color:var(--red);font-weight:700;">Server connect nahi ho raha.</span> Upar sahi URL daalkar Connect dabayein.';
        return;
      }
      dot.className = 'status-dot online';
      connText.textContent = (state.status.connected ? (state.status.botUsername || 'Bot Live') : 'Connected') + ' · ' + (state.status.webhookEnabled ? 'Webhook 24/7' : 'Polling');
      box.innerHTML =
        '<div>Server: <b style="color:var(--green)">ONLINE</b> (Uptime: ' + esc(String(state.health.uptimeSeconds || 0)) + 's)</div>' +
        '<div>Telegram Bot: <b>' + esc(state.status.connected ? (state.status.botUsername || 'Connected') : 'Not Connected') + '</b></div>' +
        '<div>Mode: <b>' + (state.status.webhookEnabled ? '24/7 Auto-Wakeup Webhook' : 'Live Polling') + '</b></div>' +
        '<div>Messages Handled: <b>' + esc(String(state.status.handledTelegramMessages || 0)) + '</b></div>' +
        (state.status.webhookUrl ? '<div style="font-size:11px;color:#64748b;word-break:break-all;">Webhook: ' + esc(state.status.webhookUrl) + '</div>' : '');
    }

    function updateKpis() {
      const pending = state.payments.filter(p => p.status === 'pending');
      const tg = state.leads.filter(l => l.channel === 'telegram').length;
      const app = state.leads.filter(l => l.status === 'approved').length;
      document.getElementById('kpiPending').textContent = String(pending.length);
      document.getElementById('kpiTg').textContent = String(tg);
      document.getElementById('kpiApproved').textContent = String(app);
      const badge = document.getElementById('navPendingBadge');
      if (pending.length > 0) {
        badge.textContent = String(pending.length);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }

      if (state.firstLoadDone) {
        const hasNewPending = pending.some(p => !state.knownPendingIds.has(p.id));
        if (hasNewPending) {
          playAlertTone();
          showToast('Nayi Payment Approval Request aayi hai!');
        }
      }
      state.knownPendingIds = new Set(pending.map(p => p.id));
      state.firstLoadDone = true;
    }

    async function refreshAll(showConfirmToast) {
      try {
        const [health, status, pays, leads, bcs, cfg] = await Promise.all([
          api('/health'),
          api('/api/bot/status'),
          api('/api/bot/payments'),
          api('/api/bot/leads'),
          api('/api/bot/broadcasts'),
          state.config ? Promise.resolve(null) : api('/api/bot/config')
        ]);
        state.health = health;
        state.status = status;
        state.payments = pays.payments || [];
        state.leads = leads.leads || [];
        state.broadcasts = bcs.broadcasts || [];
        if (cfg && cfg.profile) {
          state.config = cfg;
          populateConfigForm();
        }
        updateKpis();
        renderPayments();
        renderLeads();
        renderBroadcasts();
        renderServerHealth();
        if (showConfirmToast) showToast('Live data refreshed!');
      } catch (err) {
        state.health = null;
        renderServerHealth();
        if (showConfirmToast) showToast(err.message);
      }
    }

    document.getElementById('serverUrlInput').value = SERVER_URL || '';
    refreshAll(false);
    setInterval(() => refreshAll(false), 10000);
  </script>
</body>
</html>`;
}
