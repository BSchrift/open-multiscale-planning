// Why: src/ui/app/scheduling.test.ts.
(() => {
  if (typeof setImmediate === 'function') return;
  const LATE = 100;
  const waiting = [];
  let heard = 0;
  let timer = 0;
  let port;
  const open = () => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      heard = performance.now();
      waiting.shift()?.();
    };
    port = channel.port2;
    for (const _ of waiting) port.postMessage(0);
    heard = performance.now();
  };
  const look = () => {
    timer = 0;
    if (!waiting.length) return;
    if (performance.now() - heard > LATE) open();
    timer = setTimeout(look, LATE);
  };
  open();
  window.setImmediate = (work) => {
    if (waiting.push(work) === 1) heard = performance.now();
    port.postMessage(0);
    timer ||= setTimeout(look, LATE);
  };
})();
