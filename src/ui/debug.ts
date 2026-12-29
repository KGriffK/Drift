/** Debug panel, shown only at ?debug=1. Also serves as the sensor test screen. */
export function isDebug(search = location.search): boolean {
  return new URLSearchParams(search).get('debug') === '1';
}

export function startDebugPanel(el: HTMLElement, read: () => Record<string, unknown>): void {
  el.hidden = false;
  const render = () => {
    try {
      el.textContent = JSON.stringify(read(), null, 1)
        .replace(/[{}",]/g, '')
        .replace(/\n\s*\n/g, '\n');
    } catch (e) {
      el.textContent = `debug error: ${(e as Error).message}`;
    }
  };
  render();
  window.setInterval(render, 250);
}
