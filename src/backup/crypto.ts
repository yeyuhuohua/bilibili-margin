const utf8 = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
function bytes(s: string) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt }, key,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(text: string, password: string) {
  if (password.length < 10) throw new Error('加密口令至少需要 10 个字符');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(password, salt), utf8.encode(text));
  return JSON.stringify({ encrypted: 'margin-v1', salt: base64(salt), iv: base64(iv), data: base64(new Uint8Array(data)) });
}

export async function unseal(text: string, password: string) {
  const raw = JSON.parse(text);
  if (raw?.encrypted !== 'margin-v1') return text;
  if (!password) throw new Error('请输入备份加密口令');
  try {
    const salt = bytes(raw.salt), iv = bytes(raw.iv);
    if (iv.length !== 12 || salt.length !== 16) throw new Error();
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await derive(password, salt), bytes(raw.data));
    return new TextDecoder().decode(data);
  } catch { throw new Error('加密口令错误或备份已损坏'); }
}
