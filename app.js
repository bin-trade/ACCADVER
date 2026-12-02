/* ACCAD VÉRIFICATION — PWA de contrôle des reçus (scan du QR ou saisie de la référence). Consultation seulement. */
(function () {
  'use strict';
  const A = window.ACCAD; A.app = { name: 'verification' };
  const $ = (id) => document.getElementById(id);
  let busy = false;

  /* ---------- Résultat ---------- */
  const VERDICT = {
    VALIDE: ['ok', '✔', 'Reçu retrouvé et valide'],
    NON_CONFORME: ['warn', '⚠', 'Reçu retrouvé — données ou état non conformes'],
    INTROUVABLE: ['bad', '✖', 'Reçu introuvable'],
    ILLISIBLE: ['bad', '✖', 'Code non reconnu'],
    INDISPONIBLE: ['warn', '⚠', 'Vérification impossible']
  };
  function renderResult(r) {
    const v = VERDICT[r.etat] || VERDICT.INDISPONIBLE, op = r.operation;
    const stale = r.source === 'COPIE_LOCALE' && r.copyAt && Date.now() - r.copyAt > (A.cfg.staleCopyHours || 24) * 3600000;
    let html = `<div class="verdict ${v[0]}" role="status"><span class="big" aria-hidden="true">${v[1]}</span>${A.esc(v[2])}${r.reason ? `<small>${A.esc(r.reason)}</small>` : ''}</div>`;
    if (r.source === 'EN_LIGNE') html += `<div class="alert alert-info">Vérification en ligne auprès du service central, le ${A.esc(A.when(r.checkedAt))}.</div>`;
    else if (r.decision === 'CACHE_LOCAL') html += `<div class="alert alert-success">Reçu connu dans la copie locale synchronisée le ${A.esc(A.when(r.copyAt))}. Conformité établie instantanément sans interroger le serveur.${stale ? ' La copie est ancienne : synchronisez dès que possible.' : ''}</div>`;
    else if (r.decision === 'QR_PLUS_RECENT_HORS_LIGNE') html += `<div class="alert alert-warn">Ce reçu est postérieur à la dernière synchronisation. Le serveur doit être joint avant de conclure.</div>`;
    else if (r.source === 'COPIE_LOCALE') html += `<div class="alert alert-warn">Reçu absent de la copie locale. Hors connexion, le système ne peut pas conclure à une non-conformité : ${A.esc(r.reason || 'connexion nécessaire')}.</div>`;
    if (r.raisons && r.raisons.length) html += `<div class="alert alert-warn"><ul style="margin:0;padding-left:18px">${r.raisons.map((x) => `<li>${A.esc(x)}</li>`).join('')}</ul></div>`;
    if (op) {
      const ctl = r.controles; const prior = ctl ? (ctl.nombre ? `${ctl.nombre} contrôle(s) enregistré(s)${ctl.dernier ? ', dernier le ' + ctl.dernier.date + ' à ' + String(ctl.dernier.heure).slice(0, 5) + ' (' + ctl.dernier.resultat + ')' : ''}` : 'Aucun contrôle enregistré avant celui-ci') : 'Information disponible en ligne';
      html += `<dl class="details"><dt>Référence</dt><dd>${A.esc(op.id)}</dd><dt>Agence</dt><dd>${A.esc(op.agence || '—')}</dd><dt>Numéro E</dt><dd>${A.esc(op.numeroE)}</dd><dt>Date du E</dt><dd>${A.esc(op.dateE)}</dd><dt>Type de dossier</dt><dd>${A.esc(op.dossier || '—')}</dd><dt>Montant</dt><dd>${A.esc(A.money(op.montant))}</dd><dt>Date d’opération</dt><dd>${A.esc(op.dateOp)} ${A.esc(String(op.heure).slice(0, 5))}</dd><dt>État de vérification</dt><dd>${A.esc(prior)}</dd></dl>`;
    } else if (r.ref) html += `<dl class="details"><dt>Référence</dt><dd>${A.esc(r.ref)}</dd></dl>`;
    html += '<p class="muted"><small>Comparez ces informations avec le reçu présenté. Cette vérification n’a créé aucune perception.</small></p>';
    const card = $('result-card'); card.innerHTML = html; card.hidden = false; card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    A.ui.live(v[2]);
  }

  async function check(text, scanned) {
    if (busy) return; busy = true;
    try {
      let result;
      try { result = await A.lookupReceipt(text, { scanned: Boolean(scanned) }); }
      catch (e) { result = { etat: 'INDISPONIBLE', reason: e.message || 'Vérification impossible pour le moment.' }; }
      renderResult(result);
      await A.recordVerification(result);
      await renderRecent();
    } finally { busy = false; }
  }

  /* ---------- Scan ---------- */
  function stopScan() { A.scanner.stop(); $('scan-zone').hidden = true; $('btn-stop').hidden = true; $('btn-scan').hidden = false; }
  async function startScan() {
    $('scan-zone').hidden = false; $('btn-stop').hidden = false; $('btn-scan').hidden = true; $('scan-msg').textContent = 'Placez le QR du reçu dans le cadre.';
    await A.scanner.start($('video'), async (text) => { stopScan(); await check(text, true); }, (msg) => { $('scan-msg').textContent = msg; $('btn-scan').hidden = false; $('btn-scan').textContent = 'Réessayer'; });
  }
  $('btn-scan').addEventListener('click', startScan);
  $('btn-stop').addEventListener('click', stopScan);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });

  /* ---------- Saisie manuelle (référence complète, ou fin de référence dans la copie locale) ---------- */
  async function manual() {
    const q = A.up($('manual-q').value).replace(/\s+/g, ''); $('manual-matches').innerHTML = '';
    if (!q) { A.ui.notify('Saisissez la référence du reçu.', 'error'); return; }
    if (A.parseRef(q)) { await check(q); return; }
    if (q.length < 4) { A.ui.notify('Saisissez au moins 4 caractères de la référence.', 'error'); return; }
    const found = (await A.db.all('ops')).filter((o) => A.up(o.id).includes(q)).slice(0, 8);
    if (!found.length) { await check(q); return; } // → « code non reconnu »
    $('manual-matches').innerHTML = found.map((o) => `<li><button type="button" class="item" data-id="${A.esc(o.id)}"><b>${A.esc(o.id)}</b><small>${A.esc(o.agence)} · ${A.esc(o.numeroE)} · ${A.esc(o.dateOp)}</small></button></li>`).join('');
  }
  $('btn-manual').addEventListener('click', manual);
  $('manual-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') manual(); });
  $('manual-matches').addEventListener('click', (e) => { const b = e.target.closest('button[data-id]'); if (b) { $('manual-matches').innerHTML = ''; check(b.dataset.id); } });

  /* ---------- Derniers contrôles ---------- */
  const RES = { VALIDE: ['Valide', 'ok'], NON_CONFORME: ['Non conforme', 'warn'], INTROUVABLE: ['Introuvable', 'bad'] };
  async function renderRecent() {
    const list = (await A.outbox.all()).filter((i) => i.type === 'verification').slice(-15).reverse();
    $('recent-empty').hidden = list.length > 0;
    $('recent').innerHTML = list.map((i) => { const p = RES[i.payload.resultat] || ['—', 'info']; return `<li><div class="item"><b>${A.esc(i.payload.idOperation)}</b><small>${A.esc(i.payload.date)} ${A.esc(i.payload.heure.slice(0, 5))} · ${i.payload.mode === 'EN_LIGNE' ? 'en ligne' : 'copie locale'}</small>${A.ui.pill(p[0], p[1])} ${i.status === 'SYNCED' ? A.ui.pill('Trace envoyée', 'ok') : A.ui.pill('Trace en attente', 'warn')}</div></li>`; }).join('');
  }

  /* ---------- État réseau et synchronisation ---------- */
  const CHIP = { OFFLINE: ['Hors ligne', 'warn'], SYNCING: ['Synchronisation en cours…', 'info'], SYNCED: ['Synchronisé', 'ok'], PENDING: ['En attente', 'warn'], ERROR: ['Erreur de synchronisation', 'bad'] };
  async function renderStatus() {
    const s = await A.sync.status(), c = s.counts, chip = CHIP[s.state], copy = await A.db.kvGet('opsCopy');
    $('chip-net').className = 'chip ' + (s.online ? 'ok' : 'warn'); $('chip-net').textContent = s.online ? 'En ligne' : 'Hors ligne';
    $('chip-sync').className = 'chip ' + chip[1]; $('chip-sync').textContent = chip[0] + (c.pending ? ` (${c.pending})` : '');
    $('sync-text').textContent = copy ? `Copie locale : ${copy.count} reçu(s)` : 'Aucune copie locale des reçus';
    $('sync-detail').textContent = `Dernière synchronisation : ${A.when(s.lastSuccess)}${s.online ? '' : ' — hors ligne, les résultats viennent de cette copie'}`;
    $('btn-sync').disabled = s.state === 'SYNCING' || !s.online;
    const parts = []; if (!A.configured()) parts.push('Le service central n’est pas configuré (voir le guide de déploiement).'); if (!copy && !s.online) parts.push('Connectez-vous une première fois pour télécharger la copie locale des reçus.'); if (s.state === 'ERROR' && s.lastError) parts.push(s.lastError);
    $('sync-alert').innerHTML = parts.map((x) => `<div class="alert alert-warn">${A.esc(x)}</div>`).join('');
  }
  $('btn-sync').addEventListener('click', (e) => A.ui.run(e.currentTarget, 'Synchronisation…', async () => { const r = await A.sync.run(); if (r.error) throw new Error(r.error); }));
  window.addEventListener('accad-sync', async () => { await renderStatus(); await renderRecent(); });
  window.addEventListener('online', renderStatus); window.addEventListener('offline', renderStatus);

  (async function init() { try { await renderStatus(); await renderRecent(); } catch (e) { A.ui.notify('Le stockage local de cet appareil est indisponible.', 'error'); } A.sync.autoStart(); })();
  window.ACCAD_APP = { check, manual, renderRecent };
})();
