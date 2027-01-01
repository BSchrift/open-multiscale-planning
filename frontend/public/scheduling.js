// Why: src/ui/app/scheduling.test.ts.
(() => {
  if (!navigator.vendor.startsWith('Apple')) return;
  const waiting = [];
  let since = 0;
  let port;
  const open = () => {
    const old = port;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      since = performance.now();
      waiting.shift()?.();
    };
    port = channel.port2;
    for (const _ of waiting) port.postMessage(0);
    old?.close();
  };
  const ask = (work) => {
    if (waiting.push(work) === 1) since = performance.now();
    port.postMessage(0);
  };
  const back = () => {
    open();
    ask(() => {});
  };
  open();
  document.addEventListener('visibilitychange', () => document.hidden || back());
  document.addEventListener('resume', back);
  window.addEventListener('pageshow', (event) => event.persisted && back());
  for (const press of ['pointerdown', 'click', 'keydown']) {
    window.addEventListener(press, () => waiting.length && performance.now() - since > 300 && open(), true);
  }
  window.setImmediate = ask;
})();
