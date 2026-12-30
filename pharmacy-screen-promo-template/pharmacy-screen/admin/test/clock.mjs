// The browser's date for a suite, so its tests can be shown not to depend on the day or the hour:
//
//   BROWSER_CLOCK=2027-01-10T01:00:00Z npm test      a Sunday, noon in Melbourne
//
// Only the browser's: the servers in the test keep the real date. Without it, the browser has the real one too.
// A test that pins its own date (`date` in open()) keeps that one.
// Not for ph-embed.e2e.mjs: a Personalisation Hub session ends within the hour, so another date in the browser ends it.

export function withClock(browser) {
  const at = process.env.BROWSER_CLOCK;
  if (!at) return browser;
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => { const ctx = await newContext(options); await ctx.clock.setFixedTime(new Date(at)); return ctx; };
  return browser;
}
