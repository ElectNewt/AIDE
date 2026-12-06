/**
 * The look of AIDE for a plugin's own pages, served to them as
 * /_aide/style.css: the same colours and type, and the few plain elements a
 * page is made of, so a plugin reads as a part of AIDE and not as a web page
 * inside it. A page that links it follows the light and dark look by itself.
 */
export const PLUGIN_STYLE = `
:root {
  color-scheme: light;
  --bg: #ffffff;
  --panel: #f7f7f8;
  --raised: #f0f1f3;
  --hover: #e9ebee;
  --selected: #e1e6ef;
  --border: #e5e7eb;
  --border-strong: #d1d5db;
  --text: #1c1f24;
  --muted: #646c7a;
  --faint: #9aa1ad;
  --accent: #2563eb;
  --accent-hover: #1d4fd8;
  --accent-ink: #ffffff;
  --needs: #b06a00;
  --working: #2563eb;
  --ok: #1a7f37;
  --danger: #cf222e;
  --mono: ui-monospace, 'Cascadia Code', 'SF Mono', Menlo, Consolas, monospace;
  --sans: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --radius: 8px;
}
:root[data-theme='dark'] {
  color-scheme: dark;
  --bg: #0e1014;
  --panel: #13161c;
  --raised: #1a1e26;
  --hover: #20252f;
  --selected: #252b38;
  --border: #262b36;
  --border-strong: #353c4a;
  --text: #e4e7ee;
  --muted: #8a92a5;
  --faint: #5d6577;
  --accent: #7aa2ff;
  --accent-hover: #94b5ff;
  --accent-ink: #0b1020;
  --needs: #f2b53c;
  --working: #5aa9ff;
  --ok: #58c98b;
  --danger: #f0716a;
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body {
  padding: 20px 24px 40px;
  background: var(--bg);
  color: var(--text);
  font: 13.5px/1.5 var(--sans);
  -webkit-font-smoothing: antialiased;
}
h1 { font-size: 20px; margin: 0 0 12px; }
h2 { font-size: 15px; margin: 22px 0 8px; }
h3 { font-size: 12px; margin: 18px 0 6px; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
p { margin: 0 0 10px; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
code, pre, .mono { font-family: var(--mono); font-size: 12.5px; }
pre { margin: 0 0 10px; padding: 10px 12px; background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); overflow: auto; }
hr { border: none; border-top: 1px solid var(--border); margin: 16px 0; }
button, .btn {
  font: inherit; color: var(--text); background: var(--bg);
  border: 1px solid var(--border-strong); border-radius: 6px; padding: 5px 12px; cursor: pointer;
}
button:hover, .btn:hover { background: var(--hover); }
button.primary, .btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
button.primary:hover, .btn.primary:hover { background: var(--accent-hover); }
button:disabled { opacity: 0.5; cursor: default; }
input, select, textarea {
  font: inherit; color: var(--text); background: var(--bg);
  border: 1px solid var(--border-strong); border-radius: 6px; padding: 5px 9px;
}
input:focus, select:focus, textarea:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: 12px; font-weight: 600; color: var(--muted); padding: 6px 10px; border-bottom: 1px solid var(--border-strong); white-space: nowrap; }
td { padding: 6px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
tr:hover td { background: var(--panel); }
.muted { color: var(--muted); }
.small { font-size: 12px; }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.grow { flex: 1; }
.card { border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; background: var(--bg); }
.pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; background: var(--raised); color: var(--muted); white-space: nowrap; }
.pill.progress { background: color-mix(in srgb, var(--working) 14%, transparent); color: var(--working); }
.pill.done { background: color-mix(in srgb, var(--ok) 14%, transparent); color: var(--ok); }
.pill.warn { background: color-mix(in srgb, var(--needs) 16%, transparent); color: var(--needs); }
.pill.danger { background: color-mix(in srgb, var(--danger) 13%, transparent); color: var(--danger); }
`
