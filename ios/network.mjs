// The page's connection on the iPhone: what is held up, and what is not let out.
export const NETWORKS = {
  slow: { latency: 2000, down: 50000, words: 'a poor connection: 0.4 Mbit/s down, 2 s delay' },
  '3g': { latency: 300, down: 87500, words: '3G: 0.7 Mbit/s down, 0.3 s delay' },
  '4g': { latency: 150, down: 200000, words: '4G: 1.6 Mbit/s down, 0.15 s delay' },
};
// Runs in every document before the page's own script. Requests are stopped at the inspector (iphone.mjs); this
// stops what the inspector does not see leave (a beacon as the page closes), and tells a page that opens without a
// connection that it is offline.
export const guardScript = (blockWrites, offline) => `(() => {
  ${blockWrites ? "try { Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: () => true }); } catch {}" : ''}
  ${offline ? "try { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); } catch {}" : ''}
})()`;
