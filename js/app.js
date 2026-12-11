import { openDb, count, getSetting } from './db.js';
import { exportBackup, readBackupFile, restoreBackup, summarize } from './backup.js';
import { toast } from './ui.js';
import { createPlanEditor } from './plan/editor.js';

export const APP_VERSION = '0.2.0';

const TABS = ['map', 'pins', 'plans'];
const $ = (sel) => document.querySelector(sel);

// ---------- Tabs (the URL hash keeps the tab, so the Android back button works) ----------

function showTab(tab) {
  if (!TABS.includes(tab)) tab = 'map';
  for (const btn of document.querySelectorAll('.tabbar [role=tab]')) {
    btn.setAttribute('aria-selected', String(btn.dataset.tab === tab));
  }
  for (const view of document.querySelectorAll('.view')) {
    view.hidden = view.dataset.tab !== tab;
  }
  document.dispatchEvent(new CustomEvent('tabchange', { detail: { tab } }));
}

function currentHashTab() {
  return location.hash.replace('#', '') || 'map';
}

for (const btn of document.querySelectorAll('.tabbar [role=tab]')) {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    if (tab === currentHashTab()) return;
    // Map is the home tab: other tabs sit one history entry above it,
    // so the Android back button returns to the map and then leaves the app.
    if (tab === 'map' && history.state?.aboveMap) history.back();
    else if (currentHashTab() === 'map') history.pushState({ aboveMap: true }, '', '#' + tab);
    else history.replaceState({ aboveMap: !!history.state?.aboveMap }, '', '#' + tab);
    showTab(currentHashTab());
  });
}
window.addEventListener('popstate', () => showTab(currentHashTab()));

// ---------- Map tab: house editor ----------

const planEditor = createPlanEditor($('#view-map'));
document.addEventListener('tabchange', (e) => { if (e.detail.tab === 'map') planEditor.render(); });

// ---------- Counts and backup menu ----------

async function refreshCounts() {
  $('#pin-count').textContent = await count('pins');
  $('#plan-count').textContent = await count('plans');
}

function formatDate(iso) {
  if (!iso) return 'never';
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d) / 86_400_000);
  const when = d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (days <= 0) return `${when} (today)`;
  return `${when} (${days} day${days === 1 ? '' : 's'} ago)`;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

async function refreshMenu() {
  $('#last-backup').textContent = formatDate(await getSetting('lastBackupAt'));
  const [floors, rooms, pins, plans, photos] = await Promise.all(
    ['floors', 'rooms', 'pins', 'plans', 'photos'].map(count));
  $('#data-summary').textContent =
    [plural(floors, 'floor'), plural(rooms, 'room'), plural(pins, 'pin'), plural(plans, 'plan'), plural(photos, 'photo')].join(', ');

  let storage = 'unknown';
  if (navigator.storage?.estimate) {
    const { usage = 0 } = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    storage = `${(usage / 1_048_576).toFixed(1)} MB used, ${persisted ? 'protected from clean-up' : 'may be cleared by the browser when space runs low'}`;
  }
  $('#storage-status').textContent = storage;
}

const menu = $('#menu');
$('#menu-btn').addEventListener('click', async () => {
  await refreshMenu();
  menu.showModal();
});
// Tap on the backdrop closes the sheet.
menu.addEventListener('click', (e) => { if (e.target === menu) menu.close(); });

$('#export-btn').addEventListener('click', async () => {
  try {
    const { bytes } = await exportBackup();
    toast(`Backup saved (${Math.max(1, Math.round(bytes / 1024))} KB). Check your Downloads.`);
    await refreshMenu();
  } catch (err) {
    console.error(err);
    toast('Export failed: ' + err.message, { error: true, ms: 5000 });
  }
});

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const backup = await readBackupFile(file);
    const s = summarize(backup.data);
    const when = formatDate(backup.exportedAt);
    const ok = confirm(
      `Restore the backup from ${when}?\n\n` +
      `It has ${plural(s.floors, 'floor')}, ${plural(s.rooms, 'room')}, ${plural(s.pins, 'pin')}, ` +
      `${plural(s.plans, 'plan')} and ${plural(s.photos, 'photo')}.\n\n` +
      'Everything now in the app is replaced by it.');
    if (!ok) return;
    await restoreBackup(backup);
    await Promise.all([refreshMenu(), refreshCounts()]);
    document.dispatchEvent(new CustomEvent('datachange'));
    toast('Backup restored.');
  } catch (err) {
    console.error(err);
    toast(err.message, { error: true, ms: 5000 });
  }
});

// ---------- Start-up ----------

async function start() {
  $('#app-version').textContent = `Version ${APP_VERSION}`;
  showTab(currentHashTab());
  try {
    await openDb();
    await refreshCounts();
  } catch (err) {
    console.error(err);
    toast('Could not open the app storage: ' + err.message, { error: true, ms: 8000 });
  }

  // Ask the browser not to evict our data under storage pressure.
  // Chrome grants this automatically for installed home-screen apps.
  if (navigator.storage?.persist) {
    navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});
  }

  // On localhost the offline cache is off (fresh files while developing); add ?sw to test it.
  const devHost = location.hostname === 'localhost' && !new URLSearchParams(location.search).has('sw');
  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !devHost) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered', err));
  }
}

start();
