// « À écouter » in the Rapports tab (GET /api/audio): the month told aloud. The PC makes a file when it has a voice;
// otherwise this device reads the text with one of its own voices, never one that sends the text elsewhere.
import { esc } from './logic.js';

/** The text in pieces a browser reads to the end: some stop after about fifteen seconds. */
export const pieces = (paragraphs) => paragraphs.flatMap((p) => p.match(/[^.!?…]+[.!?…]*\s*/g) || [p]).map((s) => s.trim()).filter(Boolean);

/** A French voice that is on the device; null when there is none. */
export const deviceVoice = (voices) => voices.find((v) => /^fr\b/i.test(v.lang) && v.localService) || null;

export function audioView(answer, { making = null, reading = null } = {}) {
  if (!answer) return '<div class="empty">Indisponible hors ligne.</div>';
  if (!answer.months.length) return '<div class="empty">Rien à raconter pour l’instant : il faut un thème qui a reçu des contenus.</div>';
  return answer.months
    .map((m) => {
      const on = reading === m.month;
      const read = `<button class="btn" data-audio-read="${esc(m.month)}">${on ? 'Arrêter' : 'Lire sur cet appareil'}</button>`;
      const file = m.file
        ? `<audio controls preload="none" src="${esc(m.file)}" aria-label="${esc(m.title)}"></audio><a class="btn" href="${esc(m.file)}" download="radar-${esc(m.month)}.wav">Télécharger</a>`
        : answer.voice
          ? `<button class="btn primary" data-audio-make="${esc(m.month)}"${making ? ' disabled' : ''}>${making === m.month ? 'Préparation…' : 'Préparer l’audio'}</button>`
          : '';
      return `<div class="channel audio"><h4>${esc(m.title)}</h4><p class="tag">Environ ${m.minutes} min</p><div class="row">${file}${m.file ? '' : read}</div><details class="story"><summary>Le texte</summary>${m.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}</details></div>`;
    })
    .join('');
}

export function setupAudio({ api, toast, failed }) {
  const box = document.getElementById('audio');
  const synth = window.speechSynthesis;
  let answer = null;
  let making = null;
  let reading = null;
  const draw = () => (box.innerHTML = audioView(answer, { making, reading }));

  function stop() {
    reading = null;
    synth?.cancel();
    draw();
  }

  function read(month) {
    if (reading) return stop();
    const voice = synth && deviceVoice(synth.getVoices());
    if (!voice) return toast('Cet appareil n’a pas de voix française à lui : ajoute-la dans ses réglages');
    const list = pieces(answer.months.find((m) => m.month === month).paragraphs);
    reading = month;
    const next = () => {
      if (reading !== month) return;
      const text = list.shift();
      if (!text) return stop();
      const u = new window.SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice.lang;
      u.onend = next;
      u.onerror = () => reading === month && stop();
      synth.speak(u);
    };
    next();
    draw();
  }

  async function make(month) {
    making = month;
    draw();
    try {
      const m = await api.makeAudio(month);
      answer.months = answer.months.map((x) => (x.month === m.month ? m : x));
    } catch (err) {
      failed(err);
    }
    making = null;
    draw();
  }

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.audioRead) read(b.dataset.audioRead);
    if (b?.dataset.audioMake) void make(b.dataset.audioMake);
  });
  synth?.getVoices(); // some browsers list them only after a first ask

  return {
    async refresh() {
      if (reading || making) return;
      answer = await api.audio();
      draw();
    },
  };
}
