export interface DashboardAssets {
  nonce: string;
  cspSource: string;
  fonts: { sora600: string; sora800: string; mono: string };
  kariyerLogo: string;
  version: string;
  agentLogos: Record<string, string>;
}

const MARK = `<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><defs><radialGradient id="mb" cx=".34" cy=".3" r=".75"><stop offset="0" stop-color="#ffb3a8"/><stop offset=".12" stop-color="#ff8f80"/><stop offset=".48" stop-color="#e0301e"/><stop offset="1" stop-color="#9e1a0c"/></radialGradient><linearGradient id="mp" x1="0" x2="1"><stop offset="0" stop-color="#b48a5c"/><stop offset=".24" stop-color="#d8bb94"/><stop offset=".48" stop-color="#f1e3cc"/><stop offset=".7" stop-color="#dcc29e"/><stop offset="1" stop-color="#ad8455"/></linearGradient><linearGradient id="mr" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#e9d8bd"/><stop offset=".35" stop-color="#f4eadb"/><stop offset=".75" stop-color="#d2b48d"/><stop offset="1" stop-color="#b8946a"/></linearGradient></defs><rect x="3.6" y="2.2" width="16.8" height="19.6" rx="2" class="mark-face"/><rect x="3.2" y="2" width="17.6" height="1.3" rx=".65" fill="url(#mr)"/><rect x="3.2" y="20.7" width="17.6" height="1.3" rx=".65" fill="url(#mr)"/><rect x="1.4" y=".8" width="2.4" height="22.4" rx="1.2" fill="url(#mp)"/><rect x="20.2" y=".8" width="2.4" height="22.4" rx="1.2" fill="url(#mp)"/><rect x="4.6" y="4.4" width="14.8" height="7.2" rx="1.4" class="mark-ink"/><path d="M6.75 5.80L6.75 8.00M6.75 8.00L6.75 10.20M7.95 5.80L10.25 5.80M10.25 5.80L10.25 8.00M10.25 8.00L10.25 10.20M7.95 10.20L10.25 10.20M7.95 8.00L7.95 10.20M7.95 5.80L7.95 8.00M11.45 5.80L13.75 5.80M13.75 5.80L13.75 8.00M11.45 8.00L13.75 8.00M11.45 8.00L11.45 10.20M11.45 10.20L13.75 10.20M14.95 5.80L14.95 8.00M14.95 8.00L17.25 8.00M17.25 5.80L17.25 8.00M17.25 8.00L17.25 10.20" class="mark-digits" stroke-width="0.9" stroke-linecap="round"/><rect x="3.8" y="15.4" width="16.4" height="1.2" rx=".6" fill="url(#mr)"/><circle cx="16.4" cy="16.0" r="2.6" fill="url(#mb)"/></svg>`;

const APPLIED_AI = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="1.6" y="3.6" width="15.4" height="16.8" rx="4.6" stroke="currentColor" stroke-width="1.8"/><path d="M12.4 12h7.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="19.2" y="9.6" width="4.2" height="4.8" rx="1.3" fill="currentColor"/><circle cx="9.3" cy="12" r="3.3" fill="#e0301e"/></svg>`;

export function dashboardHtml(a: DashboardAssets): string {
  return /* html */`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; img-src data: ${a.cspSource}; font-src ${a.cspSource}; style-src 'unsafe-inline' ${a.cspSource}; script-src 'nonce-${a.nonce}'; form-action 'none'; base-uri 'none';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Tokalator</title>
  <style>
    @font-face { font-family: 'Vahid Sora'; src: url('${a.fonts.sora600}') format('woff2'); font-weight: 600; }
    @font-face { font-family: 'Vahid Sora'; src: url('${a.fonts.sora800}') format('woff2'); font-weight: 800; }
    @font-face { font-family: 'Geist Mono'; src: url('${a.fonts.mono}') format('woff2'); font-weight: 100 900; }
    :root {
      --bg: var(--vscode-sideBar-background, var(--vscode-editor-background, #1e1e1e));
      --fg: var(--vscode-sideBar-foreground, var(--vscode-foreground, #cccccc));
      --hi: var(--vscode-foreground, #e6e6e6);
      --desc: var(--vscode-descriptionForeground, #9d9d9d);
      --line: color-mix(in srgb, var(--fg) 14%, transparent);
      --card: color-mix(in srgb, var(--fg) 4%, var(--bg));
      --track: color-mix(in srgb, var(--fg) 10%, transparent);
      --rust: #e0301e;
      --rust-deep: #b4200f;
      --rust-text: var(--rust-deep);
      --mono: 'Geist Mono', var(--vscode-editor-font-family, ui-monospace, monospace);
      --head: 'Vahid Sora', var(--vscode-font-family, system-ui, sans-serif);
      --fs: var(--vscode-font-size, 13px);
      --fs-xs: calc(var(--fs) * .82);
      --fs-sm: calc(var(--fs) * .9);
      --rod: linear-gradient(180deg, #e9d8bd 0%, #f4eadb 35%, #d2b48d 75%, #b8946a 100%);
      --dowel: linear-gradient(90deg, #b48a5c 0%, #d8bb94 24%, #f1e3cc 48%, #dcc29e 70%, #ad8455 100%);
      --bead-red: radial-gradient(circle at 34% 30%, #ffb3a8 0%, #ff8f80 12%, #e0301e 48%, #9e1a0c 100%);
      --bead-ink: radial-gradient(circle at 34% 30%, #b9b9bf 0%, #6e6e75 20%, #2e2e33 58%, #45454c 88%, #5a5a62 100%);
      --bead-white: radial-gradient(circle at 34% 30%, #fff 0%, #f6f2ee 40%, #ddd5cd 100%);
      --bead-claude: radial-gradient(circle at 34% 30%, #ffd0b0 0%, #f5a06a 14%, #d97757 50%, #a4522f 100%);
    }
    body.vscode-dark, body.vscode-high-contrast { --rust-text: #ff7a66; --bead-ink: radial-gradient(circle at 34% 30%, #ffffff 0%, #ece6df 38%, #b8afa5 100%); }
    body.vscode-high-contrast { --line: var(--vscode-contrastBorder, #6fc3df); }
    * { box-sizing: border-box; }
    html, body { overflow-x: hidden; }
    body { margin: 0; padding: 10px 12px 16px; background: var(--bg); color: var(--fg); font-family: var(--vscode-font-family, system-ui, sans-serif); font-size: var(--fs); line-height: 1.45; }
    button { font: inherit; color: inherit; }
    .mono { font-family: var(--mono); }
    .hdr { display: flex; align-items: center; gap: 7px; min-width: 0; flex-wrap: nowrap; }
    .mark { width: 22px; height: 22px; flex: none; }
    .mark-face { fill: var(--bg); } .mark-ink { fill: var(--hi); } .mark-digits { stroke: var(--bg); fill: none; }
    .word { font: 800 calc(var(--fs) * 1.25)/1 var(--head); letter-spacing: -.035em; color: var(--hi); white-space: nowrap; }
    .bo { display: inline-block; width: .5em; height: .5em; border-radius: 50%; background: var(--bead-red); margin: 0 .01em; }
    .hdr-sp { flex: 1; min-width: 0; }
    .live-tag { display: inline-flex; align-items: center; gap: 5px; font: var(--fs-xs) var(--mono); color: var(--desc); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .bead { display: inline-block; width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--bead-red); }
    .bead.ink { background: var(--bead-ink); }
    .bead.white { background: var(--bead-white); box-shadow: inset 0 0 0 .5px rgba(0,0,0,.15); }
    .bead.ag-claude-code { background: var(--bead-claude); }
    .bead.pulse { animation: pulse 1.8s ease-in-out infinite; }
    @keyframes pulse { 50% { opacity: .45; } }
    .ver { position: relative; flex: none; display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; background: var(--card); box-shadow: inset 0 0 0 1px var(--line); font: var(--fs-xs) var(--mono); color: var(--desc); }
    .hbtns { display: inline-flex; flex: none; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--line); }
    .hbtns button { display: grid; place-items: center; width: 22px; height: 20px; padding: 0; border: 0; background: none; color: var(--desc); cursor: pointer; }
    .hbtns button + button { box-shadow: inset 1px 0 0 var(--line); }
    .hbtns button:hover { color: var(--hi); }
    .hbtns svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    .aai { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; margin: 18px 0 0; padding: 12px 0 0; border: 0; border-top: 1px solid var(--line); background: none; color: var(--fg); font: inherit; text-align: left; cursor: pointer; }
    .aai svg { width: 24px; height: 24px; }
    .aai b { display: block; font: 600 var(--fs-sm) var(--head); color: var(--hi); }
    .aai small { display: block; font-size: var(--fs-xs); line-height: 1.35; color: var(--desc); }
    .aai i { font-style: normal; color: var(--desc); }
    .aai:hover b, .aai:hover i { color: var(--rust-text); }
    .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 14px; margin: 14px 0 0; }
    .support { display: flex; align-items: center; gap: 6px; padding: 0; font: var(--fs-xs) var(--mono); color: var(--desc); background: none; border: 0; cursor: pointer; }
    .support img { height: 11px; display: block; padding: 2px 4px; border-radius: 3px; background: #fff; }
    .support:hover { color: var(--hi); }
    .comp { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border-radius: 4px; font: var(--fs-xs) var(--mono); box-shadow: inset 0 0 0 1px var(--line); white-space: nowrap; }
    .comp.tone-active { color: var(--rust-text); } .comp[role=button] { cursor: pointer; }
    .tabs { display: flex; flex-wrap: wrap; gap: 2px; margin: 12px 0 14px; border-bottom: 1px solid var(--line); }
    .tabs button { background: none; border: 0; padding: 6px 6px 7px; cursor: pointer; color: var(--desc); font-weight: 600; border-bottom: 2px solid transparent; margin-bottom: -1px; }
    .tabs button[aria-selected=true] { color: var(--hi); border-bottom-color: var(--rust); }
    .tabs button:focus-visible, [role=button]:focus-visible, .btn:focus-visible { outline: 1px solid var(--vscode-focusBorder, var(--rust)); outline-offset: 2px; }
    .frame { margin: 0 0 14px; padding: 12px 0 0; border-top: 1px solid var(--line); }
    .pane > .frame:first-child, .rr + .frame { padding-top: 0; border-top: 0; }
    .kick { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; min-width: 0; font: 600 var(--fs)/1.35 var(--head); letter-spacing: -.01em; color: var(--hi); }
    .kick > span:first-child { min-width: 0; }
    .kick > span + span { flex: none; max-width: 60%; font: var(--fs-xs) var(--mono); letter-spacing: 0; color: var(--desc); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .big { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; margin-top: 6px; }
    .big b { font: 800 calc(var(--fs) * 2.4)/1.05 var(--head); letter-spacing: -.04em; color: var(--hi); }
    .big span { font: var(--fs-sm) var(--mono); color: var(--desc); }
    .rodbar { position: relative; height: 6px; margin: 10px 7px 8px 0; border-radius: 6px; background: var(--rod); }
    .rodbar .fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 6px; background: linear-gradient(90deg, var(--rust-deep), var(--rust)); transition: width .8s cubic-bezier(.2,.7,.2,1); }
    .rodbar .knob { position: absolute; top: -4px; width: 14px; height: 14px; margin-left: -7px; border-radius: 50%; background: var(--bead-red); transition: left .8s cubic-bezier(.2,.7,.2,1); }
    .meta { font: var(--fs-xs) var(--mono); color: var(--desc); overflow-wrap: anywhere; }
    .meta b { color: var(--fg); font-weight: 500; }
    .find { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 8px 10px; margin: 8px 0 0; border-radius: 4px; background: var(--card); box-shadow: inset 0 0 0 1px var(--line); }
    .find b { display: block; color: var(--hi); font-weight: 600; overflow-wrap: anywhere; }
    .find small { display: block; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .act { background: none; border: 0; padding: 2px 0; font: 600 var(--fs-xs) var(--mono); color: var(--rust-text); cursor: pointer; white-space: nowrap; }
    .find.cmdf { display: block; }
    .find.next { background: color-mix(in srgb, var(--rust) 7%, var(--bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rust) 30%, transparent); }
    .fhead { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; align-items: center; }
    .xb { background: none; border: 0; padding: 0 2px; font: var(--fs-sm) var(--mono); color: var(--desc); cursor: pointer; }
    .xb:hover { color: var(--hi); }
    .cmd { display: flex; align-items: center; gap: 8px; height: 28px; margin-top: 8px; padding-left: 10px; min-width: 0; border-radius: 4px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); font: 500 var(--fs-sm) var(--mono); color: var(--hi); }
    .cmd .g { flex: none; color: var(--rust); font-weight: 700; }
    .cmd code { flex: 1 1 auto; min-width: 0; font: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cmd button { flex: none; align-self: stretch; display: inline-flex; align-items: center; padding: 0 10px; border: 0; background: none; box-shadow: inset 1px 0 0 var(--line); font: 600 var(--fs-xs) var(--mono); color: var(--rust-text); cursor: pointer; white-space: nowrap; }
    .cmd button .tick { margin: 0; }
    .cmd.inline { flex: 0 1 auto; height: 24px; margin-top: 0; }
    .tags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }
    .tag { padding: 1px 6px; border-radius: 4px; background: var(--track); font: var(--fs-xs) var(--mono); color: var(--fg); white-space: nowrap; }
    .kick .vers { color: var(--hi); font-weight: 600; } .kick .vers i { font-style: normal; color: var(--rust); }
    .urow { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 8px; margin: 8px 0 4px; min-width: 0; }
    .urow > span { flex: none; font: var(--fs-xs) var(--mono); color: var(--desc); white-space: nowrap; }
    .urow > .cmd { max-width: 100%; }
    .uit { display: grid; grid-template-columns: 9px minmax(0, 1fr); gap: 8px; padding: 7px 0; border-top: 1px solid var(--line); }
    .uit .bead { margin-top: 5px; }
    .uit b { display: block; color: var(--hi); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .uit small { display: block; font: var(--fs-xs) var(--mono); color: var(--desc); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .umore { display: block; padding-top: 7px; border-top: 1px solid var(--line); font: var(--fs-xs) var(--mono); color: var(--desc); text-decoration: none; }
    .umore:hover { color: var(--rust-text); }
    .abacus { display: grid; gap: 7px; margin-top: 10px; }
    .arow { display: grid; grid-template-columns: 54px minmax(0, 1fr) 30px; gap: 8px; align-items: center; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .arow > b { text-align: right; color: var(--hi); font-weight: 600; }
    .arow > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rail { position: relative; display: flex; align-items: center; gap: 2px; height: 12px; padding: 0 2px; min-width: 0; overflow: hidden; }
    .rail::before { content: ""; position: absolute; left: 0; right: 0; top: 5px; height: 3px; border-radius: 3px; background: var(--rod); }
    .rail i { position: relative; width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--bead-ink); }
    .rail i.n { background: var(--bead-red); }
    .rail em { position: relative; font-style: normal; font: var(--fs-xs) var(--mono); color: var(--desc); padding-left: 3px; background: var(--bg); }
    .foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 10px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); font: var(--fs-xs) var(--mono); color: var(--desc); }
    .foot b { color: var(--hi); font-weight: 600; }
    .stat { display: flex; justify-content: space-between; gap: 10px; padding: 5px 0; border-top: 1px solid var(--line); }
    .stat:first-of-type { border-top: 0; }
    .stat span { color: var(--desc); } .stat b { font: 500 var(--fs-sm) var(--mono); color: var(--hi); text-align: right; }
    .agent { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 7px; align-items: center; padding: 6px 0; border-top: 1px solid var(--line); }
    .agent .nm { display: flex; align-items: center; gap: 5px; min-width: 0; color: var(--hi); font-weight: 600; }
    .agent .nm span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .agent small { grid-column: 2 / 4; font: var(--fs-xs) var(--mono); color: var(--desc); margin-top: -4px; }
    .agent > b { font: 600 var(--fs-sm) var(--mono); color: var(--hi); }
    .alogo { width: 14px; height: 14px; flex: none; }
    .seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--line); }
    .seg button { height: 22px; padding: 0 9px; border: 0; border-radius: 3px; background: none; font: var(--fs-xs) var(--vscode-font-family, system-ui, sans-serif); color: var(--desc); cursor: pointer; }
    .seg button[aria-pressed=true] { background: var(--hi); color: var(--bg); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 14px; }
    .chip { height: 24px; padding: 0 8px; border: 1px solid var(--line); border-radius: 4px; background: var(--card); font-size: var(--fs-xs); color: var(--fg); cursor: pointer; white-space: nowrap; }
    .chip:hover { color: var(--hi); border-color: var(--desc); }
    .chip:focus-visible { outline: 1px solid var(--vscode-focusBorder, var(--rust)); }
    .legend { display: flex; flex-wrap: wrap; gap: 3px 14px; font-size: var(--fs-xs); color: var(--desc); }
    .legend b { font: 600 var(--fs-xs) var(--mono); color: var(--hi); }
    .legend i { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 4px; vertical-align: 0; }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); table-layout: fixed; }
    th { font: var(--fs-xs) var(--mono); color: var(--desc); text-align: right; padding: 0 0 5px; }
    th:first-child, td:first-child { text-align: left; }
    td { padding: 5px 0; border-top: 1px solid var(--line); text-align: right; font-family: var(--mono); font-size: var(--fs-xs); color: var(--hi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    td:first-child { font-family: inherit; font-size: var(--fs-sm); color: var(--fg); }
    td.zero { color: var(--rust-text); font-weight: 600; }
    col.c1 { width: 46%; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 26px; padding: 0 10px; border: 0; border-radius: 4px; background: var(--hi); color: var(--bg); font-weight: 600; font-size: var(--fs-sm); cursor: pointer; }
    .btn.ghost { background: none; color: var(--hi); box-shadow: inset 0 0 0 1px var(--line); }
    .btn.wide { width: 100%; margin-top: 10px; }
    .tool { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 9px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); cursor: pointer; }
    .tool:first-of-type { border-top: 0; }
    .tool b { display: block; color: var(--hi); font-weight: 600; }
    .tool small { display: block; font-size: var(--fs-xs); color: var(--desc); overflow-wrap: anywhere; }
    .tool small.ok { color: var(--fg); }
    .tool small.warn { color: var(--rust-text); }
    .ic { width: 20px; height: 20px; fill: none; stroke: var(--hi); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    .ic .bd { fill: #e0301e; stroke: none; } .ic .bh { fill: #ffb3a8; stroke: none; }
    .tick { width: 14px; height: 14px; fill: none; stroke: var(--rust); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vertical-align: -2px; margin-right: 3px; }
    .arrow { color: var(--desc); font-family: var(--mono); }
    .mem { display: grid; grid-template-columns: minmax(0, 1fr) 54px 44px; gap: 8px; align-items: center; padding: 4px 0; cursor: pointer; font-size: var(--fs-sm); }
    .mem span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mem .mini { height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
    .mem .mini i { display: block; height: 100%; background: var(--rust); }
    .mem b { font: 500 var(--fs-xs) var(--mono); text-align: right; color: var(--hi); }
    .grp { display: flex; justify-content: space-between; font: var(--fs-xs) var(--mono); color: var(--desc); margin: 10px 0 2px; }
    .grp:first-child { margin-top: 0; }
    .fold > summary { list-style: none; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .fold > summary::-webkit-details-marker { display: none; }
    .fold > summary::after { content: '+'; font-family: var(--mono); color: var(--desc); }
    .fold[open] > summary::after { content: '\\2212'; }
    .fold > summary .kick { flex: 1; }
    .file { display: grid; grid-template-columns: minmax(0, 1fr) 46px 38px 12px; gap: 6px; align-items: center; padding: 4px 0; cursor: pointer; font-size: var(--fs-sm); }
    .file span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .file.active span:first-child { color: var(--hi); font-weight: 600; }
    .file .mini { height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
    .file .mini i { display: block; height: 100%; background: var(--rust); }
    .file b { font: 500 var(--fs-xs) var(--mono); text-align: right; color: var(--desc); }
    .file .x { display: flex; gap: 2px; }
    .file .x button { border: 0; background: none; padding: 0 2px; color: var(--desc); cursor: pointer; font-family: var(--mono); font-size: var(--fs-xs); }
    .hk { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 6px; align-items: center; padding: 4px 0; font-size: var(--fs-sm); cursor: pointer; }
    .hk span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hk code { font: var(--fs-xs) var(--mono); color: var(--desc); }
    .hk button { border: 0; background: none; color: var(--desc); cursor: pointer; font-family: var(--mono); }
    .issue { font-size: var(--fs-xs); padding: 0 0 4px 10px; color: var(--rust-text); }
    .issue.info { color: var(--desc); }
    .adv { padding: 8px 0; border-top: 1px solid var(--line); }
    .adv:first-of-type { border-top: 0; }
    .adv > b { display: block; color: var(--hi); font-weight: 600; }
    .cmp { display: grid; grid-template-columns: 42px minmax(0, 1fr) 34px; gap: 6px; align-items: center; font: var(--fs-xs) var(--mono); color: var(--desc); margin-top: 4px; }
    .cmp .mini { height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
    .cmp .mini i { display: block; height: 100%; background: var(--fg); opacity: .55; }
    .cmp .mini.to i { background: var(--rust); opacity: 1; }
    .cmp b { text-align: right; color: var(--hi); font-weight: 500; }
    .row-btns { display: flex; gap: 6px; margin-top: 8px; }
    .empty { color: var(--desc); font-size: var(--fs-sm); }
    .note { font: var(--fs-xs) var(--mono); color: var(--desc); margin: 8px 0 0; }
    .note a { color: var(--rust-text); }
    .pills { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
    .pill { padding: 1px 7px; border-radius: 4px; background: var(--track); font: var(--fs-xs) var(--mono); color: var(--fg); white-space: nowrap; }
    button.pill { border: 0; color: var(--rust-text); cursor: pointer; }
    .pill.hot { background: var(--rust-deep); color: #fff; }
    .srow { padding: 9px 0; border-top: 1px solid var(--line); }
    .kick + .srow, .kick + .agent { border-top: 0; }
    .srow:last-child, .tool:last-child, .agent:last-child { padding-bottom: 0; }
    .srow .top { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
    .srow .top b { color: var(--hi); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .srow .top .bead { align-self: center; }
    .srow .top b + span { font: var(--fs-xs) var(--mono); color: var(--desc); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
    .srow .top em { font: 600 var(--fs-xs) var(--mono); color: var(--hi); font-style: normal; flex: none; }
    .srow .meter { height: 6px; margin: 6px 0; border-radius: 3px; background: var(--track); overflow: hidden; }
    .srow .meter i { display: block; height: 100%; background: var(--rust); }
    .srow .bot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 10px; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .btn.sm { height: 22px; padding: 0 8px; font-size: var(--fs-xs); }
    .rr { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; color: var(--desc); font-size: var(--fs-sm); }
    .kick .streak { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--rust-text); }
    .kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); border-radius: 4px; box-shadow: inset 0 0 0 1px var(--line); }
    .kpis div { padding: 9px 2px 8px; text-align: center; min-width: 0; }
    .kpis div + div { border-left: 1px solid var(--line); }
    .kpis b { display: block; font: 600 calc(var(--fs) * 1.12)/1.3 var(--mono); font-variant-numeric: tabular-nums; letter-spacing: -.02em; color: var(--hi); white-space: nowrap; }
    .kpis span { display: block; font-size: var(--fs-xs); color: var(--desc); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .under { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 10px; margin-top: 7px; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .insight { margin-bottom: 14px; padding: 10px 12px 12px; border-radius: 4px; background: color-mix(in srgb, var(--rust) 7%, var(--bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rust) 30%, transparent); }
    .insight .ih { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; font: 600 var(--fs-sm) var(--head); color: var(--rust-text); }
    .insight p { margin: 0; color: var(--hi); text-wrap: pretty; }
    .heat { display: grid; grid-template-columns: 14px repeat(20, minmax(0, 14px)); gap: 3px; margin-top: 10px; }
    .heat > div { display: grid; gap: 3px; }
    .heat .hday { grid-template-rows: repeat(7, minmax(0, 1fr)); }
    .heat span { display: flex; align-items: center; font: 9px/1 var(--mono); color: var(--desc); }
    .heat i { display: block; aspect-ratio: 1; }
    .heat i, .hleg i { border-radius: 3px; background: var(--track); }
    .heat .l1, .hleg .l1 { background: color-mix(in srgb, var(--rust) 24%, var(--bg)); }
    .heat .l2, .hleg .l2 { background: color-mix(in srgb, var(--rust) 52%, var(--bg)); }
    .heat .l3, .hleg .l3 { background: color-mix(in srgb, var(--rust) 82%, var(--bg)); }
    .heat .l4, .hleg .l4 { border-radius: 50%; background: var(--bead-red); }
    .heat .nx { background: none; border: 1px dashed var(--line); }
    .hmon { position: relative; height: 1.5em; max-width: 337px; margin: 3px 0 0 17px; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .hmon span { position: absolute; }
    .hleg { display: flex; align-items: center; gap: 3px; margin: 4px 0 0 17px; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .hleg i { width: 9px; height: 9px; flex: none; }
    .hleg span:first-child { margin-right: 3px; } .hleg span:last-child { margin-left: 3px; }
    .spark { position: relative; height: 52px; margin-top: 10px; }
    .spark svg { display: block; width: 100%; height: 100%; }
    .spark .bead { position: absolute; margin: -4.5px 0 0 -4.5px; }
    .axis { display: flex; justify-content: space-between; margin-top: 4px; font: var(--fs-xs) var(--mono); color: var(--desc); }
    .mixbar { display: flex; gap: 2px; height: 10px; margin: 10px 0 8px; border-radius: 3px; overflow: hidden; }
    .proj { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) auto; gap: 10px; align-items: center; margin-top: 8px; font: var(--fs-xs) var(--mono); }
    .proj span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .proj b { min-width: 78px; text-align: right; font-weight: 400; color: var(--desc); white-space: nowrap; }
    .proj .mini { height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
    .proj .mini i { display: block; height: 100%; border-radius: 3px; background: var(--fg); }
    .proj .mini.top i { background: var(--rust); }
    .ask { display: flex; gap: 6px; margin-top: 8px; }
    .ask input { flex: 1; min-width: 0; height: 32px; padding: 0 10px; border: 1px solid var(--vscode-input-border, var(--line)); border-radius: 4px; background: var(--vscode-input-background, var(--bg)); color: var(--vscode-input-foreground, var(--fg)); font: inherit; font-size: var(--fs-sm); }
    .ask input:focus-visible { outline: 1px solid var(--vscode-focusBorder, var(--rust)); }
    .ask input::placeholder { color: var(--desc); }
    .ask .btn { flex: none; width: 32px; height: 32px; padding: 0; border-radius: 4px; }
    .ask svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    .toast { position: fixed; left: 12px; right: 12px; bottom: 10px; padding: 7px 10px; border-radius: 4px; background: var(--hi); color: var(--bg); font-size: var(--fs-sm); opacity: 0; transform: translateY(8px); transition: opacity .2s, transform .2s; pointer-events: none; }
    .toast.show { opacity: 1; transform: none; }
    .err { color: var(--rust-text); font: var(--fs-sm) var(--mono); }
    .pane { animation: enter .25s ease both; }
    @keyframes enter { from { opacity: 0; transform: translateY(4px); } }
    @media (max-width: 319px) { .live-tag > span + span { display: none; } }
    @media (prefers-reduced-motion: reduce) { .pane, .bead.pulse { animation: none; } .rodbar .fill, .rodbar .knob { transition: none; } }
    .wood { position: relative; border-radius: 4px; background: var(--rod) center top / 100% 3px no-repeat, var(--rod) center bottom / 100% 3px no-repeat, var(--card); }
    .wood::before, .wood::after { content: ""; position: absolute; top: -5px; bottom: -5px; width: 7px; border-radius: 4px; background: var(--dowel); pointer-events: none; }
    .wood::before { left: -4px; } .wood::after { right: -4px; }
    .pane > .frame.wood { margin: 6px 4px 20px; padding: 15px 14px 14px; border-top: 0; }
    .wood + .frame { padding-top: 0; border-top: 0; }
    .kpis.wood { margin: 6px 4px 14px; padding: 3px; box-shadow: none; }
    @media (max-width: 280px) { .kpis.wood b { font-size: var(--fs-sm); letter-spacing: -.04em; } }
  </style>
</head>
<body>
  <div id="app" aria-live="polite"></div>
  <div id="toast" class="toast" role="status"></div>
  <script nonce="${a.nonce}">
    var vscode = acquireVsCodeApi();
    var app = document.getElementById('app');
    var MARK = ${JSON.stringify(MARK)};
    var KARIYER = ${JSON.stringify(a.kariyerLogo)};
    var VERSION = ${JSON.stringify(a.version)};
    var LOGOS = ${JSON.stringify(a.agentLogos)};
    var prefs = vscode.getState() || {};
    var lastData = null, toastTimer = 0;
    var KIND = { system: ['System', '#8a8a90'], tool: ['Tools', 'var(--hi)'], skill: ['Skills', '#e0301e'], mcp: ['MCP', '#b48a5c'], instructions: ['Instructions', '#6e6e75'], memory: ['Memory', '#d2b48d'] };
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function tok(n) { n = Math.max(0, Math.round(+n || 0)); function d(x, k) { return x.toFixed(k).replace(/\\.0$/, ''); } if (n >= 1e9) return d(n / 1e9, 1) + 'B'; if (n >= 1e6) return d(n / 1e6, n >= 1e7 ? 0 : 1) + 'M'; if (n >= 1e3) return d(n / 1e3, n >= 1e5 ? 0 : 1) + 'K'; return String(n); }
    function money() { return !lastData || lastData.costDisplay !== 'tokens'; }
    function usd(n) { n = +n || 0; if (n > 0 && n < 0.01) return '<$0.01'; return '$' + (n < 100 ? n.toFixed(2) : Math.round(n)); }
    function pct(x) { return (x * 100 >= 10 || x === 0 ? Math.round(x * 100) : (x * 100).toFixed(1)) + '%'; }
    function ago(iso) { var m = Math.floor((Date.now() - Date.parse(iso)) / 60000); if (!(m >= 1)) return 'now'; if (m < 60) return m + 'm ago'; var h = Math.floor(m / 60); return h < 24 ? h + 'h ago' : Math.floor(h / 24) + 'd ago'; }
    function total(u) { return u ? u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens : 0; }
    function bead(cls) { return '<span class="bead ' + (cls || '') + '"></span>'; }
    function agentBead(id, cls) { return bead('ag-' + esc(id) + (cls ? ' ' + cls : '')); }
    function tick() { return '<svg class="tick" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.6 6.2 12 13.5 3.8"/></svg>'; }
    function ic(paths, bx, by) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + paths + '<circle class="bd" cx="' + bx + '" cy="' + by + '" r="2.4"/><circle class="bh" cx="' + (bx - .75) + '" cy="' + (by - .8) + '" r=".8"/></svg>'; }
    var ICONS = {
      secure: ic('<path d="M12 3.2 19 6v5.4c0 4.5-3 7.6-7 8.8-4-1.2-7-4.3-7-8.8V6z"/>', 12, 11.5),
      instructions: ic('<path d="M6.5 3.5h7.5l4 4v13h-11.5z"/><path d="M14 3.5v4h4M9 13h6M9 16.5h3.5"/>', 15.5, 16.5),
      checks: ic('<path d="M4 6.5h9M4 12h7M4 17.5h9"/>', 17.5, 12),
      maps: ic('<path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5-5.5 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>', 15, 11.5),
      doctor: ic('<path d="M6.5 3.5h7.5l4 4v13h-11.5z"/><path d="M9 13.5l2 2 4-4.5"/>', 17, 5.5),
      ignore: ic('<path d="M4 6h16M4 11h10M4 16h7M15 15l5 5M20 15l-5 5"/>', 17.5, 11)
    };
    function toast(msg) { var el = document.getElementById('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800); }
    function save() { vscode.setState(prefs); }
    function frame(kick, right, body, extra) { return '<div class="frame' + (extra || '') + '"><div class="kick"><span>' + kick + '</span>' + (right ? '<span>' + right + '</span>' : '') + '</div>' + body + '</div>'; }
    function rodbar(share) { var p = Math.max(0, Math.min(100, share * 100)); return '<div class="rodbar"><div class="fill" style="width:' + p.toFixed(2) + '%"></div><div class="knob" style="left:' + p.toFixed(2) + '%"></div></div>'; }
    function fold(key, open, kick, right, body) { var o = prefs.open && key in prefs.open ? prefs.open[key] : open; return '<details class="frame fold"' + (o ? ' open' : '') + ' data-fold="' + key + '"><summary><span class="kick"><span>' + kick + '</span><span>' + (right || '') + '</span></span></summary><div style="margin-top:8px">' + body + '</div></details>'; }
    function mins(ms) { var m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : Math.floor(m / 1440) + 'd'; }
    function logo(id) { return LOGOS[id] ? '<img class="alogo" src="' + esc(LOGOS[id]) + '" alt="">' : ''; }

    function modelName(id) { var m = ((lastData && lastData.models) || []).filter(function (x) { return x.id === id; })[0]; return (m ? m.label : id).replace(/^Claude /, ''); }
    function cmdChip(text, action, attrs) { return '<div class="cmd' + (attrs && attrs.inline ? ' inline' : '') + '" title="' + esc(text) + '"><span class="g">›</span><code>' + esc(text) + '</code><button data-action="' + action + '"' + (attrs && attrs.id ? ' data-id="' + esc(attrs.id) + '"' : '') + (attrs && attrs.i != null ? ' data-i="' + attrs.i + '"' : '') + ' aria-label="Copy ' + esc(text) + '">Copy</button></div>'; }
    function evText(e) { var v = e.unit === 'pct' ? Math.round(e.value * 100) + '%' : e.unit === 'tokens' ? tok(e.value) : e.unit === 'hours' ? (+e.value).toFixed(1) + 'h' : String(Math.round(e.value)); return (e.prefix || '') + v + (e.suffix || ''); }
    function tags(list) { return list.length ? '<div class="tags">' + list.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' : ''; }
    function times(n) { return n === 1 ? 'once' : n + ' times'; }
    function reasonText(r) {
      switch (r.kind) {
        case 'mcp': return r.name === 'MCP' ? 'MCP · you use ' + r.count + ' server' + (r.count === 1 ? '' : 's') : r.name + ' · ' + r.count + ' calls';
        case 'command': return r.name + ' · used ' + times(r.count);
        case 'tool': return r.name + ' · ' + r.count + ' calls';
        case 'hooks': return (r.name === 'hooks' ? 'Hooks' : r.name + ' hook') + ' · ' + r.count + ' runs';
        case 'skill': return 'Skills · used ' + times(r.count);
        case 'plugin': return r.name + ' plugin · used ' + times(r.count);
        case 'model': return r.name + ' · ' + r.count + ' requests';
        default: return r.name + ' · your client';
      }
    }
    function updateFrame(u) {
      var up = !!(u.installed && u.latest && u.versions.length > 0), removed = u.removed || [];
      if (!up && !removed.length) return '';
      var right = up ? '<span class="vers">' + esc(u.installed) + ' <i>→</i> ' + esc(u.latest) + '</span>' : esc(u.installed || '');
      var b = '';
      if (up) b += '<div class="urow"><span>' + u.versions.length + ' version' + (u.versions.length === 1 ? '' : 's') + (u.relevantCount ? ' · ' + u.relevantCount + ' for you' : '') + '</span>' + cmdChip('claude update', 'updateCopy', { inline: true }) + '</div>';
      removed.forEach(function (r) { b += '<div class="uit">' + bead('') + '<div><b>' + esc(r.name) + (r.gone ? ' removed in ' : ' goes away in ') + esc(r.removedIn) + '</b><small>you used it ' + esc(times(r.uses)) + '</small></div></div>'; });
      u.items.forEach(function (it, i) { b += '<div class="uit">' + bead(i === 0 && !removed.length ? '' : 'ink') + '<div><b title="' + esc(it.text) + '">' + esc(it.title.replace(/\x60/g, '')) + '</b><small>' + esc(reasonText(it.reason)) + '</small></div></div>'; });
      if (up && u.rest > 0) b += '<a class="umore" href="#" data-action="updateOpen">+' + u.rest + ' more in the changelog</a>';
      var key = 'update:' + (u.latest || '');
      var open = !u.seen || (prefs.open && prefs.open[key]);
      return '<details class="frame fold"' + (open ? ' open' : '') + ' data-fold="' + esc(key) + '"><summary><span class="kick"><span>Claude Code update</span><span>' + right + '</span></span></summary>' + b + '</details>';
    }

    function curTab() { return prefs.tab === 'insights' ? 'tokalog' : ['harness', 'tokalog'].indexOf(prefs.tab) >= 0 ? prefs.tab : 'session'; }
    function header(s, sum, live) {
      var h = '<div class="hdr">' + MARK + '<span class="word">Tokalat<i class="bo"></i>r</span>' + (VERSION ? '<span class="ver" title="Tokalator ' + esc(VERSION) + '">' + esc(VERSION) + '</span>' : '');
if (sum) h += '<span class="live-tag" title="Claude Code' + (live ? ', active session' : sum.lastActivityAt ? ', ' + esc(ago(sum.lastActivityAt)) : '') + '">' + agentBead('claude-code', live ? 'pulse' : '') + '<span style="overflow:hidden;text-overflow:ellipsis">Claude Code</span></span>';
      h += '<span class="hdr-sp"></span>';
      if (s.companion) h += '<span class="comp tone-' + esc(s.companion.tone) + '"' + (s.companion.command ? ' role="button" tabindex="0" data-action="companion"' : '') + ' title="' + esc(s.companion.detail || '') + '">' + esc(s.companion.label) + '</span>';
      h += '<span class="hbtns"><button data-action="refresh" title="Refresh" aria-label="Refresh"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 6.2A5.3 5.3 0 0 0 3.4 4.6M2.8 9.8a5.3 5.3 0 0 0 9.8 1.6"/><path d="M13.4 2.6v3.6H9.8M2.6 13.4V9.8h3.6"/></svg></button><button data-action="openSettings" title="Settings" aria-label="Settings"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7"/><circle cx="11" cy="4.5" r="1.6"/><circle cx="5" cy="11.5" r="1.6"/></svg></button></span>';
      h += '</div>';
      var tab = curTab();
      h += '<div class="tabs" role="tablist">' + [['session', 'Session'], ['harness', 'Harness'], ['tokalog', 'Tokalog']].map(function (t) { return '<button role="tab" data-action="tab" data-tab="' + t[0] + '" aria-selected="' + (tab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>';
      return h;
    }

    function sessionPane(s, ctx) {
      var h = '', cd = s.costDisplay || 'dollars', sum = s.claudeCode, ses = ctx.ses, ins = s.insights && (!ses || !ses.sessionId || s.insights.sessionId === ses.sessionId) ? s.insights : null;
      var body = '';
      if (ctx.unknownWindow) {
        body += '<div class="big"><b>' + tok(ses.contextTokens) + '</b><span>tokens · window unknown</span></div><div class="meta">' + esc(ses.model) + ' is not in the catalog</div>';
      } else {
        body += '<div class="big"><b>' + tok(ctx.tot) + '</b><span>/ ' + tok(ctx.cap) + ' · ' + pct(ctx.cap ? ctx.tot / ctx.cap : 0) + '</span></div>' + rodbar(ctx.cap ? ctx.tot / ctx.cap : 0);
        body += '<div class="meta">' + esc(ctx.modelLabel) + (s.modelChosenByYou && !ctx.live ? ' · Chosen by you' : '') + (ctx.rate && money() ? ' · <b>$' + ctx.rate.inputCostPerMTok + ' / $' + ctx.rate.outputCostPerMTok + '</b> per MTok' : '') + '</div>';
      }
      if (ctx.live) {
        var row = (s.sessions || []).filter(function (r) { return r.sessionId === ses.sessionId; })[0], left = row ? row.cacheExpiresAt - Date.now() : 0, pl = [], lastC = (ses.compactions || []).length;
        if (row) pl.push(left > 0 ? ['cache ' + mins(left) + ' left', left < 600000, 'Prompt cache expires in ' + mins(left)] : ['cache expired', true, 'The next turn writes the context to the cache again']);
        if (s.rot) pl.push(['rot ' + s.rot.score, s.rot.level === 'act', 'Context rot, 0 to 100. Watch at 35, hand off at 50']);
        if (sum) pl.push(['cache hit ' + pct(sum.cacheHitRate || 0), false, 'Prompt tokens served from cache, 7 days']);
        if (lastC) pl.push([lastC + (lastC === 1 ? ' compaction' : ' compactions'), false, 'This session']);
        body += '<div class="pills">' + pl.map(function (p) { return '<span class="pill' + (p[1] ? ' hot' : '') + '" title="' + esc(p[2]) + '">' + esc(p[0]) + '</span>'; }).join('') + limitPill(s.limits) + '</div>';
        if (s.rot && s.rot.level === 'act') body += '<button class="btn wide" data-action="sessionHandoff" data-id="' + esc(ses.sessionId) + '">Hand off to a fresh session</button>';
      } else if (sum) body += '<div class="pills">' + limitPill(s.limits) + '</div>';
      h += frame(ctx.live ? 'Claude Code' : 'Open files, estimated', ctx.live && ses ? ses.turnCount + ' turns' : '', body, ' wood');

      var finds = [], coach = s.coach;
      if (coach) finds.push({ coach: coach });
      if (!ctx.unknownWindow && ctx.cap && ctx.tot / ctx.cap >= 0.75 && !(coach && coach.id === 'compact')) finds.push({ red: true, line: 'Context ' + pct(ctx.tot / ctx.cap) + ' full', sub: ses && ses.turnsLeft != null ? '~' + ses.turnsLeft + ' turns left' : 'near the window', act: '' });
      if (ins) {
        (ins.waste || []).forEach(function (w) { finds.push({ line: w.line, sub: w.count + '× · ' + tok(w.tokens) + ' tokens', act: 'harness', label: 'Why' }); });
        var sg = (ins.harness.suggestions || [])[0];
        if (sg && !(coach && sg.command && coach.command === sg.command)) finds.push(sg.command ? { sg: sg } : { line: sg.line, sub: tok(sg.tokens) + ' tokens' + (money() ? ' · ' + usd(sg.weeklyCost) + '/wk' : ''), act: 'harness', label: 'Review' });
      }
      finds = finds.slice(0, 3);
      if (finds.length) {
        var fb = '';
        finds.forEach(function (f, i) {
          if (f.coach) { fb += '<div class="find cmdf next"><div class="fhead">' + bead('') + '<b title="' + esc(f.coach.reason) + '">' + esc(f.coach.title) + '</b><button class="xb" data-action="coachDismiss" data-id="' + esc(f.coach.id) + '" title="Dismiss" aria-label="Dismiss">×</button></div>' + cmdChip(f.coach.command, 'coachCopy', { id: f.coach.id }) + tags(f.coach.evidence.map(evText)) + '</div>'; return; }
          if (f.sg) { fb += '<div class="find cmdf"><div class="fhead">' + bead(i === 0 ? '' : 'ink') + '<b title="' + esc(f.sg.name) + '">' + esc(f.sg.line) + '</b><button class="act" data-action="tab" data-tab="harness">Review</button></div>' + cmdChip(f.sg.command, 'harnessCopy', { i: 0 }) + tags([f.sg.sessionsUsed + '/' + f.sg.sessions + ' sessions', tok(f.sg.tokens) + ' / turn'].concat(cd === 'tokens' ? [] : [usd(f.sg.weeklyCost) + '/wk'])) + '</div>'; return; }
          fb += '<div class="find">' + bead(i === 0 || f.red ? '' : 'ink') + '<div><b>' + esc(f.line) + '</b><small>' + esc(f.sub) + '</small></div>' + (f.act ? '<button class="act" data-action="tab" data-tab="' + f.act + '">' + f.label + '</button>' : '<span></span>') + '</div>';
        });
        h += frame(finds.length + (finds.length === 1 ? ' thing' : ' things') + ' to look at', '', fb);
      }
      h += sessionsFrame(s);
      h += toolsFrame(s);
      if (s.updates) h += updateFrame(s.updates);

      if (ins && ins.tools.total > 0) {
        var t = ins.tools, rows = '';
        t.rows.forEach(function (r) {
          var shown = Math.min(r.count, 18), beads = '';
          for (var i = 0; i < shown; i++) beads += '<i' + (r.latest && i === shown - 1 ? ' class="n"' : '') + '></i>';
          if (r.count > shown) beads += '<em>+' + (r.count - shown) + '</em>';
          rows += '<div class="arow"><span>' + esc(r.name) + '</span><div class="rail" aria-hidden="true">' + beads + '</div><b>' + r.count + '</b></div>';
        });
        var foot = '<div class="foot"><span>Calls <b>' + t.total + '</b></span><span>Results <b>' + tok(t.resultTokens) + '</b></span>' + (ses && cd !== 'tokens' ? '<span>Cost <b>' + usd(ses.cost) + '</b></span>' : '') + '</div>';
        h += fold('calls', true, 'Tool calls, this session', String(t.total), '<div class="abacus" role="img" aria-label="Tool calls in this session">' + rows + '</div>' + foot);
      }

      if (ses && ctx.live) {
        var st = '';
        if (ses.turnsLeft != null) st += '<div class="stat"><span>Turns left</span><b>~' + ses.turnsLeft + '</b></div>';
        if (ses.avgGrowthPerTurn > 0) st += '<div class="stat"><span>Growth per turn</span><b>' + tok(ses.avgGrowthPerTurn) + '</b></div>';
        if (sum) st += '<div class="stat"><span>Cache hit</span><b>' + pct(sum.cacheHitRate || 0) + '</b></div>';
        if (typeof ses.thinkingShare === 'number') st += '<div class="stat"><span>Thinking share</span><b>' + pct(ses.thinkingShare) + '</b></div>';
        var cs = ses.compactions || [];
        if (cs.length) { var lc = cs[cs.length - 1]; st += '<div class="stat"><span>Compactions</span><b>' + cs.length + ' · ' + tok(lc.preTokens) + ' → ' + tok(lc.postTokens) + '</b></div>'; }
        if (ses.turnCount > 0) st += '<div class="stat"><span>' + (cd === 'tokens' ? 'Tokens per turn' : 'Cost per turn') + '</span><b>' + (cd === 'tokens' ? tok(total(ses) / ses.turnCount) : usd(ses.cost / ses.turnCount)) + '</b></div>';
        if (st) h += fold('stats', false, 'This session', esc(ctx.modelLabel || ses.model || ''), st);
      }

      var seg = '<span class="seg" role="group" aria-label="Show as">' + [['dollars', '$'], ['tokens', 'tok'], ['both', 'both']].map(function (o) { return '<button data-action="cost" data-mode="' + o[0] + '" aria-pressed="' + (cd === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</span>';
      if (sum && sum.week.messages > 0) {
        var day = sum.today, unpriced = sum.week.unpricedMessages, sub = [(sum.todayTurns || 0) + ' turns', day.messages + ' requests'];
        if (cd === 'both') sub.push(tok(total(day)) + ' tok');
        if (!ctx.live && sum.lastActivityAt) sub.push(ago(sum.lastActivityAt));
        h += frame('Today', seg, '<div class="agent">' + agentBead('claude-code', '') + '<span class="nm">' + logo('claude-code') + '<span>This workspace</span></span><b>' + esc(cd === 'tokens' ? tok(total(day)) : usd(day.cost)) + '</b><small>' + esc(sub.join(' · ')) + '</small></div>' + (cd !== 'tokens' ? '<div class="under"><span>API list prices</span>' + (unpriced ? '<span title="' + esc((sum.week.unpricedModels || []).join(', ')) + '">' + unpriced + ' unpriced</span>' : '') + '</div>' : ''));
      } else h += frame('Today', '', '<div class="empty" style="margin-top:6px">Use Claude Code in this folder to see usage.</div>');
      return h + filesFrames(s, ctx);
    }

    function harnessPane(s, ctx) {
      var ins = s.insights, h = '';
      if (!ins) return frame('Harness', '', '<div class="empty" style="margin-top:6px">No Claude Code sessions in this workspace in 14 days.</div>') + runsFrames(s);
      var hn = ins.harness, kinds = Object.keys(KIND).filter(function (k) { return hn.byKind[k] > 0; });
      var stack = '<div class="mixbar" role="img" aria-label="Tokens by kind">' + kinds.map(function (k) { return '<i style="width:' + (hn.byKind[k] / hn.total * 100).toFixed(2) + '%;background:' + KIND[k][1] + '"></i>'; }).join('') + '</div>';
      var legend = '<div class="legend">' + kinds.map(function (k) { return '<span><i style="background:' + KIND[k][1] + '"></i>' + '<b>' + tok(hn.byKind[k]) + '</b> ' + KIND[k][0] + '</span>'; }).join('') + '</div>';
      h += frame('Before you type', hn.share != null ? pct(hn.share) + ' of window' : '', '<div class="big"><b>' + tok(hn.total) + '</b><span>tokens, every request</span></div>' + stack + legend, ' wood');
      if (hn.rows.length) {
        var t = '<table><colgroup><col class="c1"><col><col>' + (money() ? '<col>' : '') + '</colgroup><thead><tr><th>Component</th><th>Tokens</th><th>Uses</th>' + (money() ? '<th>/ week</th>' : '') + '</tr></thead><tbody>';
        hn.rows.forEach(function (r) { t += '<tr><td title="' + esc(r.name) + '">' + esc(r.name) + '</td><td>' + tok(r.tokens) + '</td><td class="' + (r.uses === 0 ? 'zero' : '') + '">' + (r.uses == null ? '·' : r.uses) + '</td>' + (money() ? '<td>' + (r.weeklyCost == null ? '·' : usd(r.weeklyCost)) + '</td>' : '') + '</tr>'; });
        h += frame('Carry cost', hn.sessions + ' sessions, ' + hn.days + ' days', '<div style="margin-top:8px">' + t + '</tbody></table></div>');
      }
      var sb = '';
      if (hn.sessions < hn.minSessions) sb = '<div class="empty" style="margin-top:6px">After ' + hn.minSessions + ' sessions (' + hn.sessions + ' so far).</div>';
      else if (!hn.suggestions.length) sb = '<div class="empty" style="margin-top:6px">' + tick() + 'Nothing to drop.</div>';
      else hn.suggestions.forEach(function (g, i) { sb += '<div class="find">' + bead(i === 0 ? '' : 'ink') + '<div><b title="' + esc(g.name) + '">' + esc(g.line) + '</b><small>' + esc(g.name) + ' · ' + tok(g.tokens) + ' · ' + g.sessionsUsed + '/' + g.sessions + (money() ? ' · ' + usd(g.weeklyCost) + '/wk' : '') + '</small></div><button class="act" data-action="harnessAction" data-i="' + i + '">' + (g.action.type === 'auth' ? 'Copy' : 'Open') + '</button></div>'; });
      h += frame('Suggestions', '', sb);
      var adv = s.advice || [];
      if (adv.length) {
        var ab = '';
        adv.forEach(function (r) {
          var saving = !money() && (r.extraPerWeek || (r.savingPerWeek && r.savingPerWeek.unit === 'usd')) ? '' : r.savingPerWeek ? (r.savingPerWeek.unit === 'usd' ? usd(r.savingPerWeek.lo) + '–' + usd(r.savingPerWeek.hi) + '/wk' : pct(r.savingPerWeek.lo) + '–' + pct(r.savingPerWeek.hi)) : r.extraPerWeek ? '+' + usd(r.extraPerWeek.lo) + '–' + usd(r.extraPerWeek.hi) + '/wk' : '';
          ab += '<div class="adv"><b>' + esc(r.line) + '</b><div class="meta">' + esc(modelName(r.from.model) + (r.from.effort ? ' ' + r.from.effort : '')) + ' → ' + esc(modelName(r.to.model) + (r.to.effort ? ' ' + r.to.effort : '')) + ' · ' + r.turns.cls + ' turns' + (saving ? ' · <b>' + esc(saving) + '</b>' : '') + '</div>';
          ab += '<div class="cmp"><span>now</span><div class="mini"><i style="width:' + (r.success.from * 100).toFixed(0) + '%"></i></div><b>' + pct(r.success.from) + '</b></div><div class="cmp"><span>then</span><div class="mini to"><i style="width:' + (r.success.to * 100).toFixed(0) + '%"></i></div><b>' + pct(r.success.to) + '</b></div>';
          ab += '<div class="row-btns"><button class="btn" data-action="adviceCopy" data-id="' + esc(r.id) + '">Copy</button><button class="btn ghost" data-action="adviceDismiss" data-id="' + esc(r.id) + '">Dismiss</button></div></div>';
        });
        h += frame('Model advice, this week', '', '<div style="margin-top:6px">' + ab + '</div><div class="note" style="margin:6px 0 0">Success = no interrupt, retry or error loop.</div>');
      }
      h += runsFrames(s) + '<div class="note">Advice is never applied for you' + (money() ? ' · API list prices' : '') + '</div>';
      return h;
    }

    function sessionsFrame(s) {
      var rows = s.sessions || [], now = Date.now();
      if (!rows.length) return '';
      var isLive = function (r) { return now - Date.parse(r.lastAt) < 300000; }, live = rows.filter(isLive).length;
      var b = rows.slice(0, 4).map(function (r) {
        var fill = r.contextWindow > 0 ? r.contextTokens / r.contextWindow : null, left = r.cacheExpiresAt - now, cold = left <= 0;
        var bot = '<span>' + r.turns + (r.turns === 1 ? ' turn · ' : ' turns · ') + (isLive(r) ? 'live' : esc(ago(r.lastAt))) + '</span>', act = '';
        if (cold && r.resumeCost != null) bot += money() ? '<span title="Estimates at API list prices: writing the whole context to the cache again, against a fresh session with a handoff note">resume ' + usd(r.resumeCost) + ' · fresh ~' + usd(r.freshCost) + '</span>' : '<span title="The cache expired, so resuming writes the whole context to it again">resume rewrites ' + tok(r.contextTokens) + '</span>';
        else if (!cold) bot += '<span>cache ' + mins(left) + ' left</span>';
        var better = cold && r.resumeCost != null && r.resumeCost - r.freshCost > 1;
        if (!isLive(r)) act = '<div class="row-btns"><button class="btn sm' + (better ? '' : ' ghost') + '" data-action="sessionHandoff" data-id="' + esc(r.sessionId) + '">Hand off</button><button class="btn sm ghost" data-action="sessionResume" data-id="' + esc(r.sessionId) + '">Resume</button></div>';
        return '<div class="srow"><div class="top">' + bead('ag-claude-code' + (isLive(r) ? ' pulse' : '')) + '<b title="' + esc(r.cwd) + '">' + esc(r.project) + '</b><span>' + esc(r.model.replace(/^Claude /, '')) + (r.effort ? ' · ' + esc(r.effort) : '') + '</span><em>' + (fill == null ? tok(r.contextTokens) : pct(fill)) + '</em></div><div class="meter"><i style="width:' + ((fill || 0) * 100).toFixed(1) + '%"></i></div><div class="bot">' + bot + '</div>' + act + '</div>';
      }).join('');
      return frame('Sessions, last 7 days', (live ? live + ' live · ' : '') + (rows.length - live) + ' idle', b);
    }

    function limitPill(l) {
      if (!l || l.status === 'not-installed') return '<button class="pill" data-action="limitsHelp" title="Show the 5-hour and weekly limits here">limits · set up</button>';
      if (!l.windows || !l.windows.length) return '';
      var order = ['ok', 'watch', 'wrap-up', 'hit'], w = l.windows.slice().sort(function (a, b) { return order.indexOf(b.level) - order.indexOf(a.level) || b.usedPercent - a.usedPercent; })[0];
      return '<span class="pill' + (w.level === 'wrap-up' || w.level === 'hit' ? ' hot' : '') + '" title="Usage limit' + (w.resetInMinutes != null ? ', resets in ' + mins(w.resetInMinutes * 60000) : '') + '">' + esc(w.window) + ' limit ' + Math.round(w.usedPercent) + '%</span>';
    }

    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function share(x) { return x < .01 ? '&lt;1%' : pct(x); }

    function heatSheet(v) {
      var marks = '', prev = '', at = -9;
      v.heat.forEach(function (w, i) { var m = w[0].day.slice(5, 7); if (m !== prev && i - at > 2) { marks += '<span style="left:' + (i * 5) + '%">' + MON[+m - 1] + '</span>'; at = i; } prev = m; });
      var days = '<div class="hday">' + ['M', '', 'W', '', 'F', '', ''].map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div>';
      var cells = v.heat.map(function (w) { return '<div>' + w.map(function (d) { return '<i class="' + (d.level == null ? 'nx' : 'l' + d.level) + '" title="' + esc(d.day) + (d.level == null ? '' : ' · ' + tok(d.tokens)) + '"></i>'; }).join('') + '</div>'; }).join('');
      return frame('Last 20 weeks', v.streak > 0 ? '<span class="streak">' + bead('') + v.streak + '-day streak</span>' : '', '<div class="heat" role="img" aria-label="Tokens per day, last 20 weeks">' + days + cells + '</div><div class="hmon" aria-hidden="true">' + marks + '</div><div class="hleg" aria-hidden="true"><span>less</span><i></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>more</span></div>');
    }

    function perPromptSheet(p) {
      var known = p.points.map(function (x, i) { return { x: i, v: x.value, start: x.start }; }).filter(function (x) { return x.v != null; }), from = known[0], to = known[known.length - 1];
      var mx = Math.max.apply(null, known.map(function (x) { return x.v; }));
      var at = known.map(function (k) { return [(k.x - from.x) / (to.x - from.x) * 98, 92 - k.v / mx * 84]; });
      var line = 'M' + at.map(function (a) { return a[0].toFixed(1) + ' ' + a[1].toFixed(1); }).join(' L'), end = at[at.length - 1];
      var by = Math.abs(p.change), span = tok(p.first) + ' → ' + tok(p.last);
      return frame('Tokens per prompt ' + (by < .05 ? 'held steady' : (p.change < 0 ? 'fell ' : 'rose ') + pct(by)), span,
        '<div class="spark" role="img" aria-label="Tokens per prompt by week, ' + span + '"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="' + line + ' L' + end[0].toFixed(1) + ' 100 L0 100 Z" fill="var(--rust)" opacity=".1"/><path d="' + line + '" fill="none" stroke="var(--fg)" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg><span class="bead" style="left:' + end[0].toFixed(1) + '%;top:' + end[1].toFixed(1) + '%"></span></div>' +
        '<div class="axis"><span>' + MON[+from.start.slice(5, 7) - 1] + '</span><span>lower is leaner</span><span>' + MON[+to.start.slice(5, 7) - 1] + '</span></div>');
    }

    function mixSheet(mix) {
      var FAM = { Opus: 'var(--rust)', Sonnet: 'var(--fg)', Haiku: 'color-mix(in srgb, var(--fg) 42%, var(--bg))', Fable: '#d2b48d' }, other = 'color-mix(in srgb, var(--fg) 24%, var(--bg))';
      var color = function (m) { return FAM[m.family] || other; };
      return frame((mix[0].family === 'Other' ? 'Other models' : esc(mix[0].family)) + ' used ' + pct(mix[0].share) + ' of tokens', '30 days',
        '<div class="mixbar">' + mix.map(function (m) { return '<i style="width:' + (m.share * 100).toFixed(1) + '%;background:' + color(m) + '"></i>'; }).join('') + '</div><div class="legend">' + mix.map(function (m) { return '<span><i style="background:' + color(m) + '"></i><b>' + share(m.share) + '</b> ' + esc(m.family) + '</span>'; }).join('') + '</div>');
    }

    function projectSheet(list) {
      var top = list.reduce(function (n, p) { return n + p.share; }, 0);
      return frame('Top projects, last 7 days', list.length > 1 ? 'top ' + list.length + ' = ' + pct(top) : '', list.map(function (p, i) {
        return '<div class="proj"><span title="' + esc(p.name) + '">' + esc(p.name) + '</span><div class="mini' + (i ? '' : ' top') + '"><i style="width:' + (p.share / list[0].share * 100).toFixed(1) + '%"></i></div><b>' + tok(p.tokens) + ' · ' + share(p.share) + '</b></div>';
      }).join(''));
    }

    function tokalogPane(s) {
      var v = s.tokalog;
      if (!v || !v.since) return '<div class="empty">' + (v ? 'No Claude Code usage recorded yet.' : s.tokalogError ? esc(s.tokalogError) : 'Reading your Claude Code history.') + '</div>';
      var range = prefs.range === 'today' || prefs.range === 'year' ? prefs.range : 'week', k = v.ranges[range], now = new Date();
      var caption = range === 'today' ? 'Today, ' + now.getDate() + ' ' + MON[now.getMonth()] + '' : range === 'year' ? esc(v.yearLabel) + ' so far' : 'Last 7 days';
      var h = '<div class="rr"><span>' + caption + '</span><span class="seg" role="group" aria-label="Range">' + [['today', 'Today'], ['week', 'Week'], ['year', 'Year']].map(function (r) { return '<button data-action="range" data-range="' + r[0] + '" aria-pressed="' + (range === r[0]) + '">' + r[1] + '</button>'; }).join('') + '</span></div>';
      var kp = [[tok(k.tokens), 'tokens'], [tok(k.prompts), 'prompts'], [tok(k.requests), 'requests'], [tok(k.tools), 'tools'], [k.cacheHit == null ? '–' : (k.cacheHit * 100).toFixed(1) + '%', 'cache']];
      var n = function (x, one) { return x + ' ' + one + (x === 1 ? '' : 's'); };
      h += '<div class="frame"><div class="kpis wood">' + kp.map(function (x) { return '<div><b>' + esc(x[0]) + '</b><span>' + x[1] + '</span></div>'; }).join('') + '</div><div class="under"><span>' + n(k.sessions, 'session') + (range === 'year' ? ' since ' + esc(v.since) : ' in ' + n(k.projects, 'project')) + '</span>' + (money() ? '<span title="API list prices, not what a subscription charges">' + (k.requests > 0 && k.unpriced === k.requests ? 'no price yet' : usd(k.cost) + ' at list prices') + '</span>' : '') + '</div></div>';
      if (v.insight) h += '<div class="insight"><div class="ih">' + bead('') + 'Insight</div><p>' + esc(v.insight.text) + '</p>' + (v.insight.command ? cmdChip(v.insight.command, 'insightCopy') : '') + '</div>';
      h += heatSheet(v);
      if (v.perPrompt) h += perPromptSheet(v.perPrompt);
      if (v.mix.length) h += mixSheet(v.mix);
      if (v.projects.length) h += projectSheet(v.projects);
      h += frame('Ask your usage', 'opens Claude Code', '<form class="ask" data-ask><input type="text" maxlength="500" aria-label="Ask about your usage" placeholder="When is Opus worth it for me?"><button class="btn" type="submit" aria-label="Ask"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg></button></form><div class="chips">' +
        ['Which month was heaviest?', 'Am I getting leaner?'].map(function (q) { return '<button class="chip" data-action="askChip" data-text="' + q + '">' + q + '</button>'; }).join('') + '</div><button class="btn ghost" style="width:100%" data-action="recap">Save ' + esc(v.yearLabel) + ' recap card</button>');
      return h + '<div class="frame under"><span>Local ledger' + (v.syncedAt ? ', synced ' + esc(ago(v.syncedAt)) : '') + '</span><span>Tokalog 0.26</span></div>';
    }

    function toolsFrame(s) {
      var h = '', sec = s.security;
      var secOk = sec && (sec.found === 0 || sec.uncovered === 0) && !sec.problems;
      var secSub = !sec ? 'Hide secrets from agents' : (sec.found === 0 ? 'No secret files' : sec.uncovered === 0 ? 'All ' + sec.found + ' covered' : sec.uncovered + ' of ' + sec.found + ' open') + (sec.problems ? ' · ' + sec.problems + ' to fix' : '');
      var tools = [
        ['secure', ICONS.secure, 'Secure Workspace', (secOk ? tick() : '') + esc(secSub), sec ? (secOk ? 'ok' : 'warn') : ''],
        ['settingsGen', ICONS.instructions, 'Agent instructions', 'AGENTS.md and CLAUDE.md', ''],
        ['skillGen', ICONS.checks, 'Checks skill', 'Build, lint, test before done', ''],
        ['codeMaps', ICONS.maps, 'Code maps', 'GLOSSARY.md and SITE-MAP.md', ''],
        ['instructionsDoctor', ICONS.doctor, 'Check instructions', 'Stale paths, duplicates, size', ''],
        ['contextIgnore', ICONS.ignore, 'Hide large files', 'Lockfiles, builds, generated code', '']
      ];
      h += fold('tools', true, 'Workspace tools', '', tools.map(function (t) { return '<div class="tool" role="button" tabindex="0" data-action="' + t[0] + '">' + t[1] + '<div><b>' + t[2] + '</b><small class="' + t[4] + '">' + t[3] + '</small></div><span class="arrow">›</span></div>'; }).join(''));
      return h;
    }

    function runsFrames(s) {
      var h = '';
      var hk = s.hooks;
      if (hk && s.claudeCodeEnabled !== false) {
        var he = hk.entries || [], paused = (hk.files || []).some(function (f) { return f.disableAllHooks; }), runs = (s.toolUsage && s.toolUsage.hookRuns) || [], hb = '';
        if (paused) hb += '<div class="issue">All hooks paused</div>';
        he.forEach(function (x, i) {
          var ran = runs.filter(function (r) { return r.name === (x.matcher ? x.event + ':' + x.matcher : x.event); })[0];
          hb += '<div class="hk" role="button" tabindex="0" data-action="openHook" data-i="' + i + '" title="' + esc(x.command) + '"><span><b>' + esc(x.event) + '</b> <code>' + esc((x.matcher ? x.matcher + ' ' : '') + x.command.slice(0, 48)) + '</code></span><span class="mono">' + (ran ? ran.count + '×' : '') + '</span>' + (x.scope !== 'managed' ? '<button data-action="removeHook" data-i="' + i + '" aria-label="Remove hook">×</button>' : '<span></span>') + '</div>';
          x.findings.forEach(function (f) { if (f.level !== 'info') hb += '<div class="issue">' + esc(f.text) + '</div>'; });
        });
        if (!he.length) hb += '<div class="empty">No hooks.</div>';
        hb += '<div class="row-btns"><button class="btn ghost" data-action="hooksReport">Review</button>' + (he.length ? '<button class="btn ghost" data-action="hooksPause">' + (paused ? 'Resume all' : 'Pause all') + '</button>' : '') + '</div>';
        h += '<details class="frame fold"' + (prefs.open && prefs.open.hooks ? ' open' : '') + ' data-fold="hooks"><summary><span class="kick"><span>Claude Code hooks</span><span>' + he.length + '</span></span></summary><div style="margin-top:8px">' + hb + '</div></details>';
      }

      var tu = s.toolUsage;
      if (tu && tu.clis && tu.clis.length) {
        var cb = '', cmax = Math.max.apply(null, tu.clis.map(function (c) { return c.count; }).concat([1]));
        tu.clis.slice(0, 10).forEach(function (c) { cb += '<div class="mem" title="' + esc(ago(c.lastAt)) + '"><span class="mono">' + esc(c.name) + '</span><div class="mini"><i style="width:' + (c.count / cmax * 100).toFixed(1) + '%"></i></div><b>' + c.count + '</b></div>'; });
        h += '<details class="frame fold"' + (prefs.open && prefs.open.clis ? ' open' : '') + ' data-fold="clis"><summary><span class="kick"><span>Programs run, last 7 days</span><span>' + tu.bashCalls + '</span></span></summary><div style="margin-top:8px">' + cb + '</div></details>';
      }

      return h;
    }

    function filesFrames(s, ctx) {
      var h = '';

      var mem = s.memory || [];
      if (mem.length) {
        var max = Math.max.apply(null, mem.map(function (f) { return f.tokens || 0; }).concat([1])), mb = '';
        var always = mem.filter(function (f) { return f.load === 'always'; }).reduce(function (n, f) { return n + f.tokens; }, 0);
        mb += '<div class="grp"><span>Loaded every session</span><span>' + tok(always) + '</span></div>';
        mem.forEach(function (f) { mb += '<div class="mem" role="button" tabindex="0" data-action="openMemory" data-path="' + esc(f.path) + '" title="' + esc(f.kind + ' · ' + f.load) + '"><span>' + esc(f.label) + '</span>' + (f.load === 'config' ? '<span></span><b>cfg</b>' : '<div class="mini"><i style="width:' + Math.max(3, f.tokens / max * 100).toFixed(1) + '%"></i></div><b>' + tok(f.tokens) + '</b>') + '</div>'; });
        h += '<details class="frame fold"' + (prefs.open && prefs.open.memory ? ' open' : '') + ' data-fold="memory"><summary><span class="kick"><span>Memory and instructions</span><span>' + mem.length + ' files</span></span></summary><div style="margin-top:8px">' + mb + '</div></details>';
      }

      var t = s.tabs || [], bd = s.budgetBreakdown;
      var eb = '<div class="big"><b>' + tok(ctx.editorTot) + '</b><span>/ ' + tok(ctx.editorCap) + ' · est.</span></div>' + (s.tokenizerLabel ? '<div class="meta">' + esc(s.tokenizerLabel) + '</div>' : '');
      if (bd) {
        var parts = [['Files', bd.files, 'var(--rust)'], ['System', bd.systemPrompt + bd.instructions, '#b48a5c'], ['Output', bd.outputReservation, '#d2b48d']], sum = parts.reduce(function (n, p) { return n + p[1]; }, 0) || 1;
        eb += '<div class="mixbar">' + parts.map(function (p) { return '<i style="width:' + (p[1] / sum * 100).toFixed(2) + '%;background:' + p[2] + '"></i>'; }).join('') + '</div><div class="legend">' + parts.map(function (p) { return '<span><i style="background:' + p[2] + '"></i>' + '<b>' + tok(p[1]) + '</b> ' + p[0] + '</span>'; }).join('') + '</div>';
      }
      var top = Math.max.apply(null, t.map(function (x) { return x.estimatedTokens || 0; }).concat([1]));
      eb += '<div class="grp" style="margin-top:12px"><span>Files</span><span>' + t.length + '</span></div>';
      eb += t.length ? t.map(function (x) { return fileRow(x, top); }).join('') : '<div class="empty">No files open</div>';
      var det = (s.detectedModels || []).filter(function (d) { return d !== s.modelId; });
      if (det.length) eb += '<div class="grp"><span>Budget model</span><span></span></div><div class="chips" style="margin:4px 0 0">' + det.slice(0, 6).map(function (d) { var m = (s.models || []).filter(function (x) { return x.id === d; })[0]; return '<button class="chip" data-action="switchModel" data-model="' + esc(d) + '">' + esc(m ? m.label : d) + '</button>'; }).join('') + '</div>';
      h += '<details class="frame fold"' + (prefs.open && prefs.open.files ? ' open' : '') + ' data-fold="files"><summary><span class="kick"><span>Open files, estimated</span></span></summary><div style="margin-top:4px">' + eb + '</div></details>';

      var cm = s.catalogMeta;
      if (cm) h += '<div class="note">Prices ' + esc(String(cm.updatedAt).slice(0, 10)) + (cm.lastFetchError ? ' · sync failed' : '') + ' · <a href="#" data-action="refreshPricing">refresh</a></div>';
      return h;
    }

    function fileRow(t, top) {
      var u = encodeURIComponent(t.uri);
      return '<div class="file' + (t.isActive ? ' active' : '') + '" role="button" tabindex="0" data-action="openFile" data-uri="' + u + '"><span title="' + esc(t.relativePath || t.label) + '">' + esc(t.label) + (t.isDirty ? ' •' : '') + '</span><div class="mini"><i style="width:' + Math.max(3, (t.estimatedTokens || 0) / top * 100).toFixed(1) + '%"></i></div><b>' + tok(t.estimatedTokens) + '</b><span class="x">' + (!t.isActive ? '<button data-action="closeTab" data-uri="' + u + '" title="Close">×</button>' : '') + '</span></div>';
    }

    function context(s) {
      var models = s.models || [], mid = s.modelId || '', m = models.filter(function (x) { return x.id === mid; })[0];
      var sum = s.claudeCode, ses = sum && sum.session && sum.session.turnCount > 0 ? sum.session : null;
      var fresh = ses && ses.contextTokens > 0 && sum.lastActivityAt && Date.now() - Date.parse(sum.lastActivityAt) < 30 * 60000;
      var c = { ses: ses, editorTot: s.totalEstimatedTokens || 0, editorCap: s.windowCapacity || 0 };
      c.live = !!(fresh && ses.contextWindow > 0);
      c.unknownWindow = !!(fresh && !(ses.contextWindow > 0));
      c.tot = c.live ? ses.contextTokens : c.editorTot;
      c.cap = c.live ? ses.contextWindow : c.editorCap;
      var liveModel = c.live && ses.modelId ? models.filter(function (x) { return x.id === ses.modelId; })[0] : null;
      c.modelLabel = c.live ? (liveModel ? liveModel.label : ses.model) : (m ? m.label : mid);
      c.rate = c.live ? liveModel || null : m || null;
      return c;
    }

    function render(s) {
      try {
        var ctx = context(s), sum = s.claudeCode;
        var live = !!(sum && sum.lastActivityAt && Date.now() - Date.parse(sum.lastActivityAt) < 120000);
        var tab = curTab();
        var pane = tab === 'harness' ? harnessPane(s, ctx) : tab === 'tokalog' ? tokalogPane(s) : sessionPane(s, ctx);
        var support = '<button class="aai" data-action="openAppliedAi" title="vfaraji89.github.io/applied-ai-simplified">${APPLIED_AI}<span><b>Applied AI, Simplified</b><small>Also from the author. Learn Claude and MCP in short animated docs.</small></span><i>→</i></button>'
          + '<div class="foot"><button class="support" data-action="openSite" title="https://tokalator.ai">tokalator.ai</button>' + (KARIYER ? '<button class="support" data-action="openKariyer" title="kariyer.net">Supported by <img src="' + KARIYER + '" alt="Kariyer.net"></button>' : '') + '</div>';
        var html = header(s, sum, live) + '<div class="pane" data-tab="' + tab + '">' + pane + '</div>' + support;
        if (app._h === html) return;
        var typing = document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-ask]') && document.activeElement.value;
        if (typing && app._tab === tab) return;
        var keepPane = app._tab === tab;
        app.innerHTML = html;
        app._h = html;
        app._tab = tab;
        if (keepPane) { var p = app.querySelector('.pane'); if (p) p.style.animation = 'none'; }
      } catch (e) {
        app.innerHTML = '<div class="err">Render error: ' + esc(e.message) + '</div>';
      }
    }

    document.addEventListener('toggle', function (e) {
      var d = e.target;
      if (!d || !d.dataset || !d.dataset.fold) return;
      prefs.open = prefs.open || {};
      prefs.open[d.dataset.fold] = d.open;
      save();
    }, true);
    document.addEventListener('click', function (e) {
      var el = e.target.closest('[data-action]');
      if (!el) return;
      var a = el.dataset.action, u = el.dataset.uri ? decodeURIComponent(el.dataset.uri) : undefined;
      switch (a) {
        case 'tab': prefs.tab = el.dataset.tab; save(); if (lastData) render(lastData); break;
        case 'range': prefs.range = el.dataset.range; save(); if (lastData) render(lastData); break;
        case 'sessionHandoff': case 'sessionResume': vscode.postMessage({ command: a, sessionId: el.dataset.id }); break;
        case 'cost': vscode.postMessage({ command: 'setCostDisplay', mode: el.dataset.mode }); break;
        case 'openFile': vscode.postMessage({ command: 'openFile', uri: u }); break;
        case 'closeTab': e.stopPropagation(); vscode.postMessage({ command: 'closeTab', uri: u }); break;
        case 'refreshPricing': e.preventDefault(); vscode.postMessage({ command: 'refreshPricing' }); toast('Refreshing prices'); break;
        case 'switchModel': vscode.postMessage({ command: 'switchModel', modelId: el.dataset.model }); toast('Budget model: ' + el.textContent); break;
        case 'openMemory': vscode.postMessage({ command: 'openMemory', path: el.dataset.path }); break;
        case 'openHook': vscode.postMessage({ command: 'openHook', i: el.dataset.i }); break;
        case 'removeHook': e.stopPropagation(); vscode.postMessage({ command: 'removeHook', i: el.dataset.i }); break;
        case 'harnessAction': vscode.postMessage({ command: 'harnessAction', i: el.dataset.i }); break;
        case 'adviceCopy': vscode.postMessage({ command: 'adviceCopy', id: el.dataset.id }); toast('Copied'); break;
        case 'adviceDismiss': vscode.postMessage({ command: 'adviceDismiss', id: el.dataset.id }); break;
        case 'coachCopy': case 'harnessCopy': case 'updateCopy': case 'insightCopy':
          vscode.postMessage(a === 'coachCopy' ? { command: a, id: el.dataset.id } : a === 'harnessCopy' ? { command: a, i: el.dataset.i } : { command: a });
          el.innerHTML = tick(); el.setAttribute('aria-label', 'Copied');
          setTimeout(function () { if (el.isConnected) el.textContent = 'Copy'; }, 1600);
          break;
        case 'coachDismiss': vscode.postMessage({ command: 'coachDismiss', id: el.dataset.id }); break;
        case 'updateOpen': e.preventDefault(); vscode.postMessage({ command: 'updateOpen' }); break;
        case 'companion': vscode.postMessage({ command: 'companionCommand' }); break;
        case 'askChip': vscode.postMessage({ command: 'ask', text: el.dataset.text }); break;
        case 'refresh': vscode.postMessage({ command: 'refresh' }); toast('Refreshing'); break;
        case 'openSettings': case 'openKariyer': case 'openSite': case 'openAppliedAi':
        case 'secure': case 'skillGen': case 'settingsGen': case 'codeMaps': case 'instructionsDoctor': case 'contextIgnore': case 'recap': case 'limitsHelp': case 'hooksReport': case 'hooksPause':
          vscode.postMessage({ command: a }); break;
      }
    });
    document.addEventListener('submit', function (e) {
      var f = e.target.closest('[data-ask]');
      if (!f) return;
      e.preventDefault();
      var q = f.querySelector('input').value.trim();
      if (q) vscode.postMessage({ command: 'ask', text: q });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var el = e.target.closest('[data-action]');
      if (!el || el.tagName === 'BUTTON' || el.tagName === 'A' || el !== e.target) return;
      e.preventDefault();
      el.click();
    });
    window.addEventListener('message', function (e) {
      var d = e.data || {};
      if (d.type === 'toast') { toast(d.text); return; }
      if (d.type === 'snapshot') { lastData = d.data; render(d.data); }
    });
  </script>
</body>
</html>`;
}
