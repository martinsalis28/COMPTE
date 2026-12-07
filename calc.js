/* Carnet : calculs purs, sans affichage ni stockage.
   Utilisé par la page (window.Calc) et par les tests (require). */
(function (root) {
  'use strict';

  // Les 4 comptes : identifiant fixe, nom par défaut, usage propre
  const IDS = ['v', 'a', 'p', 'e'];
  const DEF_NAMES = { v: 'Voiron', a: 'Aix', p: 'Compte pro', e: 'Espèces' };
  const USE = { v: 'perso', a: 'revente', p: 'pro', e: null }; // Espèces : usage choisi à chaque mouvement
  const OWNER = { perso: 'v', revente: 'a', pro: 'p' };          // compte qui « possède » chaque usage
  const USES = { perso: 'Perso', revente: 'Achat-revente', pro: 'Auto-entreprise' };

  // Catégories : [libellé court, libellé long, usage, sorte, emoji]
  // sorte : out = dépense, in = rentrée, prod = produit à revendre, vir = virement entre comptes
  const CAT_LIST = [
    ['resto', 'Resto', 'Restaurant', 'perso', 'out', '🍽️'],
    ['courses', 'Courses', 'Courses', 'perso', 'out', '🛒'],
    ['essence', 'Essence', 'Essence', 'perso', 'out', '⛽'],
    ['sorties', 'Sorties', 'Sorties, loisirs', 'perso', 'out', '🎉'],
    ['maison', 'Maison', 'Maison, factures', 'perso', 'out', '🏠'],
    ['sante', 'Santé', 'Santé', 'perso', 'out', '💊'],
    ['autre', 'Autre', 'Autre dépense perso', 'perso', 'out', '🧾'],
    ['rperso', 'Rentrée', 'Rentrée perso', 'perso', 'in', '💶'],
    ['produit', 'Produit', 'Produit à revendre', 'revente', 'prod', '📦'],
    ['frev', 'Frais', 'Frais revente', 'revente', 'out', '📮'],
    ['fpro', 'Frais', 'Frais pro', 'pro', 'out', '🧰'],
    ['cotis', 'Cotisations', 'Cotisations, impôts', 'pro', 'out', '🏛️'],
    ['rpro', 'Rentrée', 'Rentrée pro', 'pro', 'in', '💼'],
    ['vir', 'Virement', 'Virement entre comptes', null, 'vir', '↔️'],
  ];
  const CAT = {};
  for (const [k, s, l, use, kind, ico] of CAT_LIST) CAT[k] = { k, s, l, use, kind, ico };

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /* ---------- Montants et dates ---------- */

  // « 12,50 », « 1 234,5 € », « 12.5 » → centimes (entier). NaN si illisible.
  const parse = s => {
    let t = String(s).replace(/[\s  €]/g, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(t) ? Math.round(+t * 100) : NaN;
  };
  // centimes → texte à remettre dans un champ : 1250 → « 12,5 » ; 1200 → « 12 »
  const inp = c => (c / 100).toFixed(2).replace('.', ',').replace(/,00$/, '');
  const eur = c => (c / 100).toLocaleString('fr-FR', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: c % 100 ? 2 : 0,
  });
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const isD = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d);
  const quarter = d => d.slice(0, 4) + '-T' + (Math.floor((+d.slice(5, 7) - 1) / 3) + 1);
  const daysBetween = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) -
    Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);

  /* ---------- État ---------- */

  const blank = () => ({
    v: 2,
    acc: { v: { n: 'Voiron', s: 0 }, a: { n: 'Aix', s: 0 }, p: { n: 'Compte pro', s: 0 }, e: { n: 'Espèces', s: 0 } },
    set: false,  // soldes de départ saisis ?
    last: '',    // date de la dernière sauvegarde
    E: [],       // mouvements
  });

  const okN = n => Number.isSafeInteger(n);
  const okC = c => IDS.includes(c);
  const validEntry = e => !!e && typeof e === 'object' && typeof e.id === 'string' && has(CAT, e.k) &&
    okN(e.a) && e.a >= 0 && isD(e.d) && okC(e.c) && typeof e.l === 'string' &&
    (CAT[e.k].kind !== 'vir' || (okC(e.to) && e.to !== e.c)) &&
    (!e.sale || (CAT[e.k].kind === 'prod' && okN(e.sale.a) && e.sale.a >= 0 && isD(e.sale.d) && okC(e.sale.c)));
  const valid = o => !!o && o.v === 2 && !!o.acc && typeof o.acc === 'object' &&
    IDS.every(i => o.acc[i] && typeof o.acc[i].n === 'string' && okN(o.acc[i].s)) &&
    typeof o.last === 'string' && Array.isArray(o.E) && o.E.every(validEntry);

  /* ---------- Mélanges ---------- */

  // Un mouvement est « mélangé » s'il touche un compte (hors Espèces) qui n'a pas cet usage.
  const isMix = (acc, use) => !!use && acc !== 'e' && USE[acc] !== use;

  // Qui devra quoi à qui pour ce mouvement ? sign < 0 : argent sorti du compte, > 0 : argent entré.
  // Renvoie { from, to } (from doit à to), ou null.
  const mixDebt = (acc, use, sign) => {
    if (!isMix(acc, use)) return null;
    const o = OWNER[use];
    return sign < 0 ? { from: o, to: acc } : { from: acc, to: o };
  };

  /* ---------- Calcul principal ---------- */

  const calc = S => {
    const bal = {};
    for (const i of IDS) bal[i] = S.acc[i].s;
    const net = {}; // clé « xy » avec x < y : >0 → x doit à y, <0 → y doit à x
    const owe = (x, y, a) => {
      if (x === y || !a) return;
      if (x < y) net[x + y] = (net[x + y] || 0) + a;
      else net[y + x] = (net[y + x] || 0) - a;
    };
    const mix = (acc, use, signed) => {
      const d = mixDebt(acc, use, signed);
      if (d) owe(d.from, d.to, Math.abs(signed));
    };
    let stock = 0, nStock = 0, enc = 0, ben = 0, nSold = 0;
    const months = {}, quarters = {};
    const period = (d, ventes, benef, n) => {
      for (const [m, k] of [[months, d.slice(0, 7)], [quarters, quarter(d)]]) {
        const r = m[k] || (m[k] = { ventes: 0, ben: 0, n: 0 });
        r.ventes += ventes; r.ben += benef; r.n += n;
      }
    };

    for (const e of S.E) {
      const c = CAT[e.k];
      if (c.kind === 'vir') {
        bal[e.c] -= e.a; bal[e.to] += e.a;
        if (e.r) owe(e.c, e.to, -e.a); // un remboursement réduit la dette
      } else if (c.kind === 'out') {
        bal[e.c] -= e.a; mix(e.c, c.use, -e.a);
        if (c.use === 'revente') { ben -= e.a; period(e.d, 0, -e.a, 0); }
      } else if (c.kind === 'in') {
        bal[e.c] += e.a; mix(e.c, c.use, e.a);
      } else { // produit
        if (!e.paid) { bal[e.c] -= e.a; mix(e.c, 'revente', -e.a); }
        if (e.sale) {
          const s = e.sale;
          if (!s.ext) { bal[s.c] += s.a; mix(s.c, 'revente', s.a); }
          enc += s.a; ben += s.a - e.a; nSold++;
          period(s.d, s.a, s.a - e.a, 1);
        } else { stock += e.a; nStock++; }
      }
    }

    const debts = [];
    for (const k of Object.keys(net).sort()) {
      const v = net[k];
      if (v > 0) debts.push({ from: k[0], to: k[1], a: v });
      else if (v < 0) debts.push({ from: k[1], to: k[0], a: -v });
    }
    const total = IDS.reduce((s, i) => s + bal[i], 0);
    return { bal, total, debts, stock, nStock, enc, ben, nSold, months, quarters };
  };

  /* ---------- Bilan d'une période ---------- */

  // per : '2026-12' (un mois), '2026' (une année) ou '' (depuis le début)
  // Le bénéfice revente compte un produit au moment où il est vendu :
  // un produit acheté mais pas encore vendu n'est pas une perte, il est en stock.
  const bilan = (S, per) => {
    const inP = d => d.startsWith(per);
    const b = { persoOut: 0, persoIn: 0, achats: 0, frais: 0, ventes: 0, nVentes: 0, benRev: 0, proIn: 0, proOut: 0 };
    for (const e of S.E) {
      const c = CAT[e.k];
      if (c.kind === 'prod') {
        if (!e.paid && inP(e.d)) b.achats += e.a;
        if (e.sale && inP(e.sale.d)) { b.ventes += e.sale.a; b.nVentes++; b.benRev += e.sale.a - e.a; }
      } else if (c.kind === 'out' && inP(e.d)) {
        if (c.use === 'perso') b.persoOut += e.a;
        else if (c.use === 'revente') { b.frais += e.a; b.benRev -= e.a; }
        else b.proOut += e.a;
      } else if (c.kind === 'in' && inP(e.d)) {
        if (c.use === 'perso') b.persoIn += e.a; else b.proIn += e.a;
      }
    }
    b.pro = b.proIn - b.proOut;
    b.gain = b.benRev + b.pro;
    return b;
  };

  /* ---------- Import Excel ---------- */

  // Lignes « PRODUIT<tab>ACHAT » (ou « nom prix » séparés par un espace)
  const importLines = (text, day, uid) => {
    const ok = [], ko = [];
    for (const l of String(text).split(/\r?\n/)) {
      if (!l.trim()) continue;
      const c = l.split('\t');
      const m = c.length > 1 ? [0, c[0], c[1]] : l.match(/^(.*\S)\s+(\S+)$/);
      const a = m ? parse(m[2]) : NaN;
      if (m && m[1].trim() && a >= 0) ok.push({ id: uid(), k: 'produit', a, c: 'a', l: m[1].trim().slice(0, 80), d: day, paid: true });
      else ko.push(l);
    }
    return { ok, ko };
  };

  /* ---------- Ancienne sauvegarde (carnet à 2 comptes) ---------- */

  // On ne reprend que les produits : en attente et vendus (vente « d'avant le carnet »,
  // comptée dans les totaux de ventes mais pas dans les soldes).
  const validV1 = o => !!o && o.v === 1 && Array.isArray(o.E) && o.E.every(e => e && typeof e.t === 'string');
  const fromV1 = o => o.E.filter(e => e.t === 'produit' && typeof e.l === 'string' && okN(e.a) && e.a >= 0 && isD(e.d))
    .map(e => {
      const x = { id: 'v1' + String(e.id), k: 'produit', a: e.a, c: 'a', l: e.l.slice(0, 80), d: e.d, paid: true };
      if (e.sale && okN(e.sale.a) && isD(e.sale.d)) x.sale = { a: e.sale.a, c: 'a', d: e.sale.d, ext: true };
      return x;
    });

  const Calc = {
    IDS, DEF_NAMES, USE, OWNER, USES, CAT, CAT_LIST,
    parse, inp, eur, ymd, isD, quarter, daysBetween,
    blank, valid, validEntry, isMix, mixDebt, calc, bilan, importLines, validV1, fromV1,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(this);
