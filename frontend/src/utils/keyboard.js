/** utils/keyboard.js — keyboard helpers for the front desk screens. */

/** Arrow keys move between the buttons of a group (and pick them, when `pick` is set): the desk never has to reach for the mouse. */
export function arrowKeys(selector, pick = false) {
  return (e) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const items = [...e.currentTarget.querySelectorAll(selector)].filter(el => !el.disabled);
    if (!items.length) return;
    const at = items.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
      : ["ArrowRight", "ArrowDown"].includes(e.key) ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    e.preventDefault();
    items[next].focus();
    if (pick) items[next].click();
  };
}

/** Enter submits the form from anywhere in it, including a dropdown (which the browser does not do by itself). Buttons and multi-line boxes keep their own Enter. */
export function submitOnEnter(e) {
  if (e.key !== "Enter" || e.shiftKey || e.defaultPrevented) return;
  const t = e.target;
  const isSelect = t.tagName === "SELECT";
  const isInput = t.tagName === "INPUT" && !["checkbox", "radio", "button", "submit"].includes(t.type);
  if (isSelect || isInput) { e.preventDefault(); e.currentTarget.requestSubmit(); }
}

