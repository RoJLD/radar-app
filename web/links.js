// « Ajouter un lien » in the Gardés tab: pasted, or shared to Radar from the phone (the manifest's share_target).
/** What another app shared, from the page's address: {url, title}; null when nothing was. */
export function sharedLink(search) {
  const p = new URLSearchParams(search);
  const url = [p.get('url'), p.get('text'), p.get('title')].map((s) => /https?:\/\/\S+/i.exec(s || '')?.[0]).find(Boolean);
  if (!url) return null;
  const title = (p.get('title') || '').trim();
  return { url, title: /^https?:/i.test(title) ? '' : title };
}

export function setupLinks({ api, toast, failed, added }) {
  const form = document.createElement('form');
  form.className = 'account-box link-add';
  form.innerHTML = '<input name="url" type="text" inputmode="url" required maxlength="4000" autocomplete="off" placeholder="Coller un lien à lire plus tard" aria-label="Lien à garder"><button class="btn primary">Ajouter</button>';
  document.getElementById('lib-q').parentElement.before(form);
  const input = form.elements.namedItem('url');
  const button = form.querySelector('button');
  // A shared link only fills the form: opening an address never writes, the user's click does.
  let shared = sharedLink(window.location.search);
  if (shared) {
    input.value = shared.url;
    window.history.replaceState(null, '', '/');
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      const title = shared && shared.url === input.value ? shared.title : '';
      const r = await api.addLink({ url: input.value, title });
      input.value = '';
      shared = null;
      await added();
      toast(r.added ? 'Lien gardé, et à lire dans le fil' : 'Tu l’avais déjà gardé');
    } catch (err) {
      failed(err);
    } finally {
      button.disabled = false;
    }
  });
}
