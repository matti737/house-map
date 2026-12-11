// Backup export/import: one JSON file with every store, photos included as data URLs.

import { DATA_STORES, getAll, replaceAll, setSetting } from './db.js';

// Internal id from the app's first name; kept so older backups still import.
export const BACKUP_APP = 'matti-vs-the-mice';
export const BACKUP_FORMAT = 1;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(url) {
  return (await fetch(url)).blob();
}

export async function buildBackup() {
  const data = {};
  for (const name of DATA_STORES) data[name] = await getAll(name);
  data.photos = await Promise.all(data.photos.map(async (p) => {
    const { blob, ...rest } = p;
    return { ...rest, dataUrl: blob ? await blobToDataUrl(blob) : null };
  }));
  return { app: BACKUP_APP, format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), data };
}

export async function exportBackup() {
  const backup = await buildBackup();
  const json = JSON.stringify(backup);
  const blob = new Blob([json], { type: 'application/json' });
  const stamp = backup.exportedAt.slice(0, 16).replace('T', '_').replace(':', '');
  const name = `house-map-backup-${stamp}.json`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);

  await setSetting('lastBackupAt', backup.exportedAt);
  return { name, bytes: blob.size };
}

// Reads and checks a backup file. Throws with a readable message if it isn't one.
export async function readBackupFile(file) {
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not a backup (not valid JSON).');
  }
  if (!backup || backup.app !== BACKUP_APP || typeof backup.data !== 'object') {
    throw new Error('That file is not a House Map backup.');
  }
  if (backup.format > BACKUP_FORMAT) {
    throw new Error('This backup was made by a newer version of the app. Update the app first.');
  }
  for (const name of DATA_STORES) {
    if (backup.data[name] !== undefined && !Array.isArray(backup.data[name])) {
      throw new Error(`The backup is damaged (${name} is not a list).`);
    }
  }
  return backup;
}

export function summarize(data) {
  const n = (k) => (data[k] || []).length;
  return { floors: n('floors'), rooms: n('rooms'), pins: n('pins'), plans: n('plans'), photos: n('photos') };
}

export async function restoreBackup(backup) {
  const data = {};
  for (const name of DATA_STORES) data[name] = backup.data[name] || [];
  data.photos = await Promise.all(data.photos.map(async (p) => {
    const { dataUrl, ...rest } = p;
    return { ...rest, blob: dataUrl ? await dataUrlToBlob(dataUrl) : null };
  }));
  await replaceAll(data);
}
