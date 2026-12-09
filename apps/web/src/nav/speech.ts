export const speechSupported = () => typeof window !== "undefined" && "speechSynthesis" in window;
/** Must run inside a user gesture (iOS Safari blocks speech until then). */
export function primeVoice(): boolean {
  if (!speechSupported()) return false;
  try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; window.speechSynthesis.speak(u); return true; } catch { return false; }
}
export function speak(text: string): void {
  if (!speechSupported()) return;
  try { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1; u.lang = document.documentElement.lang || "en"; window.speechSynthesis.speak(u); } catch { /* ignore */ }
}
export const stopSpeech = () => { try { if (speechSupported()) window.speechSynthesis.cancel(); } catch { /* ignore */ } };
