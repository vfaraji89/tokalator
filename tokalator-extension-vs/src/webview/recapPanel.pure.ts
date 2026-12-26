const PNG = 'data:image/png;base64,';

/** The recap in a tab. The PNG is drawn by the page itself, at twice the card's size. */
export function recapHtml(svg: string, nonce: string): string {
  const src = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  const alt = /aria-label="([^"]*)"/.exec(svg)?.[1] ?? '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>Tokalog year recap</title>
<style nonce="${nonce}">
body { margin: 0; padding: 16px; display: flex; flex-direction: column; align-items: center; gap: 14px; height: 100vh; box-sizing: border-box; }
img { flex: 1; min-height: 0; max-width: 100%; object-fit: contain; }
div { display: flex; gap: 8px; }
button { font: inherit; padding: 6px 14px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 4px; cursor: pointer; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
#png { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
</style>
</head>
<body>
<div><button id="png">Save PNG</button><button id="svg">Save SVG</button></div>
<img id="card" alt="${alt}" src="${src}">
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const card = document.getElementById('card');
document.getElementById('svg').addEventListener('click', () => vscode.postMessage({ type: 'svg' }));
document.getElementById('png').addEventListener('click', async () => {
  await card.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 2160; canvas.height = 2700;
  canvas.getContext('2d').drawImage(card, 0, 0, canvas.width, canvas.height);
  vscode.postMessage({ type: 'png', data: canvas.toDataURL('image/png') });
});
</script>
</body>
</html>`;
}

export function recapFile(message: unknown, svg: string): { type: 'png' | 'svg'; data: Buffer } | null {
  const m = (message ?? {}) as { type?: unknown; data?: unknown };
  if (m.type === 'svg') return { type: 'svg', data: Buffer.from(svg, 'utf8') };
  if (m.type === 'png' && typeof m.data === 'string' && m.data.startsWith(PNG)) return { type: 'png', data: Buffer.from(m.data.slice(PNG.length), 'base64') };
  return null;
}
