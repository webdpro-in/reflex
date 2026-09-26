export {};

const statusEl = document.getElementById("status")!;
const pairForm = document.getElementById("pair") as HTMLFormElement;
const codeInput = document.getElementById("code") as HTMLInputElement;
const unpairBtn = document.getElementById("unpair") as HTMLButtonElement;

interface Status {
  state: "paired" | "connected" | "unpaired" | "offline";
  detail?: string;
  paired: boolean;
}

function render(s: Status): void {
  const text: Record<Status["state"], string> = {
    connected: "Connected to Reflex on this computer.",
    paired: "Paired with Reflex.",
    unpaired: "Not paired yet. In Reflex, open Settings → Browser extension → Show code.",
    offline: "Paired, but the Reflex app isn't running.",
  };
  statusEl.textContent = text[s.state] + (s.detail && s.state !== "offline" ? ` (${s.detail})` : "");
  statusEl.className = s.state === "connected" || s.state === "paired" ? "ok" : "";
  pairForm.hidden = s.paired && s.state !== "unpaired";
  unpairBtn.hidden = !s.paired;
}

async function send(msg: Record<string, unknown>): Promise<Status> {
  return chrome.runtime.sendMessage(msg);
}

pairForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = codeInput.value.replace(/\D/g, "");
  if (code.length !== 6) return;
  statusEl.textContent = "Pairing…";
  render(await send({ popup: "pair", code }));
});

unpairBtn.addEventListener("click", async () => render(await send({ popup: "unpair" })));

void send({ popup: "status" }).then(render);
