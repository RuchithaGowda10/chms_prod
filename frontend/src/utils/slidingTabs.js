/** utils/slidingTabs.js — the green block behind the active tab slides from one tab to the next, in every tab bar (the ones with the class "app-tabs").
 *
 * It needs nothing from the pages: it watches the page, finds each tab bar's active tab (aria-selected="true", or the "active" class a router link gets), and tells the bar
 * where the block goes through CSS variables (--tab-x, --tab-w, --tab-on). The stylesheet does the sliding. The block is placed without sliding the first time a bar
 * appears, so it does not fly in from the left when a page opens. */
const BAR = ".app-tabs";
const ACTIVE = '.app-tab[aria-selected="true"], .app-tab.active';

function place(bar) {
  const tab = bar.querySelector(ACTIVE);
  if (!tab) { bar.style.setProperty("--tab-on", "0"); return; }
  bar.style.setProperty("--tab-on", "1");
  bar.style.setProperty("--tab-x", `${tab.offsetLeft}px`);
  bar.style.setProperty("--tab-w", `${tab.offsetWidth}px`);
  // The outline of the shape: rounded top corners, and shoulders that curve out at the bottom into the rail. R matches --tabs-r in the stylesheet.
  const R = 12, w = tab.offsetWidth + 2 * R, h = tab.offsetHeight;
  bar.style.setProperty("--tab-clip", `path('M0 ${h} A${R} ${R} 0 0 0 ${R} ${h - R} L${R} ${R} A${R} ${R} 0 0 1 ${2 * R} 0 L${w - 2 * R} 0 A${R} ${R} 0 0 1 ${w - R} ${R} L${w - R} ${h - R} A${R} ${R} 0 0 0 ${w} ${h} Z')`);
  if (!bar.hasAttribute("data-slide")) requestAnimationFrame(() => requestAnimationFrame(() => bar.setAttribute("data-slide", "")));   // slide only from the second move on
}

export function installSlidingTabs() {
  if (typeof document === "undefined" || window.__slidingTabs) return;
  window.__slidingTabs = true;
  let queued = false;
  const all = () => {
    queued = false;
    document.querySelectorAll(BAR).forEach(place);
  };
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(all); } };

  new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-selected", "class"] });
  window.addEventListener("resize", schedule);
  if (document.fonts?.ready) document.fonts.ready.then(schedule);
  schedule();
}
