// Forwards 16 kHz mono frames from the microphone to the voice page.
class ReflexCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("reflex-capture", ReflexCapture);
