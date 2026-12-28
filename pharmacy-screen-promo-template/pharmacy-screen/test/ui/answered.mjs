// For browser tests on a fake clock (page.clock). The page's request timeouts run on the fake clock and the answers on
// the real one, so a test that steps the clock must let every request under way finish first, however late it is.
const inFlight = new WeakMap();
/** Count `page`'s requests from now on (call it before the page loads). */
export function trackRequests(page) {
  const open = new Set();
  inFlight.set(page, open);
  page.on('request', (r) => open.add(r));
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (r) => open.delete(r));
}
/** Every request under way has been answered (real time; 5 s at most). */
export async function answered(page) {
  for (let i = 0; i < 500 && inFlight.get(page).size; i++) await new Promise((r) => setTimeout(r, 10));
}
