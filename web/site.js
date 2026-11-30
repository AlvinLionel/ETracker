const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];

// Theme
const themeButton = $("#theme-toggle"), themeLabel = $("#theme-label"), themeColor = $('meta[name="theme-color"]');
const applyTheme = theme => {
  const light = theme === "light";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  themeButton?.setAttribute("aria-label", `Switch to ${light ? "dark" : "light"} theme`);
  if (themeLabel) themeLabel.textContent = light ? "Dark mode" : "Light mode";
  if (themeColor) themeColor.content = light ? "#f7f7f2" : "#101116";
};
if (themeButton) {
  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  themeButton.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(theme);
    try {
      localStorage.setItem("etracker-theme", theme);
    } catch (error) {
      console.warn("Theme preference could not be saved; this change will last until the page is reloaded.", error);
    }
  });
}

// Mobile nav
const btn = $(".menu"), nav = $("#nav");
const closeNav = () => { btn?.setAttribute("aria-expanded", "false"); btn?.setAttribute("aria-label", "Open navigation"); nav?.classList.remove("is-open"); };
btn?.addEventListener("click", () => {
  const open = btn.getAttribute("aria-expanded") === "true";
  btn.setAttribute("aria-expanded", String(!open));
  btn.setAttribute("aria-label", open ? "Open navigation" : "Close navigation");
  nav.classList.toggle("is-open", !open);
});
$$("a", nav).forEach(a => a.addEventListener("click", closeNav));

// Header rule appears after scrolling
const header = $(".top");
const onScroll = () => header.classList.toggle("scrolled", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true }); onScroll();

// Reveal on scroll
const rv = $$(".rv");
if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: .15 });
  rv.forEach(el => io.observe(el));
} else rv.forEach(el => el.classList.add("in"));

// How it works: the sticky screenshot follows the step in view
const steps = $$(".step"), shots = $$(".stage .shot");
const setStep = i => {
  steps.forEach((s, k) => s.classList.toggle("on", k === i));
  shots.forEach((s, k) => s.classList.toggle("on", k === i));
};
if ("IntersectionObserver" in window && steps.length) {
  const so = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setStep(steps.indexOf(e.target)); }), { rootMargin: "-40% 0px -50% 0px" });
  steps.forEach(s => so.observe(s));
}

const year = $("#year"); if (year) year.textContent = new Date().getFullYear();

// Resolve versioned Windows packages from the latest public GitHub release.
const releasePage = "https://github.com/AlvinLionel/ETracker/releases/latest";
const releaseApi = "https://api.github.com/repos/AlvinLionel/ETracker/releases/latest";
const downloadStatus = $("#download-status");
$(".install-dl")?.addEventListener("click", async event => {
  const link = event.target.closest("a[data-installer]");
  if (!link) return;

  event.preventDefault();
  const format = link.dataset.installer;
  link.setAttribute("aria-busy", "true");
  if (downloadStatus) downloadStatus.textContent = "Finding the latest installer…";

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response;
    try {
      response = await fetch(releaseApi, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`Release lookup returned ${response.status}`);

    const release = await response.json();
    const suffix = format === "exe" ? /-setup\.exe$/i : /\.msi$/i;
    const asset = release.assets?.find(item => suffix.test(item.name));
    const expectedHost = "https://github.com/AlvinLionel/ETracker/releases/download/";
    if (!asset?.browser_download_url?.startsWith(expectedHost)) throw new Error("Installer asset not found");

    if (downloadStatus) downloadStatus.textContent = `Starting ${asset.name}…`;
    window.location.assign(asset.browser_download_url);
  } catch (error) {
    console.warn("Could not resolve the latest installer; opening the release page instead.", error);
    if (downloadStatus) downloadStatus.textContent = "Installer lookup is unavailable. Opening all release downloads…";
    window.location.assign(releasePage);
  } finally {
    link.removeAttribute("aria-busy");
  }
});
