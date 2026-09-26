import { applyAccent, bridge, reflexMark } from "../shared/bridge.js";

const btn = document.getElementById("btn")!;
btn.append(reflexMark(24));
btn.addEventListener("click", () => void bridge.invoke("presence:click"));
bridge.on<string>("presence:state", (s) => (document.body.className = s));
void bridge.invoke<{ cursor: { accent: string } }>("settings:get").then((s) => applyAccent(s.cursor.accent));
