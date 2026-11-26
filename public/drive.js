// Google Drive upload via Google Identity Services (OAuth token in the browser) + optional Picker.
// Scope drive.file: the app only sees files it created or folders the user picked.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const APP_FOLDER = 'Play Research';
let cfg = null, tokenClient = null, token = null, tokenExp = 0, pickerReady = null;
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

function loadScript(src) {
  return new Promise((ok, fail) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = () => fail(new Error('Không tải được ' + src)); document.head.append(s); });
}
export function driveEnabled() { return Boolean(cfg?.googleClientId); }
export function pickerEnabled() { return Boolean(cfg?.googleClientId && cfg?.googleApiKey); }
export function folder() { return store.get('gps.driveFolder', null); }
export function setFolder(f) { store.set('gps.driveFolder', f); }
export function connected() { return Boolean(token && Date.now() < tokenExp); }
export function account() { return store.get('gps.driveAccount', null); }

export async function initDrive(config) {
  cfg = config; if (!driveEnabled()) return false;
  await loadScript('https://accounts.google.com/gsi/client');
  tokenClient = google.accounts.oauth2.initTokenClient({ client_id: cfg.googleClientId, scope: SCOPE, callback: () => {} });
  return true;
}

/** Must be called from a click handler (popup). Resolves with an access token. */
export function getToken({ prompt } = {}) {
  if (connected()) return Promise.resolve(token);
  if (!tokenClient) return Promise.reject(new Error('Google Drive chưa được cấu hình.'));
  return new Promise((ok, fail) => {
    tokenClient.callback = r => {
      if (r.error) return fail(new Error(r.error === 'access_denied' ? 'Bạn đã từ chối quyền Google Drive.' : r.error_description || r.error));
      if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return fail(new Error('Cần tick cho phép quyền Google Drive.'));
      token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in) - 60) * 1000; ok(token);
      void fetchAccount();
    };
    tokenClient.error_callback = e => fail(new Error(e?.type === 'popup_closed' ? 'Đã đóng cửa sổ đăng nhập Google.' : e?.type === 'popup_failed_to_open' ? 'Trình duyệt chặn popup đăng nhập Google — hãy cho phép popup rồi thử lại.' : e?.message || 'Lỗi đăng nhập Google.'));
    // Always show the account chooser once per page session so a shared browser never silently uses someone else's Drive.
    tokenClient.requestAccessToken({ prompt: prompt ?? (account() ? 'select_account' : 'consent'), hint: account()?.email });
  });
}
async function gapi(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers ?? {}) } });
  if (r.status === 401) { token = null; throw new Error('Phiên Google Drive hết hạn, bấm lại để đăng nhập.'); }
  if (!r.ok) { let m = `HTTP ${r.status}`; try { m = (await r.json()).error?.message ?? m; } catch {} throw new Error(m); }
  return r;
}
async function fetchAccount() {
  try { const r = await gapi('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)'); const u = (await r.json()).user; store.set('gps.driveAccount', { email: u.emailAddress, name: u.displayName }); document.dispatchEvent(new CustomEvent('drive-change')); } catch {}
}
export function disconnect() {
  if (token) try { google.accounts.oauth2.revoke(token, () => {}); } catch {}
  token = null; tokenExp = 0; store.set('gps.driveAccount', null); store.set('gps.driveFolder', null); store.set('gps.driveAppFolder', null);
  document.dispatchEvent(new CustomEvent('drive-change'));
}

async function appFolderId() {
  const cached = store.get('gps.driveAppFolder', null);
  if (cached?.account === account()?.email) {
    try { const r = await gapi(`https://www.googleapis.com/drive/v3/files/${cached.id}?fields=id,trashed`); if (!(await r.json()).trashed) return cached.id; } catch {}
  }
  const q = encodeURIComponent(`name='${APP_FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = (await (await gapi(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`)).json()).files?.[0];
  const id = found?.id ?? (await (await gapi('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: APP_FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })).json()).id;
  store.set('gps.driveAppFolder', { id, account: account()?.email }); return id;
}

/** Upload a Blob (resumable, works for large Excel files). Returns {id,name,webViewLink,folderName}. */
export async function upload(blob, name, { onProgress = () => {} } = {}) {
  if (!connected()) throw new Error('Chưa kết nối Google Drive.');
  const picked = folder();
  const parent = picked?.id ?? await appFolderId();
  const init = await gapi('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'application/octet-stream', 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify({ name, parents: [parent], mimeType: blob.type || undefined })
  });
  const session = init.headers.get('Location'); if (!session) throw new Error('Drive không trả về phiên upload.');
  const res = await new Promise((ok, fail) => {
    const x = new XMLHttpRequest(); x.open('PUT', session); x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded, e.total);
    x.onload = () => x.status >= 200 && x.status < 300 ? ok(JSON.parse(x.responseText)) : fail(new Error(`Upload lỗi HTTP ${x.status}`));
    x.onerror = () => fail(new Error('Mất kết nối khi upload lên Drive.')); x.send(blob);
  });
  return { ...res, folderName: picked?.name ?? APP_FOLDER, account: account()?.email ?? '' };
}

/** Google Picker to choose a destination folder (needs API key). */
export async function pickFolder() {
  if (!pickerEnabled()) throw new Error('Chưa cấu hình Google API key cho chọn thư mục.');
  await getToken();
  pickerReady ??= loadScript('https://apis.google.com/js/api.js').then(() => new Promise(ok => gapi_load(ok)));
  await pickerReady;
  return new Promise(ok => {
    const view = new google.picker.DocsView(google.picker.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes('application/vnd.google-apps.folder');
    const b = new google.picker.PickerBuilder().addView(view).setOAuthToken(token).setDeveloperKey(cfg.googleApiKey).setTitle('Chọn thư mục lưu file').setLocale('vi')
      .setCallback(d => { if (d.action === google.picker.Action.PICKED) { const f = d.docs[0]; setFolder({ id: f.id, name: f.name, url: f.url }); document.dispatchEvent(new CustomEvent('drive-change')); ok(f); } else if (d.action === google.picker.Action.CANCEL) ok(null); });
    if (cfg.googleAppId) b.setAppId(cfg.googleAppId);
    b.build().setVisible(true);
  });
}
function gapi_load(cb) { window.gapi.load('picker', cb); }
