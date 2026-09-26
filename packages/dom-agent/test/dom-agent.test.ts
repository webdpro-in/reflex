// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { createDomAgent } from "../src/index.js";

function page(html: string) {
  document.body.innerHTML = html;
  return createDomAgent(window as unknown as Window & typeof globalThis);
}

describe("DOM agent perception", () => {
  beforeEach(() => {
    document.title = "Test";
  });

  it("finds interactive elements with roles, accessible names, values and context", () => {
    const agent = page(`
      <nav aria-label="Main"><a href="/incidents">Incidents</a></nav>
      <form aria-label="New incident">
        <label for="sd">Short description *</label><input id="sd" value="abc" required>
        <label>Priority <select id="p"><option>High</option><option selected>Medium</option></select></label>
        <input type="password" id="pw" aria-label="Password" value="secret">
        <input type="checkbox" id="u" checked><label for="u">Urgent</label>
        <button type="submit">Submit</button>
      </form>
      <div role="status">Showing 3 incidents</div>`);
    const snap = agent.snapshot();
    const by = (label: string) => snap.elements.find((e) => e.label === label)!;
    expect(by("Incidents").role).toBe("link");
    expect(by("Short description *")).toMatchObject({ role: "textbox", value: "abc", states: { editable: true, required: true } });
    expect(by("Priority")).toMatchObject({ role: "combobox", value: "Medium", options: ["High", "Medium"] });
    const pw = by("Password");
    expect(pw.states.secret).toBe(true);
    expect(pw.value).toBeUndefined(); // secrets are never read
    expect(by("Urgent")).toMatchObject({ role: "checkbox", states: { checked: true } });
    expect(by("Submit").context).toBe("New incident");
    expect(snap.text).toContain("Showing 3 incidents");
    // Refs are stable across snapshots for the same DOM node.
    expect(agent.snapshot().elements.find((e) => e.label === "Submit")!.ref).toBe(by("Submit").ref);
  });

  it("names selects wrapped by their label without including option text", () => {
    const agent = page(`<fieldset><legend>Filters</legend><label for="st">State <select id="st"><option>All</option><option>Unresolved</option></select></label></fieldset>`);
    const sel = agent.snapshot().elements.find((e) => e.role === "combobox")!;
    expect(sel.label).toBe("State");
    expect(sel.context).toBe("Filters");
  });

  it("sees inside open shadow roots", () => {
    const agent = page(`<div id="host"></div>`);
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<button aria-label="Save record">💾</button>`;
    expect(agent.snapshot().elements.some((e) => e.label === "Save record" && e.role === "button")).toBe(true);
  });
});

describe("DOM agent pointer-free actions", () => {
  it("sets text through the native setter and fires input/change", async () => {
    const agent = page(`<label for="q">Search</label><input id="q" type="search">`);
    const input = document.getElementById("q") as HTMLInputElement;
    const events: string[] = [];
    input.addEventListener("input", () => events.push("input"));
    input.addEventListener("change", () => events.push("change"));
    const ref = agent.snapshot().elements.find((e) => e.label === "Search")!.ref;
    const r = await agent.act(ref, { name: "set_text", text: "printer" });
    expect(r.ok).toBe(true);
    expect(input.value).toBe("printer");
    expect(events).toEqual(["input", "change"]);
  });

  it("presses buttons, selects options, and submits a form with Enter", async () => {
    const agent = page(`
      <form id="f"><label>State <select id="s"><option>All</option><option>Unresolved</option></select></label>
      <label for="t">Title</label><input id="t"><button type="button" id="b">Apply filter</button></form>`);
    let clicked = 0;
    let submitted = 0;
    document.getElementById("b")!.addEventListener("click", () => clicked++);
    document.getElementById("f")!.addEventListener("submit", (e) => {
      e.preventDefault();
      submitted++;
    });
    const snap = agent.snapshot();
    const ref = (label: string) => snap.elements.find((e) => e.label === label)!.ref;
    expect((await agent.act(ref("Apply filter"), { name: "press" })).ok).toBe(true);
    expect(clicked).toBe(1);
    expect((await agent.act(ref("State"), { name: "select", option: "unresolved" })).ok).toBe(true);
    expect((document.getElementById("s") as HTMLSelectElement).value).toBe("Unresolved");
    expect((await agent.act(ref("State"), { name: "select", option: "Nope" })).ok).toBe(false);
    await agent.act(ref("Title"), { name: "key_command", command: "enter" });
    expect(submitted).toBe(1);
  });

  it("reports a vanished element as target_changed and refuses real-focus commands", async () => {
    const agent = page(`<button id="x">Go</button><input id="i" aria-label="Name">`);
    const snap = agent.snapshot();
    const go = snap.elements.find((e) => e.label === "Go")!.ref;
    const name = snap.elements.find((e) => e.label === "Name")!.ref;
    document.getElementById("x")!.remove();
    expect((await agent.act(go, { name: "press" })).failure).toBe("target_changed");
    expect((await agent.act(name, { name: "key_command", command: "tab_next" })).failure).toBe("unsupported");
  });
});
