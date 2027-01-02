// « Ajouter un lien » in the Gardés tab: pasted, or shared to Radar from the phone (the manifest's share_target).
import { esc } from './logic.js';

/** What another app shared, from the page's address: {url, title}; null when nothing was. */
export function sharedLink(search) {
  const p = new URLSearchParams(search);
  const url = [p.get('url'), p.get('text'), p.get('title')].map((s) => /https?:\/\/\S+/i.exec(s || '')?.[0]).find(Boolean);
  if (!url) return null;
  if (p.get('v') === 'publier') return null; // for the other tab (quick.js)
  const title = (p.get('title') || '').trim();
  return { url, title: /^https?:/i.test(title) ? '' : title };
}

export function setupLinks({ api, toast, failed, added, follows, publish }) {
  const form = document.createElement('form');
  form.innerHTML = '<input name="url" type="text" inputmode="url" required maxlength="4000" autocomplete="off" placeholder="Coller un lien à lire plus tard" aria-label="Lien à garder"><button class="btn primary">Ajouter</button><button type="button" class="btn" id="lk-publish" hidden>Le publier plutôt</button>' +
    '<details class="rel src-form"><summary>C’est le post de quelqu’un que je suis</summary><label class="field"><span>De qui</span><select name="followId"></select></label><label class="field"><span>Sa légende ou son texte, à coller</span><textarea name="note" rows="4" maxlength="5000"></textarea></label><p class="tag">Pour TikTok, Instagram ou X, que Radar ne lit pas tout seul. Le texte collé lui dit de quoi parle le post.</p></details>';
  form.className = 'account-box link-add';
  document.getElementById('lib-q').parentElement.before(form);
  const input = form.elements.namedItem('url');
  const button = form.querySelector('button');
  const field = (name) => form.elements.namedItem(name);
  form.querySelector('details').addEventListener('toggle', () => {
    const [was, people] = [field('followId').value, follows().filter((f) => f.category === 'personne')];
    field('followId').innerHTML = `<option value="">${people.length ? 'Personne : juste un lien' : 'Ajoute d’abord une personne dans Suivis'}</option>${people.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}`;
    field('followId').value = was;
  });
  // A shared link only fills the form: opening an address never writes, the user's click does.
  const instead = form.querySelector('#lk-publish');
  instead.addEventListener('click', () => {
    publish([shared?.title, input.value].filter(Boolean).join('\n'));
    input.value = '';
    instead.hidden = true;
  });
  let shared = sharedLink(window.location.search);
  if (shared) {
    input.value = shared.url;
    instead.hidden = false;
    window.history.replaceState(null, '', '/');
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      const title = shared && shared.url === input.value ? shared.title : '';
      const r = await api.addLink({ url: input.value, title, note: field('note').value, followId: field('followId').value });
      input.value = field('note').value = '';
      shared = null;
      instead.hidden = true;
      await added();
      toast(r.added ? 'Lien gardé, et à lire dans le fil' : 'Tu l’avais déjà gardé');
    } catch (err) {
      failed(err);
    } finally {
      button.disabled = false;
    }
  });
}
