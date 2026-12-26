// Radar on the owner's other devices: the setting « Sur ton téléphone », the link that lets a device in, shown as a QR
// code, and that device's first visit. The server's side is the kit's opening (src/auth/door.ts).

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

/** A QR code as an SVG path: one square a dark module, four modules of margin. `code` is qrcode-generator's. */
export function qrPath(code) {
  const n = code.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { size: n + 8, d };
}

async function drawQr(text) {
  const { qrcode } = await import('./vendor/qrcode.js');
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const { size, d } = qrPath(code);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Le lien, en code à viser');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  $('door-qr').replaceChildren(svg);
}

function element(tag, props, text) {
  const el = Object.assign(document.createElement(tag), props);
  if (text) el.textContent = text;
  return el;
}

/** What the box says and offers for a state of the opening. */
export function doorView(state) {
  if (!state || !state.owner) return null;
  if (state.level === 'me') return { open: false, text: 'Radar ne répond que sur ce PC. Une fois l’adresse privée prête (Tailscale), ouvre-le à tes autres appareils : chacun se connectera, ce PC aussi.', origin: state.origin || '' };
  return { open: true, text: `Radar répond aussi à ${state.origin}. Chaque appareil se connecte.`, origin: state.origin };
}

/** @param {{ toast: (m: string) => void, failed: (e: unknown) => void, reload: () => Promise<void>, addPasskey: () => Promise<unknown> }} deps */
export function setupDoor({ toast, failed, reload, addPasskey }) {
  const kit = import('/kit/opening.js').then(({ createOpeningClient }) => createOpeningClient());
  kit.catch(() => undefined); // an older server, or offline: nothing to open

  function show(link) {
    $('door-link').value = link;
    $('door-qr').replaceChildren();
    drawQr(link).catch(() => undefined); // the link below stays
    $('door-dlg').showModal();
  }

  async function run(work) {
    try {
      await work();
    } catch (e) {
      failed(e);
    }
  }

  function draw(state) {
    const v = doorView(state);
    $('door').hidden = !v;
    if (!v) return;
    const box = [element('p', { className: 'tag' }, v.text)];
    if (v.open) {
      const link = element('button', { className: 'btn primary', type: 'button' }, 'Relier un appareil');
      link.addEventListener('click', () => run(async () => show((await (await kit).inviteAgain('local')).link)));
      const close = element('button', { className: 'btn', type: 'button' }, 'Refermer');
      close.addEventListener('click', () =>
        run(async () => {
          if (!window.confirm('Refermer Radar ? Tes autres appareils ne le liront plus. Tes données restent.')) return;
          await (await kit).set('me');
          toast('Radar ne répond plus que sur ce PC');
          await reload();
        }),
      );
      box.push(link, close);
    } else {
      const form = element('form', { id: 'door-form' });
      const origin = element('input', { type: 'url', required: true, value: v.origin, placeholder: 'https://pc.exemple.ts.net:8790', autocomplete: 'off' });
      origin.setAttribute('aria-label', 'L’adresse privée de Radar');
      form.append(origin, element('button', { className: 'btn primary' }, 'Ouvrir'));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        run(async () => {
          const { link } = await (await kit).set('private', { origin: origin.value.trim().replace(/\/$/, '') });
          await reload();
          show(link);
        });
      });
      box.push(form);
    }
    $('door-box').replaceChildren(...box);
  }

  $('door-close').addEventListener('click', () => $('door-dlg').close());
  $('door-copy').addEventListener('click', () => run(async () => {
    await navigator.clipboard.writeText($('door-link').value);
    toast('Lien copié');
  }));
  $('door-later').addEventListener('click', () => ($('door-in').hidden = true));
  $('door-passkey').addEventListener('click', async () => {
    await addPasskey();
    $('door-in').hidden = true;
  });

  return {
    /** At load: a link's key signs this device in, once; a refused one says why. */
    async enter() {
      if (!window.location.hash.startsWith('#key=')) return;
      try {
        const came = await (await kit).enter();
        // A passkey is made at the private address: this PC's window comes in by its own key each time.
        if (came && !came.passkeys && window.location.protocol === 'https:') $('door-in').hidden = false;
      } catch (e) {
        failed(e);
      }
    },
    /** Reads the setting again; a server without it (or offline) shows nothing. */
    async refresh() {
      draw(await kit.then((k) => k.state()).catch(() => null));
    },
  };
}
