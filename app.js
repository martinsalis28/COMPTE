'use strict';
(() => {
const VERSION = '2.2.0';
const C = window.Calc, { IDS, USE, OWNER, USES, CAT, CAT_LIST, parse, inp, eur, ymd } = C;
const $ = i => document.getElementById(i);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const today = () => ymd(new Date());
const loc = d => { const [a, b, c] = d.split('-').map(Number); return new Date(a, b - 1, c); };
const dfmt = d => loc(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const ucls = acc => 'u-' + (USE[acc] || 'esp');
const name = acc => S.acc[acc].n;

let S = C.blank(), broken = false, prev = null, timer, edit = null, selling = null, accTouched = false;

/* ---------- Stockage : IndexedDB, sur le téléphone uniquement ---------- */
const DB = 'carnet', ST = 'kv';
let dbp = null;
const db = () => dbp || (dbp = new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(ST);
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
const idb = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(ST, mode), r = fn(t.objectStore(ST));
    t.oncomplete = () => res(r.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
};
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('carnet') : null;
const warn = m => { $('warn').textContent = m; $('warn').hidden = false; };
let asked = false;
const store = async () => {
  if (broken) return false;
  try {
    await idb('readwrite', s => s.put(S, 'state'));
    if (bc) bc.postMessage('maj');
    if (!asked && navigator.storage && navigator.storage.persist) { asked = true; navigator.storage.persist().catch(() => {}); }
    return true;
  } catch (e) {
    warn("L'enregistrement a échoué. Va dans Réglages et fais une sauvegarde avant de fermer l'appli.");
    return false;
  }
};

/* ---------- Modifs avec « Annuler » ---------- */
const toast = (m, u) => {
  $('tmsg').textContent = m; $('undo').hidden = !u; $('toast').hidden = false;
  clearTimeout(timer); timer = setTimeout(() => { $('toast').hidden = true; }, 7000);
};
const change = (fn, m) => {
  prev = JSON.stringify(S); fn(); draw();
  store().then(ok => toast(ok ? m : "Attention : pas enregistré sur l'appareil", ok));
};
$('undo').onclick = () => {
  if (!prev) return;
  S = JSON.parse(prev); prev = null; resetForm(); draw(); fillSet(); store(); $('toast').hidden = true;
};

/* ---------- Construction des boutons (une seule fois) ---------- */
const segHTML = (nm) => IDS.map(i => `<label class="${ucls(i)}"><input type="radio" name="${nm}" value="${i}"><span data-n="${i}"></span></label>`).join('');
$('seg-c').innerHTML = segHTML('c'); $('seg-to').innerHTML = segHTML('to'); $('seg-dc').innerHTML = segHTML('dc');
$('cats').innerHTML = [['perso', 'Perso'], ['revente', 'Achat-revente'], ['pro', 'Auto-entreprise'], [null, 'Entre comptes']].map(([u, t]) =>
  `<div class="grp"><p>${t}</p><div class="chips">` +
  CAT_LIST.filter(c => c[3] === u).map(([k, s, l, use, , ico]) =>
    `<label class="u-${use || 'vir'}"><input type="radio" name="k" value="${k}" aria-label="${esc(l)}"><span><i aria-hidden="true">${ico}</i>${esc(s)}</span></label>`).join('') +
  '</div></div>').join('');
const radio = nm => document.querySelector(`[name=${nm}]:checked`);
const getR = nm => { const r = radio(nm); return r ? r.value : null; };
const setR = (nm, v) => document.querySelectorAll(`[name=${nm}]`).forEach(r => { r.checked = r.value === v; });

/* ---------- Affichage ---------- */
const fact = (l, v, raw) => `<div><span>${esc(l)}</span><b class="num">${raw ? v : eur(v)}</b></div>`;
const acts = (e, x = '') => `<div class="acts">${x}<button type="button" data-a="edit" data-id="${esc(e.id)}">Modifier</button><button type="button" data-a="del" data-id="${esc(e.id)}">Supprimer</button></div>`;
const mixText = (acc, use, sign, a, futur) => {
  const d = C.mixDebt(acc, use, sign);
  return d ? `${name(d.from)} ${futur ? 'devra' : 'doit'} ${a ? eur(a) + ' ' : ''}à ${name(d.to)}.` : '';
};

const lines = () => {
  const L = [];
  for (const e of S.E) {
    const c = CAT[e.k];
    if (c.kind === 'prod') {
      if (!e.paid) L.push({ e, d: e.d, u: 'revente', l: e.l, k: 'Achat produit', ck: 'produit', v: -e.a, accs: [e.c], cn: name(e.c), mix: C.isMix(e.c, 'revente') });
      if (e.sale) L.push({ e, d: e.sale.d, u: 'revente', l: e.l, k: 'Vente', ck: 'vente', v: e.sale.a, accs: e.sale.ext ? [] : [e.sale.c],
        cn: e.sale.ext ? 'avant le carnet' : name(e.sale.c), mix: !e.sale.ext && C.isMix(e.sale.c, 'revente'), sale: 1 });
    } else if (c.kind === 'vir') {
      L.push({ e, d: e.d, u: 'vir', l: e.l || (e.r ? 'Remboursement' : c.l), k: e.r ? 'Remboursement' : 'Virement', ck: 'vir', v: 0, a: e.a, accs: [e.c, e.to], cn: name(e.c) + ' → ' + name(e.to) });
    } else {
      L.push({ e, d: e.d, u: c.use, l: e.l || c.l, k: c.l, ck: e.k, v: c.kind === 'in' ? e.a : -e.a, accs: [e.c], cn: name(e.c), mix: C.isMix(e.c, c.use) });
    }
  }
  return L;
};

const draw = () => {
  const k = C.calc(S);
  // comptes
  $('accs').innerHTML = IDS.map(i => `<button type="button" class="${ucls(i)}" data-acc="${i}" aria-label="${esc(name(i))} : ${eur(k.bal[i])}, voir ses mouvements">${esc(name(i))}<b>${eur(k.bal[i])}</b></button>`).join('');
  $('total').textContent = eur(k.total);
  $('start').hidden = S.set;
  // Bilan : mois en cours et année en cours
  const ym = today().slice(0, 7), bm = C.bilan(S, ym), byr = C.bilan(S, ym.slice(0, 4));
  $('b-m').textContent = loc(ym + '-01').toLocaleDateString('fr-FR', { month: 'long' });
  $('b-y').textContent = ym.slice(0, 4);
  const sg = v => (v > 0 ? '+' : v < 0 ? '−' : '') + eur(Math.abs(v)), cl = v => v > 0 ? 'good' : v < 0 ? 'bad' : '';
  const row = (l, u, f, signed, cls = '') => `<tr class="${cls}"><td class="${u ? 'u u-' + u : ''}">${l}</td>` +
    [bm, byr].map(b => `<td class="num ${signed ? cl(f(b)) : ''}">${signed ? sg(f(b)) : eur(f(b))}</td>`).join('') + '</tr>';
  const sub = (f) => `<tr class="sub"><td></td>${[bm, byr].map(b => `<td>${f(b)}</td>`).join('')}</tr>`;
  $('bil').innerHTML =
    row('Dépenses perso', 'perso', b => b.persoOut) +
    row('Rentrées perso', 'perso', b => b.persoIn) +
    row('Achats revente', 'revente', b => b.achats + b.frais) +
    row('Ventes encaissées', 'revente', b => b.ventes) +
    (bm.nVentes || byr.nVentes ? sub(b => b.nVentes ? b.nVentes + ' vente' + (b.nVentes > 1 ? 's' : '') : '') : '') +
    row('Bénéfice revente', 'revente', b => b.benRev, 1) +
    row('Auto-entreprise', 'pro', b => b.pro, 1) +
    row('Gagné (business)', '', b => b.gain, 1, 'big');
  $('b-note').textContent = k.nStock ? `${k.nStock} produit(s) en stock, achetés ${eur(k.stock)} : le bénéfice apparaîtra quand tu les vendras.` : '';
  // dettes
  $('debts-box').hidden = !k.debts.length;
  $('debts').innerHTML = k.debts.map(d => `<div class="debt"><span>${esc(name(d.from))} doit <span class="num">${eur(d.a)}</span> à ${esc(name(d.to))}</span><button type="button" data-pay="${d.from}${d.to}${d.a}">Remboursé</button></div>`).join('');
  // rappel de sauvegarde
  const days = S.last ? C.daysBetween(S.last, today()) : Infinity;
  $('remind').hidden = !(S.E.length && days >= 7);
  $('remind-t').textContent = S.last ? `Ta dernière sauvegarde date d'il y a ${days} jours.` : "Tu n'as encore jamais fait de sauvegarde de ton carnet.";
  $('last').textContent = S.last ? 'Dernière sauvegarde : ' + dfmt(S.last) + '.' : 'Aucune sauvegarde faite.';
  // noms des comptes dans les boutons
  document.querySelectorAll('[data-n]').forEach(s => { s.textContent = name(s.dataset.n); });
  // filtre du journal
  const fv = $('filt').value;
  $('filt').innerHTML = '<option value="">Tout</option><optgroup label="Usage">' +
    Object.entries(USES).map(([u, t]) => `<option value="u:${u}">${t}</option>`).join('') + '<option value="u:vir">Virements</option></optgroup><optgroup label="Compte">' +
    IDS.map(i => `<option value="c:${i}">${esc(name(i))}</option>`).join('') + '</optgroup><optgroup label="Catégorie">' +
    CAT_LIST.filter(c => c[0] !== 'vir').map(c => `<option value="k:${c[0]}">${esc(c[2])}</option>`).join('') + '<option value="k:vente">Ventes</option></optgroup>';
  $('filt').value = fv;
  // journal
  const L = lines();
  const cur = $('month').value || today().slice(0, 7);
  // Période : un mois, une année entière, ou depuis le début
  const ms = [...new Set([today().slice(0, 7), ...L.map(x => x.d.slice(0, 7))])].sort().reverse();
  const ys = [...new Set(ms.map(x => x.slice(0, 4)))];
  $('month').innerHTML = '<optgroup label="Mois">' + ms.map(x => `<option value="${x}">${loc(x + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</option>`).join('') +
    '</optgroup><optgroup label="Année">' + ys.map(y => `<option value="${y}">Toute l'année ${y}</option>`).join('') +
    '</optgroup><option value="all">Depuis le début</option>';
  $('month').value = cur;
  const M = cur === 'all' ? L : L.filter(x => x.d.startsWith(cur));
  const f = $('filt').value;
  const R = M.filter(x => !f || (f[0] === 'u' ? x.u === f.slice(2) : f[0] === 'k' ? x.ck === f.slice(2) : x.accs.includes(f.slice(2)))).reverse().sort((a, b) => b.d.localeCompare(a.d));
  const out = u => M.filter(x => x.u === u && x.v < 0).reduce((s, x) => s - x.v, 0);
  const pn = cur === 'all' ? 'depuis le début' : cur.length === 4 ? 'en ' + cur : 'ce mois';
  $('sum').textContent = `Dépensé ${pn} : ${eur(out('perso'))} perso, ${eur(out('revente'))} revente, ${eur(out('pro'))} pro.`;
  // Total par catégorie sur la période (dépenses), un toucher filtre le journal
  const by = {};
  for (const x of M) if (x.v < 0) { const r = by[x.ck] || (by[x.ck] = { a: 0, n: 0 }); r.a -= x.v; r.n++; }
  const catName = k => k === 'produit' ? 'Achats produits' : CAT[k].l;
  $('bycat').innerHTML = Object.keys(by).sort((a, b) => by[b].a - by[a].a).map(k =>
    `<button type="button" class="${f === 'k:' + k ? 'on ' : ''}u-${CAT[k].use || 'vir'}" data-cat="${k}"><span><i aria-hidden="true">${CAT[k].ico}</i> ${esc(catName(k))} <small>(${by[k].n})</small></span><b class="num">${eur(by[k].a)}</b></button>`).join('');
  $('bycat-box').hidden = !Object.keys(by).length;
  let day = '';
  $('log').innerHTML = R.map(x => {
    const h = x.d !== day ? `<p class="day">${loc(x.d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</p>` : '';
    day = x.d;
    const amount = x.v > 0 ? '+' + eur(x.v) : x.v < 0 ? '−' + eur(-x.v) : eur(x.a);
    const tag = x.u === 'vir' ? '' : `<span class="tag u-${x.u}">${USES[x.u]}</span> `;
    return h + `<div class="li"><strong>${esc(x.l)}</strong><b class="num ${x.v > 0 ? 'good' : ''}">${amount}</b>` +
      `<span class="mut">${tag}${x.mix ? '<span class="tag mix">mélange</span> ' : ''}${esc(x.k)}, ${esc(x.cn)}</span>` +
      (x.sale ? `<div class="acts"><button type="button" data-a="unsell" data-id="${esc(x.e.id)}">Annuler la vente</button></div>` : acts(x.e)) + '</div>';
  }).join('') || '<p class="mut">Rien de noté pour cette sélection.</p>';
  // achat-revente
  $('sfacts').innerHTML = fact('Stock (prix d\'achat)', k.stock) + fact('Produits à vendre', k.nStock, 1) +
    fact('Ventes encaissées', k.enc) + fact('Bénéfice', k.ben);
  const per = $('per').value === 'q' ? k.quarters : k.months;
  const pl = p => p.includes('T') ? p.slice(5) + ' ' + p.slice(0, 4) : loc(p + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  $('ptab').innerHTML = Object.keys(per).sort().reverse().map(p => `<tr><td>${pl(p)}</td><td class="num">${eur(per[p].ventes)}</td><td>${per[p].n}</td><td class="num ${per[p].ben < 0 ? 'bad' : ''}">${eur(per[p].ben)}</td></tr>`).join('') ||
    '<tr><td colspan="4">Aucune vente pour le moment.</td></tr>';
  const q = $('q').value.trim().toLowerCase(), P = S.E.filter(e => e.k === 'produit' && e.l.toLowerCase().includes(q));
  $('wait').innerHTML = P.filter(e => !e.sale).map(e => `<div class="li"><strong>${esc(e.l)}</strong><b class="num">${eur(e.a)}</b>${acts(e, `<button type="button" class="main" data-a="sell" data-id="${esc(e.id)}">Vendu</button>`)}</div>`).join('') ||
    `<p class="mut">${q ? 'Aucun produit trouvé.' : 'Aucun produit en attente. Ajoute-les dans le Journal (catégorie Produit), ou importe ta liste Excel dans Réglages.'}</p>`;
  $('sold').innerHTML = P.filter(e => e.sale).sort((a, b) => b.sale.d.localeCompare(a.sale.d)).map(e => {
    const b = e.sale.a - e.a;
    return `<div class="li"><strong>${esc(e.l)}</strong><b class="num ${b < 0 ? 'bad' : 'good'}">${b > 0 ? '+' : ''}${eur(b)}</b><span class="mut">Acheté ${eur(e.a)}, vendu ${eur(e.sale.a)} le ${dfmt(e.sale.d)}</span>${acts(e, `<button type="button" data-a="unsell" data-id="${esc(e.id)}">Annuler la vente</button>`)}</div>`;
  }).join('') || '<p class="mut">Aucune vente pour le moment.</p>';
  updateForm();
};

/* ---------- Saisie rapide ---------- */
const defAcc = k => { const c = CAT[k]; return c.kind === 'vir' ? 'e' : OWNER[c.use]; };
const updateForm = () => {
  const k = getR('k'), c = k && CAT[k], acc = getR('c'), e = edit && S.E.find(x => x.id === edit);
  const vir = !!c && c.kind === 'vir';
  $('fs-to').hidden = !vir;
  $('acc-t').textContent = vir ? 'Depuis' : c && c.kind === 'in' ? 'Reçu sur' : 'Payé avec';
  $('seg-c').parentElement.hidden = !!(e && e.paid);
  $('lab').placeholder = c && c.kind === 'prod' ? 'nom du produit (obligatoire)' : 'facultatif';
  const a = parse($('amt').value);
  const t = c && !vir && !(e && e.paid) ? mixText(acc, c.use, c.kind === 'in' ? 1 : -1, a > 0 ? a : 0, true) : '';
  $('mixh').hidden = !t;
  $('mixh').textContent = t ? `Mélange : ${t} Ce sera noté dans « À rembourser ».` : '';
};
const resetForm = () => {
  edit = null; accTouched = false;
  $('f').reset(); setR('k', null); setR('c', 'v'); setR('to', 'v');
  $('date').value = today();
  $('f-title').textContent = 'Ajouter'; $('cancel').hidden = true; $('err').hidden = true;
  document.querySelectorAll('[name=k]').forEach(r => { r.disabled = false; });
  updateForm();
};
document.querySelectorAll('[name=k]').forEach(r => r.addEventListener('change', () => {
  if (!accTouched) { setR('c', defAcc(r.value)); if (r.value === 'vir') setR('to', 'v'); }
  $('err').hidden = true; updateForm();
}));
document.querySelectorAll('[name=c]').forEach(r => r.addEventListener('change', () => { accTouched = true; updateForm(); }));
$('amt').addEventListener('input', updateForm);
$('cancel').onclick = resetForm;
const fail = (id, m) => { $(id).textContent = m; $(id).hidden = false; };

$('f').onsubmit = ev => {
  ev.preventDefault();
  const a = parse($('amt').value), k = getR('k');
  if (!(a > 0) || a > 1e12) return fail('err', 'Entre un montant valide, par exemple 12,50.');
  if (!k) return fail('err', 'Choisis une catégorie.');
  const o = { k, a, c: getR('c'), l: $('lab').value.trim(), d: C.isD($('date').value) ? $('date').value : today() };
  if (CAT[k].kind === 'vir') { o.to = getR('to'); if (o.to === o.c) return fail('err', 'Choisis deux comptes différents.'); }
  if (CAT[k].kind === 'prod' && !o.l) return fail('err', 'Donne un nom au produit.');
  const id = edit;
  change(() => {
    if (id) {
      const e = S.E.find(x => x.id === id);
      if (e) { if (o.k !== 'vir') { delete e.to; delete e.r; } if (e.paid) o.c = e.c; Object.assign(e, o); }
    } else S.E.push({ id: uid(), ...o });
  }, id ? 'Modifié' : 'Enregistré : ' + eur(a) + ', ' + CAT[k].l);
  resetForm();
  $('amt').blur();
};

/* ---------- Clics dans la page ---------- */
document.querySelector('main').addEventListener('click', ev => {
  const bk = ev.target.closest('[data-backup]'); if (bk) return backup();
  const ct = ev.target.closest('[data-cat]');
  if (ct) { const v = 'k:' + ct.dataset.cat; $('filt').value = $('filt').value === v ? '' : v; draw(); return; }
  const ac = ev.target.closest('[data-acc]');
  if (ac) { $('filt').value = 'c:' + ac.dataset.acc; draw(); $('log').previousElementSibling.scrollIntoView({ behavior: 'smooth' }); return; }
  const pay = ev.target.closest('[data-pay]');
  if (pay) {
    const from = pay.dataset.pay[0], to = pay.dataset.pay[1], a = +pay.dataset.pay.slice(2);
    change(() => { S.E.push({ id: uid(), k: 'vir', a, c: from, to, r: 1, l: 'Remboursement', d: today() }); },
      `Virement de ${eur(a)} noté : ${name(from)} → ${name(to)}`);
    return;
  }
  const b = ev.target.closest('[data-a]'); if (!b) return;
  const e = S.E.find(x => x.id === b.dataset.id); if (!e) return;
  if (b.dataset.a === 'del') { if (edit === e.id) resetForm(); change(() => { S.E = S.E.filter(x => x !== e); }, 'Supprimé'); }
  if (b.dataset.a === 'unsell') change(() => { delete e.sale; }, 'Remis en attente');
  if (b.dataset.a === 'edit') {
    resetForm(); edit = e.id; accTouched = true;
    setR('k', e.k); setR('c', e.c); setR('to', e.to || 'v');
    document.querySelectorAll('[name=k]').forEach(r => { r.disabled = e.k === 'produit' && r.value !== 'produit'; });
    $('amt').value = inp(e.a); $('lab').value = e.l; $('date').value = e.d;
    $('f-title').textContent = 'Modifier'; $('cancel').hidden = false;
    location.hash = 'journal'; show('journal'); updateForm(); $('f-title').scrollIntoView();
  }
  if (b.dataset.a === 'sell') {
    selling = e.id; $('dt').textContent = 'Vente : ' + e.l; $('da').value = ''; $('dd').value = today();
    setR('dc', 'a'); $('derr').hidden = true; dmix(); $('dlg').showModal(); $('da').focus();
  }
});

/* ---------- Vente ---------- */
const dmix = () => { const t = mixText(getR('dc'), 'revente', 1, 0, true); $('dmix').hidden = !t; $('dmix').textContent = t ? 'Mélange : ' + t : ''; };
document.querySelectorAll('[name=dc]').forEach(r => r.addEventListener('change', dmix));
$('dx').onclick = () => $('dlg').close();
$('fd').onsubmit = ev => {
  ev.preventDefault();
  const a = parse($('da').value);
  if (!(a >= 0) || a > 1e12) return fail('derr', 'Entre un prix valide.');
  const e = S.E.find(x => x.id === selling), c = getR('dc'), d = C.isD($('dd').value) ? $('dd').value : today();
  $('dlg').close();
  if (e) change(() => { e.sale = { a, c, d }; }, `Vendu ${eur(a)}, encaissé sur ${name(c)}`);
};

/* ---------- Réglages : comptes ---------- */
$('accrows').innerHTML = IDS.map(i => `<div class="acc-row ${ucls(i)}"><label>Nom${USE[i] ? ' (' + USES[USE[i]].toLowerCase() + ')' : ' (usage au choix)'}<input id="n-${i}" maxlength="24" autocomplete="off"></label><label>Solde (€)<input id="s-${i}" inputmode="decimal" autocomplete="off" placeholder="0"></label></div>`).join('');
const fillSet = () => { for (const i of IDS) { $('n-' + i).value = S.acc[i].n; $('s-' + i).value = S.set ? inp(S.acc[i].s) : ''; } };
$('fs').onsubmit = ev => {
  ev.preventDefault();
  const v = {};
  for (const i of IDS) {
    const raw = $('s-' + i).value.trim(); v[i] = raw ? parse(raw) : 0;
    if (!Number.isSafeInteger(v[i])) return fail('serr', `Le solde de ${S.acc[i].n} n'est pas valide (exemple : 1 250,40 ou -30).`);
  }
  $('serr').hidden = true;
  change(() => { for (const i of IDS) S.acc[i] = { n: $('n-' + i).value.trim() || C.DEF_NAMES[i], s: v[i] }; S.set = true; }, 'Comptes enregistrés');
  fillSet();
};

/* ---------- Import Excel ---------- */
$('doimp').onclick = () => {
  const { ok, ko } = C.importLines($('imp').value, today(), uid);
  if (ok.length) change(() => { S.E.push(...ok); }, ok.length + ' produit(s) importé(s)');
  $('imp').value = ko.join('\n');
  $('impmsg').textContent = ok.length || ko.length ? `${ok.length} importé(s).` + (ko.length ? ` ${ko.length} ligne(s) non comprise(s), laissée(s) ci-dessus.` : '') : "Colle d'abord tes lignes.";
};

/* ---------- Sauvegarde ---------- */
const json = () => JSON.stringify({ ...S, last: today() }); // le fichier porte sa propre date de sauvegarde
const markSaved = () => { S.last = today(); store(); draw(); };
// iPhone : feuille de partage → « Enregistrer dans Fichiers ». Ailleurs : téléchargement.
const sendFile = async (fname, text, type) => {
  const blob = new Blob([text], { type });
  let file = null;
  try { file = new File([blob], fname, { type }); } catch (e) { /* très vieux navigateur */ }
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e && e.name === 'AbortError') { toast('Sauvegarde annulée.'); return false; } }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
};
const backup = async () => { if (await sendFile('carnet-' + today() + '.json', json(), 'application/json')) { markSaved(); toast('Sauvegarde créée. Range-la dans Fichiers ou iCloud Drive.'); } };
$('cp').onclick = async () => {
  try { await navigator.clipboard.writeText(json()); markSaved(); toast('Copié. Colle-le dans Notes ou envoie-le-toi.'); }
  catch (e) { $('rt').value = json(); $('rt').focus(); $('rt').select(); toast('Copie refusée : le texte est sélectionné plus bas, copie-le.'); }
};
$('csv').onclick = () => {
  const c = s => '"' + String(s).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
  const head = ['Date', 'Catégorie', 'Usage', 'Description', 'Compte', 'Vers', 'Montant', 'Prix de vente', 'Date de vente', 'Encaissé sur', 'Bénéfice'];
  const rows = S.E.map(e => {
    const k = CAT[e.k], s = e.sale;
    return [e.d, c(k.l), c(k.use ? USES[k.use] : ''), c(e.l), e.paid ? c('déjà payé') : c(name(e.c)), e.to ? c(name(e.to)) : '', inp(e.a),
      s ? inp(s.a) : '', s ? s.d : '', s ? c(s.ext ? 'avant le carnet' : name(s.c)) : '', s ? inp(s.a - e.a) : ''].join(';');
  });
  sendFile('carnet-' + today() + '.csv', '﻿' + [head.join(';'), ...rows].join('\r\n'), 'text/csv');
};

/* ---------- Restauration ---------- */
const restore = t => {
  let o;
  try { o = JSON.parse(t); } catch (e) { o = null; }
  if (C.valid(o)) {
    resetForm(); broken = false; $('warn').hidden = true;
    change(() => { S = o; }, 'Sauvegarde restaurée');
    fillSet(); $('rt').value = ''; $('rmsg').textContent = `${o.E.length} ligne(s) restaurée(s).`;
  } else if (C.validV1(o)) {
    const have = new Set(S.E.map(e => e.id)), P = C.fromV1(o).filter(e => !have.has(e.id));
    if (P.length) change(() => { S.E.push(...P); }, P.length + ' produit(s) repris');
    $('rt').value = '';
    $('rmsg').textContent = `Ancien carnet : ${P.length} produit(s) ajouté(s) (en attente et vendus). Tes soldes ne changent pas : vérifie-les plus haut.`;
  } else $('rmsg').textContent = "Ce n'est pas une sauvegarde valide. Rien n'a été changé.";
};
$('rs').onclick = () => restore($('rt').value);
$('rf').onchange = async () => { const x = $('rf').files[0]; if (x) restore(await x.text()); $('rf').value = ''; };
$('wipe').onclick = () => {
  if (!confirm('Effacer toutes les données du carnet ? Tu pourras annuler juste après.')) return;
  resetForm(); change(() => { S = C.blank(); }, 'Tout effacé'); fillSet();
};

/* ---------- Navigation ---------- */
const VIEWS = ['journal', 'stock', 'reglages'];
const show = h => {
  const v = VIEWS.includes(h) ? h : 'journal';
  for (const i of VIEWS) $('v-' + i).hidden = i !== v;
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
};
document.querySelector('nav').onclick = ev => {
  const a = ev.target.closest('a'); if (!a) return;
  ev.preventDefault(); history.replaceState(null, '', a.hash); show(a.hash.slice(1)); scrollTo(0, 0);
};
$('go-set').onclick = () => { history.replaceState(null, '', '#reglages'); show('reglages'); scrollTo(0, 0); };
addEventListener('hashchange', () => show(location.hash.slice(1)));
$('month').onchange = draw; $('filt').onchange = draw; $('q').oninput = draw; $('per').onchange = draw;
// Retour dans l'appli le lendemain : date du jour et rappel à jour
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!edit && !$('amt').value) $('date').value = today();
  draw();
});
if (bc) bc.onmessage = () => idb('readonly', s => s.get('state')).then(o => { if (C.valid(o)) { S = o; prev = null; draw(); } }).catch(() => {});
$('ver').textContent = VERSION;

/* ---------- Démarrage ---------- */
(async () => {
  try {
    const o = await idb('readonly', s => s.get('state'));
    if (o !== undefined) { if (C.valid(o)) S = o; else throw new Error('invalide'); }
  } catch (e) {
    broken = true;
    warn("Les données de l'appli ne peuvent pas être lues, rien ne sera enregistré. Si tu as une sauvegarde, restaure-la dans Réglages.");
  }
  $('loading').hidden = true;
  resetForm(); draw(); fillSet(); show(location.hash.slice(1));
})();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
