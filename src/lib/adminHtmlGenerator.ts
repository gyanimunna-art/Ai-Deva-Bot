export function generateAdminPanelHtml(defaultServerUrl = ''): string {
  const safeDefaultUrl = (defaultServerUrl || '').trim().replace(/\/+$/, '');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Admin Console</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #F5F7FA;
      --sidebar: #FFFFFF;
      --surface: #FFFFFF;
      --surface-2: #F8FAFC;
      --surface-hover: #F1F5F9;
      --border: #E8ECF2;
      --border-strong: #D5DCE6;
      --ink: #172033;
      --ink-2: #334155;
      --muted: #64748B;
      --accent: #635BFF;
      --accent-hover: #4F46E5;
      --accent-soft: #EEF2FF;
      --accent-border: #C7D2FE;
      --blue: #3B82F6;
      --blue-soft: #EFF6FF;
      --blue-text: #1D4ED8;
      --blue-border: #BFDBFE;
      --green: #059669;
      --green-text: #047857;
      --green-dim: #ECFDF5;
      --green-border: #A7F3D0;
      --amber: #D97706;
      --amber-text: #B45309;
      --amber-dim: #FEF3C7;
      --amber-border: #FDE68A;
      --red: #DC2626;
      --red-text: #B91C1C;
      --red-dim: #FEF2F2;
      --red-border: #FECACA;
      --shadow-xs: 0 1px 2px rgba(15, 23, 42, 0.04);
      --shadow-sm: 0 1px 3px rgba(15, 23, 42, 0.05), 0 4px 14px rgba(15, 23, 42, 0.03);
      --shadow-lg: 0 14px 36px rgba(15, 23, 42, 0.12);
      --radius-sm: 8px;
      --radius: 12px;
      --radius-lg: 16px;
      --sidebar-w: 248px;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
      font-weight: 500;
      font-variant-numeric: lining-nums tabular-nums;
      font-feature-settings: "lnum" 1, "tnum" 1, "zero" 0, "ss01" 0;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    body { padding-bottom: 84px; min-height: 100vh; }
    h1, h2, h3, .display {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--ink);
    }
    /* Standard clean numeric glyphs — NO slashed or dotted zero */
    .mono, input, select, textarea, button, .kpi-val, .utr-val, .data-cell-val {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
      font-variant-numeric: lining-nums tabular-nums;
      font-feature-settings: "lnum" 1, "tnum" 1, "zero" 0, "ss01" 0;
    }
    button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    /* Top Header */
    header {
      position: sticky;
      top: 0;
      z-index: 40;
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      padding: 12px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .brand-mark {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: linear-gradient(135deg, #635BFF 0%, #3B82F6 100%);
      color: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 4px 12px rgba(99, 91, 255, 0.24);
    }
    .brand-title {
      font-size: 15px;
      font-weight: 700;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      letter-spacing: -0.015em;
    }
    .brand-sub {
      font-size: 12px;
      font-weight: 500;
      color: var(--muted);
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .conn-dot { width: 8px; height: 8px; border-radius: 50%; background: #94A3B8; flex-shrink: 0; }
    .conn-dot.online { background: var(--green); box-shadow: 0 0 0 3px rgba(5, 150, 105, 0.16); }
    .conn-dot.offline { background: var(--red); box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.15); }
    .hdr-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .hdr-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 38px;
      padding: 0 13px;
      border-radius: 9px;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      color: var(--ink-2);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      box-shadow: var(--shadow-xs);
      transition: all 0.16s ease;
    }
    .hdr-btn:hover { background: var(--surface-2); border-color: #CBD5E1; color: var(--ink); }
    .hdr-btn:active { transform: translateY(1px); }

    /* Main Workspace */
    main { max-width: 1080px; margin: 0 auto; padding: 18px 16px; }

    /* KPI Stat Cards */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      margin-bottom: 18px;
    }
    .kpi {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 16px;
      box-shadow: var(--shadow-sm);
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
    }
    .kpi:hover {
      transform: translateY(-1px);
      border-color: var(--border-strong);
      box-shadow: 0 8px 22px rgba(15, 23, 42, 0.06);
    }
    .kpi-body { min-width: 0; }
    .kpi-lbl {
      font-size: 12px;
      color: var(--muted);
      font-weight: 600;
      line-height: 1.3;
    }
    .kpi-val {
      font-size: 26px;
      font-weight: 700;
      margin-top: 6px;
      color: var(--ink);
      line-height: 1.1;
      letter-spacing: -0.025em;
    }
    .kpi-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .kpi-icon.amber { background: var(--amber-dim); color: var(--amber); border: 1px solid var(--amber-border); }
    .kpi-icon.blue { background: var(--blue-soft); color: var(--blue); border: 1px solid var(--blue-border); }
    .kpi-icon.green { background: var(--green-dim); color: var(--green); border: 1px solid var(--green-border); }
    @media (max-width: 520px) {
      .kpi-grid { gap: 8px; }
      .kpi { padding: 12px 11px; flex-direction: column-reverse; gap: 8px; }
      .kpi-icon { width: 32px; height: 32px; border-radius: 8px; }
      .kpi-val { font-size: 22px; margin-top: 3px; }
      .kpi-lbl { font-size: 11px; }
    }

    /* Cards */
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 20px;
      margin-bottom: 14px;
      box-shadow: var(--shadow-sm);
      transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .card-click { cursor: pointer; }
    .card-click:hover {
      border-color: var(--accent-border);
      box-shadow: 0 6px 20px rgba(99, 91, 255, 0.08);
    }
    .card-hdr { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    .card-title { font-size: 16px; font-weight: 700; margin: 0; color: var(--ink); letter-spacing: -0.015em; }
    .card-sub { font-size: 13px; font-weight: 500; color: var(--muted); margin: 4px 0 0; line-height: 1.5; }

    /* Segmented Filter Bars */
    .seg-bar {
      display: flex;
      gap: 4px;
      padding: 4px;
      background: #EDF1F6;
      border: 1px solid var(--border);
      border-radius: 11px;
      overflow-x: auto;
      margin-bottom: 14px;
      scrollbar-width: none;
    }
    .seg-bar::-webkit-scrollbar { display: none; }
    .seg-btn {
      flex: 1 0 auto;
      min-height: 36px;
      padding: 0 14px;
      border: 1px solid transparent;
      border-radius: 8px;
      background: transparent;
      color: var(--muted);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: all 0.16s ease;
    }
    .seg-btn:hover { color: var(--ink); }
    .seg-btn.active {
      background: #FFFFFF;
      color: var(--accent);
      border-color: var(--border);
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
    }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }

    /* Forms & Inputs */
    label.field { display: block; margin-bottom: 14px; }
    label.field > span {
      display: block;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink-2);
      margin-bottom: 6px;
    }
    input[type="text"], input[type="url"], input[type="number"], textarea, select {
      width: 100%;
      min-height: 44px;
      padding: 10px 13px;
      font-size: 13.5px;
      font-weight: 500;
      border: 1px solid var(--border-strong);
      border-radius: 10px;
      background: #FFFFFF;
      color: var(--ink);
      transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }
    input::placeholder, textarea::placeholder { color: #94A3B8; font-weight: 500; }
    input:focus, textarea:focus, select:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.14);
    }
    input[type="file"] {
      width: 100%;
      padding: 8px 10px;
      border: 1px dashed var(--border-strong);
      border-radius: 10px;
      background: var(--surface-2);
      color: var(--muted);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }
    input[type="file"]::file-selector-button {
      margin-right: 10px;
      padding: 7px 12px;
      border: 1px solid var(--accent-border);
      border-radius: 7px;
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
      font-size: 12px;
      cursor: pointer;
    }
    textarea { resize: vertical; line-height: 1.5; min-height: 80px; }

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      min-height: 44px;
      padding: 0 18px;
      border-radius: 10px;
      border: 1px solid transparent;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.16s ease;
    }
    .btn:active:not(:disabled) { transform: translateY(1px); }
    .btn-sm { min-height: 38px; padding: 0 13px; font-size: 12.5px; border-radius: 9px; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
    .btn-primary {
      background: var(--accent);
      color: #FFFFFF;
      font-weight: 600;
      box-shadow: 0 2px 6px rgba(99, 91, 255, 0.25);
    }
    .btn-primary:hover:not(:disabled) { background: var(--accent-hover); box-shadow: 0 4px 12px rgba(99, 91, 255, 0.30); }
    .btn-green {
      background: var(--green-dim);
      color: var(--green-text);
      border-color: var(--green-border);
      font-weight: 700;
    }
    .btn-green:hover:not(:disabled) { background: #D1FAE5; border-color: #6EE7B7; }
    .btn-red {
      background: var(--red-dim);
      color: var(--red-text);
      border-color: var(--red-border);
      font-weight: 600;
    }
    .btn-red:hover:not(:disabled) { background: #FEE2E2; border-color: #FCA5A5; }
    .btn-blue {
      background: var(--blue-soft);
      color: var(--blue-text);
      border-color: var(--blue-border);
      font-weight: 600;
    }
    .btn-blue:hover:not(:disabled) { background: #DBEAFE; border-color: #93C5FD; }
    .btn-ghost {
      background: #FFFFFF;
      color: var(--ink-2);
      border-color: var(--border-strong);
      box-shadow: var(--shadow-xs);
    }
    .btn-ghost:hover:not(:disabled) { background: var(--surface-2); border-color: #CBD5E1; color: var(--ink); }
    .btn-block { width: 100%; }

    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .grid-4 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
    @media (min-width: 640px) { .grid-4 { grid-template-columns: repeat(4, 1fr); } }
    @media (max-width: 440px) { .grid-2 { grid-template-columns: 1fr 1fr; gap: 8px; } }

    /* Payment Screenshot & Structured Details */
    .shot-wrap {
      position: relative;
      margin-top: 12px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
      cursor: zoom-in;
      transition: border-color 0.16s ease;
    }
    .shot-wrap:hover { border-color: var(--accent-border); }
    .shot-img {
      width: 100%;
      height: 260px;
      object-fit: contain;
      display: block;
    }
    .shot-zoom-tag {
      position: absolute;
      bottom: 10px;
      right: 10px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 6px 11px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.94);
      border: 1px solid var(--border-strong);
      color: var(--ink);
      font-size: 11.5px;
      font-weight: 600;
      box-shadow: var(--shadow-sm);
    }
    .utr-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 11px;
      padding: 12px 14px;
      margin-top: 12px;
    }
    .utr-val {
      font-size: 16px;
      font-weight: 700;
      color: var(--ink);
      letter-spacing: 0.02em;
      display: block;
      margin-top: 2px;
    }
    .pay-meta-grid {
      margin-top: 12px;
      border: 1px solid var(--border);
      border-radius: 11px;
      overflow: hidden;
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      background: #FFFFFF;
    }
    @media (min-width: 640px) { .pay-meta-grid { grid-template-columns: repeat(4, 1fr); } }
    .pay-meta-cell {
      padding: 10px 12px;
      border-right: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
    }
    @media (min-width: 640px) {
      .pay-meta-cell { border-bottom: none; }
      .pay-meta-cell:last-child { border-right: none; }
    }
    .meta-line { font-size: 12.5px; font-weight: 500; color: var(--muted); display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .data-cell-lbl {
      display: block;
      font-size: 11px;
      font-weight: 700;
      color: var(--muted);
      letter-spacing: 0.01em;
    }
    .data-cell-val {
      display: block;
      font-size: 13.5px;
      font-weight: 700;
      color: var(--ink);
      margin-top: 3px;
    }

    /* Status Badges */
    .status-txt {
      font-size: 12px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--surface-hover);
      color: var(--ink-2);
      white-space: nowrap;
    }
    .st-pending { background: var(--amber-dim); color: var(--amber-text); border: 1px solid var(--amber-border); }
    .st-approved { background: var(--green-dim); color: var(--green-text); border: 1px solid var(--green-border); }
    .st-rejected { background: var(--red-dim); color: var(--red-text); border: 1px solid var(--red-border); }
    .st-tg { background: var(--blue-soft); color: var(--blue-text); border: 1px solid var(--blue-border); }

    /* Chat Thread & Simulator */
    .chat-box {
      max-height: 290px;
      overflow-y: auto;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px;
      margin: 12px 0;
    }
    .turn {
      margin-bottom: 10px;
      padding: 9px 12px;
      border-radius: 10px;
      font-size: 13.5px;
      font-weight: 500;
      line-height: 1.5;
      border: 1px solid var(--border);
    }
    .turn-c { background: #FFFFFF; color: var(--ink); }
    .turn-b { background: var(--accent-soft); border-color: var(--accent-border); color: var(--ink); }
    .turn-role { font-size: 10.5px; font-weight: 700; color: var(--muted); display: block; margin-bottom: 3px; letter-spacing: 0.03em; }
    .quick-row { display: flex; gap: 7px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 10px; scrollbar-width: none; }
    .quick-row::-webkit-scrollbar { display: none; }
    .chip-btn {
      background: var(--blue-soft);
      color: var(--blue-text);
      border: 1px solid var(--blue-border);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      transition: all 0.16s ease;
    }
    .chip-btn:hover { background: #DBEAFE; border-color: #93C5FD; }

    /* Modern CSS Toggle Switches (keeps exact checkbox element & handler) */
    .toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      padding: 12px 0;
      border-bottom: 1px solid var(--border);
    }
    .toggle-row:last-child { border-bottom: none; }
    .toggle-row input[type="checkbox"] {
      appearance: none;
      -webkit-appearance: none;
      width: 44px !important;
      height: 24px !important;
      min-height: 24px !important;
      padding: 0 !important;
      border-radius: 999px;
      background: #CBD5E1;
      border: 1px solid #CBD5E1;
      position: relative;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.18s ease, border-color 0.18s ease;
    }
    .toggle-row input[type="checkbox"]::after {
      content: '';
      position: absolute;
      top: 2px;
      left: 2px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #FFFFFF;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
      transition: transform 0.18s ease;
    }
    .toggle-row input[type="checkbox"]:checked {
      background: var(--accent);
      border-color: var(--accent);
    }
    .toggle-row input[type="checkbox"]:checked::after {
      transform: translateX(20px);
    }

    /* Plan & Doubt Nested Rows */
    .plan-row-box, .doubt-row-box {
      padding: 14px;
      border: 1px solid var(--border);
      border-radius: 12px;
      margin-bottom: 10px;
      background: var(--surface-2);
      transition: border-color 0.16s ease;
    }
    .plan-row-box:hover, .doubt-row-box:hover { border-color: var(--border-strong); }
    .list-row {
      padding: 11px 0;
      border-top: 1px solid var(--border);
      font-size: 13px;
    }
    .list-row:first-child { border-top: none; padding-top: 2px; }
    .status-info-box {
      margin-top: 10px;
      padding: 12px 14px;
      border-radius: 11px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      font-size: 12.5px;
      color: var(--ink-2);
    }
    .notice-box {
      margin-top: 10px;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--red-dim);
      border: 1px solid var(--red-border);
      color: var(--red-text);
      font-size: 12.5px;
      font-weight: 500;
    }
    .kv-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 0;
      border-bottom: 1px solid var(--border);
      font-size: 13px;
    }
    .kv-row:last-of-type { border-bottom: none; }

    /* QR Box */
    .qr-box {
      width: 180px;
      height: 180px;
      background: #FFFFFF;
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      flex-shrink: 0;
      box-shadow: var(--shadow-xs);
    }
    .qr-box img { width: 100%; height: 100%; object-fit: contain; }

    /* Navigation: Mobile Bottom Bar / Desktop Crisp White Left Sidebar */
    .sidebar-brand, .sidebar-profile { display: none; }
    .bottom-nav {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 45;
      background: rgba(255, 255, 255, 0.96);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-top: 1px solid var(--border);
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      height: 66px;
      box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.04);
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
      gap: 4px;
      cursor: pointer;
      position: relative;
      padding: 6px 2px;
      transition: all 0.16s ease;
    }
    .nav-btn:hover { color: var(--ink); }
    .nav-btn.active { color: var(--accent); }
    .nav-btn.active::before {
      content: '';
      position: absolute;
      top: 0;
      left: 24%;
      right: 24%;
      height: 3px;
      border-radius: 0 0 4px 4px;
      background: var(--accent);
    }
    .nav-badge {
      position: absolute;
      top: 6px;
      right: 16%;
      min-width: 18px;
      height: 18px;
      padding: 0 5px;
      border-radius: 999px;
      background: var(--accent);
      color: #FFFFFF;
      font-size: 10.5px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 6px rgba(99, 91, 255, 0.3);
    }

    /* Desktop / Tablet Left Sidebar Layout */
    @media (min-width: 900px) {
      body { padding-bottom: 24px; padding-left: var(--sidebar-w); }
      header { padding: 14px 28px; }
      main { padding: 24px 28px; }
      .bottom-nav {
        top: 0;
        right: auto;
        bottom: 0;
        left: 0;
        width: var(--sidebar-w);
        height: 100vh;
        display: flex;
        flex-direction: column;
        align-items: stretch;
        justify-content: flex-start;
        padding: 18px 14px;
        gap: 4px;
        background: var(--sidebar);
        border-top: none;
        border-right: 1px solid var(--border);
        box-shadow: 2px 0 12px rgba(15, 23, 42, 0.025);
      }
      .sidebar-brand {
        display: flex;
        align-items: center;
        gap: 11px;
        padding: 6px 8px 18px;
        margin-bottom: 8px;
        border-bottom: 1px solid var(--border);
      }
      .sidebar-brand-title { font-size: 15px; font-weight: 700; color: var(--ink); letter-spacing: -0.02em; }
      .sidebar-brand-sub { font-size: 11.5px; font-weight: 500; color: var(--muted); }
      .nav-btn {
        flex-direction: row;
        justify-content: flex-start;
        gap: 12px;
        min-height: 44px;
        padding: 0 14px;
        border-radius: 10px;
        font-size: 13.5px;
        font-weight: 600;
        color: var(--ink-2);
      }
      .nav-btn:hover { background: var(--surface-hover); color: var(--ink); }
      .nav-btn.active {
        background: var(--accent-soft);
        color: var(--accent);
      }
      .nav-btn.active::before {
        top: 8px;
        bottom: 8px;
        left: -14px;
        right: auto;
        width: 4px;
        height: auto;
        border-radius: 0 4px 4px 0;
        background: var(--accent);
      }
      .nav-badge {
        position: static;
        margin-left: auto;
      }
      .sidebar-profile {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-top: auto;
        padding: 12px 10px 4px;
        border-top: 1px solid var(--border);
      }
      .avatar-circle {
        width: 34px;
        height: 34px;
        border-radius: 10px;
        background: var(--accent-soft);
        color: var(--accent);
        font-size: 13px;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
    }

    /* Utility, Modals, Toast, Simulator */
    .hidden { display: none !important; }
    .toast {
      position: fixed;
      bottom: 78px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 70;
      background: #FFFFFF;
      border: 1px solid var(--border-strong);
      color: var(--ink);
      padding: 11px 18px;
      border-radius: 12px;
      font-size: 13px;
      font-weight: 600;
      max-width: 92vw;
      text-align: center;
      box-shadow: var(--shadow-lg);
    }
    @media (min-width: 900px) { .toast { bottom: 26px; left: calc(50% + var(--sidebar-w) / 2); } }
    .modal {
      position: fixed;
      inset: 0;
      z-index: 80;
      background: rgba(241, 245, 249, 0.92);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 18px;
    }
    .modal-bar {
      width: 100%;
      max-width: 760px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      padding: 10px 14px;
      background: #FFFFFF;
      border: 1px solid var(--border);
      border-radius: 12px;
      color: var(--ink);
      font-size: 13.5px;
      font-weight: 700;
      box-shadow: var(--shadow-sm);
    }
    .modal img {
      max-width: 100%;
      max-height: 80vh;
      object-fit: contain;
      border-radius: 14px;
      border: 1px solid var(--border);
      background: #FFFFFF;
      box-shadow: var(--shadow-lg);
    }
    .empty {
      text-align: center;
      padding: 36px 16px;
      color: var(--muted);
      font-size: 13.5px;
      font-weight: 500;
    }
    .attach-note {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--accent-soft);
      border: 1px solid var(--accent-border);
      font-size: 12.5px;
      font-weight: 600;
      color: var(--accent);
      margin-bottom: 10px;
    }
    .sim-msg {
      padding: 10px 13px;
      border-radius: 11px;
      margin-bottom: 9px;
      font-size: 13.5px;
      font-weight: 500;
      line-height: 1.5;
      border: 1px solid var(--border);
    }
    .sim-c { background: #FFFFFF; color: var(--ink); }
    .sim-b { background: var(--accent-soft); border-color: var(--accent-border); color: var(--ink); }

    body.auth-locked > *:not(#authOverlay) { display: none !important; }
    .auth-overlay {
      position: fixed;
      inset: 0;
      z-index: 200;
      background: var(--bg);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
    }
    .auth-card {
      width: 100%;
      max-width: 390px;
      background: #FFFFFF;
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      box-shadow: var(--shadow-lg);
    }
    .auth-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: var(--accent-soft);
      color: var(--accent);
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 14px;
    }
    .auth-err {
      margin-top: 10px;
      padding: 9px 12px;
      border-radius: 9px;
      background: var(--red-dim);
      border: 1px solid var(--red-border);
      color: var(--red-text);
      font-size: 12.5px;
      font-weight: 600;
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition: none !important; animation: none !important; }
    }
  </style>
</head>
<body class="auth-locked">
  <div id="authOverlay" class="auth-overlay">
    <div class="auth-card">
      <div class="auth-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
      </div>
      <h2 id="authTitle" style="font-size:20px;font-weight:700;color:var(--ink);">Owner Panel Locked</h2>
      <p id="authDesc" style="font-size:13px;color:var(--muted);margin-top:6px;line-height:1.5;">Verifying security status...</p>
      <form id="authForm" onsubmit="submitOwnerAuth(event)" style="margin-top:16px;display:flex;flex-direction:column;gap:12px;">
        <div>
          <label id="authPassLbl" class="lbl" for="authPassInput">Owner Password</label>
          <input id="authPassInput" class="input" type="password" autocomplete="current-password" placeholder="Enter password" />
        </div>
        <div id="authConfirmWrap" class="hidden">
          <label class="lbl" for="authConfirmInput">Confirm Password</label>
          <input id="authConfirmInput" class="input" type="password" autocomplete="new-password" placeholder="Password dubara likhein" />
        </div>
        <div id="authErrBox" class="auth-err hidden"></div>
        <button id="authSubmitBtn" type="submit" class="btn btn-accent" style="width:100%;padding:11px 14px;">Unlock Control Panel</button>
      </form>
    </div>
  </div>
  <header>
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
      </div>
      <div style="min-width:0;">
        <div class="brand-title" id="hdrTitle">Admin Console</div>
        <div class="brand-sub">
          <span class="conn-dot" id="connDot"></span>
          <span id="connText">Connecting...</span>
        </div>
      </div>
    </div>
    <div class="hdr-actions">
      <button type="button" class="hdr-btn" onclick="toggleSound()" id="soundBtn">Alert ON</button>
      <button type="button" class="hdr-btn" onclick="refreshAll(true)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
        Sync
      </button>
      <button type="button" class="hdr-btn" onclick="logoutOwner()" title="Lock Panel">Lock</button>
    </div>
  </header>

  <main>
    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-body">
          <div class="kpi-lbl">Pending Verify</div>
          <div class="kpi-val mono" style="color: var(--amber-text)" id="kpiPending">0</div>
        </div>
        <div class="kpi-icon amber" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        </div>
      </div>
      <div class="kpi">
        <div class="kpi-body">
          <div class="kpi-lbl">Telegram Users</div>
          <div class="kpi-val mono" style="color: var(--blue-text)" id="kpiTg">0</div>
        </div>
        <div class="kpi-icon blue" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </div>
      </div>
      <div class="kpi">
        <div class="kpi-body">
          <div class="kpi-lbl">Approved Buyers</div>
          <div class="kpi-val mono" style="color: var(--green-text)" id="kpiApproved">0</div>
        </div>
        <div class="kpi-icon green" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        </div>
      </div>
    </div>

    <!-- TAB 1: PAYMENT APPROVALS -->
    <section id="tab-approvals">
      <div class="row-between" style="margin-bottom:12px;gap:8px;flex-wrap:wrap;">
        <div class="seg-bar" style="margin-bottom:0;flex:1;min-width:220px;">
          <button type="button" class="seg-btn active" onclick="setPayFilter('pending', this)">Pending</button>
          <button type="button" class="seg-btn" onclick="setPayFilter('approved', this)">Approved</button>
          <button type="button" class="seg-btn" onclick="setPayFilter('rejected', this)">Rejected</button>
          <button type="button" class="seg-btn" onclick="setPayFilter('all', this)">All Requests</button>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-ghost btn-sm" onclick="refreshAll(true)">Refresh</button>
          <button type="button" class="btn btn-red btn-sm" id="clearPayHistBtn" onclick="clearPayHistory()" title="Approved aur Rejected history hatayein (Pending safe rahega)">Clear History</button>
        </div>
      </div>
      <div id="paymentsList"></div>
    </section>

    <!-- TAB 2: CHATS, LIVE TEST & BROADCAST -->
    <section id="tab-chats" class="hidden">
      <div class="seg-bar">
        <button type="button" class="seg-btn active" onclick="switchChatSub('leads', this)">Customer Leads</button>
        <button type="button" class="seg-btn" onclick="switchChatSub('sim', this)">Live Bot Test</button>
        <button type="button" class="seg-btn" onclick="switchChatSub('broadcast', this)">Broadcast</button>
      </div>

      <!-- Sub 2A: Leads -->
      <div id="chat-sub-leads">
        <div class="card" style="padding: 12px;">
          <input type="text" id="leadSearch" placeholder="Search customer name, @handle, plan or message..." oninput="renderLeads()" />
          <div class="seg-bar" style="margin-top: 10px; margin-bottom: 0;">
            <button type="button" class="seg-btn active" onclick="setLeadFilter('telegram', this)">Live Telegram</button>
            <button type="button" class="seg-btn" onclick="setLeadFilter('all', this)">All Chats</button>
            <button type="button" class="seg-btn" onclick="setLeadFilter('ready_to_buy', this)">QR Sent</button>
            <button type="button" class="seg-btn" onclick="setLeadFilter('payment_pending', this)">Pay Pending</button>
            <button type="button" class="seg-btn" onclick="setLeadFilter('approved', this)">Approved</button>
            <button type="button" class="seg-btn" onclick="setLeadFilter('banned', this)">Banned</button>
          </div>
        </div>
        <div id="leadsList"></div>
        <div id="leadDetailCard" class="hidden"></div>
      </div>

      <!-- Sub 2B: Live Simulator Test -->
      <div id="chat-sub-sim" class="hidden">
        <div class="card">
          <div class="card-hdr">
            <div>
              <h2 class="card-title">Live Bot Reply Test</h2>
              <p class="card-sub">Train karne ke baad turant customer bankar test karein ki bot sahi plans aur style me jawab de raha hai ya nahi.</p>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" onclick="resetSimChat()">Reset Chat</button>
          </div>
          <div id="simFeed" class="chat-box" style="max-height: 310px;"></div>
          <div style="display:flex;gap:8px;">
            <input type="text" id="simInput" placeholder="Customer message likho (e.g. Plans batao)..." />
            <button type="button" class="btn btn-primary" id="simSendBtn" onclick="sendSimTest()">Send</button>
          </div>
        </div>
      </div>

      <!-- Sub 2C: Broadcast -->
      <div id="chat-sub-broadcast" class="hidden">
        <div class="card">
          <div class="card-hdr">
            <div>
              <h2 class="card-title">Telegram Broadcast</h2>
              <p class="card-sub">Sabhi Telegram users ya sirf Unpaid leads ko Photo, Text aur Link button ek click me bhejein.</p>
            </div>
          </div>
          <label class="field">
            <span>Target Audience</span>
            <select id="bcAudience">
              <option value="unpaid">All Unpaid Leads</option>
              <option value="qr_unpaid">QR Liya Par Pay Nahi Kiya</option>
              <option value="proof_askers">Proof Maanga Par Buy Nahi Kiya</option>
              <option value="pending">Payment Pending Review</option>
              <option value="approved">Approved Buyers Only</option>
              <option value="all">All Telegram Users</option>
            </select>
          </label>
          <label class="field">
            <span>Message Text</span>
            <textarea id="bcText" rows="4" placeholder="Aaj ke special offer ya update ka message likho..."></textarea>
          </label>
          <label class="field">
            <span>Photo Attachment (Optional)</span>
            <input type="file" id="bcImageFile" accept="image/png,image/jpeg,image/webp" onchange="readBcImage(this)" />
          </label>
          <div class="grid-2" style="margin-bottom: 12px;">
            <label class="field" style="margin:0;">
              <span>Button Label</span>
              <input type="text" id="bcLinkLabel" placeholder="Join Channel" />
            </label>
            <label class="field" style="margin:0;">
              <span>Button URL</span>
              <input type="url" id="bcLinkUrl" placeholder="https://t.me/..." />
            </label>
          </div>
          <div class="grid-2">
            <button type="button" class="btn btn-ghost" onclick="sendBroadcast(true)">Test Owner</button>
            <button type="button" class="btn btn-primary" onclick="sendBroadcast(false)">Send Targeted</button>
          </div>
        </div>

        <div class="card">
          <div class="card-hdr">
            <div>
              <h2 class="card-title">Offer / Discount Codes</h2>
              <p class="card-sub">Codes jaise SAVE50 (₹50 off) banao — customer chat me code bhejne par exact discount apply ho jata hai.</p>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" onclick="addOfferCodeRow()">+ Add Code</button>
          </div>
          <div id="offerCodesEditor"></div>
          <button type="button" class="btn btn-primary btn-block" style="margin-top:10px;" onclick="saveOfferCodesLive()">Save Offer Codes Live</button>
        </div>

        <div id="bcHistory"></div>
      </div>
    </section>

    <!-- TAB 3: TRAIN BOT (AI ENGINEER + VIDEO + VOICE + SCREENSHOT + RULES + DOUBTS) -->
    <section id="tab-train" class="hidden">
      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">AI Bot Engineer (Train &amp; Modify Live Bot)</h2>
            <p class="card-sub">Chat Video, Screenshot, Voice Note ya Text instruction bhejein — AI seedha aapka live bot update karega.</p>
          </div>
        </div>

        <div class="seg-bar">
          <button type="button" class="seg-btn active" onclick="setTrainMode('auto', this)">AI Change</button>
          <button type="button" class="seg-btn" onclick="setTrainMode('customer_chat_example', this)">Chat Video / Example</button>
          <button type="button" class="seg-btn" onclick="setTrainMode('bot_mistake_fix', this)">Fix Bot Mistake</button>
        </div>

        <div class="quick-row">
          <button type="button" class="chip-btn" onclick="fillTrainPrompt('Sirf mere active plans hi customer ko batana, purane default plans mat bolna.')">Only Active Plans Rule</button>
          <button type="button" class="chip-btn" onclick="fillTrainPrompt('Customer agar scam ya loss ka bole to pehle trust dilao aur sabse chhota plan suggest karo.')">Trust &amp; Small Plan</button>
          <button type="button" class="chip-btn" onclick="fillTrainPrompt('Discount maange to politely bolo ki rates fixed hain.')">Fixed Price Rule</button>
        </div>

        <div id="trainAttachPreview" class="hidden"></div>

        <label class="field">
          <span>Instruction / Note</span>
          <textarea id="trainMsgInput" rows="3" placeholder="Likho bot ko kya change karna hai ya video/screenshot ke baare me note likho..."></textarea>
        </label>

        <input type="file" id="trainImgFile" class="hidden" accept="image/png,image/jpeg,image/webp" onchange="onTrainFile(this, 'image')" />
        <input type="file" id="trainVidFile" class="hidden" accept="video/mp4,video/webm,video/quicktime" onchange="onTrainFile(this, 'video')" />
        <input type="file" id="trainAudFile" class="hidden" accept="audio/*" onchange="onTrainFile(this, 'audio')" />

        <div class="grid-4" style="margin-bottom: 10px;">
          <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('trainVidFile').click()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect width="15" height="14" x="1" y="5" rx="2" ry="2"/></svg>
            Video
          </button>
          <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('trainImgFile').click()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
            Photo
          </button>
          <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('trainAudFile').click()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
            Audio
          </button>
          <button type="button" class="btn btn-primary btn-sm" id="trainSendBtn" onclick="submitAiTrain()">
            Apply Live
          </button>
        </div>

        <div id="trainReplyBox" class="hidden"></div>
      </div>

      <!-- Behavior Switches & Guides -->
      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Automation Rules &amp; Post-Approval Guides</h2>
            <p class="card-sub">Payment lock, UTR verification, spam guard aur App dene ke baad ke rules control karein.</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" onclick="saveBehaviorRules()">Save Rules</button>
        </div>
        <div id="behaviorSwitches"></div>
        <div style="margin-top: 12px;">
          <label class="field">
            <span>Post-Approval Hosting Guide</span>
            <textarea id="ruleHostingGuide" rows="3"></textarea>
          </label>
          <label class="field" style="margin-bottom:0;">
            <span>Post-Approval License Key Guide</span>
            <textarea id="ruleLicenseGuide" rows="3"></textarea>
          </label>
        </div>
      </div>

      <!-- Customer Doubts Q&A -->
      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Verified Q&amp;A Answers</h2>
            <p class="card-sub">Customer ke common sawalon ke exact jawab yahan add ya remove karein.</p>
          </div>
        </div>
        <label class="field">
          <span>Customer Sawal</span>
          <input type="text" id="newDoubtQ" placeholder="e.g. Real hai ya fake?" />
        </label>
        <label class="field">
          <span>Bot ka Jawab</span>
          <textarea id="newDoubtA" rows="2" placeholder="Natural Hinglish jawab likhein..."></textarea>
        </label>
        <button type="button" class="btn btn-ghost btn-block" style="margin-bottom: 12px;" onclick="addDoubtItem()">Add Q&amp;A Answer</button>
        <div id="doubtsList"></div>
      </div>

      <!-- Training History -->
      <div class="card">
        <h3 class="card-title" style="margin-bottom: 8px;">Recent Training Logs</h3>
        <div id="trainLogsList"></div>
      </div>
    </section>

    <!-- TAB 4: PLANS, UPI & QR SCANNER -->
    <section id="tab-plans" class="hidden">
      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">UPI QR Scanner Image</h2>
            <p class="card-sub">Jab customer plan confirm karega to yahi QR photo Telegram par bheji jayegi.</p>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
          <div class="qr-box">
            <img id="qrPreviewImg" src="" alt="QR Scanner Preview" />
          </div>
          <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:8px;">
            <input type="file" id="qrUploadFile" class="hidden" accept="image/png,image/jpeg,image/webp" onchange="uploadScannerFile(this)" />
            <button type="button" class="btn btn-primary btn-sm" onclick="document.getElementById('qrUploadFile').click()">Upload Custom QR</button>
            <button type="button" class="btn btn-ghost btn-sm" onclick="resetScannerImage()">Reset Default QR</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Seller Profile, UPI &amp; App Link</h2>
            <p class="card-sub">Badlaav karke neeche Sync Live Bot dabayein.</p>
          </div>
        </div>
        <div class="grid-2">
          <label class="field">
            <span>Bot Name</span>
            <input type="text" id="cfgBotName" />
          </label>
          <label class="field">
            <span>Reply Language</span>
            <select id="cfgLang">
              <option value="hinglish">Hinglish</option>
              <option value="hindi">Hindi</option>
              <option value="english">English</option>
            </select>
          </label>
        </div>
        <label class="field">
          <span>Product Name</span>
          <input type="text" id="cfgProductName" />
        </label>
        <div class="grid-2">
          <label class="field">
            <span>Primary UPI ID</span>
            <input type="text" id="cfgUpiId" placeholder="yourname@okaxis" />
          </label>
          <label class="field">
            <span>Backup UPI ID (Optional)</span>
            <input type="text" id="cfgBackupUpiId" placeholder="backup@oksbi" />
          </label>
        </div>
        <div class="row-between" style="background:var(--bg-2);border:1px solid var(--line);border-radius:10px;padding:9px 12px;margin:-4px 0 12px;gap:10px;">
          <div style="font-size:12px;color:var(--ink-2);line-height:1.35;">
            <strong style="color:var(--ink);">Active Payment UPI</strong>
            <div style="font-size:11px;color:var(--muted);">Payment fail hone par bot Backup UPI auto-suggest karega.</div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:700;color:var(--ink);white-space:nowrap;cursor:pointer;">
            <input type="checkbox" id="cfgUseBackupUpi" style="width:18px;height:18px;accent-color:var(--green-text);" />
            Use Backup
          </label>
        </div>
        <label class="field">
          <span>App Download Link (Approval ke baad auto-delivery)</span>
          <input type="url" id="cfgAppUrl" placeholder="https://..." />
        </label>
        <label class="field">
          <span>App Delivery Message</span>
          <textarea id="cfgAppMsg" rows="2"></textarea>
        </label>
        <div class="grid-2">
          <label class="field">
            <span>Owner Telegram @Handle</span>
            <input type="text" id="cfgOwnerHandle" placeholder="@owner_username" />
          </label>
          <label class="field">
            <span>Problem Support Admin @Username</span>
            <input type="text" id="cfgSupportAdminHandle" placeholder="@payment_admin" />
          </label>
        </div>
        <p style="font-size:11.5px;color:var(--ink-3);margin:-6px 0 12px;line-height:1.45;">
          Payment fail ya problem screenshot/message aane par bot turant is admin ko customer @username, screenshot aur IST date-time ke saath bhej dega. Direct DM ke liye ye admin ek baar bot par <b>/start</b> bhej de.
        </p>
        <label class="field">
          <span>Discount Policy / Bargaining Rule</span>
          <textarea id="cfgDiscount" rows="2"></textarea>
        </label>
        <label class="field">
          <span>Training Style Notes</span>
          <textarea id="cfgNotes" rows="3"></textarea>
        </label>
        <button type="button" class="btn btn-primary btn-block" onclick="saveBasicConfig()">Save &amp; Sync Live Bot</button>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Pricing Plans</h2>
            <p class="card-sub">Bot sirf Active plans aur prices hi customers ko batayega.</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" onclick="addNewPlan()">Add Plan</button>
        </div>
        <div id="plansEditor"></div>
        <button type="button" class="btn btn-primary btn-block" onclick="saveBasicConfig()">Save All Plans Live</button>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Game Proof Links</h2>
            <p class="card-sub">Har exact game name ke bagal me uska Telegram proof channel link dalein. Bot khud se koi game naam nahi batayega; app naam (jaise 1win) par exact game puchh kar hi sahi link bhejega.</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" onclick="addProofLink()">Add Games</button>
        </div>
        <div id="proofLinksEditor"></div>
        <button type="button" class="btn btn-primary btn-block" onclick="saveProofLinks()">Save Proof Links Live</button>
      </div>
    </section>

    <!-- TAB 5: SERVER & WEBHOOK -->
    <section id="tab-server" class="hidden">
      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Live Server Connection</h2>
            <p class="card-sub">Apna Render URL (e.g. https://ai-deva-bot.onrender.com) daalkar Connect karein.</p>
          </div>
        </div>
        <label class="field">
          <span>Server Base URL</span>
          <input type="url" id="serverUrlInput" placeholder="https://ai-deva-bot.onrender.com" />
        </label>
        <div class="grid-2">
          <button type="button" class="btn btn-primary" onclick="saveServerUrl()">Connect &amp; Sync</button>
          <button type="button" class="btn btn-ghost" onclick="runFollowupsNow()">Send QR Follow-ups</button>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title" style="margin-bottom: 10px;">Live Bot &amp; Server Health</h2>
        <div id="serverHealthBox" style="font-size: 13px; color: var(--ink-2); line-height: 1.7;">Checking...</div>
        <div style="margin-top: 14px;">
          <button type="button" class="btn btn-green btn-block" onclick="enableWebhookHere()">Enable 24/7 Webhook on This URL</button>
        </div>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Daily Sales &amp; Analytics Report</h2>
            <p class="card-sub">Aaj ki kamai, approved/rejected payments, blocked frauds aur top proof games.</p>
          </div>
        </div>
        <div id="analyticsBox" style="font-size: 13px; color: var(--ink-2); line-height: 1.65;">Loading analytics...</div>
        <div style="margin-top: 12px;">
          <button type="button" class="btn btn-primary btn-block" onclick="sendDailyReportNow()">Send Today Report to Telegram</button>
        </div>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Maintenance Mode &amp; Auto Follow-Ups</h2>
            <p class="card-sub">1-tap Pause mode, proof bhejne ke 1–2 min baad auto follow-up aur auto daily report time.</p>
          </div>
        </div>
        <label class="toggle-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;">
          <span style="font-size:13px;font-weight:600;color:var(--ink);">Maintenance / Auto-Pause Mode</span>
          <input type="checkbox" id="opsMaintenanceToggle" style="width:18px;height:18px;" />
        </label>
        <label class="field">
          <span>Pause Message (Customer Reply)</span>
          <textarea id="opsMaintenanceMsg" rows="2" placeholder="Bhai abhi booking paused hai, jaldi open hoga..."></textarea>
        </label>
        <label class="toggle-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;">
          <span style="font-size:13px;font-weight:600;color:var(--ink);">Proof Delivery Follow-Up (1–2 min baad)</span>
          <input type="checkbox" id="opsProofFollowToggle" style="width:18px;height:18px;" />
        </label>
        <div class="grid-2" style="margin-bottom:10px;">
          <label class="field" style="margin:0;">
            <span>Proof Follow-Up (Min)</span>
            <input type="number" step="0.5" min="1" max="10" id="opsProofFollowMin" placeholder="1.5" />
          </label>
          <label class="field" style="margin:0;">
            <span>Daily Report Hour (IST 0–23)</span>
            <input type="number" min="0" max="23" id="opsReportHour" placeholder="22" />
          </label>
        </div>
        <label class="toggle-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0 10px;">
          <span style="font-size:13px;font-weight:600;color:var(--ink);">Auto Daily Report on Telegram</span>
          <input type="checkbox" id="opsDailyReportToggle" style="width:18px;height:18px;" />
        </label>
        <button type="button" class="btn btn-green btn-block" onclick="saveOpsSettingsLive()">Save Ops Settings Live</button>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Permanent Ban List (Scammers)</h2>
            <p class="card-sub">Banned users ke message aur screenshots puri tarah ignore honge.</p>
          </div>
        </div>
        <div class="grid-2" style="margin-bottom:8px;">
          <input type="text" id="banInputId" placeholder="Telegram ID (e.g. 123456789)" />
          <input type="text" id="banInputNote" placeholder="Reason (optional)" />
        </div>
        <button type="button" class="btn btn-danger btn-block" style="margin-bottom:10px;" onclick="addPermanentBan()">Permanent Ban User</button>
        <div id="banListBox" style="font-size:12.5px;color:var(--ink-2);">No banned users.</div>
      </div>

      <div class="card">
        <div class="card-hdr">
          <div>
            <h2 class="card-title">Zero-Wipe Backup &amp; Auto-Restore</h2>
            <p class="card-sub">Agar Render API key change ya redeploy par server reset ho, to aapke Plans, QR Scanner, Doubts &amp; Training phone backup se turant restore ho jate hain.</p>
          </div>
        </div>
        <div id="backupStatusBox" style="font-size: 12px; color: var(--muted); margin-bottom: 12px; line-height: 1.6;">Checking backup...</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button type="button" class="btn btn-primary btn-block" onclick="restoreSnapshotToServer(false)">Restore Saved Backup to Server Now</button>
          <div class="grid-2">
            <button type="button" class="btn btn-ghost btn-sm" onclick="downloadBackupFile()">Download Backup (.json)</button>
            <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('importBackupInput').click()">Import Backup File</button>
          </div>
          <input type="file" id="importBackupInput" class="hidden" accept=".json,application/json" onchange="importBackupFile(this)" />
        </div>
      </div>
    </section>
  </main>

  <nav class="bottom-nav" aria-label="Admin sections">
    <div class="sidebar-brand">
      <div class="brand-mark" aria-hidden="true">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
      </div>
      <div style="min-width:0;">
        <div class="sidebar-brand-title">Admin Panel</div>
        <div class="sidebar-brand-sub">Bot Management</div>
      </div>
    </div>
    <button type="button" class="nav-btn active" onclick="switchTab('approvals', this)">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
      <span>Requests</span>
      <span class="nav-badge hidden" id="navPendingBadge">0</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('chats', this)">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      <span>Chats</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('train', this)">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
      <span>Train Bot</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('plans', this)">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>
      <span>Plans/QR</span>
    </button>
    <button type="button" class="nav-btn" onclick="switchTab('server', this)">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/></svg>
      <span>Server</span>
    </button>
    <div class="sidebar-profile">
      <div class="avatar-circle">AD</div>
      <div style="min-width:0;">
        <div style="font-size:13px;font-weight:700;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Owner Admin</div>
        <div style="font-size:11.5px;font-weight:500;color:var(--muted);">Full Access</div>
      </div>
    </div>
  </nav>

  <div id="imgModal" class="modal hidden" onclick="this.classList.add('hidden')">
    <div class="modal-bar" onclick="event.stopPropagation()">
      <span id="modalCaption">Payment Screenshot</span>
      <button type="button" class="hdr-btn" onclick="document.getElementById('imgModal').classList.add('hidden')">Close</button>
    </div>
    <img id="modalImg" src="" alt="Full Payment Screenshot" onclick="event.stopPropagation()" />
  </div>
  <div id="toast" class="toast hidden"></div>

  <script>
    const DEFAULT_SERVER_URL = ${JSON.stringify(safeDefaultUrl)};
    const STORAGE_URL_KEY = 'predictor_admin_server_url_v1';
    const STORAGE_SNAPSHOT_KEY = 'predictor_admin_snapshot_v1';
    const STORAGE_BC_DRAFT_KEY = 'predictor_admin_bc_draft_v1';

    // Strictly in-memory session token (never stored in localStorage/sessionStorage)
    let AUTH_TOKEN = '';
    let AUTH_NEEDS_SETUP = false;
    let pollTimer = null;
    let lastTypingAt = 0;
    const dirtyEditors = { config: false, proof: false, offers: false, behavior: false, ops: false };
    const shotBlobCache = new Map();

    function isUserTypingInPanel() {
      const el = document.activeElement;
      if (el) {
        const tag = (el.tagName || '').toUpperCase();
        const type = (el.type || '').toLowerCase();
        if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (tag === 'INPUT' && type !== 'checkbox' && type !== 'radio' && type !== 'file' && type !== 'button' && type !== 'submit') {
          return true;
        }
      }
      return (Date.now() - lastTypingAt) < 10000;
    }

    function saveBcDraft() {
      try {
        const draft = {
          audience: (document.getElementById('bcAudience') && document.getElementById('bcAudience').value) || 'unpaid',
          text: (document.getElementById('bcText') && document.getElementById('bcText').value) || '',
          linkLabel: (document.getElementById('bcLinkLabel') && document.getElementById('bcLinkLabel').value) || '',
          linkUrl: (document.getElementById('bcLinkUrl') && document.getElementById('bcLinkUrl').value) || ''
        };
        localStorage.setItem(STORAGE_BC_DRAFT_KEY, JSON.stringify(draft));
      } catch (e) {}
    }

    function restoreBcDraft() {
      try {
        const raw = localStorage.getItem(STORAGE_BC_DRAFT_KEY);
        if (!raw) return;
        const d = JSON.parse(raw);
        if (!d || typeof d !== 'object') return;
        if (d.audience && document.getElementById('bcAudience')) document.getElementById('bcAudience').value = d.audience;
        if (typeof d.text === 'string' && document.getElementById('bcText') && !document.getElementById('bcText').value) document.getElementById('bcText').value = d.text;
        if (typeof d.linkLabel === 'string' && document.getElementById('bcLinkLabel') && !document.getElementById('bcLinkLabel').value) document.getElementById('bcLinkLabel').value = d.linkLabel;
        if (typeof d.linkUrl === 'string' && document.getElementById('bcLinkUrl') && !document.getElementById('bcLinkUrl').value) document.getElementById('bcLinkUrl').value = d.linkUrl;
      } catch (e) {}
    }

    function clearBcDraft() {
      try { localStorage.removeItem(STORAGE_BC_DRAFT_KEY); } catch (e) {}
    }

    let SERVER_URL = '';
    if (localStorage.getItem(STORAGE_URL_KEY)) {
      SERVER_URL = localStorage.getItem(STORAGE_URL_KEY).replace(/\\/+$/, '');
    } else if (location.protocol === 'http:' || location.protocol === 'https:') {
      SERVER_URL = location.origin.replace(/\\/+$/, '');
    } else {
      SERVER_URL = DEFAULT_SERVER_URL;
    }

    function showAuthLock(msg, needsSetup) {
      AUTH_TOKEN = '';
      if (typeof needsSetup === 'boolean') AUTH_NEEDS_SETUP = needsSetup;
      document.body.classList.add('auth-locked');
      document.getElementById('authOverlay').classList.remove('hidden');
      document.getElementById('authTitle').textContent = AUTH_NEEDS_SETUP ? 'Set Owner Password' : 'Owner Panel Locked';
      document.getElementById('authDesc').textContent = AUTH_NEEDS_SETUP
        ? 'One-time setup: Strong password set karein taaki koi aur is link se open na kar sake.'
        : 'Yeh control panel protected hai. Aage badhne ke liye Owner Password dalein.';
      document.getElementById('authPassLbl').textContent = AUTH_NEEDS_SETUP ? 'New Owner Password (min 8 chars)' : 'Owner Password';
      document.getElementById('authPassInput').autocomplete = AUTH_NEEDS_SETUP ? 'new-password' : 'current-password';
      document.getElementById('authConfirmWrap').classList.toggle('hidden', !AUTH_NEEDS_SETUP);
      document.getElementById('authSubmitBtn').textContent = AUTH_NEEDS_SETUP ? 'Lock Panel & Continue' : 'Unlock Control Panel';
      const errBox = document.getElementById('authErrBox');
      if (msg) {
        errBox.textContent = msg;
        errBox.classList.remove('hidden');
      } else {
        errBox.classList.add('hidden');
      }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }

    async function checkAuthStatus() {
      if (!SERVER_URL) {
        showAuthLock('Server URL configured nahi hai.', false);
        return;
      }
      try {
        const res = await fetch(SERVER_URL + '/api/auth/status', {
          headers: AUTH_TOKEN ? { Authorization: 'Bearer ' + AUTH_TOKEN } : {},
          cache: 'no-store'
        });
        const data = await res.json();
        AUTH_NEEDS_SETUP = Boolean(data.needsSetup);
        if (data.authenticated && AUTH_TOKEN) {
          document.body.classList.remove('auth-locked');
          document.getElementById('authOverlay').classList.add('hidden');
          refreshAll(false);
          if (!pollTimer) pollTimer = setInterval(() => refreshAll(false), 50000);
        } else {
          showAuthLock('', AUTH_NEEDS_SETUP);
        }
      } catch (e) {
        showAuthLock('Server se connect nahi ho paya. Dubara try karein.', false);
      }
    }

    async function submitOwnerAuth(ev) {
      ev.preventDefault();
      const pass = document.getElementById('authPassInput').value || '';
      const confirm = document.getElementById('authConfirmInput').value || '';
      if (AUTH_NEEDS_SETUP) {
        if (pass.trim().length < 8) { showAuthLock('Kam se kam 8 characters ka strong password rakhein.', true); return; }
        if (pass !== confirm) { showAuthLock('Dono password match nahi kar rahe.', true); return; }
      } else if (!pass) {
        showAuthLock('Owner Password dalein.', false); return;
      }
      const btn = document.getElementById('authSubmitBtn');
      btn.disabled = true;
      btn.textContent = 'Verifying...';
      try {
        const ep = AUTH_NEEDS_SETUP ? '/api/auth/setup' : '/api/auth/login';
        const res = await fetch(SERVER_URL + ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pass })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.token) {
          if (data.needsSetup) AUTH_NEEDS_SETUP = true;
          throw new Error(data.error || 'Access denied.');
        }
        AUTH_TOKEN = data.token;
        AUTH_NEEDS_SETUP = false;
        document.getElementById('authPassInput').value = '';
        document.getElementById('authConfirmInput').value = '';
        document.getElementById('authErrBox').classList.add('hidden');
        document.body.classList.remove('auth-locked');
        document.getElementById('authOverlay').classList.add('hidden');
        refreshAll(false);
        if (!pollTimer) pollTimer = setInterval(() => refreshAll(false), 50000);
      } catch (err) {
        showAuthLock(err.message || 'Sign in failed.', AUTH_NEEDS_SETUP);
      } finally {
        btn.disabled = false;
        btn.textContent = AUTH_NEEDS_SETUP ? 'Lock Panel & Continue' : 'Unlock Control Panel';
      }
    }

    async function logoutOwner() {
      const tok = AUTH_TOKEN;
      AUTH_TOKEN = '';
      if (tok && SERVER_URL) {
        fetch(SERVER_URL + '/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + tok }
        }).catch(() => {});
      }
      for (const blobUrl of shotBlobCache.values()) { try { URL.revokeObjectURL(blobUrl); } catch (e) {} }
      shotBlobCache.clear();
      showAuthLock('Panel lock kar diya gaya hai.', false);
    }

    async function fetchProtectedBlobUrl(url) {
      if (!url || !url.includes('/api/bot/screenshots/')) return url;
      if (shotBlobCache.has(url)) return shotBlobCache.get(url);
      try {
        const res = await fetch(url, { headers: AUTH_TOKEN ? { Authorization: 'Bearer ' + AUTH_TOKEN } : {} });
        if (!res.ok) return '';
        const blob = await res.blob();
        const bUrl = URL.createObjectURL(blob);
        shotBlobCache.set(url, bUrl);
        return bUrl;
      } catch (e) {
        return '';
      }
    }

    function hydrateProtectedImages() {
      document.querySelectorAll('img[data-auth-src]').forEach(img => {
        const target = img.getAttribute('data-auth-src');
        if (!target) return;
        fetchProtectedBlobUrl(target).then(resolved => {
          if (resolved) img.src = resolved;
        });
      });
    }

    let state = {
      payments: [],
      leads: [],
      broadcasts: [],
      trainingLogs: [],
      behaviorRules: null,
      proofLinks: [],
      offers: [],
      analytics: null,
      banned: [],
      config: null,
      status: null,
      health: null,
      payFilter: 'pending',
      leadFilter: 'telegram',
      selectedLeadId: null,
      bcImageDataUrl: '',
      trainMode: 'auto',
      trainAttach: null,
      simSessionId: 'sim_admin_' + Date.now(),
      simMessages: [],
      soundOn: true,
      knownPendingIds: new Set(),
      firstLoadDone: false,
      cachedScannerDataUrl: null,
      autoRestoreAttempted: false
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
      window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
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
      if (!SERVER_URL) throw new Error('Pehle Server tab me apna Render URL save karein.');
      const headers = {
        'Content-Type': 'application/json',
        ...((opts && opts.headers) || {})
      };
      if (AUTH_TOKEN) headers['Authorization'] = 'Bearer ' + AUTH_TOKEN;
      const res = await fetch(SERVER_URL + path, {
        ...(opts || {}),
        headers
      });
      if (res.status === 401) {
        showAuthLock('Session expire ho gaya. Kripya dubara sign in karein.');
        throw new Error('Authentication required');
      }
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch (e) { throw new Error('Invalid server response (' + res.status + ').'); }
      if (!res.ok) throw new Error(data.error || ('Request failed: ' + res.status));
      return data;
    }

    function switchTab(tab, btn) {
      ['approvals', 'chats', 'train', 'plans', 'server'].forEach(t => {
        document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
      });
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      if (btn) btn.classList.add('active');
    }

    function switchChatSub(sub, btn) {
      ['leads', 'sim', 'broadcast'].forEach(s => {
        document.getElementById('chat-sub-' + s).classList.toggle('hidden', s !== sub);
      });
      btn.parentElement.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }

    function setPayFilter(f, btn) {
      state.payFilter = f;
      btn.parentElement.querySelectorAll('.seg-btn').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      renderPayments();
    }

    function setLeadFilter(f, btn) {
      state.leadFilter = f;
      btn.parentElement.querySelectorAll('.seg-btn').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      renderLeads();
    }

    function fmtTime(iso) {
      try {
        return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (e) { return ''; }
    }

    function fmtInr(v) {
      if (v === null || v === undefined || isNaN(Number(v))) return '—';
      return '₹' + Math.round(Number(v)).toLocaleString('en-IN');
    }

    function copyText(txt) {
      if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
      showToast('Copied: ' + txt);
    }

    async function zoomImage(url, title) {
      document.getElementById('modalCaption').textContent = title || 'Payment Screenshot';
      document.getElementById('modalImg').src = '';
      document.getElementById('imgModal').classList.remove('hidden');
      const resolved = await fetchProtectedBlobUrl(url);
      if (resolved) document.getElementById('modalImg').src = resolved;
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
        showToast(decision === 'approved' ? 'Approved! App customer ko send ho gaya.' : 'Rejected! Customer ko dubara verify karne bola.');
        await refreshAll(false);
      } catch (err) {
        showToast(err.message);
      }
    }

    async function clearPayHistory() {
      const doneCount = state.payments.filter(p => p.status !== 'pending').length;
      if (!doneCount) {
        showToast('Koi completed (Approved/Rejected) history nahi hai.');
        return;
      }
      const btn = document.getElementById('clearPayHistBtn');
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/bot/payments/clear-history', { method: 'POST', body: '{}' });
        if (Array.isArray(res.payments)) state.payments = res.payments;
        updateKpis();
        renderPayments();
        showToast((res.removedCount || doneCount) + ' completed history clear ho gayi (Pending safe hain).');
      } catch (err) {
        showToast(err.message);
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    function renderPayments() {
      const clearBtn = document.getElementById('clearPayHistBtn');
      if (clearBtn) {
        const hasDone = state.payments.some(p => p.status !== 'pending');
        clearBtn.disabled = !hasDone;
      }
      const box = document.getElementById('paymentsList');
      const items = state.payments.filter(p => state.payFilter === 'all' || p.status === state.payFilter);
      if (!items.length) {
        box.innerHTML = '<div class="card empty">Is filter me abhi koi payment request nahi hai.</div>';
        return;
      }
      box.innerHTML = items.map(p => {
        const stCls = p.status === 'approved' ? 'st-approved' : p.status === 'rejected' ? 'st-rejected' : 'st-pending';
        const stLbl = p.status === 'approved' ? 'Approved · App Sent' : p.status === 'rejected' ? 'Rejected' : 'Awaiting Approval';
        const shot = resolveMediaUrl(p.screenshotUrl);
        return '<div class="card">' +
          '<div class="row-between">' +
            '<div>' +
              '<div style="font-size:15px;font-weight:700;color:var(--ink);">' + esc(p.customerName) + '</div>' +
              '<div class="meta-line" style="margin-top:2px;">' +
                '<span class="mono">' + esc(p.customerHandle) + '</span>' +
                '<span>&middot;</span>' +
                '<span>' + (p.channel === 'telegram' ? 'Live Telegram' : 'Test Chat') + '</span>' +
              '</div>' +
            '</div>' +
            '<span class="status-txt ' + stCls + '">' + esc(stLbl) + '</span>' +
          '</div>' +
          '<div class="utr-bar">' +
            '<div>' +
              '<span class="data-cell-lbl">12-Digit UTR / Reference ID</span>' +
              '<span class="utr-val mono">' + esc(p.utrNumber || 'Not Provided') + '</span>' +
            '</div>' +
            (p.utrNumber ? '<button type="button" class="btn btn-blue btn-sm" onclick="copyText(' + esc(JSON.stringify(p.utrNumber)) + ')">Copy UTR</button>' : '') +
          '</div>' +
          '<div class="pay-meta-grid">' +
            '<div class="pay-meta-cell"><span class="data-cell-lbl">Selected Plan</span><span class="data-cell-val">' + esc(p.planTitle || 'Plan') + '</span></div>' +
            '<div class="pay-meta-cell"><span class="data-cell-lbl">Plan Amount</span><span class="data-cell-val mono">' + esc(fmtInr(p.amountInr)) + '</span></div>' +
            '<div class="pay-meta-cell"><span class="data-cell-lbl">AI Read Amount</span><span class="data-cell-val mono">' + esc((p.aiDetectedAmount || '—') + (p.aiPaymentApp ? ' (' + p.aiPaymentApp + ')' : '')) + '</span></div>' +
            '<div class="pay-meta-cell"><span class="data-cell-lbl">Receipt Time</span><span class="data-cell-val mono">' + esc(p.aiPaymentDateTime || fmtTime(p.createdAt)) + '</span></div>' +
          '</div>' +
          '<div class="meta-line" style="margin-top:10px;"><span>Uploaded:</span><span class="mono">' + esc(fmtTime(p.createdAt)) + '</span><span>&middot;</span><span>' + esc(p.customerNote || '') + '</span></div>' +
          (shot
            ? '<div class="shot-wrap" onclick="zoomImage(' + esc(JSON.stringify(shot)) + ', ' + esc(JSON.stringify(p.customerName + ' — ' + (p.utrNumber || 'Receipt'))) + ')">' +
                (shot.includes('/api/bot/screenshots/')
                  ? '<img class="shot-img" data-auth-src="' + esc(shot) + '" src="" alt="Payment Screenshot" />'
                  : '<img class="shot-img" src="' + esc(shot) + '" alt="Payment Screenshot" />') +
                '<span class="shot-zoom-tag">Tap to Zoom</span>' +
              '</div>'
            : '') +
          (p.status === 'pending'
            ? '<div class="grid-2" style="margin-top:12px;">' +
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
        if (state.leadFilter === 'banned' && !l.isBlocked) return false;
        if (['ready_to_buy', 'payment_pending', 'approved'].includes(state.leadFilter) && l.status !== state.leadFilter) return false;
        if (q && !(l.customerName + ' ' + l.customerHandle + ' ' + l.lastMessage + ' ' + l.interestedPlan).toLowerCase().includes(q)) return false;
        return true;
      });
      if (!items.length) {
        box.innerHTML = '<div class="card empty">Koi customer chat nahi mili.</div>';
        return;
      }
      box.innerHTML = items.map(l => {
        const chTxt = l.channel === 'telegram' ? '<span class="status-txt st-tg">Telegram</span>' : '<span class="status-txt" style="color:var(--muted);">Test</span>';
        const isTempLocked = Boolean(l.blockedUntil && Date.parse(l.blockedUntil) > Date.now());
        const stCls = (l.isBlocked || isTempLocked) ? 'st-rejected' : l.status === 'approved' ? 'st-approved' : l.status === 'payment_pending' || l.status === 'ready_to_buy' ? 'st-pending' : '';
        const stLbl = l.isBlocked ? 'Blocked' : isTempLocked ? (l.blockReason === 'payment_rejected_twice' ? '10h Lock (2 Rej)' : 'Temp Limit') : l.status;
        return '<div class="card card-click" onclick="openLeadDetail(' + esc(JSON.stringify(l.id)) + ')">' +
          '<div class="row-between">' +
            '<div><strong style="font-size:14.5px;font-weight:700;color:var(--ink);">' + esc(l.customerName) + '</strong> <span class="mono" style="font-size:12px;font-weight:500;color:var(--muted);">' + esc(l.customerHandle) + '</span></div>' +
            '<div class="meta-line">' + chTxt + '<span class="status-txt ' + stCls + '">' + esc(stLbl) + '</span></div>' +
          '</div>' +
          '<div style="font-size:13px;color:var(--ink-2);margin-top:6px;">' + esc(l.lastMessage) + '</div>' +
          '<div class="row-between" style="margin-top:8px;font-size:11px;color:var(--muted);">' +
            '<span>Plan: <strong style="color:var(--ink);">' + esc(l.interestedPlan || 'General Chat') + '</strong>' + ((l.paymentRejections || 0) > 0 ? ' &middot; <strong style="color:var(--red-text);">Rej: ' + esc(String(l.paymentRejections)) + '/2</strong>' : '') + '</span>' +
            '<span class="mono">' + esc(String(l.messageCount || 1)) + ' msgs &middot; ' + esc(fmtTime(l.updatedAt)) + '</span>' +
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
      const isTempLocked = Boolean(lead.blockedUntil && Date.parse(lead.blockedUntil) > Date.now());
      const anyBlocked = Boolean(lead.isBlocked || isTempLocked);
      const turns = Array.isArray(lead.transcript) ? lead.transcript : [];
      const quickTemplates = [
        'Bhai scanner par payment karke screenshot aur 12-digit UTR bhej do, turant app de dunga.',
        'Aaj special offer active hai, jaldi plan confirm kar lo bhai.',
        'Bhai payment verify ho gayi hai, app check kar lo!'
      ];
      card.className = 'card';
      card.innerHTML =
        '<div class="row-between">' +
          '<div><h3 class="card-title">' + esc(lead.customerName) + '</h3>' +
          '<div class="meta-line">' + esc(lead.customerHandle) + '<span>&middot;</span><span>' + esc(lead.interestedPlan || 'General') + '</span>' + (isTempLocked ? '<span>&middot;</span><span style="color:var(--red-text);font-weight:700;">' + esc(lead.blockReason === 'payment_rejected_twice' ? '10h Cooldown Active' : 'Temp Limit Active') + '</span>' : '') + '</div></div>' +
          '<button type="button" class="btn btn-sm ' + (anyBlocked ? 'btn-green' : 'btn-red') + '" onclick="toggleBlockLead(' + esc(JSON.stringify(lead.id)) + ', ' + (!anyBlocked) + ')">' + (anyBlocked ? 'Unblock User' : 'Block User') + '</button>' +
        '</div>' +
        '<div class="chat-box">' +
          (turns.length
            ? turns.map(t => '<div class="turn ' + (t.role === 'customer' ? 'turn-c' : 'turn-b') + '"><span class="turn-role">' + (t.role === 'customer' ? 'CUSTOMER' : 'AI SELLER') + '</span>' + esc(t.voiceTranscript || t.text) + '</div>').join('')
            : '<div style="font-size:12px;color:var(--muted);">Last message: ' + esc(lead.lastMessage) + '</div>') +
        '</div>' +
        '<div class="quick-row">' +
          quickTemplates.map((tpl, idx) => '<button type="button" class="chip-btn" onclick="useQuickReply(' + idx + ')">Quick Msg ' + (idx + 1) + '</button>').join('') +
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

    function renderSimFeed() {
      const box = document.getElementById('simFeed');
      if (!state.simMessages.length) {
        box.innerHTML = '<div class="empty">Bot test karne ke liye neeche koi customer message bhejein (jaise "Plans batao").</div>';
        return;
      }
      box.innerHTML = state.simMessages.map(m =>
        '<div class="sim-msg ' + (m.role === 'customer' ? 'sim-c' : 'sim-b') + '">' +
          '<span class="turn-role">' + (m.role === 'customer' ? 'CUSTOMER' : 'BOT REPLY') + '</span>' +
          '<div style="white-space:pre-wrap;">' + esc(m.text) + '</div>' +
          (m.sendScanner ? '<div style="margin-top:6px;font-size:12px;color:var(--green-text);font-weight:700;">QR Scanner + Pay Now Button Sent (' + esc(m.selectedPlan || 'Plan') + ')</div>' : '') +
        '</div>'
      ).join('');
      box.scrollTop = box.scrollHeight;
    }

    function resetSimChat() {
      state.simSessionId = 'sim_admin_' + Date.now();
      state.simMessages = [];
      renderSimFeed();
    }

    async function sendSimTest() {
      const inp = document.getElementById('simInput');
      const msg = (inp.value || '').trim();
      if (!msg) return;
      const btn = document.getElementById('simSendBtn');
      btn.disabled = true;
      state.simMessages.push({ role: 'customer', text: msg });
      inp.value = '';
      renderSimFeed();
      try {
        const res = await api('/api/bot/simulate', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: state.simSessionId,
            customerName: 'Admin Test',
            message: msg,
            history: state.simMessages.slice(-10).map(x => ({ role: x.role, text: x.text }))
          })
        });
        const reply = (res.botTurn && res.botTurn.text) || res.reply || 'No reply';
        state.simMessages.push({
          role: 'bot',
          text: reply,
          sendScanner: Boolean(res.sendScanner),
          selectedPlan: res.selectedPlan || ''
        });
        renderSimFeed();
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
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
        showToast('Broadcast text ya photo daalein.');
        return;
      }
      try {
        const res = await api('/api/bot/broadcast', {
          method: 'POST',
          body: JSON.stringify({ audience, text, linkLabel, linkUrl, imageDataUrl: state.bcImageDataUrl, testOnly })
        });
        showToast(testOnly ? 'Test broadcast aapke Telegram par gaya!' : 'Broadcast bhej diya gaya (' + (res.broadcast?.sentCount || 0) + ' sent)');
        if (!testOnly) {
          clearBcDraft();
          document.getElementById('bcText').value = '';
          document.getElementById('bcLinkLabel').value = '';
          document.getElementById('bcLinkUrl').value = '';
        }
        await refreshAll(false);
      } catch (err) { showToast(err.message); }
    }

    function renderBroadcasts() {
      const box = document.getElementById('bcHistory');
      if (!state.broadcasts.length) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="card"><h3 class="card-title" style="margin-bottom:8px;">Recent Broadcasts</h3>' +
        state.broadcasts.slice(0, 6).map(b =>
          '<div class="list-row">' +
            '<div class="row-between"><strong style="color:var(--ink);font-weight:700;">' + esc(b.audience.toUpperCase()) + '</strong><span class="status-txt st-tg mono">Sent: ' + esc(String(b.sentCount)) + '/' + esc(String(b.totalTargets)) + '</span></div>' +
            '<div style="color:var(--muted);margin-top:4px;font-weight:500;">' + esc((b.text || '').slice(0, 120)) + '</div>' +
          '</div>'
        ).join('') + '</div>';
    }

    function setTrainMode(m, btn) {
      state.trainMode = m;
      btn.parentElement.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }

    function fillTrainPrompt(txt) {
      document.getElementById('trainMsgInput').value = txt;
    }

    function onTrainFile(input, kind) {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      const maxMb = kind === 'video' ? 18 : kind === 'audio' ? 12 : 6;
      if (f.size > maxMb * 1024 * 1024) {
        showToast('File ' + maxMb + 'MB se chhoti honi chahiye.');
        return;
      }
      const r = new FileReader();
      r.onload = () => {
        if (typeof r.result === 'string') {
          state.trainAttach = { kind, name: f.name, dataUrl: r.result };
          renderTrainAttachment();
        }
      };
      r.readAsDataURL(f);
    }

    function clearTrainAttachment() {
      state.trainAttach = null;
      renderTrainAttachment();
    }

    function renderTrainAttachment() {
      const box = document.getElementById('trainAttachPreview');
      if (!state.trainAttach) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
      }
      box.classList.remove('hidden');
      box.innerHTML = '<div class="attach-note"><span>Attached ' + esc(state.trainAttach.kind.toUpperCase()) + ': <strong>' + esc(state.trainAttach.name) + '</strong></span><button type="button" class="hdr-btn" onclick="clearTrainAttachment()">Remove</button></div>';
    }

    async function submitAiTrain() {
      const msg = (document.getElementById('trainMsgInput').value || '').trim();
      if (!msg && !state.trainAttach) {
        showToast('Instruction likho ya Video / Photo / Audio attach karo.');
        return;
      }
      const btn = document.getElementById('trainSendBtn');
      btn.disabled = true;
      btn.textContent = 'Training...';
      try {
        const body = {
          message: msg,
          mode: state.trainMode,
          currentConfig: state.config
        };
        if (state.trainAttach) {
          if (state.trainAttach.kind === 'image') body.imageDataUrl = state.trainAttach.dataUrl;
          if (state.trainAttach.kind === 'video') body.videoDataUrl = state.trainAttach.dataUrl;
          if (state.trainAttach.kind === 'audio') body.audioDataUrl = state.trainAttach.dataUrl;
        }
        const res = await api('/api/bot/train/ai', {
          method: 'POST',
          body: JSON.stringify(body)
        });
        document.getElementById('trainMsgInput').value = '';
        clearTrainAttachment();
        const rbox = document.getElementById('trainReplyBox');
        rbox.classList.remove('hidden');
        const changes = Array.isArray(res.changesSummary) ? res.changesSummary : [];
        rbox.innerHTML = '<div style="margin-top:12px;padding:14px;border-radius:12px;background:var(--green-dim);border:1px solid var(--green-border);font-size:13px;">' +
          '<div style="color:var(--green-text);font-weight:700;margin-bottom:4px;">Live Bot Updated</div>' +
          '<div style="color:var(--ink);font-weight:500;">' + esc(res.assistantReply || 'Changes applied.') + '</div>' +
          (changes.length ? '<ul style="margin:8px 0 0;padding-left:18px;color:var(--ink-2);font-size:12.5px;font-weight:500;">' + changes.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '') +
        '</div>';
        showToast('AI training live bot me apply ho gayi!');
        await refreshAll(false);
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Apply Live';
      }
    }

    function renderBehaviorForm() {
      const r = state.behaviorRules || {};
      const switches = [
        ['singlePendingRequestOnly', '1-Pending Request Lock', 'Ek request pending hone par duplicate request allow na kare'],
        ['requireUtrWithScreenshot', 'Require 12-Digit UTR', 'Screenshot ke saath UTR lena compulsory rakhe'],
        ['autoReadScreenshotUtr', 'Auto-Read Screenshot UTR', 'AI screenshot me se UTR aur amount khud read kare'],
        ['trackApprovedCustomers', 'Track Approved Buyers', 'App milne ke baad customer ko dobara QR na bheje'],
        ['antiTimepassGuard', 'Anti-Timepass Guard', 'Faltu troll/spam users ko 2h limit lagaye'],
        ['qrFollowUpEnabled', 'Auto 30m QR Follow-up', 'QR bhejne ke 30 min baad reminder bheje']
      ];
      document.getElementById('behaviorSwitches').innerHTML = switches.map(s =>
        '<div class="toggle-row">' +
          '<div><div style="font-size:13px;font-weight:600;color:var(--ink);">' + esc(s[1]) + '</div><div style="font-size:11px;color:var(--muted);">' + esc(s[2]) + '</div></div>' +
          '<input type="checkbox" style="width:20px;height:20px;accent-color:var(--accent);" ' + (r[s[0]] ? 'checked' : '') + ' onchange="toggleBehaviorKey(&quot;' + s[0] + '&quot;, this.checked)" />' +
        '</div>'
      ).join('');
      document.getElementById('ruleHostingGuide').value = r.postApprovalHostingGuide || '';
      document.getElementById('ruleLicenseGuide').value = r.postApprovalLicenseKeyGuide || '';
    }

    function toggleBehaviorKey(k, val) {
      if (!state.behaviorRules) state.behaviorRules = {};
      state.behaviorRules[k] = val;
    }

    async function saveBehaviorRules() {
      if (!state.behaviorRules) return;
      state.behaviorRules.postApprovalHostingGuide = document.getElementById('ruleHostingGuide').value.trim();
      state.behaviorRules.postApprovalLicenseKeyGuide = document.getElementById('ruleLicenseGuide').value.trim();
      try {
        const res = await api('/api/bot/behavior', {
          method: 'POST',
          body: JSON.stringify(state.behaviorRules)
        });
        if (res.rules) state.behaviorRules = res.rules;
        dirtyEditors.behavior = false;
        showToast('Automation rules live bot par save ho gaye!');
      } catch (err) { showToast(err.message); }
    }

    function renderDoubts() {
      const box = document.getElementById('doubtsList');
      const doubts = (state.config && state.config.doubts) || [];
      if (!doubts.length) {
        box.innerHTML = '<div class="empty">Abhi koi saved Q&amp;A nahi hai.</div>';
        return;
      }
      box.innerHTML = doubts.map((d, idx) =>
        '<div class="doubt-row-box">' +
          '<div class="row-between">' +
            '<strong style="font-size:13.5px;font-weight:700;color:var(--ink);">' + esc(d.question) + '</strong>' +
            '<button type="button" class="btn btn-red btn-sm" onclick="removeDoubt(' + idx + ')">Delete</button>' +
          '</div>' +
          '<div style="font-size:13px;font-weight:500;color:var(--ink-2);margin-top:5px;line-height:1.5;">' + esc(d.answer) + '</div>' +
        '</div>'
      ).join('');
    }

    async function addDoubtItem() {
      if (!state.config) return;
      const q = (document.getElementById('newDoubtQ').value || '').trim();
      const a = (document.getElementById('newDoubtA').value || '').trim();
      if (!q || !a) { showToast('Sawal aur Jawab dono likho.'); return; }
      state.config.doubts.unshift({ id: 'doubt_' + Date.now(), category: 'trust', question: q, answer: a, active: true });
      document.getElementById('newDoubtQ').value = '';
      document.getElementById('newDoubtA').value = '';
      await saveBasicConfig();
    }

    async function removeDoubt(idx) {
      if (!state.config) return;
      state.config.doubts.splice(idx, 1);
      await saveBasicConfig();
    }

    function renderTrainLogs() {
      const box = document.getElementById('trainLogsList');
      if (!state.trainingLogs.length) {
        box.innerHTML = '<div class="empty">Abhi koi training log nahi hai.</div>';
        return;
      }
      box.innerHTML = state.trainingLogs.slice(0, 10).map(l =>
        '<div class="list-row">' +
          '<div class="row-between"><strong style="color:var(--ink);font-weight:700;">' + esc(l.source) + '</strong><span class="mono" style="color:var(--muted);font-size:12px;font-weight:500;">' + esc(fmtTime(l.createdAt)) + '</span></div>' +
          '<div style="color:var(--ink-2);margin-top:4px;font-weight:500;">' + esc(l.summary || l.learnedStyle || '') + '</div>' +
        '</div>'
      ).join('');
    }

    function uploadScannerFile(input) {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        if (typeof r.result !== 'string') return;
        const rawUrl = r.result;
        try {
          await api('/api/bot/scanner', { method: 'POST', body: JSON.stringify({ dataUrl: rawUrl }) });
          state.cachedScannerDataUrl = await compactImageForLocalCache(rawUrl);
          saveLocalSnapshot();
          document.getElementById('qrPreviewImg').src = resolveMediaUrl('/api/bot/scanner?v=' + Date.now());
          showToast('Custom QR Scanner uploaded & phone backup me save ho gaya!');
        } catch (err) { showToast(err.message); }
      };
      r.readAsDataURL(f);
    }

    async function resetScannerImage() {
      try {
        await api('/api/bot/scanner', { method: 'DELETE' });
        state.cachedScannerDataUrl = '';
        saveLocalSnapshot();
        document.getElementById('qrPreviewImg').src = resolveMediaUrl('/api/bot/scanner?v=' + Date.now());
        showToast('QR Scanner reset to default UPI.');
      } catch (err) { showToast(err.message); }
    }

    function populateConfigForm() {
      if (!state.config) return;
      const p = state.config.profile || {};
      document.getElementById('hdrTitle').textContent = (p.botName || 'PredictorBot') + ' Admin';
      document.getElementById('cfgBotName').value = p.botName || '';
      document.getElementById('cfgLang').value = p.replyLanguage || 'hinglish';
      document.getElementById('cfgProductName').value = p.productName || '';
      document.getElementById('cfgUpiId').value = p.upiId || '';
      if (document.getElementById('cfgBackupUpiId')) document.getElementById('cfgBackupUpiId').value = p.backupUpiId || '';
      if (document.getElementById('cfgUseBackupUpi')) document.getElementById('cfgUseBackupUpi').checked = Boolean(p.useBackupUpi && p.backupUpiId);
      document.getElementById('cfgAppUrl').value = p.appDownloadUrl || '';
      document.getElementById('cfgAppMsg').value = p.appDeliveryMessage || '';
      document.getElementById('cfgOwnerHandle').value = p.ownerTelegramHandle || '';
      document.getElementById('cfgSupportAdminHandle').value = p.paymentSupportAdminHandle || '';
      document.getElementById('cfgDiscount').value = p.discountPolicy || '';
      document.getElementById('cfgNotes').value = p.trainingNotes || '';
      document.getElementById('qrPreviewImg').src = resolveMediaUrl('/api/bot/scanner?v=' + Date.now());
      renderPlansEditor();
      renderDoubts();
    }

    function renderPlansEditor() {
      const box = document.getElementById('plansEditor');
      const plans = (state.config && state.config.plans) || [];
      box.innerHTML = plans.map((pl, idx) =>
        '<div class="plan-row-box">' +
          '<div class="grid-2" style="margin-bottom:8px;">' +
            '<input type="text" value="' + esc(pl.title) + '" onchange="updatePlanField(' + idx + ', &quot;title&quot;, this.value)" placeholder="Plan Title" />' +
            '<input type="number" class="mono" value="' + esc(String(pl.priceInr)) + '" onchange="updatePlanField(' + idx + ', &quot;priceInr&quot;, Number(this.value))" placeholder="Price INR" />' +
          '</div>' +
          '<div class="grid-2" style="margin-bottom:10px;">' +
            '<input type="text" value="' + esc(pl.duration) + '" onchange="updatePlanField(' + idx + ', &quot;duration&quot;, this.value)" placeholder="Duration" />' +
            '<input type="text" value="' + esc(pl.targetAudience || '') + '" onchange="updatePlanField(' + idx + ', &quot;targetAudience&quot;, this.value)" placeholder="Target Audience" />' +
          '</div>' +
          '<div class="row-between">' +
            '<label style="font-size:12.5px;font-weight:600;color:var(--ink-2);display:inline-flex;align-items:center;gap:7px;cursor:pointer;"><input type="checkbox" style="width:18px;height:18px;accent-color:var(--accent);" ' + (pl.active ? 'checked' : '') + ' onchange="updatePlanField(' + idx + ', &quot;active&quot;, this.checked)" /> Active Plan</label>' +
            '<button type="button" class="btn btn-red btn-sm" onclick="removePlan(' + idx + ')">Remove</button>' +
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
        features: ['Full Predictor Access'],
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

    function renderProofLinksEditor() {
      const box = document.getElementById('proofLinksEditor');
      if (!box) return;
      const list = Array.isArray(state.proofLinks) ? state.proofLinks : [];
      if (!list.length) {
        box.innerHTML = '<div style="font-size:12.5px;color:var(--ink-3);background:var(--bg-2);border:1px dashed var(--line);border-radius:10px;padding:14px;text-align:center;margin-bottom:10px;">Abhi koi game proof link add nahi hai. Upar "Add Games" button dabakar Game Name aur Telegram/Proof link add karein.</div>';
        return;
      }
      box.innerHTML = list.map((pl, idx) =>
        '<div class="plan-row-box">' +
          '<div class="grid-2" style="margin-bottom:8px;">' +
            '<input type="text" value="' + esc(pl.gameName || '') + '" oninput="updateProofLink(' + idx + ', &quot;gameName&quot;, this.value)" placeholder="Exact Game Name" />' +
            '<input type="url" class="mono" value="' + esc(pl.proofUrl || '') + '" oninput="updateProofLink(' + idx + ', &quot;proofUrl&quot;, this.value)" placeholder="https://t.me/..." />' +
          '</div>' +
          '<div class="row-between">' +
            '<label style="font-size:12.5px;font-weight:600;color:var(--ink-2);display:inline-flex;align-items:center;gap:7px;cursor:pointer;"><input type="checkbox" style="width:18px;height:18px;accent-color:var(--accent);" ' + (pl.active !== false ? 'checked' : '') + ' onchange="updateProofLink(' + idx + ', &quot;active&quot;, this.checked)" /> Active</label>' +
            '<button type="button" class="btn btn-red btn-sm" onclick="removeProofLink(' + idx + ')">Remove</button>' +
          '</div>' +
        '</div>'
      ).join('');
    }

    function addProofLink() {
      if (!Array.isArray(state.proofLinks)) state.proofLinks = [];
      state.proofLinks.push({
        id: 'proof_' + Date.now(),
        gameName: '',
        proofUrl: '',
        active: true
      });
      renderProofLinksEditor();
    }

    function updateProofLink(idx, key, val) {
      if (!Array.isArray(state.proofLinks) || !state.proofLinks[idx]) return;
      state.proofLinks[idx][key] = val;
    }

    function removeProofLink(idx) {
      if (!Array.isArray(state.proofLinks)) return;
      state.proofLinks.splice(idx, 1);
      renderProofLinksEditor();
    }

    async function saveProofLinks() {
      const list = Array.isArray(state.proofLinks) ? state.proofLinks : [];
      const clean = list
        .map(p => ({ id: p.id, gameName: String(p.gameName || '').trim(), proofUrl: String(p.proofUrl || '').trim(), active: p.active !== false }))
        .filter(p => p.gameName && p.proofUrl);
      const bad = clean.find(p => !/^https?:\\/\\//i.test(p.proofUrl));
      if (bad) {
        showToast('"' + bad.gameName + '" ka link https:// se shuru hona chahiye.');
        return;
      }
      try {
        const res = await api('/api/bot/proof-links', { method: 'POST', body: JSON.stringify({ links: clean }) });
        state.proofLinks = res.links || clean;
        dirtyEditors.proof = false;
        renderProofLinksEditor();
        showToast('Game proof links live bot par save ho gaye!');
      } catch (err) { showToast(err.message); }
    }

    async function saveBasicConfig() {
      if (!state.config) return;
      state.config.profile.botName = document.getElementById('cfgBotName').value.trim() || state.config.profile.botName;
      state.config.profile.replyLanguage = document.getElementById('cfgLang').value;
      state.config.profile.productName = document.getElementById('cfgProductName').value.trim() || state.config.profile.productName;
      state.config.profile.upiId = document.getElementById('cfgUpiId').value.trim();
      const backupUpiEl = document.getElementById('cfgBackupUpiId');
      const useBackupEl = document.getElementById('cfgUseBackupUpi');
      const backupUpiVal = backupUpiEl ? backupUpiEl.value.trim() : (state.config.profile.backupUpiId || '');
      state.config.profile.backupUpiId = backupUpiVal;
      state.config.profile.useBackupUpi = Boolean(useBackupEl && useBackupEl.checked && backupUpiVal);
      if (useBackupEl && useBackupEl.checked && !backupUpiVal) {
        useBackupEl.checked = false;
        showToast('Backup UPI use karne ke liye pehle Backup UPI ID daalein.');
      }
      state.config.profile.appDownloadUrl = document.getElementById('cfgAppUrl').value.trim();
      state.config.profile.appDeliveryMessage = document.getElementById('cfgAppMsg').value.trim();
      state.config.profile.ownerTelegramHandle = document.getElementById('cfgOwnerHandle').value.trim();
      state.config.profile.paymentSupportAdminHandle = document.getElementById('cfgSupportAdminHandle').value.trim();
      state.config.profile.discountPolicy = document.getElementById('cfgDiscount').value.trim();
      state.config.profile.trainingNotes = document.getElementById('cfgNotes').value.trim();
      try {
        await api('/api/bot/config', { method: 'POST', body: JSON.stringify(state.config) });
        dirtyEditors.config = false;
        showToast('Settings, UPI, Plans & Doubts live bot par sync ho gaye!');
        await refreshAll(true);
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

    function loadLocalSnapshot() {
      try {
        const raw = localStorage.getItem(STORAGE_SNAPSHOT_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
      } catch (e) { return null; }
    }

    async function compactImageForLocalCache(dataUrl) {
      if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return '';
      if (dataUrl.length <= 450000) return dataUrl;
      return await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxDim = 760;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(120, Math.round(img.width * scale));
            canvas.height = Math.max(120, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) { resolve(''); return; }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.84));
          } catch (e) { resolve(''); }
        };
        img.onerror = () => resolve('');
        img.src = dataUrl;
      });
    }

    function saveLocalSnapshot() {
      if (!state.config || !state.config.profile) return;
      const prev = loadLocalSnapshot() || {};
      const scannerToKeep = state.cachedScannerDataUrl !== null
        ? state.cachedScannerDataUrl
        : (prev.customScannerDataUrl || '');
      const snap = {
        version: 1,
        savedAt: new Date().toISOString(),
        config: state.config,
        behaviorRules: state.behaviorRules || prev.behaviorRules || null,
        customScannerDataUrl: scannerToKeep,
        webhookUrl: (state.status && state.status.webhookUrl) || prev.webhookUrl || ''
      };
      try {
        localStorage.setItem(STORAGE_SNAPSHOT_KEY, JSON.stringify(snap));
      } catch (e) {
        try {
          snap.customScannerDataUrl = '';
          localStorage.setItem(STORAGE_SNAPSHOT_KEY, JSON.stringify(snap));
        } catch (err2) {}
      }
      renderBackupStatus();
    }

    function renderBackupStatus() {
      const box = document.getElementById('backupStatusBox');
      if (!box) return;
      const snap = loadLocalSnapshot();
      const cloudActive = Boolean(state.status && state.status.remotePersistenceEnabled);
      const snapPlans = snap && snap.config && Array.isArray(snap.config.plans) ? snap.config.plans.length : 0;
      const hasQr = Boolean(snap && snap.customScannerDataUrl);
      const diskActive = Boolean(state.status && state.status.persistentDiskConfigured);
      const cloudErr = state.status && state.status.lastCloudSaveError ? String(state.status.lastCloudSaveError) : '';
      const cloudSavedAt = state.status && state.status.lastCloudSaveAt ? fmtTime(state.status.lastCloudSaveAt) : '';
      const cloudLabel = cloudActive
        ? (cloudErr ? ('ERROR: ' + esc(cloudErr)) : ('ACTIVE' + (cloudSavedAt ? ' · Saved ' + esc(cloudSavedAt) : ' (Ready)')))
        : (diskActive ? 'Persistent Disk ACTIVE' : 'NOT SET (Render redeploy par data/password reset hoga!)');
      const cloudColor = cloudActive ? (cloudErr ? 'var(--red-text)' : 'var(--green-text)') : (diskActive ? 'var(--green-text)' : 'var(--amber-text)');
      box.innerHTML =
        '<div>Permanent Cloud Save: <strong style="color:' + cloudColor + '">' + cloudLabel + '</strong></div>' +
        '<div>Phone Local Snapshot: <strong style="color:' + (snap ? 'var(--green-text)' : 'var(--muted)') + '">' +
        (snap ? ('Saved (' + snapPlans + ' Plans' + (hasQr ? ' + Custom QR' : '') + ' · ' + fmtTime(snap.savedAt) + ')') : 'Waiting for first sync...') +
        '</strong></div>';
    }

    async function restoreSnapshotToServer(isAuto) {
      const snap = loadLocalSnapshot();
      if (!snap || !snap.config || !snap.config.profile) {
        if (!isAuto) showToast('Phone me abhi koi saved backup nahi mila.');
        return false;
      }
      try {
        await api('/api/bot/restore', {
          method: 'POST',
          body: JSON.stringify({
            config: snap.config,
            behaviorRules: snap.behaviorRules,
            customScannerDataUrl: snap.customScannerDataUrl || ''
          })
        });
        showToast(isAuto ? 'Server restart hua tha — Plans, Training & QR automatic restore ho gaye!' : 'Saved backup server par restore ho gaya!');
        await refreshAll(false);
        return true;
      } catch (err) {
        if (!isAuto) showToast(err.message);
        return false;
      }
    }

    async function downloadBackupFile() {
      try {
        const bk = await api('/api/bot/backup');
        const blob = new Blob([JSON.stringify(bk, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'predictor_bot_backup_' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        showToast('Backup file download ho gayi!');
      } catch (err) { showToast(err.message); }
    }

    function importBackupFile(input) {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        try {
          const parsed = JSON.parse(String(r.result || '{}'));
          if (!parsed || !parsed.config || !parsed.config.profile) {
            throw new Error('Invalid backup JSON file.');
          }
          await api('/api/bot/restore', {
            method: 'POST',
            body: JSON.stringify({
              config: parsed.config,
              behaviorRules: parsed.behaviorRules || null,
              customScannerDataUrl: parsed.customScannerDataUrl || ''
            })
          });
          if (parsed.customScannerDataUrl) {
            state.cachedScannerDataUrl = await compactImageForLocalCache(parsed.customScannerDataUrl);
          }
          state.config = parsed.config;
          state.behaviorRules = parsed.behaviorRules || state.behaviorRules;
          saveLocalSnapshot();
          showToast('Backup file server par restore ho gayi!');
          await refreshAll(false);
        } catch (err) { showToast(err.message); }
      };
      r.readAsText(f);
    }

    function renderServerHealth() {
      const box = document.getElementById('serverHealthBox');
      const dot = document.getElementById('connDot');
      const connText = document.getElementById('connText');
      if (!state.health || !state.status) {
        dot.className = 'conn-dot offline';
        connText.textContent = 'Offline / Check Server URL';
        box.innerHTML = '<div class="notice-box" style="margin-top:0;"><strong>Server connect nahi ho raha.</strong> Upar sahi Render URL daalkar Connect dabayein.</div>';
        renderBackupStatus();
        return;
      }
      dot.className = 'conn-dot online';
      connText.textContent = (state.status.connected ? (state.status.botUsername || 'Bot Live') : 'Connected') + ' · ' + (state.status.webhookEnabled ? 'Webhook 24/7' : 'Live Polling');
      const keyCount = typeof state.status.geminiKeyCount === 'number' ? state.status.geminiKeyCount : null;
      const activeKeyCount = typeof state.status.geminiActiveKeysCount === 'number' ? state.status.geminiActiveKeysCount : null;
      const keySummary = Array.isArray(state.status.geminiKeySummary) ? state.status.geminiKeySummary : [];
      const keyHtml = keyCount === null ? '' :
        '<div class="status-info-box">' +
          '<div style="font-weight:600;color:var(--ink);">AI Rotation Slots: <strong style="color:' + (activeKeyCount > 0 ? 'var(--green-text)' : 'var(--red-text)') + '">' + esc(String(keyCount)) + ' loaded · ' + esc(String(activeKeyCount || 0)) + ' ready</strong></div>' +
          (keySummary.length
            ? '<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted);" class="mono">' +
              keySummary.map(function (k) {
                const c = k.state === 'ready' ? 'var(--green-text)' : (k.state === 'auth_error' ? 'var(--red-text)' : 'var(--amber-text)');
                return '<div>K' + esc(String(k.slot)) + ' (' + esc(k.varName) + '): <strong style="color:' + c + '">' + esc(k.note) + '</strong></div>';
              }).join('') +
              '</div>'
            : '') +
        '</div>';
      box.innerHTML =
        '<div class="kv-row"><span style="color:var(--muted);font-weight:500;">Server Status</span><span><strong class="status-txt st-approved">ONLINE</strong> <span class="mono" style="color:var(--muted);font-size:12px;margin-left:6px;">Uptime ' + esc(String(state.health.uptimeSeconds || 0)) + 's</span></span></div>' +
        '<div class="kv-row"><span style="color:var(--muted);font-weight:500;">Telegram Bot</span><strong style="color:var(--ink);">' + esc(state.status.connected ? (state.status.botUsername || 'Connected') : 'Not Connected') + '</strong></div>' +
        '<div class="kv-row"><span style="color:var(--muted);font-weight:500;">Delivery Mode</span><strong style="color:var(--ink);">' + (state.status.webhookEnabled ? '24/7 Auto-Wakeup Webhook' : 'Live Polling') + '</strong></div>' +
        '<div class="kv-row"><span style="color:var(--muted);font-weight:500;">Handled Messages</span><strong class="mono" style="color:var(--ink);">' + esc(String(state.status.handledTelegramMessages || 0)) + '</strong></div>' +
        keyHtml +
        (state.status.lastError ? '<div class="notice-box">Notice: ' + esc(state.status.lastError) + '</div>' : '') +
        (state.status.webhookUrl ? '<div class="mono" style="font-size:11.5px;font-weight:500;color:var(--muted);margin-top:8px;word-break:break-all;">Webhook: ' + esc(state.status.webhookUrl) + '</div>' : '');
      renderBackupStatus();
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
          showToast('New Payment Approval Request received!');
        }
      }
      state.knownPendingIds = new Set(pending.map(p => p.id));
      state.firstLoadDone = true;
    }

    async function refreshAll(showConfirmToast) {
      if (!AUTH_TOKEN) return;
      // Never refresh/re-render while user is typing or just typed (avoids wiping Broadcast & form text!)
      if (!showConfirmToast && isUserTypingInPanel()) return;
      if (showConfirmToast) {
        dirtyEditors.config = false;
        dirtyEditors.proof = false;
        dirtyEditors.offers = false;
        dirtyEditors.behavior = false;
        dirtyEditors.ops = false;
      }
      try {
        const [health, status, pays, leads, bcs, cfg, logsResp, behResp, proofResp, analyticsResp, bansResp, offersResp] = await Promise.all([
          api('/health'),
          api('/api/bot/status'),
          api('/api/bot/payments'),
          api('/api/bot/leads'),
          api('/api/bot/broadcasts'),
          api('/api/bot/config'),
          api('/api/bot/training-logs'),
          api('/api/bot/behavior'),
          api('/api/bot/proof-links').catch(() => ({ links: [] })),
          api('/api/bot/analytics').catch(() => ({ analytics: null })),
          api('/api/bot/bans').catch(() => ({ banned: [] })),
          api('/api/bot/offers').catch(() => ({ offers: [] }))
        ]);
        state.health = health;
        state.status = status;

        if (!status.syncedAt && !status.hasCustomScanner && !state.autoRestoreAttempted) {
          state.autoRestoreAttempted = true;
          const snap = loadLocalSnapshot();
          if (snap && snap.config && snap.config.profile) {
            const restored = await restoreSnapshotToServer(true);
            if (restored) return;
          }
        }

        state.payments = pays.payments || [];
        state.leads = leads.leads || [];
        state.broadcasts = bcs.broadcasts || [];
        state.trainingLogs = logsResp.logs || [];
        if (behResp && behResp.rules) {
          state.behaviorRules = behResp.rules;
          if (!dirtyEditors.behavior) renderBehaviorForm();
          if (!dirtyEditors.ops) renderOpsSettingsForm();
        }
        if (proofResp && Array.isArray(proofResp.links)) {
          if (!dirtyEditors.proof) {
            state.proofLinks = proofResp.links;
            renderProofLinksEditor();
          }
        }
        if (analyticsResp && analyticsResp.analytics) {
          state.analytics = analyticsResp.analytics;
        }
        if (bansResp && Array.isArray(bansResp.banned)) {
          state.banned = bansResp.banned;
        }
        if (offersResp && Array.isArray(offersResp.offers)) {
          if (!dirtyEditors.offers) {
            state.offers = offersResp.offers;
            renderOfferCodesEditor();
          }
        }
        if (cfg && cfg.profile) {
          if (!dirtyEditors.config) {
            state.config = cfg;
            populateConfigForm();
          }
        }

        if (status.syncedAt) {
          const existingSnap = loadLocalSnapshot();
          if (status.hasCustomScanner && state.cachedScannerDataUrl === null && !(existingSnap && existingSnap.customScannerDataUrl)) {
            api('/api/bot/backup').then(async (bk) => {
              if (bk && bk.customScannerDataUrl) {
                state.cachedScannerDataUrl = await compactImageForLocalCache(bk.customScannerDataUrl);
                saveLocalSnapshot();
              }
            }).catch(() => {});
          } else {
            saveLocalSnapshot();
          }
        } else {
          renderBackupStatus();
        }

        updateKpis();
        renderPayments();
        hydrateProtectedImages();
        renderLeads();
        renderBroadcasts();
        renderTrainLogs();
        renderServerHealth();
        renderAnalyticsCard();
        renderBanList();
        if (showConfirmToast) showToast('Synced with live bot server.');
      } catch (err) {
        state.health = null;
        renderServerHealth();
        if (showConfirmToast) showToast(err.message);
      }
    }

    function renderAnalyticsCard() {
      const box = document.getElementById('analyticsBox');
      if (!box) return;
      const a = state.analytics;
      if (!a || !a.today) {
        box.innerHTML = 'No analytics recorded yet.';
        return;
      }
      const t = a.today;
      const topGames = Array.isArray(a.topGamesToday) && a.topGamesToday.length
        ? a.topGamesToday.map(g => esc(g.gameName) + ' (' + esc(String(g.count)) + ')').join(', ')
        : 'None yet';
      box.innerHTML =
        '<div class="kv-row"><span>Aaj Ki Kamai (Approved)</span><strong style="color:var(--green-text);">₹' + esc(String(t.revenueInr || 0)) + '</strong></div>' +
        '<div class="kv-row"><span>Approved / Rejected</span><strong>' + esc(String(t.approvedPayments || 0)) + ' / ' + esc(String(t.rejectedPayments || 0)) + '</strong></div>' +
        '<div class="kv-row"><span>Naye Customers / Msgs</span><strong>' + esc(String(t.newCustomers || 0)) + ' / ' + esc(String(t.totalMessages || 0)) + '</strong></div>' +
        '<div class="kv-row"><span>Duplicate Fraud Blocked</span><strong style="color:var(--red-text);">' + esc(String(t.duplicateFraudBlocked || 0)) + '</strong></div>' +
        '<div class="kv-row"><span>Failed Payment Alerts</span><strong>' + esc(String(t.failedPaymentsForwarded || 0)) + '</strong></div>' +
        '<div class="kv-row"><span>Proof Links / Follow-Ups</span><strong>' + esc(String(t.proofRequestsCount || 0)) + ' / ' + esc(String(t.proofFollowUpsSent || 0)) + '</strong></div>' +
        '<div class="kv-row"><span>Fraud Lock DB</span><strong>' + esc(String((a.fraudLock && a.fraudLock.trackedUtrs) || 0)) + ' UTR · ' + esc(String((a.fraudLock && a.fraudLock.trackedImageHashes) || 0)) + ' SS</strong></div>' +
        '<div style="font-size:12px;color:var(--muted);margin-top:6px;">Top Proof Games Today: ' + topGames + '</div>';
    }

    async function sendDailyReportNow() {
      try {
        await api('/api/bot/analytics/send-report', { method: 'POST' });
        showToast('Daily report aapke Telegram par bhej diya gaya!');
        refreshAll(false);
      } catch (err) {
        showToast(err.message);
      }
    }

    function renderOpsSettingsForm() {
      const r = state.behaviorRules || {};
      const mTog = document.getElementById('opsMaintenanceToggle');
      const mMsg = document.getElementById('opsMaintenanceMsg');
      const pTog = document.getElementById('opsProofFollowToggle');
      const pMin = document.getElementById('opsProofFollowMin');
      const rHr = document.getElementById('opsReportHour');
      const rTog = document.getElementById('opsDailyReportToggle');
      if (mTog) mTog.checked = Boolean(r.maintenanceMode);
      if (mMsg) mMsg.value = r.maintenanceMessage || '';
      if (pTog) pTog.checked = r.proofFollowUpEnabled !== false;
      if (pMin) pMin.value = String(r.proofFollowUpDelayMinutes || 1.5);
      if (rHr) rHr.value = String(typeof r.dailyReportHourIst === 'number' ? r.dailyReportHourIst : 22);
      if (rTog) rTog.checked = r.dailyReportEnabled !== false;
    }

    async function saveOpsSettingsLive() {
      try {
        const res = await api('/api/bot/behavior', {
          method: 'POST',
          body: JSON.stringify({
            maintenanceMode: Boolean(document.getElementById('opsMaintenanceToggle').checked),
            maintenanceMessage: document.getElementById('opsMaintenanceMsg').value.trim(),
            proofFollowUpEnabled: Boolean(document.getElementById('opsProofFollowToggle').checked),
            proofFollowUpDelayMinutes: Number(document.getElementById('opsProofFollowMin').value || 1.5),
            dailyReportHourIst: Number(document.getElementById('opsReportHour').value || 22),
            dailyReportEnabled: Boolean(document.getElementById('opsDailyReportToggle').checked)
          })
        });
        if (res && res.rules) state.behaviorRules = res.rules;
        dirtyEditors.ops = false;
        showToast('Ops & Maintenance settings live saved!');
      } catch (err) {
        showToast(err.message);
      }
    }

    function renderBanList() {
      const box = document.getElementById('banListBox');
      if (!box) return;
      if (!state.banned.length) {
        box.innerHTML = '<div style="color:var(--muted);padding:4px 0;">Abhi koi user permanently banned nahi hai.</div>';
        return;
      }
      box.innerHTML = state.banned.map(u =>
        '<div class="kv-row" style="align-items:center;">' +
          '<div style="min-width:0;">' +
            '<strong style="color:var(--ink);">' + esc(u.customerName || u.id) + '</strong> ' +
            '<span class="mono" style="color:var(--muted);font-size:11px;">' + esc(u.customerHandle || u.id) + '</span>' +
            (u.banNote ? '<div style="font-size:11px;color:var(--red-text);">' + esc(u.banNote) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="btn btn-ghost btn-sm" onclick="unbanUser(' + esc(JSON.stringify(u.id)) + ')">Unban</button>' +
        '</div>'
      ).join('');
    }

    async function addPermanentBan() {
      const id = (document.getElementById('banInputId').value || '').trim();
      const note = (document.getElementById('banInputNote').value || '').trim();
      if (!id) { showToast('Telegram numeric ID ya lead ID daalein.'); return; }
      try {
        await api('/api/bot/bans', { method: 'POST', body: JSON.stringify({ leadId: id, note }) });
        document.getElementById('banInputId').value = '';
        document.getElementById('banInputNote').value = '';
        showToast('User permanently ban ho gaya.');
        refreshAll(false);
      } catch (err) {
        showToast(err.message);
      }
    }

    async function unbanUser(leadId) {
      try {
        await api('/api/bot/bans/' + encodeURIComponent(leadId), { method: 'DELETE' });
        showToast('User unban ho gaya.');
        refreshAll(false);
      } catch (err) {
        showToast(err.message);
      }
    }

    function renderOfferCodesEditor() {
      const box = document.getElementById('offerCodesEditor');
      if (!box) return;
      if (!state.offers.length) {
        box.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:4px 0;">Koi offer code nahi hai. "+ Add Code" dabao (e.g. SAVE50).</div>';
        return;
      }
      box.innerHTML = state.offers.map((o, idx) =>
        '<div style="border:1px solid var(--border);border-radius:10px;padding:8px;margin-bottom:8px;">' +
          '<div class="grid-2" style="margin-bottom:6px;">' +
            '<input type="text" placeholder="CODE (SAVE50)" value="' + esc(o.code || '') + '" oninput="state.offers[' + idx + '].code=this.value.toUpperCase()" />' +
            '<input type="number" min="1" max="400" placeholder="Off ₹" value="' + esc(String(o.discountInr || 50)) + '" oninput="state.offers[' + idx + '].discountInr=Number(this.value||0)" />' +
          '</div>' +
          '<div class="grid-2" style="margin-bottom:6px;">' +
            '<input type="date" value="' + esc(o.expiresAt || '') + '" oninput="state.offers[' + idx + '].expiresAt=this.value" />' +
            '<label style="display:flex;align-items:center;gap:6px;font-size:12px;"><input type="checkbox" ' + (o.active !== false ? 'checked' : '') + ' onchange="state.offers[' + idx + '].active=this.checked" /> Active (Used: ' + esc(String(o.usedCount || 0)) + ')</label>' +
          '</div>' +
          '<div style="display:flex;gap:6px;">' +
            '<button type="button" class="btn btn-ghost btn-sm" style="flex:1;" onclick="insertOfferIntoBroadcast(' + idx + ')">Use in Broadcast</button>' +
            '<button type="button" class="btn btn-danger btn-sm" onclick="state.offers.splice(' + idx + ',1);renderOfferCodesEditor()">Remove</button>' +
          '</div>' +
        '</div>'
      ).join('');
    }

    function addOfferCodeRow() {
      state.offers.push({ id: 'offer_' + Date.now(), code: '', discountInr: 50, maxUses: 0, usedCount: 0, expiresAt: '', active: true, note: '' });
      renderOfferCodesEditor();
    }

    function insertOfferIntoBroadcast(idx) {
      const o = state.offers[idx];
      if (!o || !o.code) { showToast('Pehle offer code likho.'); return; }
      const ta = document.getElementById('bcText');
      if (ta) {
        const snippet = '\\n\\nSpecial Offer Code: ' + o.code + ' (₹' + (o.discountInr || 0) + ' OFF)';
        ta.value = (ta.value || '').trim() + snippet;
        saveBcDraft();
        showToast(o.code + ' broadcast text me add ho gaya!');
      }
    }

    async function saveOfferCodesLive() {
      try {
        const res = await api('/api/bot/offers', {
          method: 'POST',
          body: JSON.stringify({ offers: state.offers })
        });
        state.offers = res.offers || [];
        dirtyEditors.offers = false;
        renderOfferCodesEditor();
        showToast('Offer codes live save ho gaye!');
      } catch (err) {
        showToast(err.message);
      }
    }

    // Track typing globally so background 50s auto-refresh never interrupts or wipes any typed text
    document.addEventListener('input', (ev) => {
      lastTypingAt = Date.now();
      const t = ev.target;
      if (!t || !t.closest) return;
      if (t.id === 'bcText' || t.id === 'bcLinkLabel' || t.id === 'bcLinkUrl' || t.id === 'bcAudience') {
        saveBcDraft();
      }
      if (t.closest('#proofLinksEditor')) dirtyEditors.proof = true;
      else if (t.closest('#offerCodesEditor')) dirtyEditors.offers = true;
      else if (t.closest('#tab-plans')) dirtyEditors.config = true;
      else if (t.closest('#tab-train')) dirtyEditors.behavior = true;
      else if (t.closest('#tab-server')) dirtyEditors.ops = true;
    }, true);
    document.addEventListener('change', (ev) => {
      const t = ev.target;
      if (!t || !t.closest) return;
      if (t.id === 'bcAudience') saveBcDraft();
      if (t.closest('#proofLinksEditor')) dirtyEditors.proof = true;
      else if (t.closest('#offerCodesEditor')) dirtyEditors.offers = true;
      else if (t.closest('#tab-plans')) dirtyEditors.config = true;
      else if (t.closest('#tab-train')) dirtyEditors.behavior = true;
      else if (t.closest('#tab-server')) dirtyEditors.ops = true;
    }, true);

    document.getElementById('serverUrlInput').value = SERVER_URL || '';
    restoreBcDraft();
    renderSimFeed();
    renderBackupStatus();
    checkAuthStatus();
  </script>
</body>
</html>`;
}

export function generateHopWebLauncherHtml(renderUrl = 'https://ai-deva-bot.onrender.com'): string {
  const cleanUrl = (renderUrl || 'https://ai-deva-bot.onrender.com').trim().replace(/\/+$/, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Admin Panel Launcher</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #F5F7FA; color: #172033; font-family: 'Inter', system-ui, -apple-system, sans-serif; overflow: hidden; }
    iframe { width: 100%; height: 100%; border: none; display: block; }
  </style>
</head>
<body>
  <iframe src="${cleanUrl}" allow="microphone; camera; clipboard-write; clipboard-read" allowfullscreen></iframe>
</body>
</html>`;
}
