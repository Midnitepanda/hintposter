// Light/dark switcher: a circle of the new theme washes out from the button
// while a big sun or moon sweeps across the sky.
const root = document.documentElement;
const meta = document.querySelector('meta[name="theme-color"]');
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

const current = () => (root.dataset.theme === "dark" ? "dark" : "light");
function apply(theme) {
  root.dataset.theme = theme;
  meta?.setAttribute("content", theme === "dark" ? "#0e0e12" : "#f6f6f4");
  btn.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
}

const btn = document.createElement("button");
btn.className = "theme-toggle";
btn.innerHTML = `
<svg viewBox="0 0 24 24" aria-hidden="true">
  <mask id="tt-mask"><rect x="-2" y="-2" width="28" height="28" fill="#fff"/><circle class="bite" cx="30" cy="-6" r="7" fill="#000"/></mask>
  <circle class="core" cx="12" cy="12" r="5" fill="currentColor" mask="url(#tt-mask)"/>
  <g class="rays" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <line x1="12" y1="1.5" x2="12" y2="3.5"/><line x1="12" y1="20.5" x2="12" y2="22.5"/>
    <line x1="1.5" y1="12" x2="3.5" y2="12"/><line x1="20.5" y1="12" x2="22.5" y2="12"/>
    <line x1="4.6" y1="4.6" x2="6" y2="6"/><line x1="18" y1="18" x2="19.4" y2="19.4"/>
    <line x1="4.6" y1="19.4" x2="6" y2="18"/><line x1="18" y1="6" x2="19.4" y2="4.6"/>
  </g>
</svg>`;
document.body.appendChild(btn);
apply(current());

const SUN = `<svg viewBox="0 0 200 200">
  <defs><radialGradient id="sg" cx="40%" cy="38%"><stop offset="0" stop-color="#fff7cc"/><stop offset=".55" stop-color="#fcd34d"/><stop offset="1" stop-color="#f59e0b"/></radialGradient></defs>
  <g class="rays-big" stroke="#fbbf24" stroke-width="9" stroke-linecap="round">
    ${Array.from({ length: 12 }, (_, i) => `<line x1="100" y1="6" x2="100" y2="30" transform="rotate(${i * 30} 100 100)"/>`).join("")}
  </g>
  <circle cx="100" cy="100" r="56" fill="url(#sg)"/></svg>`;
const MOON = `<svg viewBox="0 0 200 200">
  <defs><radialGradient id="mg" cx="35%" cy="35%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#c7d2fe"/></radialGradient>
  <mask id="mm"><rect width="200" height="200" fill="#fff"/><circle cx="135" cy="68" r="58" fill="#000"/></mask></defs>
  <g mask="url(#mm)"><circle cx="100" cy="100" r="70" fill="url(#mg)"/>
  <circle cx="72" cy="120" r="9" fill="#a5b4fc" opacity=".5"/><circle cx="95" cy="150" r="6" fill="#a5b4fc" opacity=".5"/><circle cx="58" cy="88" r="5" fill="#a5b4fc" opacity=".5"/></g></svg>`;

function sky(theme) {
  const el = document.createElement("div");
  el.className = "sky " + (theme === "dark" ? "moon" : "sun");
  el.innerHTML = `<div class="body">${theme === "dark" ? MOON : SUN}</div>`;
  if (theme === "dark")
    for (let i = 0; i < 18; i++) {
      const s = document.createElement("span");
      s.className = "star";
      s.style.left = Math.random() * 100 + "%";
      s.style.top = Math.random() * 70 + "%";
      s.style.animationDelay = 0.15 + Math.random() * 0.5 + "s";
      el.appendChild(s);
    }
  document.body.appendChild(el);
  el.querySelector(".body").addEventListener("animationend", () => el.remove());
  setTimeout(() => el.remove(), 2000);
}

btn.addEventListener("click", () => {
  const next = current() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("hp-theme", next);
  } catch {}
  if (reduced.matches) return apply(next);

  if (!document.startViewTransition) {
    apply(next);
    return sky(next);
  }
  const r = btn.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const t = document.startViewTransition(() => {
    apply(next);
    sky(next);
  });
  t.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
      { duration: 900, easing: "cubic-bezier(.65,0,.35,1)", pseudoElement: "::view-transition-new(root)" }
    );
  });
});

// Follow the phone's setting until the player picks one themselves.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  let saved = null;
  try {
    saved = localStorage.getItem("hp-theme");
  } catch {}
  if (!saved) apply(e.matches ? "dark" : "light");
});
