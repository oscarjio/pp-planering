/* Tilläggets justeringar av OrderPortal-vyn (laddas efter renderer.js).
 * Knappar och vyer från original-OrderPortal som inte finns i tillägget markeras tydligt
 * i stället för att vara döda: de tonas ner och visar "Görs i Projektportalen" vid klick.
 * Inget här skriver till Projektportalen. */
(() => {
  'use strict';
  const NOT_HERE = 'Görs i Projektportalen – finns inte i tillägget.';
  const toast = (msg) => (typeof window.showToast === 'function' ? window.showToast(msg, 'info', 3500) : alert(msg));

  function markUnavailable(el, msg = NOT_HERE) {
    if (!el || el.dataset.ppUnavailable) return;
    el.dataset.ppUnavailable = '1';
    el.classList.add('pp-unavailable');
    el.title = msg;
    el.setAttribute('aria-disabled', 'true');
    // Fångas före renderer.js egna lyssnare, så inget halvfärdigt flöde startar.
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); toast(msg); }, true);
    el.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
  }

  // 1) Verktygsknappar utan funktion (saknar id och egen hanterare), utom Skriv ut som fungerar.
  document.querySelectorAll('.action-toolbar .action:not([id])').forEach((b) => {
    if (/SKRIV UT/i.test(b.textContent)) return;
    markUnavailable(b);
  });

  // 2) Skapa/ändra order och kunder är avstängt tills experimentella skrivfunktioner finns (backlogg D3/D4).
  const ORDER_MSG = 'Order skapas och ändras i Projektportalen. Tillägget skriver bara tid och material.';
  const CUST_MSG = 'Kunder skapas och ändras i Projektportalen.';
  markUnavailable(document.getElementById('btnAddOrder'), ORDER_MSG);
  markUnavailable(document.getElementById('btnEditOrder'), ORDER_MSG);
  markUnavailable(document.getElementById('btnAddCustomer'), CUST_MSG);
  markUnavailable(document.getElementById('btnEditCustomer'), CUST_MSG);

  // 3) Flik "Karta" och stubb-vyer (Tidplanering, Rapportcentral, Kontakter) finns inte här – dölj dem.
  document.querySelectorAll('.tab[data-filter="karta"]').forEach((t) => (t.hidden = true));
  ['planning', 'reports-order', 'reports-time', 'contacts'].forEach((v) => {
    document.querySelectorAll(`.nav-item[data-view="${v}"]`).forEach((n) => (n.hidden = true));
  });

  // 4) Tidsdialogen: förklara att tiden alltid rapporteras på den inloggade användaren.
  const anst = document.querySelector('#formTime input[name="anstalld"]');
  if (anst && !document.getElementById('ppAnstalldNote')) {
    const note = document.createElement('div');
    note.id = 'ppAnstalldNote';
    note.className = 'pp-readonly-note';
    note.textContent = 'Tid rapporteras alltid på dig som är inloggad i Projektportalen.';
    anst.closest('.field')?.appendChild(note);
  }

  // 5) Inställningen "Experimentella skrivfunktioner" (AV som standard, backlogg D).
  //    Lagras i chrome.storage.local.experimentalWrites. content.js kontrollerar samma värde innan
  //    något experimentellt anrop släpps igenom, så sidan kan inte kringgå den.
  const links = document.querySelector('.pp-ext-links');
  if (links && !document.getElementById('ppExpLink')) {
    const a = document.createElement('a');
    a.href = '#'; a.id = 'ppExpLink'; a.textContent = 'Experimentellt';
    a.title = 'Experimentella skrivfunktioner';
    links.appendChild(a);
    const modal = document.createElement('div');
    modal.className = 'modal'; modal.id = 'modalExperimental'; modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-backdrop" data-close="modalExperimental"></div>
      <div class="modal-body" style="max-width:560px;">
        <div class="modal-head"><h2>Experimentella skrivfunktioner</h2><button class="icon-btn" data-close="modalExperimental">✕</button></div>
        <div style="padding:16px 20px;font-size:13px;line-height:1.5;">
          <p class="pp-exp-warning"><b>Varning:</b> de här funktionerna skriver till Projektportalen med format som är framtagna ur
          Projektportalens egen kod men <b>bara testade mot ett simulerat API</b>. Kontrollera resultatet i Projektportalen efteråt.</p>
          <ul style="margin:8px 0 12px 18px;">
            <li><b>Byta datum på en tidrad</b> (arbetstid): dubbelklicka raden och ändra datum. Raden tas bort och läggs in på nya datumet i ett och samma anrop.</li>
            <li><b>Ändra antal och pris på en befintlig materialrad</b>: dubbelklicka raden på orderns materialflik.</li>
          </ul>
          <label style="display:flex;gap:8px;align-items:center;font-weight:600;"><input type="checkbox" id="ppExpToggle"> Slå på experimentella skrivfunktioner</label>
          <p class="muted" style="margin-top:8px;font-size:12px;">Gäller bara den här webbläsaren. Claude (MCP) kan aldrig skriva, oavsett inställning.</p>
        </div>
        <div class="modal-foot"><div class="spacer"></div><button class="action primary" data-close="modalExperimental">STÄNG</button></div>
      </div>`;
    document.body.appendChild(modal);
    const toggle = modal.querySelector('#ppExpToggle');
    const paint = (on) => { a.classList.toggle('pp-exp-on', on); a.textContent = on ? 'Experimentellt: PÅ' : 'Experimentellt'; toggle.checked = on; };
    window.api?.settings?.experimental?.().then((on) => paint(!!on));
    a.addEventListener('click', (e) => { e.preventDefault(); modal.hidden = false; });
    toggle.addEventListener('change', async () => {
      await window.api?.settings?.setExperimental?.(toggle.checked);
      paint(toggle.checked);
      toast(toggle.checked ? 'Experimentella skrivfunktioner är PÅ' : 'Experimentella skrivfunktioner är AV');
    });
  }

  // 6) Ändra befintlig materialrad (experimentellt): dubbelklick på raden i orderns materialflik.
  const tbody = document.getElementById('detailTbody');
  if (tbody) {
    tbody.addEventListener('dblclick', async (e) => {
      const tr = e.target.closest('tr');
      const del = tr && tr.querySelector('.mat-del');
      if (!del || tr.classList.contains('mat-edit-row')) return;
      if (!(await window.api?.settings?.experimental?.())) { toast('Materialrader ändras i Projektportalen. (Kan slås på under "Experimentellt" i menyn.)'); return; }
      const cells = tr.querySelectorAll('td');
      const curQty = cells[4]?.textContent.trim() || '';
      const curPrice = (cells[6]?.textContent || '').replace(/[^\d,.-]/g, '').replace(',', '.');
      const q = prompt(`Nytt antal för "${cells[2]?.textContent.trim() || 'materialrad'}"`, curQty);
      if (q == null) return;
      const pr = prompt('Pris per enhet (kr)', curPrice);
      if (pr == null) return;
      const r = await window.api.materials.update(del.dataset.matId, { antal: Number(String(q).replace(',', '.')), prisPerEnhet: Number(String(pr).replace(',', '.')) });
      if (!r?.ok) { toast('Kunde inte ändra materialraden: ' + (r?.error || '?')); return; }
      cells[4].textContent = String(Number(String(q).replace(',', '.')));
      cells[6].textContent = `${Number(String(pr).replace(',', '.')).toLocaleString('sv-SE')} kr`;
      toast('Materialraden är ändrad – kontrollera i Projektportalen.');
    });
  }
})();
