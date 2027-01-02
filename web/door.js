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

const LINK = {
  title: 'Relier un appareil',
  help: 'Vise ce code avec l’appareil photo de ton téléphone. Le lien sert une fois et s’éteint après dix minutes.',
  label: 'Ou ouvre ce lien sur l’appareil. Ne l’envoie à personne : il ouvre ton Radar.',
};
const CERTIFICATE = {
  title: 'Installer le certificat',
  help: 'Une seule fois par téléphone, avant de le relier. Vise ce code : la page dit quoi faire. Le certificat ne vaut que pour ce PC.',
  label: 'Ou ouvre cette adresse sur le téléphone, relié à ton réseau privé.',
};

/** What the box says and offers for a state of the opening. */
export function doorView(state, phone = null) {
  if (!state || !state.owner) return null;
  if (state.level === 'me') return { open: false, text: 'Radar ne répond que sur ce PC. Une fois l’adresse privée prête, ouvre-le à tes autres appareils : chacun se connectera, ce PC aussi.', origin: phone?.origin || state.origin || '' };
  return { open: true, text: `Radar répond aussi à ${state.origin}. Chaque appareil se connecte.`, origin: state.origin };
}

/** @param {{ api: { phone: () => Promise<unknown> }, toast: (m: string) => void, failed: (e: unknown) => void, reload: () => Promise<void>, addPasskey: () => Promise<unknown> }} deps */
export function setupDoor({ api, toast, failed, reload, addPasskey }) {
  /** Who gets in: the server may ask for the passkey again first. */
  const sure = async (work) => (await import('/kit/passkey.js')).createSignIn().sure(work);
  const kit = import('/kit/opening.js').then(({ createOpeningClient }) => createOpeningClient());
  kit.catch(() => undefined); // an older server, or offline: nothing to open

  function show(link, { title, help, label } = LINK) {
    $('door-title').textContent = title;
    $('door-help').textContent = help;
    $('door-label').textContent = label;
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

  function draw(state, phone) {
    const v = doorView(state, phone);
    $('door').hidden = !v;
    if (!v) return;
    const box = [element('p', { className: 'tag' }, v.text)];
    if (v.open) {
      const link = element('button', { className: 'btn primary', type: 'button' }, 'Relier un appareil');
      link.addEventListener('click', () => run(async () => show((await sure(async () => (await kit).inviteAgain('local'))).link)));
      const close = element('button', { className: 'btn', type: 'button' }, 'Refermer');
      close.addEventListener('click', () =>
        run(async () => {
          if (!window.confirm('Refermer Radar ? Tes autres appareils ne le liront plus. Tes données restent.')) return;
          await sure(async () => (await kit).set('me'));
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
          const { link } = await sure(async () => (await kit).set('private', { origin: origin.value.trim().replace(/\/$/, '') }));
          await reload();
          show(link);
        });
      });
      box.push(form);
    }
    if (phone) {
      const install = element('button', { className: 'btn', type: 'button' }, 'Installer le certificat (une fois)');
      install.addEventListener('click', () => show(phone.install, CERTIFICATE));
      box.push(install, element('p', { className: 'tag' }, `Certificat valable jusqu’au ${new Date(phone.expiresAt).toLocaleDateString('fr-FR')}.`));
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
      const [state, phone] = await Promise.all([kit.then((k) => k.state()), api.phone().catch(() => null)]).catch(() => [null, null]);
      draw(state, phone);
    },
  };
}
