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
})();
