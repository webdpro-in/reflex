// Practice Desk — a sample IT service desk for trying Reflex safely.
// Plain DOM, no framework, no network: state lives in memory for this window.
(function () {
  "use strict";

  const STATES = ["New", "In Progress", "On Hold", "Resolved", "Closed"];
  const UNRESOLVED = new Set(["New", "In Progress", "On Hold"]);
  let nextNumber = 10031;

  const incidents = [
    ["VPN drops every hour for the finance team", "High", "New", "Network"],
    ["Printer on floor 2 jams on duplex", "Low", "In Progress", "Hardware"],
    ["Email delivery delayed by 20 minutes", "High", "In Progress", "Email"],
    ["Laptop won't boot after update", "High", "Resolved", "Hardware"],
    ["Monitor flickers in meeting room B", "Medium", "New", "Hardware"],
    ["Payroll portal returns 502", "High", "New", "Applications"],
    ["Password reset loop on SSO", "Medium", "Closed", "Access"],
    ["Shared drive permissions for new hire", "Medium", "On Hold", "Access"],
    ["Wi-Fi weak in warehouse", "Medium", "In Progress", "Network"],
    ["CRM export times out", "High", "On Hold", "Applications"],
    ["Headset microphone not detected", "Low", "New", "Hardware"],
    ["Calendar invites missing time zone", "Low", "Resolved", "Email"],
    ["Badge reader offline at side door", "High", "Resolved", "Facilities"],
    ["Slow login on thin clients", "Medium", "New", "Applications"],
    ["Phishing email reported by sales", "High", "In Progress", "Security"],
    ["License renewal for design tools", "Low", "Closed", "Applications"],
    ["Conference room display no signal", "Medium", "Resolved", "Hardware"],
    ["Mobile device enrollment fails", "High", "New", "Access"],
    ["Backup job warning on file server", "Medium", "In Progress", "Infrastructure"],
    ["Keyboard keys sticking", "Low", "New", "Hardware"],
    ["ERP report shows wrong totals", "High", "Closed", "Applications"],
    ["Guest Wi-Fi portal expired certificate", "Medium", "New", "Network"],
    ["Intranet search returns no results", "Medium", "On Hold", "Applications"],
    ["Firewall rule request for vendor", "High", "In Progress", "Security"],
  ].map((row, i) => ({ number: `INC00${10001 + i}`, short: row[0], priority: row[1], state: row[2], category: row[3], opened: new Date(Date.now() - (i + 1) * 3.7e6) }));

  const filters = { state: "All", priority: "All" };
  let banner = "";
  const view = document.getElementById("view");

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return n;
  }

  function selectEl(id, label, options, value) {
    const s = el("select", { id, name: id }, ...options.map((o) => el("option", { value: o, selected: o === value }, o)));
    return el("label", { for: id }, label, s);
  }

  function visible() {
    return incidents.filter((i) => {
      if (filters.state === "Unresolved" && !UNRESOLVED.has(i.state)) return false;
      if (filters.state === "Resolved" && UNRESOLVED.has(i.state)) return false;
      if (filters.priority !== "All" && i.priority !== filters.priority) return false;
      return true;
    });
  }

  function setActive(name) {
    document.querySelectorAll("nav a[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === name));
  }

  function renderHome() {
    setActive("home");
    const open = incidents.filter((i) => UNRESOLVED.has(i.state));
    view.replaceChildren(
      el("h1", {}, "Welcome back, Sam"),
      el(
        "section",
        { class: "stats" },
        el("div", { class: "card stat" }, el("b", {}, String(open.length)), "Open incidents"),
        el("div", { class: "card stat" }, el("b", {}, String(open.filter((i) => i.priority === "High").length)), "Open high priority"),
        el("div", { class: "card stat" }, el("b", {}, String(incidents.length)), "Incidents this month"),
      ),
      el("div", { class: "card help-links" }, "New here? Read the ", el("a", { href: "help.html" }, "Practice Desk help"), " to learn common procedures."),
    );
  }

  function renderList() {
    setActive("incidents");
    const rows = visible();
    const stateSel = selectEl("state", "State", ["All", "Unresolved", "Resolved"], filters.state);
    const prioSel = selectEl("priority", "Priority", ["All", "High", "Medium", "Low"], filters.priority);
    view.replaceChildren(
      el("h1", {}, "Incidents"),
      banner ? el("div", { class: "banner", role: "status" }, banner) : null,
      el(
        "div",
        { class: "card" },
        el(
          "fieldset",
          {},
          el("legend", {}, "Filters"),
          stateSel,
          prioSel,
          el("button", {
            type: "button",
            class: "primary",
            onclick: () => {
              filters.state = stateSel.querySelector("select").value;
              filters.priority = prioSel.querySelector("select").value;
              banner = "";
              renderList();
            },
          }, "Apply filter"),
        ),
      ),
      el(
        "div",
        { class: "toolbar" },
        el("div", { class: "count", role: "status", "aria-live": "polite" }, `Showing ${rows.length} incidents`),
        el("button", { type: "button", onclick: () => (location.hash = "#/new") }, "New incident"),
      ),
      el(
        "table",
        { "aria-label": "Incident list" },
        el("caption", { style: "display:none" }, "Incident list"),
        el("thead", {}, el("tr", {}, el("th", {}, "Number"), el("th", {}, "Short description"), el("th", {}, "Priority"), el("th", {}, "State"), el("th", {}, "Category"))),
        el(
          "tbody",
          {},
          rows.map((i) =>
            el("tr", {}, el("td", {}, i.number), el("td", {}, i.short), el("td", {}, el("span", { class: `pill p-${i.priority}` }, i.priority)), el("td", {}, i.state), el("td", {}, i.category)),
          ),
        ),
      ),
    );
  }

  function renderNew() {
    setActive("incidents");
    const short = el("input", { id: "short", name: "short", required: true, autocomplete: "off" });
    const desc = el("textarea", { id: "desc", name: "desc" });
    const prio = selectEl("new-priority", "Priority", ["Low", "Medium", "High"], "Medium");
    const cat = selectEl("category", "Category", ["Applications", "Hardware", "Network", "Email", "Access", "Security", "Facilities", "Infrastructure"], "Applications");
    const err = el("div", { class: "error", role: "alert" });
    const form = el(
      "form",
      {
        class: "card",
        "aria-label": "New incident",
        onsubmit: (e) => {
          e.preventDefault();
          if (!short.value.trim()) {
            err.textContent = "Short description is required.";
            return;
          }
          const inc = {
            number: `INC00${nextNumber++}`,
            short: short.value.trim(),
            priority: prio.querySelector("select").value,
            state: "New",
            category: cat.querySelector("select").value,
            opened: new Date(),
          };
          incidents.unshift(inc);
          banner = `Incident ${inc.number} created`;
          location.hash = "#/incidents";
        },
      },
      el(
        "div",
        { class: "form-grid" },
        el("label", { for: "short", class: "wide" }, "Short description *", short),
        prio,
        cat,
        el("label", { for: "desc", class: "wide" }, "Description", desc),
      ),
      err,
      el("div", { class: "actions" }, el("button", { type: "submit", class: "primary" }, "Submit"), el("button", { type: "button", onclick: () => (location.hash = "#/incidents") }, "Cancel")),
    );
    view.replaceChildren(el("h1", {}, "New incident"), form);
  }

  function route() {
    const h = location.hash || "#/home";
    if (h.startsWith("#/incidents")) renderList();
    else if (h.startsWith("#/new")) renderNew();
    else renderHome();
  }

  // Clicking "Incidents" again reloads the list (and keeps the current filters).
  document.querySelector('nav a[data-view="incidents"]').addEventListener("click", () => {
    if (location.hash.startsWith("#/incidents")) renderList();
  });
  window.addEventListener("hashchange", route);
  void STATES;
  route();
})();
