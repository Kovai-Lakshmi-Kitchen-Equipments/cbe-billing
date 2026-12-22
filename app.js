/* =========================================================================
   KOVAI LAKSHMI GRINDERS - BILLING, SALES & INVENTORY SYSTEM
   Frontend logic (vanilla JS only - no third-party scripts)

   SECURITY NOTE: this file contains NO usernames, NO passwords and NO
   secrets. The browser only ever keeps a temporary session ticket after
   login (sessionStorage 'KLG_token') - never a password. Every permission
   is decided by the server (Code.gs) on every request.
   ========================================================================= */

// -------------------------------------------------------------------------
// 0. CONFIG - paste YOUR Apps Script Web App URL here after deployment.
//    This is the ONLY line that differs between branches on the website
//    side. Guide: SETUP_GUIDE.md, Step 5.
// -------------------------------------------------------------------------
const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbxw52wgJ7DsCzuj7uUwAdjrFI7SmtIvH2F9Lwx5G7BU5kzdqB6eAVhCBdBFkEgmke-P/exec'
};

// Bump this whenever you redeploy app.js - printed on load so you can
// confirm in the browser console (F12) that the page is actually running
// the file you think it's running, not a cached older copy.
const FRONTEND_BUILD = 'KLG-2026-12-22-03';
const EXPECTED_BACKEND_BUILD = 'KLG-2026-12-22-03'; // must match BACKEND_BUILD in Code.gs
console.log('KLG billing app.js build', FRONTEND_BUILD);

// Shows a impossible-to-miss banner at the top of the app the moment we can
// prove the live Apps Script deployment is NOT running the latest Code.gs -
// this is the #1 cause of "I fixed the code but nothing changed" for Apps
// Script Web Apps, because saving the script file does NOT update the live
// /exec URL. Only a NEW deployment does that.
function checkBackendBuild_(serverBuild) {
  const bar = document.getElementById('staleBackendBar');
  if (!bar) return;
  if (serverBuild && serverBuild === EXPECTED_BACKEND_BUILD) {
    bar.classList.remove('show');
    bar.innerHTML = '';
    return;
  }

  // The live Apps Script deployment is running an OLDER Code.gs than this
  // website expects. This is the #1 cause of "I fixed/changed something but
  // it's not showing up" - saving the script file does NOT update the live
  // /exec URL your website calls; only Deploy -> Manage deployments -> New
  // version -> Deploy does that. Surface it loudly rather than let a stale
  // backend silently produce confusing, seemingly-random bugs.
  bar.innerHTML =
    '&#9888;&#65039; This website\'s backend (Apps Script) is running an OLDER version than expected ' +
    '(server says: <code>' + escapeHtml(serverBuild || 'unknown') + '</code>, expected <code>' + escapeHtml(EXPECTED_BACKEND_BUILD) + '</code>). ' +
    'Some fixes/features may not actually be live yet. In Apps Script: Deploy &rarr; Manage deployments &rarr; edit the deployment your site uses &rarr; ' +
    '"New version" &rarr; Deploy. Saving the file alone is not enough.';
  bar.classList.add('show');
}

// -------------------------------------------------------------------------
// 1. STATE
// -------------------------------------------------------------------------
const state = {
  settings: {},
  products: [],
  billers: [],
  customers: [],
  bootstrapped: false,
  currentQrId: null,
  qrPollTimer: null,
  lastSavedBill: null,
  customCharts: [],
  themeChartPalette: ['#EB343A', '#F48F33', '#B8232A', '#F7B267', '#8C2F39', '#5A5150', '#2E86AB', '#6C4FB6', '#1F9E78', '#D4A017', '#7A5C61', '#3D5A80'],
  // Filled from the SERVER at bootstrap (r.me) - never from browser storage.
  session: { role: null, billerId: '', billerName: '', canAccessTax: false, canAccessBank: false, canAccessFindEdit: false, canAccessStockView: false, canAccessStockEdit: false, canAccessReportDownload: false, canAccessDiscount: false, canAccessDashboard: false, canAccessLetterpad: false, canAccessIncompleteBills: false }
};

// -------------------------------------------------------------------------
// 2. API HELPER  (text/plain POST avoids CORS preflight on Apps Script)
// -------------------------------------------------------------------------
async function apiPost(action, payload) {
  const res = await fetch(CONFIG.API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, payload, token: sessionToken_() })
  });
  const data = await res.json();
  handleSessionExpiry_(data);
  return data;
}

async function apiGet(action, params) {
  const qs = new URLSearchParams({ action, token: sessionToken_(), ...(params || {}) }).toString();
  const res = await fetch(CONFIG.API_URL + '?' + qs, { cache: 'no-store' });
  const data = await res.json();
  handleSessionExpiry_(data);
  return data;
}

// The ONLY thing this app keeps in the browser: a temporary session ticket
// (no password, no role, no permissions). It lives in sessionStorage, so it
// disappears when the tab is closed, and the server forgets it on logout or
// after 6 hours. Who you are and what you may do always comes from the server.
const SESSION_STORAGE_KEYS = ['KLG_token'];
function sessionToken_() {
  try { return sessionStorage.getItem('KLG_token') || ''; } catch (e) { return ''; }
}
function clearSession_() {
  try { SESSION_STORAGE_KEYS.forEach(k => sessionStorage.removeItem(k)); } catch (e) { /* ignore */ }
}

// The server marks any auth failure caused by a missing/expired session
// token with sessionExpired:true (see requireSession_ in Code.gs). When
// that happens mid-use (e.g. the person stepped away for a few hours),
// silently clear the stale session and bounce back to the same login
// screen that's already in the app - no new UI, no confusing error toast.
function handleSessionExpiry_(r) {
  if (r && r.ok === false && r.sessionExpired) {
    clearSession_();
    toast('Your session expired. Please log in again.', 'error');
    setTimeout(() => location.reload(), 1200);
  }
}

// -------------------------------------------------------------------------
// 3. TOASTS
// -------------------------------------------------------------------------
function toast(msg, type) {
  const wrap = document.getElementById('toastWrap');
  const el = document.createElement('div');
  el.className = 'toast' + (type ? ' ' + type : '');
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

// =========================================================================
// 3b. INPUT RULES
//
// One place that decides what every field in the app may contain. Mirrors
// section "1c. INPUT RULES" in Code.gs exactly - the browser stops bad input
// as it's typed/pasted (instant feedback), the server re-checks every save
// (the guarantee, since a browser can always be bypassed).
//
// Three layers, all driven by INPUT_RULES below:
//   1. While typing/pasting - disallowed characters simply never appear
//      (letters in a phone number, digits in a name, "e" or "-" in a price).
//   2. On leaving a field - spaces tidied, numbers clamped into range.
//   3. On Save - full check with a clear message right under the field.
//
// Nothing here rewrites stored data. Older values are only ever tidied when
// a person opens and saves that exact record again.
// =========================================================================
const VR = {
  PERSON_NAME: /^[\p{L}\p{M}][\p{L}\p{M} .'\-]*$/u,
  PRODUCT_NAME: /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ()\-\/.,&+'%#:]*$/u,
  ADDRESS: /^[\p{L}\p{M}\p{N} \n,.\-\/#():'&]*$/u,
  ORG_NAME: /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,&'()\-]*$/u,
  EMAIL: /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/,
  GSTIN: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  HSN: /^\d{4,8}$/,
  IFSC: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  ACCOUNT_NO: /^\d{9,18}$/,
  WEBSITE: /^(https?:\/\/)?[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+(\/[^\s<>"']*)?$/,
  URL: /^https?:\/\/[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+(:\d+)?(\/[^\s<>"']*)?$/,
  ADMIN_USER: /^[\p{L}\p{N}][\p{L}\p{N} ._\-@]*$/u
};
const VLIMIT = {
  MONEY_MAX: 10000000, QTY_MAX: 9999, STOCK_MAX: 999999, THRESHOLD_MAX: 99999,
  ADDRESS_MAX: 250, NOTE_MAX: 200, TERMS_MAX: 800
};

// ---- Validators (same names, same behaviour as Code.gs) -----------------
function vRes_(value, error) { return { value: value, error: error || '' }; }
function vText_(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‍﻿]/g, '');
}
function vLine_(v) { return vText_(v).replace(/\s+/g, ' ').trim(); }
function vMulti_(v) {
  return vText_(v).split('\n').map(l => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// "+91 98765 43210", "919876543210" and "09876543210" all mean 9876543210.
function normalizeMobile_(v) {
  let d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
  else if (d.length === 11 && d.charAt(0) === '0') d = d.slice(1);
  return d;
}
function normalizeShopPhone_(v) {
  let d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
  return d;
}
function vMobile_(raw, label, required) {
  if (!String(raw == null ? '' : raw).trim()) return vRes_('', required ? label + ' is required.' : '');
  const d = normalizeMobile_(raw);
  if (!/^[6-9]\d{9}$/.test(d)) return vRes_(d, label + ' must be a 10-digit mobile number starting with 6, 7, 8 or 9.');
  return vRes_(d);
}
function vShopPhone_(raw, label) {
  if (!String(raw == null ? '' : raw).trim()) return vRes_('');
  const d = normalizeShopPhone_(raw);
  if (!/^(\d{10}|0\d{10})$/.test(d)) return vRes_(d, label + ' must be 10 digits (or 11 for a landline starting with 0).');
  return vRes_(d);
}
function vPersonName_(raw, label, required) {
  const v = vLine_(raw);
  if (!v) return vRes_(v, required ? label + ' is required.' : '');
  if (v.length < 2 || v.length > 60) return vRes_(v, label + ' must be 2 to 60 characters.');
  if (!VR.PERSON_NAME.test(v)) return vRes_(v, label + ' can only contain letters, spaces, dot (.), apostrophe (\') and hyphen (-).');
  return vRes_(v);
}
function vEmail_(raw, label, required) {
  const v = vLine_(raw).replace(/\s/g, '');
  if (!v) return vRes_(v, required ? label + ' is required.' : '');
  if (v.length > 100 || v.indexOf('..') !== -1 || !VR.EMAIL.test(v)) return vRes_(v, label + ' is not a valid email address (e.g. name@example.com).');
  return vRes_(v);
}
function vAddress_(raw, label) {
  const v = vMulti_(raw);
  if (!v) return vRes_(v);
  if (v.length > VLIMIT.ADDRESS_MAX) return vRes_(v, label + ' must be at most ' + VLIMIT.ADDRESS_MAX + ' characters.');
  if (!VR.ADDRESS.test(v)) return vRes_(v, label + ' can only contain letters, numbers, spaces and , . - / # ( ) : \' &');
  if (!/[\p{L}\p{N}]/u.test(v)) return vRes_(v, label + ' must contain letters or numbers.');
  return vRes_(v);
}
function vProductName_(raw, label) {
  const v = vLine_(raw);
  if (!v) return vRes_(v, label + ' is required.');
  if (v.length < 2 || v.length > 80) return vRes_(v, label + ' must be 2 to 80 characters.');
  if (!VR.PRODUCT_NAME.test(v)) return vRes_(v, label + ' must start with a letter or number and can only use letters, numbers, spaces and ( ) - / . , & + \' % # :');
  return vRes_(v);
}
function vFreeText_(raw, label, maxLen, required, minLen) {
  const v = vLine_(raw).replace(/[<>]/g, '');
  if (!v) return vRes_(v, required ? label + ' is required.' : '');
  if (minLen && v.length < minLen) return vRes_(v, label + ' must be at least ' + minLen + ' characters.');
  if (v.length > maxLen) return vRes_(v, label + ' must be at most ' + maxLen + ' characters.');
  return vRes_(v);
}
function vMultiText_(raw, label, maxLen) {
  const v = vMulti_(raw).replace(/[<>]/g, '');
  if (v.length > maxLen) return vRes_(v, label + ' must be at most ' + maxLen + ' characters.');
  return vRes_(v);
}
function vPattern_(raw, label, re, maxLen, hint, transform) {
  let v = vLine_(raw);
  if (transform) v = transform(v);
  if (!v) return vRes_(v);
  if (v.length > maxLen || !re.test(v)) return vRes_(v, label + ' ' + hint);
  return vRes_(v);
}
function vGstin_(raw, label) {
  return vPattern_(raw, label, VR.GSTIN, 15, 'must be a valid 15-character GSTIN (e.g. 33ABCDE1234F1Z5).', x => x.toUpperCase().replace(/\s/g, ''));
}
function vOrgName_(raw, label, maxLen) {
  return vPattern_(raw, label, VR.ORG_NAME, maxLen || 80, 'can only contain letters, numbers, spaces and . , & \' ( ) -');
}
function vHsn_(raw, label) {
  return vPattern_(raw, label, VR.HSN, 8, 'must be 4 to 8 digits (digits only).', x => x.replace(/\s/g, ''));
}
function vUrl_(raw, label) {
  let v = vLine_(raw).replace(/\s/g, '');
  if (!v) return vRes_(v);
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
  if (v.length > 300 || !VR.URL.test(v)) return vRes_(v, label + ' is not a valid link (e.g. https://example.com/page).');
  return vRes_(v);
}
function vNumber_(raw, label, opts) {
  opts = opts || {};
  const min = opts.min != null ? opts.min : 0;
  const max = opts.max != null ? opts.max : VLIMIT.MONEY_MAX;
  if (raw === '' || raw == null) {
    if (opts.required) return vRes_(null, label + ' is required.');
    return vRes_(opts.blank !== undefined ? opts.blank : 0);
  }
  const s = String(raw).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s) && typeof raw !== 'number') return vRes_(null, label + ' must be a number.');
  const n = Number(raw);
  if (!isFinite(n)) return vRes_(null, label + ' must be a number.');
  if (opts.integer && Math.floor(n) !== n) return vRes_(null, label + ' must be a whole number.');
  if (n < min) return vRes_(null, label + ' cannot be less than ' + min + '.');
  if (n > max) return vRes_(null, label + ' cannot be more than ' + max + '.');
  return vRes_(opts.integer ? n : Math.round(n * 100) / 100);
}
function vMoney_(raw, label, required) { return vNumber_(raw, label, { min: 0, max: VLIMIT.MONEY_MAX, required: required }); }
function vPercent_(raw, label) { return vNumber_(raw, label, { min: 0, max: 100 }); }
function vInt_(raw, label, min, max, required, blank) {
  return vNumber_(raw, label, { min: min, max: max, integer: true, required: required, blank: blank });
}
function vPassword_(raw, label, minLen, required) {
  const v = String(raw == null ? '' : raw);
  if (!v) return vRes_(v, required ? label + ' is required.' : '');
  if (/\s/.test(v)) return vRes_(v, label + ' cannot contain spaces.');
  if (v.length < minLen || v.length > 30) return vRes_(v, label + ' must be ' + minLen + ' to 30 characters.');
  return vRes_(v);
}
function vDate_(raw, label) {
  const v = String(raw == null ? '' : raw).trim();
  if (!v) return vRes_(v, label + ' is required.');
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  if (!d || d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) {
    return vRes_(v, label + ' must be a valid date.');
  }
  if (v < '2000-01-01') return vRes_(v, label + ' is too far in the past.');
  if (v > todayLocalStr_()) return vRes_(v, label + ' cannot be in the future.');
  return vRes_(v);
}
// "12", "cbe12", "KLG-CBE-12" -> "KLG-CBE-000012", so a Bill ID can be found
// however it's typed. The prefix (KLG-CBE) comes from the server, so the
// same file works unchanged for every branch.
function billIdPrefix_() { return (state.settings && state.settings.BillIdPrefix) || 'KLG-CBE'; }
function normalizeBillId_(raw) {
  const v = String(raw == null ? '' : raw).toUpperCase().replace(/\s/g, '');
  const prefix = billIdPrefix_();
  const parts = prefix.split('-'); // ['KLG', 'CBE']
  const re = new RegExp('^(?:' + parts[0] + '-?)?(?:' + (parts[1] || '') + '-?)?(\\d{1,9})$');
  const m = v.match(re);
  return m ? prefix + '-' + String(Number(m[1])).padStart(6, '0') : v;
}
// WhatsApp needs the country code - a bare 10-digit Indian number gets 91.
function waNumber_(v) {
  const d = String(v == null ? '' : v).replace(/\D/g, '');
  return d.length === 10 ? '91' + d : d;
}

// ---- Typing filters: what each kind of field lets through as you type ----
const TYPE_FILTERS_ = {
  mobile: v => { let d = v.replace(/\D/g, ''); if (d.length > 10) d = normalizeMobile_(d).slice(0, 10); return d; },
  shopPhone: v => normalizeShopPhone_(v).slice(0, 11),
  whatsappIntl: v => v.replace(/\D/g, '').slice(0, 15),
  digits: v => v.replace(/\D/g, ''),
  personName: v => v.replace(/[^\p{L}\p{M} .'\-]/gu, '').replace(/^[ .'\-]+/u, '').replace(/ {2,}/g, ' '),
  productName: v => v.replace(/[^\p{L}\p{M}\p{N} ()\-\/.,&+'%#:]/gu, '').replace(/^[^\p{L}\p{M}\p{N}]+/u, '').replace(/ {2,}/g, ' '),
  orgName: v => v.replace(/[^\p{L}\p{M}\p{N} .,&'()\-]/gu, '').replace(/^[^\p{L}\p{M}\p{N}]+/u, '').replace(/ {2,}/g, ' '),
  address: v => v.replace(/[^\p{L}\p{M}\p{N} \n,.\-\/#():'&]/gu, '').replace(/[ \t]{2,}/g, ' '),
  email: v => v.replace(/[^A-Za-z0-9._%+\-@]/g, ''),
  noSpace: v => v.replace(/\s/g, ''),
  upperAlnum: v => v.toUpperCase().replace(/[^A-Z0-9]/g, ''),
  billId: v => v.toUpperCase().replace(/[^A-Z0-9\-]/g, ''),
  adminUser: v => v.replace(/[^\p{L}\p{N} ._\-@]/gu, '').replace(/^[^\p{L}\p{N}]+/u, ''),
  freeText: v => v.replace(/[<>]/g, '')
};
const DIGIT_FILTERS_ = ['mobile', 'shopPhone', 'whatsappIntl', 'digits'];

// selector -> rule. `filter` = typing filter above, `max` = max length,
// `num` = numeric field { decimals, min, max }, plus keyboard hints for phones.
const INPUT_RULES = [
  // Customer (Create Bill + Find/Edit)
  ['#f_customerName, #edit_customerName, #inc_customerName', { filter: 'personName', max: 60, autocomplete: 'off' }],
  ['#f_companyName, #edit_companyName, #inc_companyName', { filter: 'orgName', max: 80, autocomplete: 'off' }],
  ['#f_customerGstin, #edit_customerGstin, #inc_customerGstin, #s_gst', { filter: 'upperAlnum', max: 15, autocomplete: 'off' }],
  ['#f_phone, #edit_phone, #inc_phone', { filter: 'mobile', inputmode: 'numeric', autocomplete: 'off' }],
  ['#f_email, #edit_email, #inc_email, #share_email, #s_companyEmail', { filter: 'email', max: 100, inputmode: 'email' }],
  ['#f_address, #f_deliveryAddress, #edit_address, #edit_deliveryAddress, #inc_address, #inc_deliveryAddress, #s_address', { filter: 'address', max: VLIMIT.ADDRESS_MAX, multiline: true }],
  ['#f_description, #edit_description, #inc_description, #inc_note, #close_note', { filter: 'freeText', max: 500, multiline: true }],
  ['#f_advanceAmount, #close_receivedAmount', { num: { decimals: 2, min: 0, max: VLIMIT.MONEY_MAX } }],
  ['#edit_note', { filter: 'freeText', max: VLIMIT.NOTE_MAX }],
  // Line items
  ['.row-product-input, .erow-name, #np_name, .pt-name', { filter: 'productName', max: 80 }],
  ['#np_hsn, .pt-hsn', { filter: 'digits', max: 8, inputmode: 'numeric' }],
  ['.row-price, .erow-price, #np_price, .pt-price', { num: { decimals: 2, min: 0, max: VLIMIT.MONEY_MAX } }],
  ['.row-qty, .erow-qty', { num: { decimals: 0, min: 1, max: VLIMIT.QTY_MAX } }],
  ['.row-discount, .erow-discount, #f_totalDiscountPct, #edit_totalDiscountPct, #inc_totalDiscountPct, #s_cgst, #s_sgst', { num: { decimals: 2, min: 0, max: 100 } }],
  // Inventory
  ['#np_stock, .inv-stock-input', { num: { decimals: 0, min: 0, max: VLIMIT.STOCK_MAX } }],
  ['.inv-threshold-input', { num: { decimals: 0, min: 0, max: VLIMIT.THRESHOLD_MAX } }],
  // Sharing / lookup
  ['#share_phone', { filter: 'whatsappIntl', inputmode: 'numeric' }],
  ['#lookupBillId', { filter: 'billId', max: 20, autocomplete: 'off' }],
  // Admin - billers & login
  ['#bm_name', { filter: 'personName', max: 60 }],
  ['#bm_password, #acc_newPass, #acc_confirmPass, #f_billerPassword', { filter: 'noSpace', max: 30, autocomplete: 'new-password' }],
  ['#acc_newUser', { filter: 'adminUser', max: 40 }],
  ['#loginUser, #loginPass, #admin_su_user, #admin_su_pass', { max: 60 }],
  // Admin - shop / invoice settings
  ['#s_companyName', { filter: 'freeText', max: 80 }],
  ['#s_appTitle', { filter: 'freeText', max: 60 }],
  ['#s_terms', { filter: 'freeText', max: VLIMIT.TERMS_MAX, multiline: true }],
  ['#s_backupFolderName, #s_backupNamePrefix', { filter: 'freeText', max: 80 }],
  ['#s_phone', { filter: 'shopPhone', inputmode: 'numeric' }],
  ['#s_socialWhatsapp', { filter: 'mobile', inputmode: 'numeric' }],
  ['#s_website', { filter: 'noSpace', max: 100, inputmode: 'url' }],
  ['#s_logo, #s_printLogo, #s_letterheadLogo, #s_socialInstagram, #s_socialFacebook, #s_socialLinkedin, #s_socialYoutube', { filter: 'noSpace', max: 300, inputmode: 'url' }],
  ['#s_bankIFSC', { filter: 'upperAlnum', max: 11 }],
  ['#s_bankAccountNo', { filter: 'digits', max: 18, inputmode: 'numeric' }],
  ['#s_bankName', { filter: 'orgName', max: 60 }],
  ['#s_bankAccountHolder', { filter: 'orgName', max: 80 }],
  ['#s_signatoryLabel', { filter: 'freeText', max: 40 }],
  // Dashboard chart builder / theme
  ['#cb_name', { filter: 'freeText', max: 60 }],
  ['#cb_topN', { num: { decimals: 0, min: 0, max: 100 } }],
  ['#theme_billLogoWidth, #theme_billLogoHeight', { num: { decimals: 0, min: 20, max: 400 } }]
];

function ruleFor_(el) {
  if (!el || !el.matches) return null;
  for (let i = 0; i < INPUT_RULES.length; i++) {
    if (el.matches(INPUT_RULES[i][0])) return INPUT_RULES[i][1];
  }
  return null;
}

// Adds keyboard hints (numeric keypad on phones, length caps) to every
// matching field under `root`. Called once at load and again whenever rows
// are drawn on the fly (bill lines, Find/Edit form, inventory, products).
// Phone fields deliberately get NO maxlength attribute: the browser would
// chop a pasted "+91 98765 43210" to "+91 98765 " BEFORE the filter could
// turn it into the right 10 digits.
function decorateInputs_(root) {
  (root || document).querySelectorAll('input, textarea').forEach(el => {
    const rule = ruleFor_(el);
    if (!rule || el.dataset.ruled) return;
    el.dataset.ruled = '1';
    if (rule.inputmode) el.setAttribute('inputmode', rule.inputmode);
    if (rule.autocomplete) el.setAttribute('autocomplete', rule.autocomplete);
    if (rule.max && !(rule.filter && DIGIT_FILTERS_.indexOf(rule.filter) !== -1 && rule.filter !== 'digits')) el.setAttribute('maxlength', rule.max);
    if (rule.num) {
      el.setAttribute('min', rule.num.min);
      el.setAttribute('max', rule.num.max);
      el.setAttribute('step', rule.num.decimals ? '0.01' : '1');
      el.setAttribute('inputmode', rule.num.decimals ? 'decimal' : 'numeric');
    }
  });
}

// Layer 1a - block keys that can never be valid, before they appear.
document.addEventListener('keydown', e => {
  const rule = ruleFor_(e.target);
  if (!rule || e.ctrlKey || e.metaKey || e.altKey || !e.key || e.key.length !== 1) return;
  if (rule.num) {
    if (/[eE+\-]/.test(e.key) || (!rule.num.decimals && /[.,]/.test(e.key))) e.preventDefault();
  } else if (rule.filter && DIGIT_FILTERS_.indexOf(rule.filter) !== -1 && !/\d/.test(e.key)) {
    e.preventDefault();
  }
}, true);

// Mobile keyboards often skip keydown, so the same block runs on beforeinput.
document.addEventListener('beforeinput', e => {
  const rule = ruleFor_(e.target);
  if (!rule || !rule.num || typeof e.data !== 'string') return;
  if (/[eE+\-]/.test(e.data) || (!rule.num.decimals && /[.,]/.test(e.data))) e.preventDefault();
}, true);

// Layer 1b - filter whatever got through (paste, autofill, drag-drop).
// Registered in the CAPTURE phase so it runs BEFORE each field's own input
// listeners - totals, preview and stock badges always see the clean value.
document.addEventListener('input', e => {
  const el = e.target;
  clearFieldError_(el); // any edit clears that field's error message
  const rule = ruleFor_(el);
  if (!rule) return;
  if (rule.filter) {
    const before = el.value;
    const filter = TYPE_FILTERS_[rule.filter];
    let after = filter(before);
    if (rule.max && after.length > rule.max) after = after.slice(0, rule.max);
    if (after !== before) {
      // Keep the caret where the person was typing, not at the end.
      let caret = null;
      try { caret = el.selectionStart; } catch (err) { caret = null; }
      el.value = after;
      if (caret != null) {
        const pos = Math.min(filter(before.slice(0, caret)).length, after.length);
        try { el.setSelectionRange(pos, pos); } catch (err) { /* not a text field */ }
      }
    }
  } else if (rule.num && el.value !== '') {
    // An in-progress value ("12.") reads as '' on a number field and is left
    // alone; only complete numbers are corrected.
    const n = Number(el.value);
    if (!isFinite(n)) return;
    let fixed = el.value;
    if (n > rule.num.max) fixed = String(rule.num.max);
    else if (n < 0) fixed = String(Math.abs(n));
    else if (rule.num.decimals === 0 && /\./.test(fixed)) fixed = String(Math.trunc(n));
    else if (rule.num.decimals) fixed = fixed.replace(new RegExp('(\\.\\d{' + rule.num.decimals + '})\\d+$'), '$1');
    if (fixed !== el.value) el.value = fixed;
  }
}, true);

// Date pickers and dropdowns report changes via "change", not "input".
document.addEventListener('change', e => clearFieldError_(e.target), true);

// Layer 2 - tidy up when leaving a field (spaces, out-of-range numbers).
document.addEventListener('focusout', e => {
  const el = e.target;
  const rule = ruleFor_(el);
  if (!rule) return;
  const before = el.value;
  let after = before;
  if (rule.num) {
    if (before !== '' && isFinite(Number(before))) {
      const n = Number(before);
      if (n < rule.num.min) after = String(rule.num.min);
      else if (n > rule.num.max) after = String(rule.num.max);
    }
  } else if (rule.filter && rule.filter !== 'noSpace' && DIGIT_FILTERS_.indexOf(rule.filter) === -1) {
    after = rule.multiline ? vMulti_(before) : vLine_(before);
  }
  if (after !== before) {
    el.value = after;
    el.dispatchEvent(new Event('input', { bubbles: true })); // let totals / preview refresh
  }
}, true);

// ---- Inline errors (Layer 3) --------------------------------------------
// Uses the field's existing ".field-error" line if it has one, otherwise
// adds one under the field. Inputs that aren't inside a .field (bill line
// cells, inventory cells) get a red outline and the message as a tooltip.
function setFieldError_(el, msg) {
  if (!el) return;
  const field = el.closest('.field');
  if (field) {
    let err = field.querySelector(':scope > .field-error');
    if (!err) {
      err = document.createElement('div');
      err.className = 'field-error';
      err.dataset.dynamic = '1';
      field.appendChild(err);
    }
    err.textContent = msg;
    field.classList.add('has-error');
  }
  el.classList.add('input-invalid');
  el.setAttribute('aria-invalid', 'true');
  el.title = msg;
}
function clearFieldError_(el) {
  if (!el || !el.classList || !el.classList.contains('input-invalid')) {
    const field0 = el && el.closest ? el.closest('.field.has-error') : null;
    if (field0) field0.classList.remove('has-error');
    return;
  }
  el.classList.remove('input-invalid');
  el.removeAttribute('aria-invalid');
  el.title = '';
  const field = el.closest('.field');
  if (field) field.classList.remove('has-error');
}
function clearErrorsIn_(root) {
  (root || document).querySelectorAll('.input-invalid').forEach(clearFieldError_);
  (root || document).querySelectorAll('.field.has-error').forEach(f => f.classList.remove('has-error'));
}
// Runs a list of [elementOrId, result] checks; marks EVERY failing field (so
// the person sees all problems at once), focuses the first, and returns
// { ok, values, firstError }.
function applyChecks_(checks) {
  const values = {};
  let firstEl = null, firstError = '';
  checks.forEach(([target, res, key]) => {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (res.error) {
      setFieldError_(el, res.error);
      if (!firstEl) { firstEl = el; firstError = res.error; }
    } else if (key) {
      values[key] = res.value;
    }
  });
  if (firstEl) {
    try { firstEl.focus({ preventScroll: true }); firstEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (err) { /* ignore */ }
  }
  return { ok: !firstEl, values: values, firstError: firstError };
}

// A one-time token per bill form, so a Save that's retried after a dropped
// connection can never create the same bill twice (see apiSaveBill).
function newSaveToken_() {
  try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (err) { /* fall through */ }
  return 'st-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}
let billSaveToken_ = newSaveToken_();

// -------------------------------------------------------------------------
// 4. LOGIN
// -------------------------------------------------------------------------
document.getElementById('loginBtn').addEventListener('click', doLogin);
document.getElementById('loginPass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });

async function doLogin() {
  const userEl = document.getElementById('loginUser');
  const passEl = document.getElementById('loginPass');
  const username = userEl.value.trim();
  const password = passEl.value;
  const errBox = document.getElementById('loginError');
  errBox.style.display = 'none';

  if (!username || !password) {
    errBox.textContent = 'Please enter both username and password.';
    errBox.style.display = 'block';
    return;
  }
  const btn = document.getElementById('loginBtn');
  btn.disabled = true; btn.textContent = 'Checking...';
  try {
    const r = await apiPost('login', { username, password });
    // The typed password is wiped from the page straight away - it is never
    // kept anywhere in the browser.
    passEl.value = '';
    if (r.ok) {
      try { sessionStorage.setItem('KLG_token', r.sessionToken || ''); } catch (e) { /* private mode */ }
      document.getElementById('whoAmI').textContent = r.displayName || username;
      document.getElementById('loginScreen').classList.add('hidden');
      document.getElementById('appShell').classList.remove('hidden');
      await bootstrapApp();
    } else {
      errBox.textContent = r.error || 'Invalid username or password.';
      errBox.style.display = 'block';
    }
  } catch (err) {
    errBox.textContent = 'Could not reach the server. Check API_URL in app.js and your internet connection.';
    errBox.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Log In';
  }
}

document.getElementById('logoutBtn').addEventListener('click', async () => {
  // Tell the server to forget this session ticket, then clear it here.
  try { await apiPost('logout', {}); } catch (e) { /* offline - the ticket still expires on its own */ }
  clearSession_();
  location.reload();
});

// -------------------------------------------------------------------------
// 5. NAVIGATION
// -------------------------------------------------------------------------
document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById('view-' + btn.dataset.view).classList.add('active');
    document.getElementById('sidebar').classList.remove('open');
    if (btn.dataset.view === 'dashboard') loadDashboard();
    if (btn.dataset.view === 'inventory') loadInventory();
    if (btn.dataset.view === 'reports') loadReport(reportState.active);
    if (btn.dataset.view === 'admin') checkSpreadsheetCapacity_();
    if (btn.dataset.view === 'billing') checkBillingCapacityGate_();
    if (btn.dataset.view === 'incomplete') {
      document.getElementById('incompleteDetailPanel').style.display = 'none';
      document.getElementById('incompleteListWrap').style.display = '';
      loadIncompleteBills();
    }
    if (btn.dataset.view === 'cancelled') {
      document.getElementById('cancelledDetailPanel').style.display = 'none';
      document.getElementById('cancelledListWrap').style.display = '';
      loadCancelledBills();
    }
    if (btn.dataset.view === 'letterpad') initLetterpad_();
  });
});
document.getElementById('hamburgerBtn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('open');
});

// -------------------------------------------------------------------------
// 6. BOOTSTRAP (load settings/products/billers, generate first product row)
// -------------------------------------------------------------------------
async function bootstrapApp() {
  try {
    const r = await apiGet('bootstrap');
    if (!r.ok) { toast('Failed to load data: ' + r.error, 'error'); return; }
    checkBackendBuild_(r.serverBuild);
    console.log('Bootstrap OK - server build:', r.serverBuild || '(not present - old backend)',
      '| products:', (r.products || []).length, '| customers:', (r.customers || []).length);
    state.settings = r.settings;
    state.products = r.products;
    state.billers = r.billers;
    state.customers = r.customers || [];
    loadSessionRole_(r.me);
    applyTheme_(state.settings);
    applySettingsToUI();
    styleFieldLabelHints_();
    populateBillerDropdown();
    document.getElementById('f_billId').value = r.nextBillId;
    setBillDateToday_();
    addProductRow();
    applyRoleToUI();
    state.bootstrapped = true;
    startKeepAlive_();
    // Billing is the default screen after login for both roles - check
    // right away whether the database is full, so the popup shows before
    // anyone starts typing a bill, not just after they hit Save.
    checkBillingCapacityGate_();
    // Soft badge count for Incomplete Bills (non-blocking).
    if (canSeeIncompleteMenu_()) {
      apiGet('getIncompleteBills').then(r => {
        if (r && r.ok) updateIncompleteBadge_((r.bills || []).length);
      }).catch(() => {});
      apiGet('getCancelledBills').then(r => {
        if (r && r.ok) updateCancelledBadge_((r.bills || []).length);
      }).catch(() => {});
    }
  } catch (err) {
    toast('Could not load app data. Check API_URL.', 'error');
  }
}

// Brand bits (name, title, logos, browser-tab icon) - shared by the login
// screen (public settings) and the app itself (full settings).
// Keeps "Shop name - Branch" on one line in the login box: starts at the
// normal size and steps the font down only when it would not fit.
function fitLoginTitle_() {
  const el = document.getElementById('loginTitle');
  if (!el || !el.clientWidth) return;
  el.style.fontSize = '';
  let size = parseFloat(getComputedStyle(el).fontSize) || 21;
  while (el.scrollWidth > el.clientWidth && size > 12) {
    size -= 0.5;
    el.style.fontSize = size + 'px';
  }
}
window.addEventListener('resize', fitLoginTitle_);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitLoginTitle_);

function applyBrandingToUI_(s) {
  s = s || {};
  // Small square logo (sidebar / top bar / browser tab) and the wider bill
  // logo (login card) - both editable in Admin Settings -> Shop Details.
  ['sidebarLogo', 'topbarLogo'].forEach(id => {
    const el = document.getElementById(id);
    if (el && s.LogoURL) el.src = s.LogoURL;
  });
  const loginLogo = document.getElementById('loginLogo');
  if (loginLogo && (s.PrintLogoURL || s.LogoURL)) loginLogo.src = s.PrintLogoURL || s.LogoURL;
  const fav = document.getElementById('favicon');
  if (fav && s.LogoURL) fav.href = s.LogoURL;
  const appTitle = s.AppTitle || 'KLG Billing';
  const company = s.CompanyName || 'Kovai Lakshmi Grinders';
  document.title = appTitle + ' - Billing, Sales & Inventory';
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText('loginTitle', company);
  fitLoginTitle_();
  const shopField = document.getElementById('f_company');
  if (shopField) shopField.value = company;
  // "Kovai Lakshmi Grinders - Coimbatore" -> name on line 1, branch on line 2
  // (the narrow sidebar can't fit both on one line).
  const dash = company.indexOf(' - ');
  setText('sidebarCompanyName', dash > 0 ? company.slice(0, dash) : company);
  setText('sidebarTag', dash > 0 ? company.slice(dash + 3) + ' Branch' : 'Billing / Sales / Inventory');
  setText('topbarName', appTitle);
}

function applySettingsToUI() {
  const s = state.settings;
  applyBrandingToUI_(s);
  renderLetterpadBands_();
  // admin shop tab prefill
  document.getElementById('s_logo').value = s.LogoURL || '';
  const printLogoEl = document.getElementById('s_printLogo');
  if (printLogoEl) printLogoEl.value = s.PrintLogoURL || '';
  const lhLogoEl = document.getElementById('s_letterheadLogo');
  if (lhLogoEl) lhLogoEl.value = s.LetterheadLogoURL || '';
  document.getElementById('s_companyName').value = s.CompanyName || '';
  const appTitleEl = document.getElementById('s_appTitle');
  if (appTitleEl) appTitleEl.value = s.AppTitle || '';
  // Phones are shown as plain digits (the same form they'll be saved in) -
  // an older "+91 96294 95946" displays as 9629495946.
  document.getElementById('s_phone').value = normalizeShopPhone_(s.Phone || '');
  document.getElementById('s_address').value = s.Address || '';
  document.getElementById('s_website').value = s.Website || '';
  document.getElementById('s_gst').value = s.GSTNumber || '';
  document.getElementById('s_socialWhatsapp').value = normalizeMobile_(s.SocialWhatsApp || '');
  document.getElementById('s_socialInstagram').value = s.SocialInstagram || '';
  document.getElementById('s_socialFacebook').value = s.SocialFacebook || '';
  document.getElementById('s_socialLinkedin').value = s.SocialLinkedIn || '';
  document.getElementById('s_socialYoutube').value = s.SocialYouTube || '';
  // invoice / tax tab prefill
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setVal('s_companyEmail', s.CompanyEmail || '');
  setVal('s_cgst', s.CGSTPercent != null ? s.CGSTPercent : 0);
  setVal('s_sgst', s.SGSTPercent != null ? s.SGSTPercent : 0);
  setVal('s_bankName', s.BankName || '');
  setVal('s_bankAccountNo', s.BankAccountNo || '');
  setVal('s_bankIFSC', s.BankIFSC || '');
  setVal('s_bankAccountHolder', s.BankAccountHolder || '');
  setVal('s_signatoryLabel', s.AuthorizedSignatoryLabel || 'Authorized Signatory');
  setVal('s_showCompanyEmail', s.ShowCompanyEmail !== false ? 'TRUE' : 'FALSE');
  setVal('s_showTaxOnBill', s.ShowTaxOnBill !== false ? 'TRUE' : 'FALSE');
  setVal('s_showBankDetails', s.ShowBankDetails !== false ? 'TRUE' : 'FALSE');
  setVal('s_showDiscountOption', s.ShowDiscountOption !== false ? 'TRUE' : 'FALSE');
  setVal('s_showAuthorizedSignatory', s.ShowAuthorizedSignatory !== false ? 'TRUE' : 'FALSE');
  setVal('s_showHsn', s.ShowHSNOnBill === true ? 'TRUE' : 'FALSE');
  setVal('s_showWords', s.ShowAmountInWords !== false ? 'TRUE' : 'FALSE');
  setVal('s_showTerms', s.ShowTerms === true ? 'TRUE' : 'FALSE');
  setVal('s_terms', s.TermsText || '');
  updateTermsCharHint_();
  // Backup tab
  setVal('s_backupSchedule', s.BackupSchedule || 'daily');
  setVal('s_backupHour', String(s.BackupHour != null ? s.BackupHour : 2));
  setVal('s_backupRetention', String(s.BackupRetention != null ? s.BackupRetention : 1));
  setVal('s_backupFolderName', s.BackupFolderNameRaw != null ? s.BackupFolderNameRaw : '');
  setVal('s_backupNameMode', s.BackupNameMode || 'sheet');
  setVal('s_backupNamePrefix', s.BackupNamePrefix || '');
  syncBackupNameModeUI_();
  renderBackupStatusPanel_(s);
}

// -------------------------------------------------------------------------
// THEME CUSTOMIZATION - pushes the shop's chosen colors into real CSS
// custom properties on <html>, so the whole site (sidebar, buttons, bill
// header, text, background) re-themes instantly, everywhere, with zero
// per-component code. Gradients are written as FULLY-RESOLVED strings
// (not left for CSS to compose from two separate sub-variables) - some
// browsers don't reliably re-resolve a var() containing another var() when
// used inside things like border-image, so composing the final value once
// here and writing it straight in avoids that whole class of "changed the
// color but one specific spot didn't update" bug.
// Chart colors aren't pure CSS (SVG fills are generated in JS) so those get
// stashed on state instead, for the chart-drawing functions to read.
// -------------------------------------------------------------------------
function applyTheme_(s) {
  const root = document.documentElement;

  // --- Menubar/sidebar, buttons, active-menu-item (existing) ---
  const buttonStyle = s.ThemeButtonStyle || 'gradient-diagonal';
  const buttonFrom = s.ThemeButtonFrom || '#EB343A';
  const buttonTo = buttonStyle === 'solid' ? buttonFrom : (s.ThemeButtonTo || '#F48F33');
  const buttonText = s.ThemeButtonText || '#FFFFFF';
  const sidebarStyle = s.ThemeSidebarStyle || 'gradient-vertical';
  const sidebarFrom = s.ThemeSidebarFrom || '#EB343A';
  const sidebarTo = sidebarStyle === 'solid' ? sidebarFrom : (s.ThemeSidebarTo || '#F48F33');
  const sidebarText = s.ThemeSidebarText || '#FFFFFF';
  const navActiveBg = s.ThemeNavActiveBg || '#FFFFFF';
  const navActiveText = s.ThemeNavActiveText || buttonFrom;
  const billHeader = s.ThemeBillHeaderColor || '#D42A30';
  const heading = s.ThemeHeadingColor || '#1F1B1B';
  const mutedText = s.ThemeMutedColor || '#5A5150';
  const bgColor = s.ThemeBgColor || '#F7F3F1';
  const surfaceColor = s.ThemeSurfaceColor || '#FFFFFF';
  const borderColor = s.ThemeBorderColor || '#EBDFDB';

  // --- Login screen ---
  const loginBgStyle = s.ThemeLoginBgStyle || 'gradient-diagonal';
  const loginBgFrom = s.ThemeLoginBgFrom || '#EB343A';
  const loginBgTo = loginBgStyle === 'solid' ? loginBgFrom : (s.ThemeLoginBgTo || '#F48F33');
  const loginCardBg = s.ThemeLoginCardBg || '#FFFFFF';
  const loginHeading = s.ThemeLoginHeadingColor || '#1F1B1B';
  const loginText = s.ThemeLoginTextColor || '#5A5150';

  // --- Page / section headings ---
  const pageHeading = s.ThemePageHeadingColor || '#1F1B1B';
  const pageSubheading = s.ThemePageSubheadingColor || '#5A5150';
  const sectionHeading = s.ThemeSectionHeadingColor || '#1F1B1B';

  // --- Tabs (Admin Settings tabs + Reports tabs share the same styling) ---
  const tabActiveText = s.ThemeTabActiveTextColor || '#EB343A';
  const tabInactiveText = s.ThemeTabInactiveTextColor || '#5A5150';
  const tabIndicatorStyle = s.ThemeTabIndicatorStyle || 'gradient-diagonal';
  const tabIndicatorFrom = s.ThemeTabIndicatorFrom || '#EB343A';
  const tabIndicatorTo = tabIndicatorStyle === 'solid' ? tabIndicatorFrom : (s.ThemeTabIndicatorTo || '#F48F33');

  // --- Find/Edit "gate" box (Super Admin - Edit This Bill, etc.) ---
  const gateBg = s.ThemeGateBgColor || '#FFF4EA';
  const gateBorder = s.ThemeGateBorderColor || '#F7B98A';
  const gateTitle = s.ThemeGateTitleColor || '#C2541A';

  // --- Bill/PDF design - shared by preview, print, and the emailed PDF ---
  const billFont = s.ThemeBillFontFamily || "Georgia, 'Times New Roman', Times, serif";
  const billDiscount = s.ThemeBillDiscountColor || '#B23A2E';
  const billLogoW = (Number(s.ThemeBillLogoWidth) || 130) + 'px';
  const billLogoH = (Number(s.ThemeBillLogoHeight) || 56) + 'px';

  // --- Buttons - hover states ---
  const buttonHoverFrom = s.ThemeButtonHoverFrom || buttonFrom;
  const buttonHoverTo = buttonStyle === 'solid' ? buttonHoverFrom : (s.ThemeButtonHoverTo || buttonTo);
  const outlineText = s.ThemeOutlineText || buttonFrom;
  const outlineBorder = s.ThemeOutlineBorder || outlineText;
  const outlineHoverBg = s.ThemeOutlineHoverBg || '#FDEBEC';
  const outlineHoverText = s.ThemeOutlineHoverText || outlineText;

  root.style.setProperty('--theme-bill-font', billFont);
  root.style.setProperty('--theme-bill-discount', billDiscount);
  root.style.setProperty('--theme-bill-logo-w', billLogoW);
  root.style.setProperty('--theme-bill-logo-h', billLogoH);
  root.style.setProperty('--theme-outline-text', outlineText);
  root.style.setProperty('--theme-outline-border', outlineBorder);
  root.style.setProperty('--theme-outline-hover-bg', outlineHoverBg);
  root.style.setProperty('--theme-outline-hover-text', outlineHoverText);

  root.style.setProperty('--theme-button-from', buttonFrom);
  root.style.setProperty('--theme-button-to', buttonTo);
  root.style.setProperty('--theme-button-text', buttonText);
  root.style.setProperty('--theme-sidebar-from', sidebarFrom);
  root.style.setProperty('--theme-sidebar-to', sidebarTo);
  root.style.setProperty('--theme-sidebar-text', sidebarText);
  root.style.setProperty('--theme-nav-active-bg', navActiveBg);
  root.style.setProperty('--theme-nav-active-text', navActiveText);
  root.style.setProperty('--theme-bill-header', billHeader);
  root.style.setProperty('--theme-heading', heading);
  root.style.setProperty('--theme-muted', mutedText);
  root.style.setProperty('--theme-bg', bgColor);
  root.style.setProperty('--theme-surface', surfaceColor);
  root.style.setProperty('--theme-border', borderColor);

  root.style.setProperty('--theme-login-card-bg', loginCardBg);
  root.style.setProperty('--theme-login-heading', loginHeading);
  root.style.setProperty('--theme-login-text', loginText);
  root.style.setProperty('--theme-login-gradient', gradientCss_(loginBgStyle, loginBgFrom, loginBgTo));

  root.style.setProperty('--theme-page-heading', pageHeading);
  root.style.setProperty('--theme-page-subheading', pageSubheading);
  root.style.setProperty('--theme-section-heading', sectionHeading);

  root.style.setProperty('--theme-tab-active-text', tabActiveText);
  root.style.setProperty('--theme-tab-inactive-text', tabInactiveText);
  root.style.setProperty('--theme-tab-indicator', gradientCss_(tabIndicatorStyle, tabIndicatorFrom, tabIndicatorTo));

  root.style.setProperty('--theme-gate-bg', gateBg);
  root.style.setProperty('--theme-gate-border', gateBorder);
  root.style.setProperty('--theme-gate-title', gateTitle);

  // Fully-resolved derived values - see the big comment above for why.
  root.style.setProperty('--primary', buttonFrom);
  root.style.setProperty('--primary-dark', darkenHex_(buttonFrom, 0.28));
  const buttonGradientCss = gradientCss_(buttonStyle, buttonFrom, buttonTo);
  root.style.setProperty('--brand-gradient', buttonGradientCss);
  root.style.setProperty('--brand-gradient-hover', gradientCss_(buttonStyle, buttonHoverFrom, buttonHoverTo));
  root.style.setProperty('--sidebar-gradient', gradientCss_(sidebarStyle, sidebarFrom, sidebarTo));

  state.themeChartPalette = (s.ThemeChartPalette || DEFAULT_CHART_PALETTE_.join(','))
    .split(',').map(c => c.trim()).filter(Boolean);
  if (!state.themeChartPalette.length) state.themeChartPalette = DEFAULT_CHART_PALETTE_.slice();

  // The 4 fixed KPI "number card" colors (Dashboard's 4 cards + Inventory's
  // 3 cards all reuse these same 4 CSS classes) now come from the first 4
  // Chart Colors, instead of being hardcoded - so a shop that customizes its
  // chart palette sees that same palette reflected on every number card too.
  const kpiClassColors = state.themeChartPalette.length >= 4
    ? state.themeChartPalette.slice(0, 4)
    : DEFAULT_CHART_PALETTE_.slice(0, 4);
  ['c-teal', 'c-gold', 'c-green', 'c-violet'].forEach((cls, i) => {
    root.style.setProperty('--kpi-color-' + cls, kpiClassColors[i]);
    root.style.setProperty('--kpi-color-soft-' + cls, lightenHex_(kpiClassColors[i], 0.85));
  });

  // Prefill the Theme tab's inputs (Admin Settings), if it's on the page.
  const setColor = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setColor('theme_buttonStyle', buttonStyle);
  setColor('theme_buttonFrom', buttonFrom);
  setColor('theme_buttonTo', s.ThemeButtonTo || '#F48F33');
  setColor('theme_buttonText', buttonText);
  setColor('theme_sidebarStyle', sidebarStyle);
  setColor('theme_sidebarFrom', sidebarFrom);
  setColor('theme_sidebarTo', s.ThemeSidebarTo || '#F48F33');
  setColor('theme_sidebarText', sidebarText);
  setColor('theme_navActiveBg', navActiveBg);
  setColor('theme_navActiveText', navActiveText);
  setColor('theme_billHeader', billHeader);
  setColor('theme_heading', heading);
  setColor('theme_muted', mutedText);
  setColor('theme_bg', bgColor);
  setColor('theme_surface', surfaceColor);
  setColor('theme_border', borderColor);
  state.themeChartPalette.forEach((c, i) => setColor('theme_chart' + i, c));

  setColor('theme_loginBgStyle', loginBgStyle);
  setColor('theme_loginBgFrom', loginBgFrom);
  setColor('theme_loginBgTo', s.ThemeLoginBgTo || '#F48F33');
  setColor('theme_loginCardBg', loginCardBg);
  setColor('theme_loginHeading', loginHeading);
  setColor('theme_loginText', loginText);

  setColor('theme_pageHeading', pageHeading);
  setColor('theme_pageSubheading', pageSubheading);
  setColor('theme_sectionHeading', sectionHeading);

  setColor('theme_tabActiveText', tabActiveText);
  setColor('theme_tabInactiveText', tabInactiveText);
  setColor('theme_tabIndicatorStyle', tabIndicatorStyle);
  setColor('theme_tabIndicatorFrom', tabIndicatorFrom);
  setColor('theme_tabIndicatorTo', s.ThemeTabIndicatorTo || '#F48F33');

  setColor('theme_gateBg', gateBg);
  setColor('theme_gateBorder', gateBorder);
  setColor('theme_gateTitle', gateTitle);

  setColor('theme_billFont', billFont);
  setColor('theme_billDiscount', billDiscount);
  setColor('theme_billLogoWidth', Number(s.ThemeBillLogoWidth) || 130);
  setColor('theme_billLogoHeight', Number(s.ThemeBillLogoHeight) || 56);

  setColor('theme_buttonHoverFrom', buttonHoverFrom);
  setColor('theme_buttonHoverTo', s.ThemeButtonHoverTo || buttonTo);
  setColor('theme_outlineText', outlineText);
  setColor('theme_outlineBorder', outlineBorder);
  setColor('theme_outlineHoverBg', outlineHoverBg);
  setColor('theme_outlineHoverText', outlineHoverText);

  const setChecked = (id, v) => { const el = document.getElementById(id); if (el) el.checked = String(v).toUpperCase() === 'TRUE'; };
  setChecked('theme_billNameBold', s.ThemeBillCompanyNameBold === undefined ? true : s.ThemeBillCompanyNameBold);
  setChecked('theme_billNameItalic', s.ThemeBillCompanyNameItalic);
  setChecked('theme_billNameUnderline', s.ThemeBillCompanyNameUnderline);
  setChecked('theme_billInfoBold', s.ThemeBillCompanyInfoBold);
  setChecked('theme_billInfoItalic', s.ThemeBillCompanyInfoItalic);
  setChecked('theme_billInfoUnderline', s.ThemeBillCompanyInfoUnderline);
  setColor('theme_billLayout', s.ThemeBillHeaderLayout || 'logo-side');

  toggleThemeGradientFields_();
  renderAllThemePreviews_();
}

// Every gradient-capable color pair in the Theme tab (buttons, sidebar,
// login background, tab indicator) shares this one helper - 'solid' just
// returns the single color, otherwise it composes a linear-gradient string
// in the chosen direction. Centralizing this means "add a new gradient
// direction option" is a one-line change instead of four repeated ones.
function gradientCss_(style, from, to) {
  if (style === 'solid') return from;
  const angle = style === 'gradient-vertical' ? '180deg' : style === 'gradient-horizontal' ? '90deg' : '135deg';
  return `linear-gradient(${angle}, ${from} 0%, ${to} 100%)`;
}

const DEFAULT_CHART_PALETTE_ = ['#EB343A', '#F48F33', '#B8232A', '#F7B267', '#8C2F39', '#5A5150', '#2E86AB', '#6C4FB6', '#1F9E78', '#D4A017', '#7A5C61', '#3D5A80'];

// Multiplies each RGB channel toward black by `amount` (0-1) - a small,
// dependable way to get a matching "dark" shade from any single color the
// shop picks, without asking them to pick a second, harder-to-coordinate color.
function darkenHex_(hex, amount) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return hex;
  const r = Math.round(parseInt(h.slice(0, 2), 16) * (1 - amount));
  const g = Math.round(parseInt(h.slice(2, 4), 16) * (1 - amount));
  const b = Math.round(parseInt(h.slice(4, 6), 16) * (1 - amount));
  const clamp = v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  return '#' + clamp(r) + clamp(g) + clamp(b);
}

// The opposite of darkenHex_ - mixes each RGB channel toward white by
// `amount` (0-1). Used to derive a soft/tinted background for a KPI number
// card automatically from its one main color, the same way the app already
// derives --primary-dark from --primary, without asking the shop to pick a
// second "soft" color for every chart color.
function lightenHex_(hex, amount) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return hex;
  const r = Math.round(parseInt(h.slice(0, 2), 16) + (255 - parseInt(h.slice(0, 2), 16)) * amount);
  const g = Math.round(parseInt(h.slice(2, 4), 16) + (255 - parseInt(h.slice(2, 4), 16)) * amount);
  const b = Math.round(parseInt(h.slice(4, 6), 16) + (255 - parseInt(h.slice(4, 6), 16)) * amount);
  const clamp = v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  return '#' + clamp(r) + clamp(g) + clamp(b);
}

// Standard relative-luminance contrast ratio (WCAG formula) between two hex
// colors - used only to warn when a text/background combo picked on the
// Theme tab would be hard or impossible to read, BEFORE saving it.
function contrastRatio_(hex1, hex2) {
  function luminance(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return 1;
    const chan = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const r = chan(parseInt(h.slice(0, 2), 16)), g = chan(parseInt(h.slice(2, 4), 16)), b = chan(parseInt(h.slice(4, 6), 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const l1 = luminance(hex1) + 0.05, l2 = luminance(hex2) + 0.05;
  return l1 > l2 ? l1 / l2 : l2 / l1;
}

// Every Admin Settings field label that ends in a parenthetical example/note
// - e.g. "App Logo URL (sidebar / login - square works best)" - gets that
// note visually separated from the actual field name, so the label itself
// (what to fill in) reads clearly at a glance and the note (how/why) doesn't
// compete with it for attention. Runs once against the static markup, so a
// new field just needs "(...)" at the end of its label text and this picks
// it up automatically - nothing else to wire up.
function styleFieldLabelHints_() {
  document.querySelectorAll('.admin-pane label, .theme-section label').forEach(label => {
    if (label.querySelector('.field-label-hint')) return; // already processed
    const text = label.textContent;
    const m = text.match(/^(.*?)\s*(\([^)]*\))\s*$/);
    if (!m) return;
    label.textContent = '';
    label.appendChild(document.createTextNode(m[1] + ' '));
    const hint = document.createElement('span');
    hint.className = 'field-label-hint';
    hint.textContent = m[2];
    label.appendChild(hint);
  });
}

// Show/hide the "End Color" pickers depending on Gradient vs Solid choice -
// covers all 4 gradient-capable controls (Buttons, Sidebar, Login
// Background, Tab Indicator). Any style value other than 'solid' is some
// flavor of gradient (diagonal/vertical/horizontal), so it needs the End
// Color field shown.
function toggleThemeGradientFields_() {
  [
    ['theme_buttonStyle', 'theme_buttonToWrap'],
    ['theme_sidebarStyle', 'theme_sidebarToWrap'],
    ['theme_loginBgStyle', 'theme_loginBgToWrap'],
    ['theme_tabIndicatorStyle', 'theme_tabIndicatorToWrap']
  ].forEach(([styleId, wrapId]) => {
    const styleEl = document.getElementById(styleId);
    const wrapEl = document.getElementById(wrapId);
    if (!styleEl || !wrapEl) return;
    wrapEl.style.display = styleEl.value === 'solid' ? 'none' : '';
  });
}

// One small live preview per section - each reads only the inputs it needs,
// so picking a color updates its own preview instantly without having to
// scroll to a single combined box elsewhere on the page.
function renderAllThemePreviews_() {
  const v = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  const checked = id => { const el = document.getElementById(id); return el ? el.checked : false; };

  // --- Sidebar ---
  const sidebarBox = document.getElementById('preview_sidebar');
  if (sidebarBox) {
    const style = v('theme_sidebarStyle');
    const from = v('theme_sidebarFrom'), to = style === 'solid' ? from : v('theme_sidebarTo');
    const text = v('theme_sidebarText');
    sidebarBox.innerHTML = `
      <div style="width:100%;max-width:130px;border-radius:8px;overflow:hidden;box-shadow:var(--shadow-sm);background:${gradientCss_(style, from, to)};padding:10px 8px;">
        <div style="color:${text};font-size:11px;font-weight:700;opacity:.8;padding:6px 4px;">&#128230; Inventory</div>
        <div style="color:${text};font-size:11px;font-weight:700;opacity:.8;padding:6px 4px;">&#128269; Find / Edit</div>
      </div>`;
  }

  // --- Active menu item ---
  const navBox = document.getElementById('preview_navActive');
  if (navBox) {
    const style = v('theme_sidebarStyle');
    const from = v('theme_sidebarFrom'), to = style === 'solid' ? from : v('theme_sidebarTo');
    const activeBg = v('theme_navActiveBg'), activeText = v('theme_navActiveText');
    navBox.innerHTML = `
      <div style="width:100%;max-width:130px;border-radius:8px;overflow:hidden;box-shadow:var(--shadow-sm);background:${gradientCss_(style, from, to)};padding:10px 8px;">
        <div style="background:${activeBg};color:${activeText};font-size:11px;font-weight:700;padding:6px 8px;border-radius:6px;">&#128202; Dashboard</div>
      </div>`;
  }

  // --- Buttons (normal + hover, primary + outline) ---
  const btnBox = document.getElementById('preview_buttons');
  if (btnBox) {
    const style = v('theme_buttonStyle');
    const from = v('theme_buttonFrom'), to = style === 'solid' ? from : v('theme_buttonTo');
    const text = v('theme_buttonText');
    const hFrom = v('theme_buttonHoverFrom'), hTo = style === 'solid' ? hFrom : v('theme_buttonHoverTo');
    const outText = v('theme_outlineText'), outBorder = v('theme_outlineBorder');
    const outHoverBg = v('theme_outlineHoverBg'), outHoverText = v('theme_outlineHoverText');
    btnBox.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
        <button type="button" disabled style="pointer-events:none;padding:10px 18px;border:none;border-radius:8px;color:${text};font-weight:700;font-size:13px;background:${gradientCss_(style, from, to)};">Save &amp; Generate Bill</button>
        <button type="button" disabled style="pointer-events:none;padding:10px 18px;border:none;border-radius:8px;color:${text};font-weight:700;font-size:13px;background:${gradientCss_(style, hFrom, hTo)};">on hover</button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px;">
        <button type="button" disabled style="pointer-events:none;padding:9px 16px;border-radius:8px;font-weight:700;font-size:13px;background:transparent;color:${outText};border:1.5px solid ${outBorder};">&#8635; Refresh</button>
        <button type="button" disabled style="pointer-events:none;padding:9px 16px;border-radius:8px;font-weight:700;font-size:13px;background:${outHoverBg};color:${outHoverText};border:1.5px solid ${outHoverText};">on hover</button>
      </div>`;
  }

  // --- Bill header + typography + layout ---
  const billBox = document.getElementById('preview_billHeader');
  if (billBox) {
    const color = v('theme_billHeader');
    const font = v('theme_billFont') || "Georgia, 'Times New Roman', Times, serif";
    const logoW = Math.max(20, Number(v('theme_billLogoWidth')) || 130);
    const logoH = Math.max(20, Number(v('theme_billLogoHeight')) || 56);
    const nameStyle = 'font-weight:' + (checked('theme_billNameBold') ? '800' : '400') +
      ';font-style:' + (checked('theme_billNameItalic') ? 'italic' : 'normal') +
      ';text-decoration:' + (checked('theme_billNameUnderline') ? 'underline' : 'none') + ';';
    const infoStyle = 'font-weight:' + (checked('theme_billInfoBold') ? '700' : '400') +
      ';font-style:' + (checked('theme_billInfoItalic') ? 'italic' : 'normal') +
      ';text-decoration:' + (checked('theme_billInfoUnderline') ? 'underline' : 'none') + ';';
    const layout = v('theme_billLayout') || 'logo-side';
    // Scaled down to fit the preview box while keeping the true aspect ratio.
    const scale = Math.min(1, 64 / logoW, 44 / logoH);
    const logoBadge = `<div style="width:${Math.round(logoW * scale)}px;height:${Math.round(logoH * scale)}px;border-radius:4px;background:#fff;border:1px dashed ${color};display:flex;align-items:center;justify-content:center;font-size:9px;color:${color};flex-shrink:0;">LOGO</div>`;
    const st = state.settings || {};
    const sampleId = (st.BillIdPrefix || 'KLG-CBE') + '-000001';
    const nameBlock = `<div style="${nameStyle}font-family:${font};font-size:16px;color:${color};">${escapeHtml(st.CompanyName || 'Kovai Lakshmi Grinders')}</div><div style="${infoStyle}font-family:${font};font-size:10.5px;color:var(--ink);opacity:.85;margin-top:2px;">${escapeHtml(String(st.Address || 'Bharathiyar Rd, P N Palayam, Coimbatore').split('\n')[0])}</div>`;
    billBox.innerHTML = layout === 'logo-top'
      ? `<div style="display:flex;justify-content:space-between;align-items:flex-start;">${logoBadge}<div style="font-weight:800;font-size:14px;letter-spacing:1px;color:${color};font-family:${font};">${sampleId}</div></div><div style="margin-top:6px;">${nameBlock}</div>`
      : `<div style="display:flex;gap:10px;align-items:flex-start;">${logoBadge}<div style="flex:1;">${nameBlock}</div><div style="font-weight:800;font-size:14px;letter-spacing:1px;color:${color};font-family:${font};">${sampleId}</div></div>`;
  }

  // --- Text & backgrounds (the "real" combined preview + contrast check) ---
  const tbBox = document.getElementById('preview_textBg');
  const tbWarning = document.getElementById('preview_textBg_warning');
  if (tbBox) {
    const heading = v('theme_heading'), muted = v('theme_muted'), surface = v('theme_surface'), bg = v('theme_bg'), border = v('theme_border');
    tbBox.innerHTML = `
      <div style="background:${bg};border-radius:8px;padding:14px;">
        <div style="background:${surface};border:1px solid ${border};border-radius:8px;padding:12px 14px;">
          <div style="font-weight:800;font-size:14px;color:${heading};margin-bottom:4px;">Grinder - 750W</div>
          <div style="font-size:12px;color:${muted};">Qty: 2 &middot; \u20B9 3,000.00 each</div>
        </div>
      </div>`;
    if (tbWarning) {
      const warnings = [];
      const headingRatio = contrastRatio_(heading, surface);
      const mutedRatio = contrastRatio_(muted, surface);
      if (headingRatio < 3) warnings.push('Heading text is hard to read against the Card Background you picked.');
      if (mutedRatio < 2.2) warnings.push('Muted/Secondary text is hard to read against the Card Background you picked.');
      if (warnings.length) {
        tbWarning.textContent = '\u26A0\uFE0F ' + warnings.join(' ');
        tbWarning.classList.add('show');
      } else {
        tbWarning.classList.remove('show');
      }
    }
  }

  // --- Login screen ---
  const loginBox = document.getElementById('preview_loginScreen');
  if (loginBox) {
    const style = v('theme_loginBgStyle');
    const from = v('theme_loginBgFrom'), to = style === 'solid' ? from : v('theme_loginBgTo');
    const cardBg = v('theme_loginCardBg'), headingC = v('theme_loginHeading'), textC = v('theme_loginText');
    loginBox.innerHTML = `
      <div style="border-radius:10px;overflow:hidden;background:${gradientCss_(style, from, to)};padding:22px 14px;display:flex;justify-content:center;">
        <div style="background:${cardBg};border-radius:8px;padding:14px 18px;text-align:center;width:150px;box-shadow:var(--shadow-sm);">
          <div style="width:34px;height:34px;border-radius:50%;background:${gradientCss_(style, from, to)};margin:0 auto 8px;"></div>
          <div style="font-weight:800;font-size:12px;color:${headingC};">${escapeHtml((state.settings || {}).CompanyName || 'Kovai Lakshmi Grinders')}</div>
          <div style="font-size:9.5px;color:${textC};margin-top:2px;">Billing System</div>
        </div>
      </div>`;
  }

  // --- Page & section headings ---
  const headingBox = document.getElementById('preview_headings');
  if (headingBox) {
    const pageH = v('theme_pageHeading'), pageSub = v('theme_pageSubheading'), sectionH = v('theme_sectionHeading');
    headingBox.innerHTML = `
      <div style="font-weight:800;font-size:17px;color:${pageH};">Create Bill</div>
      <div style="font-size:12px;color:${pageSub};margin:2px 0 12px;">Add products, review the live preview, and save.</div>
      <div style="font-weight:800;font-size:12.5px;text-transform:uppercase;letter-spacing:.4px;color:${sectionH};">Products</div>`;
  }

  // --- Tabs (Admin Settings tabs / Reports tabs) ---
  const tabsBox = document.getElementById('preview_tabs');
  if (tabsBox) {
    const style = v('theme_tabIndicatorStyle');
    const from = v('theme_tabIndicatorFrom'), to = style === 'solid' ? from : v('theme_tabIndicatorTo');
    const activeText = v('theme_tabActiveText'), inactiveText = v('theme_tabInactiveText');
    tabsBox.innerHTML = `
      <div style="display:flex;gap:14px;border-bottom:1px solid var(--line);">
        <div style="padding:7px 2px;font-size:12px;font-weight:700;color:${activeText};border-bottom:2.5px solid;border-image:${gradientCss_(style, from, to)} 1;">Billers</div>
        <div style="padding:7px 2px;font-size:12px;font-weight:600;color:${inactiveText};">Shop Details</div>
        <div style="padding:7px 2px;font-size:12px;font-weight:600;color:${inactiveText};">Theme</div>
      </div>`;
  }

  // --- Find/Edit gate box ---
  const gateBox = document.getElementById('preview_gate');
  if (gateBox) {
    const bg = v('theme_gateBg'), border = v('theme_gateBorder'), title = v('theme_gateTitle');
    gateBox.innerHTML = `
      <div style="background:${bg};border:1.5px dashed ${border};border-radius:8px;padding:10px 12px;">
        <div style="font-weight:700;font-size:12px;color:${title};">&#128274; Super Admin - Edit This Bill</div>
      </div>`;
  }

  // --- Charts (up to 12 colors) ---
  const chartBox = document.getElementById('preview_charts');
  if (chartBox) {
    const heights = [55, 85, 40, 70, 30, 60, 48, 90, 35, 65, 50, 78];
    const count = document.getElementById('theme_chart11') ? 12 : 6;
    const swatches = Array.from({ length: count }, (_, i) => v('theme_chart' + i)).filter(Boolean);
    chartBox.innerHTML = `
      <div style="display:flex;align-items:flex-end;gap:5px;height:90px;flex-wrap:wrap;">
        ${swatches.map((c, i) => `<div style="width:13px;height:${heights[i % heights.length]}%;background:${c};border-radius:3px 3px 0 0;"></div>`).join('')}
      </div>`;
  }

  // --- KPI / number cards (Dashboard + Inventory reuse chart colors 1-4) ---
  const kpiBox = document.getElementById('preview_kpi');
  if (kpiBox) {
    const kpiColors = [0, 1, 2, 3].map(i => v('theme_chart' + i)).filter(Boolean);
    kpiBox.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${kpiColors.map(c => `<div style="width:64px;padding:10px 8px;border-radius:8px;background:linear-gradient(155deg, ${lightenHex_(c, 0.85)} 0%, #fff 62%);border:1px solid ${lightenHex_(c, 0.85)};">
          <div style="width:20px;height:20px;border-radius:6px;background:${c};margin-bottom:6px;"></div>
          <div style="font-weight:800;font-size:14px;color:${c};">128</div>
        </div>`).join('')}
      </div>`;
  }
}

function populateBillerDropdown() {
  const sel = document.getElementById('f_billerId');
  sel.innerHTML = '<option value="">Select biller...</option>';
  state.billers.forEach(b => {
    const opt = document.createElement('option');
    opt.value = b.billerId; opt.textContent = b.billerId + ' - ' + b.name;
    sel.appendChild(opt);
  });
}

// -------------------------------------------------------------------------
// 6b. ROLE / SESSION - Super Admin sees everything; a Biller who logs in
//     with their own ID+password only gets Create Bill (plus Find/Edit Bill
//     and the Tax/Bank toggles if the super admin has granted them).
// -------------------------------------------------------------------------
// Who is logged in and what they may do comes from the SERVER on every
// bootstrap (r.me) - read live from the Billers sheet there. Nothing about
// the role or permissions is stored in the browser, so editing browser
// storage can't unlock anything (and the server re-checks every action anyway).
const PERM_KEYS_ = ['canAccessTax', 'canAccessBank', 'canAccessFindEdit', 'canAccessStockView', 'canAccessStockEdit',
  'canAccessReportDownload', 'canAccessDiscount', 'canAccessDashboard', 'canAccessLetterpad', 'canAccessIncompleteBills'];
function loadSessionRole_(me) {
  if (!me) return;
  state.session.role = me.role === 'admin' ? 'admin' : 'biller';
  state.session.billerId = me.billerId || '';
  state.session.billerName = me.billerName || '';
  PERM_KEYS_.forEach(k => { state.session[k] = !!me[k]; });
  document.getElementById('whoAmI').textContent = me.displayName || (state.session.role === 'admin' ? 'Super Admin' : me.billerName);
}

// True if the signed-in user is allowed to see the Inventory menu at all
// (Super Admin always can; a biller needs either the View or Edit toggle).
function canSeeInventoryMenu_() {
  if (state.session.role !== 'biller') return true;
  return state.session.canAccessStockView || state.session.canAccessStockEdit;
}
// True if the signed-in user is allowed to change stock values.
function canEditInventory_() {
  if (state.session.role !== 'biller') return true;
  return state.session.canAccessStockEdit;
}
// True if the signed-in user is allowed to download reports as Excel.
// Reports themselves stay visible to everyone (see REPORTS section below) -
// this only gates the Download Excel button. Super Admin always has it.
function canDownloadReports_() {
  if (state.session.role !== 'biller') return true;
  return !!state.session.canAccessReportDownload;
}
// True if the signed-in user is allowed to see the Dashboard menu.
function canSeeDashboardMenu_() {
  if (state.session.role !== 'biller') return true;
  return !!state.session.canAccessDashboard;
}
// True if the signed-in user is allowed to see the Letterpad menu. Super
// Admin always can; a biller needs their own Letterpad toggle. Nothing on
// the Letterpad is ever sent to the server, so unlike Tax/Bank/Discount
// there is no second, server-side enforcement to mirror this - hiding the
// menu IS the whole permission.
function canSeeLetterpadMenu_() {
  if (state.session.role !== 'biller') return true;
  return !!state.session.canAccessLetterpad;
}
function canSeeIncompleteMenu_() {
  if (state.session.role !== 'biller') return true;
  // Default true when field is missing (older sessions / billers before migration).
  return state.session.canAccessIncompleteBills !== false;
}
// True if discounts can be used at all right now - needs BOTH the admin's
// master "Show Discount Option" switch in Settings AND this specific
// biller's own Discount access toggle. Super Admin can always use it as
// long as the master switch is on.
function canUseDiscount_() {
  if (state.settings.ShowDiscountOption === false) return false;
  if (state.session.role !== 'biller') return true;
  return !!state.session.canAccessDiscount;
}

function setToggleState_(btnId, labelId, on) {
  const btn = document.getElementById(btnId);
  const label = document.getElementById(labelId);
  if (!btn) return;
  btn.classList.toggle('on', !!on);
  if (label) label.textContent = on ? 'Shown' : 'Hidden';
}

// Shows/hides the per-bill Tax/Bank toggle rows on the Create Bill form so
// they always match the admin's current ShowTaxOnBill/ShowBankDetails
// settings (and, for billers, their individual access flags). Pulled out of
// applyRoleToUI so it can also be re-run right after Admin Settings are
// saved, without re-running the rest of applyRoleToUI's nav/role setup or
// resetting toggles on a bill already in progress.
function refreshBillToggleVisibility_() {
  const taxField = document.getElementById('billTaxToggleField');
  const bankField = document.getElementById('billBankToggleField');
  if (!taxField || !bankField) return;
  if (state.session.role === 'biller') {
    taxField.style.display = (state.session.canAccessTax && state.settings.ShowTaxOnBill !== false) ? '' : 'none';
    bankField.style.display = (state.session.canAccessBank && state.settings.ShowBankDetails !== false) ? '' : 'none';
  } else {
    taxField.style.display = state.settings.ShowTaxOnBill !== false ? '' : 'none';
    bankField.style.display = state.settings.ShowBankDetails !== false ? '' : 'none';
  }
}

function applyRoleToUI() {
  const role = state.session.role;
  const navDash = document.querySelector('.nav-item[data-view="dashboard"]');
  const navLookup = document.querySelector('.nav-item[data-view="lookup"]');
  const navAdmin = document.querySelector('.nav-item[data-view="admin"]');
  const navInventory = document.querySelector('.nav-item[data-view="inventory"]');
  const navLetterpad = document.querySelector('.nav-item[data-view="letterpad"]');
  const navIncomplete = document.querySelector('.nav-item[data-view="incomplete"]');
  const navCancelled = document.querySelector('.nav-item[data-view="cancelled"]');
  const reportDownloadBtn = document.getElementById('reportDownloadBtn');
  if (reportDownloadBtn) reportDownloadBtn.style.display = canDownloadReports_() ? '' : 'none';

  if (role === 'biller') {
    if (navDash) navDash.style.display = canSeeDashboardMenu_() ? '' : 'none';
    if (navAdmin) navAdmin.style.display = 'none';
    if (navLookup) navLookup.style.display = state.session.canAccessFindEdit ? '' : 'none';
    if (navInventory) navInventory.style.display = canSeeInventoryMenu_() ? '' : 'none';
    if (navLetterpad) navLetterpad.style.display = canSeeLetterpadMenu_() ? '' : 'none';
    if (navIncomplete) navIncomplete.style.display = canSeeIncompleteMenu_() ? '' : 'none';
    if (navCancelled) navCancelled.style.display = canSeeIncompleteMenu_() ? '' : 'none';

    document.getElementById('billerAuthFields').style.display = 'none';
    document.getElementById('billerLockedField').style.display = '';
    document.getElementById('billerLockedText').value = state.session.billerId + ' - ' + state.session.billerName;

    refreshBillToggleVisibility_();
    document.getElementById('billDiscountToggleField').style.display = canUseDiscount_() ? '' : 'none';

    // Guard against a stale tab landing on a now-restricted view after reload.
    const activeBtn = document.querySelector('.nav-item.active');
    const activeView = activeBtn ? activeBtn.dataset.view : 'billing';
    const blocked = (activeView === 'dashboard' && !canSeeDashboardMenu_()) || activeView === 'admin' ||
      (activeView === 'lookup' && !state.session.canAccessFindEdit) ||
      (activeView === 'inventory' && !canSeeInventoryMenu_()) ||
      (activeView === 'letterpad' && !canSeeLetterpadMenu_()) ||
      (activeView === 'incomplete' && !canSeeIncompleteMenu_()) ||
      (activeView === 'cancelled' && !canSeeIncompleteMenu_());
    if (blocked) {
      document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
      document.querySelector('.nav-item[data-view="billing"]').classList.add('active');
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      document.getElementById('view-billing').classList.add('active');
    }
  } else {
    if (navDash) navDash.style.display = '';
    if (navAdmin) navAdmin.style.display = '';
    if (navLookup) navLookup.style.display = '';
    if (navInventory) navInventory.style.display = '';
    if (navLetterpad) navLetterpad.style.display = '';
    if (navIncomplete) navIncomplete.style.display = '';
    if (navCancelled) navCancelled.style.display = '';

    document.getElementById('billerAuthFields').style.display = 'contents';
    document.getElementById('billerLockedField').style.display = 'none';

    refreshBillToggleVisibility_();
    document.getElementById('billDiscountToggleField').style.display = canUseDiscount_() ? '' : 'none';
  }

  // Tax and Discount default OFF on every bill - deliberately NOT inherited
  // from the admin's global settings. Each is asked for, per bill, only to
  // whoever has access. Bank details keep their old "on by default,
  // toggle to hide" behaviour, since that was never the issue raised.
  setToggleState_('f_showTaxToggle', 'f_showTaxLabel', false);
  setToggleState_('f_showBankToggle', 'f_showBankLabel', state.settings.ShowBankDetails !== false);
  setToggleState_('f_showDiscountToggle', 'f_showDiscountLabel', false);
  toggleDiscountFieldsVisibility_(false);
  renderPreview();
}

document.getElementById('f_showTaxToggle').addEventListener('click', () => {
  setToggleState_('f_showTaxToggle', 'f_showTaxLabel', !document.getElementById('f_showTaxToggle').classList.contains('on'));
  renderPreview();
});
document.getElementById('f_showBankToggle').addEventListener('click', () => {
  setToggleState_('f_showBankToggle', 'f_showBankLabel', !document.getElementById('f_showBankToggle').classList.contains('on'));
  renderPreview();
});
document.getElementById('f_showDiscountToggle').addEventListener('click', () => {
  const nowOn = !document.getElementById('f_showDiscountToggle').classList.contains('on');
  setToggleState_('f_showDiscountToggle', 'f_showDiscountLabel', nowOn);
  toggleDiscountFieldsVisibility_(nowOn);
  if (!nowOn) {
    // Switching discount off again clears any values already entered, so
    // nothing lingers half-applied if the biller changes their mind.
    document.getElementById('f_totalDiscountPct').value = '';
    document.querySelectorAll('.row-discount').forEach(inp => { inp.value = ''; });
  }
  renderPreview();
});

// Shows/hides every per-item discount cell plus the bill-level discount
// field in one place - called on toggle click and on initial render.
function toggleDiscountFieldsVisibility_(show) {
  document.querySelectorAll('.row-discount-wrap').forEach(el => { el.style.display = show ? '' : 'none'; });
  const totalDiscWrap = document.getElementById('f_totalDiscountWrap');
  if (totalDiscWrap) totalDiscWrap.style.display = show ? '' : 'none';
}

// -------------------------------------------------------------------------
// 7. PRODUCT ROWS
// -------------------------------------------------------------------------
let rowCounter = 0;
function addProductRow() {
  rowCounter++;
  const id = 'row_' + rowCounter;
  const wrap = document.createElement('div');
  wrap.className = 'product-row';
  wrap.id = id;

  const optionsHtml = state.products.map(p =>
    `<option value="${escapeHtml(p.name)}" data-price="${p.defaultPrice}">${escapeHtml(p.name)}</option>`
  ).join('');

  wrap.innerHTML = `
    <div class="autocomplete-wrap">
      <div class="row-label-line">
        <span class="mini-label">Product</span>
        <span class="row-stock-badge"></span>
      </div>
      <input type="text" class="row-product-input" placeholder="Type product name..." autocomplete="off">
      <div class="row-product-dropdown"></div>
    </div>
    <div>
      <span class="mini-label">Price (₹)</span>
      <input type="number" class="row-price" min="0" step="0.01" value="0">
    </div>
    <div>
      <span class="mini-label">Qty</span>
      <input type="number" class="row-qty" min="1" step="1" value="1">
    </div>
    <div class="row-discount-wrap" style="display:none;">
      <span class="mini-label">Discount %</span>
      <input type="number" class="row-discount" min="0" max="100" step="0.01" value="0" placeholder="0">
    </div>
    <div>
      <span class="mini-label">Line Total</span>
      <div class="line-total">₹0.00</div>
    </div>
    <button class="remove-row" title="Remove">✕</button>
  `;
  document.getElementById('productRows').appendChild(wrap);
  decorateInputs_(wrap);

  const nameInput = wrap.querySelector('.row-product-input');
  const dropdown = wrap.querySelector('.row-product-dropdown');
  const priceInput = wrap.querySelector('.row-price');
  const qtyInput = wrap.querySelector('.row-qty');
  const discountInput = wrap.querySelector('.row-discount');
  const lineTotalEl = wrap.querySelector('.line-total');
  const removeBtn = wrap.querySelector('.remove-row');

  // A freshly added row respects whatever the discount toggle is currently
  // set to (so adding a new product line mid-bill doesn't reset it back to hidden).
  const discountToggleOn = document.getElementById('f_showDiscountToggle').classList.contains('on');
  wrap.querySelector('.row-discount-wrap').style.display = discountToggleOn ? '' : 'none';

  function openDropdown(query) {
    const q = query.trim().toLowerCase();
    // Only ACTIVE services are offered while billing. (state.products can
    // also hold inactive ones once Inventory/Admin has loaded the full list.)
    const matches = state.products.filter(p => p.active !== false && String(p.name).toLowerCase().includes(q));
    let html = '';

    if (!q) {
      html = matches.map(p => `<div class="dropdown-item" data-name="${escapeHtml(p.name)}" data-price="${p.defaultPrice}">${escapeHtml(p.name)}</div>`).join('');
    } else {
      html = matches.map(p => `<div class="dropdown-item" data-name="${escapeHtml(p.name)}" data-price="${p.defaultPrice}">${escapeHtml(p.name)}</div>`).join('');
      // Compared against ALL products, so an inactive one is never offered
      // to be "added" again as a duplicate.
      const exactMatch = state.products.some(p => String(p.name).trim().toLowerCase() === q);
      if (!exactMatch) {
        html += `<div class="dropdown-item add-new" data-newname="${escapeHtml(query.trim())}">+ Add "${escapeHtml(query.trim())}" to product list</div>`;
      }
    }

    if (!html) html = '<div class="dropdown-item no-match">No products found</div>';
    dropdown.innerHTML = html;
    dropdown.classList.add('show');
  }

  function closeDropdown() { dropdown.classList.remove('show'); }

  nameInput.addEventListener('focus', () => openDropdown(nameInput.value));
  nameInput.addEventListener('input', () => openDropdown(nameInput.value));
  nameInput.addEventListener('input', refreshAllStockBadges);

  nameInput.addEventListener('blur', () => setTimeout(closeDropdown, 150));

  dropdown.addEventListener('mousedown', async (e) => {
    const item = e.target.closest('.dropdown-item');
    if (!item) return;

    if (item.classList.contains('add-new')) {
      const check = vProductName_(item.dataset.newname, 'Product name');
      if (check.error) { setFieldError_(nameInput, check.error); toast(check.error, 'error'); closeDropdown(); return; }
      const newName = check.value;
      const r = await apiPost('addProduct', { name: newName, defaultPrice: 0 });
      if (r.ok) {
        state.products.push({ id: r.productId, name: newName, defaultPrice: 0, active: true, stock: null, lowStockThreshold: 5 });
        toast('Product added to the list', 'success');
        nameInput.value = newName;
        priceInput.value = 0;
        closeDropdown();
        recalcRow();
        refreshAllStockBadges();
      } else {
        toast(r.error || 'Failed to add product', 'error');
      }
      return;
    }

    if (item.classList.contains('no-match')) return;

    nameInput.value = item.dataset.name;
    if (item.dataset.price) priceInput.value = item.dataset.price;
    closeDropdown();
    recalcRow();
    refreshAllStockBadges();
  });

  priceInput.addEventListener('input', recalcRow);
  qtyInput.addEventListener('input', recalcRow);
  qtyInput.addEventListener('input', refreshAllStockBadges);
  discountInput.addEventListener('input', recalcRow);
  removeBtn.addEventListener('click', () => { wrap.remove(); recalcTotals(); renderPreview(); refreshAllStockBadges(); });


  function recalcRow() {
    const gross = (Number(priceInput.value) || 0) * (Number(qtyInput.value) || 0);
    const discPct = Math.min(100, Math.max(0, Number(discountInput.value) || 0));
    const total = gross - (gross * discPct / 100);
    lineTotalEl.textContent = formatMoney(total);
    recalcTotals();
    renderPreview();
  }

  refreshAllStockBadges();
}
document.getElementById('addRowBtn').addEventListener('click', addProductRow);

// -------------------------------------------------------------------------
// 7b. LIVE STOCK BADGE (billing screen) - shows "X in stock" next to each
//     product row and updates it *before* the bill is saved, so the biller
//     can see availability drop live as they type quantities. This is a
//     client-side preview only; the real stock number in the sheet is only
//     touched when the bill is actually saved (see saveBill()).
// -------------------------------------------------------------------------
function findProductByName_(name) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return null;
  return state.products.find(p => String(p.name).trim().toLowerCase() === q) || null;
}

function refreshAllStockBadges() {
  const rows = document.querySelectorAll('#productRows .product-row');
  if (!rows.length) return;

  // Sum up requested qty per product name across every row first, since two
  // rows can reference the same product and both need to see the combined
  // draw against stock, not just their own qty.
  const requestedByName = {};
  rows.forEach(row => {
    const name = row.querySelector('.row-product-input').value.trim();
    const qty = Number(row.querySelector('.row-qty').value) || 0;
    if (!name) return;
    const key = name.toLowerCase();
    requestedByName[key] = (requestedByName[key] || 0) + qty;
  });

  rows.forEach(row => {
    const badge = row.querySelector('.row-stock-badge');
    const name = row.querySelector('.row-product-input').value.trim();
    if (!badge) return;
    if (!name) { badge.className = 'row-stock-badge'; badge.textContent = ''; return; }

    const product = findProductByName_(name);
    if (!product || product.stock === null || product.stock === undefined) {
      badge.className = 'row-stock-badge show na';
      badge.textContent = 'Not tracked';
      return;
    }

    const requested = requestedByName[name.toLowerCase()] || 0;
    const remaining = product.stock - requested;
    badge.classList.add('show');
    if (remaining < 0) {
      badge.className = 'row-stock-badge show out';
      badge.textContent = 'Only ' + product.stock + ' in stock (short by ' + Math.abs(remaining) + ')';
    } else if (remaining === 0) {
      badge.className = 'row-stock-badge show out';
      badge.textContent = 'Last ' + product.stock + ' - will be 0 after this bill';
    } else if (remaining <= (product.lowStockThreshold != null ? product.lowStockThreshold : 5)) {
      badge.className = 'row-stock-badge show low';
      badge.textContent = remaining + ' left after this bill';
    } else {
      badge.className = 'row-stock-badge show ok';
      badge.textContent = product.stock + ' in stock';
    }
  });
}

document.getElementById('newProductBtn').addEventListener('click', async () => {
  const rawName = prompt('New product name:');
  if (rawName === null || !rawName.trim()) return;
  const nameCheck = vProductName_(rawName, 'Product name');
  if (nameCheck.error) { toast(nameCheck.error, 'error'); return; }
  const name = nameCheck.value;
  if (findProductByName_(name)) { toast('"' + name + '" is already in the list.', 'error'); return; }
  const rawPrice = prompt('Default price for "' + name + '" (₹):', '0');
  if (rawPrice === null) return;
  const priceCheck = vMoney_(String(rawPrice).trim().replace(/[₹,\s]/g, ''), 'Default price', false);
  if (priceCheck.error) { toast(priceCheck.error, 'error'); return; }
  const r = await apiPost('addProduct', { name, defaultPrice: priceCheck.value });
  if (r.ok) {
    state.products.push({ id: r.productId, name, defaultPrice: priceCheck.value, active: true, stock: null, lowStockThreshold: 5 });
    toast('Product added to the permanent list', 'success');
  } else {
    toast(r.error || 'Failed to add product', 'error');
  }
});

function getLineItems() {
  const discountsOn = document.getElementById('f_showDiscountToggle').classList.contains('on');
  const items = [];
  document.querySelectorAll('#productRows .product-row').forEach(row => {
    const name = row.querySelector('.row-product-input').value.trim();
    const price = Number(row.querySelector('.row-price').value) || 0;
    const qty = Number(row.querySelector('.row-qty').value) || 0;
    const discInput = row.querySelector('.row-discount');
    const discountPercent = (discountsOn && discInput) ? Math.min(100, Math.max(0, Number(discInput.value) || 0)) : 0;
    if (name && qty > 0) items.push({ name, price, qty, discountPercent });
  });
  return items;
}

// The bill-level "additional discount" %, applied on top of any per-item
// discounts - 0 whenever the discount toggle is off, regardless of what's
// sitting in the input (so switching the toggle off always means "no
// discount", not "whatever was last typed there").
function getBillLevelDiscountPct_() {
  const discountsOn = document.getElementById('f_showDiscountToggle').classList.contains('on');
  if (!discountsOn) return 0;
  const el = document.getElementById('f_totalDiscountPct');
  return el ? Math.min(100, Math.max(0, Number(el.value) || 0)) : 0;
}

function recalcTotals() {
  const items = getLineItems();
  const taxOverride = getToggleOverrideForPreview_('billTaxToggleField', 'f_showTaxToggle');
  const totalDiscPct = getBillLevelDiscountPct_();
  const totals = computeBillTotals(items, totalDiscPct, taxOverride);
  document.getElementById('totalQty').textContent = totals.items.reduce((s, i) => s + i.qty, 0);
  document.getElementById('totalAmount').textContent = formatMoney(totals.grandTotal);
  return totals;
}
document.getElementById('f_totalDiscountPct') && document.getElementById('f_totalDiscountPct').addEventListener('input', () => { recalcTotals(); renderPreview(); });

// -------------------------------------------------------------------------
// 8. CUSTOMER AUTO-MATCH
// -------------------------------------------------------------------------
// A customer = PHONE + NAME together. The same number with a different name
// (e.g. a child on a parent's number) is a different customer and gets its
// own Customer ID. Two ways to reach an existing customer:
//   1. Type just the phone number - everyone registered on it is listed
//      under the Phone field; tap the one this bill is for.
//   2. Type phone + name - matched automatically when you leave the field.
let custLookupTimer = null;
let lastCustLookupKey_ = '';
let matchedKey_ = '';

// "9876543210|ramesh kumar" - phone normalised to 10 digits, name compared
// ignoring capitals and extra spaces (same rule as the server).
function currentCustLookupKey_() {
  const phone = normalizeMobile_(document.getElementById('f_phone').value);
  const name = vLine_(document.getElementById('f_customerName').value).toLowerCase();
  return phone + '|' + name;
}
function isValidMobile_(d) { return /^[6-9]\d{9}$/.test(d); }

// =========================================================================
// 8a. CUSTOMERS ON THIS NUMBER - the picker under the Phone field.
//
// As soon as a complete 10-digit number is typed, the list appears at once
// from the customer list already loaded on this screen, then refreshes from
// the server a moment later - so a customer another biller added a minute
// ago shows up too. Nothing is saved by picking; it only fills the form.
// =========================================================================
const phonePick_ = { phone: '', customers: [], synced: false, seq: 0, timer: null };

// Quick list from what's already loaded (id + name only - the email and
// address arrive with the server refresh).
function localCustomersForPhone_(phone) {
  return (state.customers || [])
    .filter(c => c && c.id && normalizeMobile_(c.phone) === phone)
    .map(c => ({ customerId: String(c.id), name: vLine_(c.name), phone: phone, partial: true }));
}

// '2026-10-12' -> '12 Oct 2026' (fixed English months, same on every device).
const SHORT_MONTHS_ = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDate_(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Number(m[3]) + ' ' + SHORT_MONTHS_[Number(m[2]) - 1] + ' ' + m[1] : String(ymd || '');
}

function hidePhoneCustomerList_() {
  clearTimeout(phonePick_.timer);
  phonePick_.phone = ''; phonePick_.customers = []; phonePick_.synced = false; phonePick_.seq++;
  const box = document.getElementById('phoneCustomerList');
  box.hidden = true;
  box.textContent = '';
  syncPhoneTip_();
}

// The "just enter the phone number" tip is for discovery - while the list
// is open it explains itself, so the tip steps aside to keep things tidy.
function syncPhoneTip_() {
  const tip = document.getElementById('phoneLookupTip');
  if (tip) tip.hidden = !document.getElementById('phoneCustomerList').hidden;
}

// Runs (debounced) whenever the phone number changes.
function refreshPhoneCustomerList_() {
  const phone = normalizeMobile_(document.getElementById('f_phone').value);
  if (!isValidMobile_(phone)) { hidePhoneCustomerList_(); return; }
  if (phone === phonePick_.phone) { renderPhoneCustomerList_(); return; } // already showing this number
  phonePick_.phone = phone;
  phonePick_.customers = localCustomersForPhone_(phone);
  phonePick_.synced = false;
  renderPhoneCustomerList_();
  loadPhoneCustomersFromServer_(phone);
}

async function loadPhoneCustomersFromServer_(phone) {
  const seq = ++phonePick_.seq;
  let r = null;
  try { r = await apiGet('findCustomer', { phone: phone, name: '' }); } catch (e) { r = null; }
  // The number may have changed while this was in flight - ignore old answers.
  if (seq !== phonePick_.seq || phone !== phonePick_.phone) return;
  // An older backend (Code.gs not yet redeployed) doesn't send `customers` -
  // the quick list stays, so the screen still works, just without refresh.
  if (r && r.ok && Array.isArray(r.onPhone)) applyServerCustomers_(phone, r.onPhone);
  phonePick_.synced = true;
  renderPhoneCustomerList_();
}

// Takes the server's (authoritative) list. If a customer was already picked
// from the quick list, their email/address are filled in now - but only
// into boxes that are still empty, never over something typed meanwhile.
function applyServerCustomers_(phone, customers) {
  if (phone !== phonePick_.phone) return;
  phonePick_.customers = customers.map(c => Object.assign({}, c, { customerId: String(c.customerId), name: vLine_(c.name) }));
  const pickedId = document.getElementById('f_customerId').value;
  const picked = pickedId && phonePick_.customers.find(c => c.customerId === pickedId);
  if (picked && currentCustLookupKey_() === matchedKey_) {
    ['email', 'address', 'deliveryAddress', 'companyName', 'customerGstin'].forEach(k => {
      const el = document.getElementById('f_' + k);
      if (el && !el.value.trim() && picked[k]) el.value = picked[k];
    });
    renderPreview();
  }
}

function renderPhoneCustomerList_() {
  const box = document.getElementById('phoneCustomerList');
  const phone = phonePick_.phone;
  box.textContent = '';
  if (!phone) { box.hidden = true; syncPhoneTip_(); return; }
  const list = phonePick_.customers;
  const selectedId = document.getElementById('f_customerId').value;

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'customer-pick-empty';
    empty.textContent = phonePick_.synced
      ? 'No customer registered on this number yet - enter the name to add a new customer.'
      : 'Looking for customers on this number...';
    box.appendChild(empty);
    box.hidden = false;
    syncPhoneTip_();
    return;
  }

  const head = document.createElement('div');
  head.className = 'customer-pick-head';
  const title = document.createElement('span');
  title.textContent = list.length === 1
    ? '1 customer on this number - tap to bill for them:'
    : list.length + ' customers on this number - tap who this bill is for:';
  head.appendChild(title);
  if (!phonePick_.synced) {
    const sync = document.createElement('span');
    sync.className = 'pp-sync';
    sync.textContent = 'updating...';
    head.appendChild(sync);
  }
  box.appendChild(head);

  // Names are put in with textContent - never parsed as HTML.
  const listEl = document.createElement('div');
  listEl.className = 'customer-pick-list';
  listEl.setAttribute('role', 'listbox');
  listEl.setAttribute('aria-label', 'Customers on this phone number');
  list.forEach(c => {
    const isSel = selectedId && c.customerId === selectedId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'customer-pick-item' + (isSel ? ' selected' : '');
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
    const tick = document.createElement('span'); tick.className = 'pp-tick'; tick.textContent = isSel ? '✓' : '';
    const name = document.createElement('span'); name.className = 'pp-name'; name.textContent = c.name || '(no name)';
    // Last purchase helps tell customers apart. It arrives with the server
    // refresh (the instant list doesn't have it yet) - rows never re-order
    // when it lands, so a tap can't hit a row that just moved.
    if (c.lastVisit !== undefined) {
      const visit = document.createElement('span');
      visit.className = 'pp-visit';
      visit.textContent = c.lastVisit ? 'Last purchase ' + shortDate_(c.lastVisit) : 'No purchases yet';
      name.appendChild(visit);
    }
    const id = document.createElement('span'); id.className = 'pp-id'; id.textContent = c.customerId;
    btn.append(tick, name, id);
    btn.addEventListener('click', () => pickCustomerFromList_(c));
    listEl.appendChild(btn);
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'customer-pick-item pp-new';
  add.setAttribute('role', 'option');
  add.setAttribute('aria-selected', 'false');
  const plus = document.createElement('span'); plus.className = 'pp-tick'; plus.textContent = '+';
  const addLabel = document.createElement('span'); addLabel.className = 'pp-name';
  addLabel.textContent = 'New customer on this number (e.g. another person)';
  add.append(plus, addLabel);
  add.addEventListener('click', startNewCustomerOnPhone_);
  listEl.appendChild(add);
  box.appendChild(listEl);
  box.hidden = false;
  syncPhoneTip_();
}

// Fills email/address from a customer record. Kept exactly like the
// original auto-fill: a stored value replaces what's in the box; a blank
// stored value leaves the box as it is.
function fillCustomerDetails_(c) {
  if (!c || c.partial) return;
  document.getElementById('f_email').value = c.email || document.getElementById('f_email').value;
  document.getElementById('f_address').value = c.address || document.getElementById('f_address').value;
  document.getElementById('f_deliveryAddress').value = c.deliveryAddress || document.getElementById('f_deliveryAddress').value;
  document.getElementById('f_companyName').value = c.companyName || document.getElementById('f_companyName').value;
  document.getElementById('f_customerGstin').value = c.customerGstin || document.getElementById('f_customerGstin').value;
}

function setCustomerMatched_(c, how) {
  const nameEl = document.getElementById('f_customerName');
  nameEl.value = c.name;
  clearFieldError_(nameEl);
  clearFieldError_(document.getElementById('f_phone'));
  document.getElementById('f_customerId').value = c.customerId;
  fillCustomerDetails_(c);
  matchedKey_ = currentCustLookupKey_();
  lastCustLookupKey_ = matchedKey_; // no need to look the same customer up again on blur
  const hint = document.getElementById('custMatchHint');
  hint.textContent = (how === 'picked' ? 'Billing for existing customer ' : 'Existing customer matched and auto-filled: ') + c.customerId + '.';
  hint.style.color = 'var(--success)';
  renderPhoneCustomerList_();
  renderPreview();
}

function pickCustomerFromList_(c) { setCustomerMatched_(c, 'picked'); }

// "+ New customer on this number" - clears any picked customer and puts the
// cursor in the name box. A brand-new Customer ID is made on save.
function startNewCustomerOnPhone_() {
  const nameEl = document.getElementById('f_customerName');
  const idEl = document.getElementById('f_customerId');
  const typed = vLine_(nameEl.value).toLowerCase();
  // If the name box still holds a listed customer's name, clear it so the
  // new person's name is typed fresh (otherwise it would just re-match).
  if (idEl.value || phonePick_.customers.some(c => c.name.toLowerCase() === typed)) nameEl.value = '';
  idEl.value = '';
  matchedKey_ = '';
  lastCustLookupKey_ = '';
  const hint = document.getElementById('custMatchHint');
  hint.textContent = 'New customer on this number - type their name. A new Customer ID will be created on save.';
  hint.style.color = 'var(--muted)';
  renderPhoneCustomerList_();
  renderPreview();
  nameEl.focus();
}

// Keyboard: Down arrow from the Phone box jumps into the list; Up/Down move
// through it; Up from the first row (or Esc) goes back to the Phone box.
document.getElementById('f_phone').addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown') return;
  const first = document.querySelector('#phoneCustomerList .customer-pick-item');
  if (first) { e.preventDefault(); first.focus(); }
});
document.getElementById('phoneCustomerList').addEventListener('keydown', e => {
  const items = Array.from(document.querySelectorAll('#phoneCustomerList .customer-pick-item'));
  const i = items.indexOf(document.activeElement);
  if (i === -1) return;
  if (e.key === 'ArrowDown' && i < items.length - 1) { e.preventDefault(); items[i + 1].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? items[i - 1] : document.getElementById('f_phone')).focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); document.getElementById('f_phone').focus(); }
});

// =========================================================================
// 8b. Typing in Phone / Name
// =========================================================================
['f_phone', 'f_customerName'].forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener('blur', () => {
    clearTimeout(custLookupTimer);
    custLookupTimer = setTimeout(tryMatchCustomer, 250);
  });
  // The moment the phone OR the name stops being the one that was matched,
  // the auto-filled Customer ID no longer belongs to this person - clear it,
  // so a bill can never be saved against another person's ID.
  el.addEventListener('input', () => {
    const idEl = document.getElementById('f_customerId');
    if (!(currentCustLookupKey_() === matchedKey_ && idEl.value)) {
      if (idEl.value) { idEl.value = ''; renderPreview(); }
      matchedKey_ = '';
      lastCustLookupKey_ = '';
      document.getElementById('custMatchHint').textContent = '';
    }
    if (id === 'f_phone') {
      // Show / refresh the list shortly after typing pauses.
      clearTimeout(phonePick_.timer);
      phonePick_.timer = setTimeout(refreshPhoneCustomerList_, 250);
    } else if (phonePick_.phone) {
      renderPhoneCustomerList_(); // un-tick a customer whose name was just edited
    }
  });
});

async function tryMatchCustomer() {
  const phoneRaw = document.getElementById('f_phone').value.trim();
  const phone = normalizeMobile_(phoneRaw);
  const name = vLine_(document.getElementById('f_customerName').value);
  // Both are needed to identify a customer (just a phone number shows the
  // list instead - see 8a). A half-typed number can never match anyone.
  if (!isValidMobile_(phone) || name.length < 2) return;
  const key = currentCustLookupKey_();
  // Leaving the second field after a match used to fire the exact same
  // lookup again - skip a repeat of the last lookup.
  if (key === lastCustLookupKey_) return;
  lastCustLookupKey_ = key;
  const hint = document.getElementById('custMatchHint');
  try {
    const r = await apiGet('findCustomer', { phone, name });
    // The person may have kept typing while this was in flight - an answer
    // for an older phone/name must not overwrite the current form.
    if (currentCustLookupKey_() !== key) return;
    // The same answer carries the full list for this number - refresh it.
    if (r.ok && Array.isArray(r.onPhone) && phone === phonePick_.phone) {
      applyServerCustomers_(phone, r.onPhone);
      phonePick_.synced = true;
    }
    if (r.ok && r.found) {
      setCustomerMatched_(Object.assign({}, r.customer, { customerId: String(r.customer.customerId), name: vLine_(r.customer.name) }), 'matched');
      return;
    }
    if (r.ok) {
      document.getElementById('f_customerId').value = '';
      matchedKey_ = '';
      const others = Array.isArray(r.onPhone) ? r.onPhone : (r.samePhone || []);
      hint.textContent = others.length
        ? 'New customer on this number - a new Customer ID will be created on save. If it is someone already in the list under Phone, tap their name instead.'
        : 'New customer - a Customer ID will be created on save.';
      hint.style.color = 'var(--muted)';
      if (phonePick_.phone) renderPhoneCustomerList_();
    } else {
      lastCustLookupKey_ = ''; // let the next blur try again
    }
    renderPreview();
  } catch (e) { lastCustLookupKey_ = ''; /* silent - next blur retries */ }
}

// -------------------------------------------------------------------------
// 9. PAYMENT METHOD TOGGLE
// -------------------------------------------------------------------------
document.getElementById('f_paymentMethod').addEventListener('change', updatePaymentNote);
document.getElementById('f_billerId').addEventListener('change', () => renderPreview());
function updatePaymentNote() {
  const method = document.getElementById('f_paymentMethod').value;
  document.getElementById('cashNote').style.display = method === 'Cash' ? 'block' : 'none';
  document.getElementById('bankNote').style.display = method === 'Bank' ? 'block' : 'none';
  renderPreview();
}

// -------------------------------------------------------------------------
// 10. LIVE BILL PREVIEW
// -------------------------------------------------------------------------
['f_date', 'f_customerName', 'f_phone', 'f_email', 'f_address', 'f_deliveryAddress', 'f_paymentMethod', 'f_companyName', 'f_customerGstin', 'f_description']
  .forEach(id => document.getElementById(id).addEventListener('input', renderPreview));

// Every date/time shown in this app is the shop's IST time, not whatever
// timezone the viewing device happens to be set to. Reading the parts back
// out through Intl with timeZone:'Asia/Kolkata' guarantees that even if a
// laptop/phone's own clock or TZ setting is wrong (or someone opens this
// while traveling abroad), the bill's date/time is still correctly IST -
// this is more robust than new Date().getFullYear() etc, which silently
// use whatever timezone the device itself claims to be in.
function getISTParts_(d) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(d);
  const get = t => (parts.find(p => p.type === t) || {}).value || '00';
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

function formatBillDate(val) {
  if (!val) return '-';
  const str = String(val);
  // Already YYYY-MM-DD from date input
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  // ISO / Sheet datetime → IST calendar date (not the device's local date)
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const p = getISTParts_(d);
    return `${p.year}-${p.month}-${p.day}`;
  }
  return str;
}

// Exact IST date + time, e.g. "13 Sep 2026, 06:45 PM IST" - used for real
// event timestamps (bill created/edited) where the time itself matters,
// as opposed to formatBillDate() above which is only ever a calendar date.
const IST_MONTH_NAMES_ = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function formatISTDateTime_(val) {
  if (!val) return '-';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val);
  const p = getISTParts_(d);
  let h = Number(p.hour);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12; if (h === 0) h = 12;
  return `${Number(p.day)} ${IST_MONTH_NAMES_[Number(p.month) - 1]} ${p.year}, ${String(h).padStart(2, '0')}:${p.minute} ${ampm} IST`;
}

// '2026-10-22' -> '22-10-2026' - the date style printed on bills, receipts
// and in emails (the date picker itself keeps the browser's own format).
function billDisplayDate_(val) {
  const ymd = formatBillDate(val);
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : ymd;
}
function prettyPhone_(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d.length === 10 ? '+91 ' + d.slice(0, 5) + ' ' + d.slice(5) : String(p || '');
}

function paymentMethodLabel(method) {
  if (method === 'Cash') return 'Cash in Hand';
  if (method === 'Bank') return 'Bank Transaction';
  return method || '-';
}

function buildCompanyHeadHtml(s, billId) {
  const printLogo = s.PrintLogoURL || s.LogoURL || '';
  // Values only - no "Phone:" / "Email:" / "Website:" label words (keeps header neat).
  const metaLines = [];
  if (s.Address) metaLines.push(escapeHtml(s.Address).replace(/\n/g, '<br>'));
  const contactBits = [];
  if (s.Phone) contactBits.push(escapeHtml(prettyPhone_(s.Phone)));
  if (s.ShowCompanyEmail !== false && s.CompanyEmail) contactBits.push(escapeHtml(s.CompanyEmail));
  if (contactBits.length) metaLines.push(contactBits.join(' | '));
  if (s.Website) metaLines.push(escapeHtml(s.Website));
  if (s.GSTNumber) metaLines.push('GSTIN: ' + escapeHtml(s.GSTNumber));

  // Bill typography/layout - same Theme settings this class list is styled
  // by are also read here as inline classes, so the on-screen preview,
  // print, and "Save as PDF" (which all reuse this exact markup - see
  // renderPreview()/renderLookupResult() callers below) always match.
  const isOn = v => String(v == null ? '' : v).trim().toUpperCase() === 'TRUE';
  const nameClasses = ['co-name'];
  if (isOn(s.ThemeBillCompanyNameBold === undefined ? true : s.ThemeBillCompanyNameBold)) nameClasses.push('bill-font-bold');
  if (isOn(s.ThemeBillCompanyNameItalic)) nameClasses.push('bill-font-italic');
  if (isOn(s.ThemeBillCompanyNameUnderline)) nameClasses.push('bill-font-underline');
  const infoClasses = ['co-meta'];
  if (isOn(s.ThemeBillCompanyInfoBold)) infoClasses.push('bill-font-bold');
  if (isOn(s.ThemeBillCompanyInfoItalic)) infoClasses.push('bill-font-italic');
  if (isOn(s.ThemeBillCompanyInfoUnderline)) infoClasses.push('bill-font-underline');
  const layoutTop = (s.ThemeBillHeaderLayout === 'logo-top');

  const nameInfoHtml = `
        <p class="${nameClasses.join(' ')}">${escapeHtml(s.CompanyName || 'Kovai Lakshmi Grinders')}</p>
        <div class="${infoClasses.join(' ')}">${metaLines.join('<br>')}</div>`;

  const logoHtml = printLogo ? `<img class="bill-logo" src="${escapeHtml(printLogo)}" alt="logo">` : '<span></span>';
  if (layoutTop) {
    return `
    <div class="bill-accent"></div>
    <div class="bill-head bill-head-stacked">
      <div class="bill-head-top">
        ${logoHtml}
        <div class="bill-tag">
          <div class="bill-tag-label">Invoice</div>
          <div class="big">${escapeHtml(String(billId))}</div>
        </div>
      </div>
      <div class="bill-head-info">${nameInfoHtml}</div>
    </div>`;
  }

  return `
    <div class="bill-accent"></div>
    <div class="bill-head">
      ${printLogo ? logoHtml : ''}
      <div class="bill-head-info">${nameInfoHtml}</div>
      <div class="bill-tag">
        <div class="bill-tag-label">Invoice</div>
        <div class="big">${escapeHtml(String(billId))}</div>
      </div>
    </div>`;
}

function buildCustomerMetaHtml(opts) {
  const left = [];
  left.push(`<div>Date: <b>${escapeHtml(billDisplayDate_(opts.date))}</b></div>`);
  left.push(`<div>Customer: <b>${escapeHtml(opts.custName)}</b></div>`);
  if (opts.companyName) left.push(`<div>Company: <b>${escapeHtml(opts.companyName)}</b></div>`);
  if (opts.customerGstin) left.push(`<div>Customer GSTIN: <b>${escapeHtml(opts.customerGstin)}</b></div>`);
  left.push(`<div>Customer ID: <b>${escapeHtml(opts.custId)}</b></div>`);
  left.push(`<div>Phone: <b>${escapeHtml(opts.phone)}</b></div>`);
  if (opts.email) left.push(`<div>Email: <b>${escapeHtml(opts.email)}</b></div>`);

  const right = [];
  right.push(`<div>Payment Method: <b>${escapeHtml(opts.paymentLabel)}</b></div>`);
  if (opts.address) right.push(`<div>Billing Address: <b>${escapeHtml(opts.address)}</b></div>`);
  if (opts.deliveryAddress) right.push(`<div>Delivery Address: <b>${escapeHtml(opts.deliveryAddress)}</b></div>`);

  return `
    <div class="bill-meta-grid">
      <div class="bill-meta-col">${left.join('')}</div>
      <div class="bill-meta-col">${right.join('')}</div>
    </div>`;
}

function getToggleOverrideForPreview_(fieldId, btnId) {
  const field = document.getElementById(fieldId);
  // No permission = no toggle shown = this bill must never show it, full
  // stop - regardless of what the shop-wide default in Admin Settings
  // says. Returning an explicit false here (not undefined) is what makes
  // this bind correctly: it's not just hiding the control, it's the actual
  // value used both in the live preview AND in what gets permanently saved
  // to this specific bill (see the taxOverride/bankOverride payload built
  // from this same function at save time), so the shop-wide default can
  // never leak through for a biller who was denied access.
  if (!field || field.style.display === 'none') return false;
  return document.getElementById(btnId).classList.contains('on');
}

function renderPreview() {
  const totals = recalcTotals();
  const totalQty = totals.items.reduce((s, i) => s + i.qty, 0);
  const s = state.settings || {};
  const billId = document.getElementById('f_billId').value || '(will be generated on save)';
  const date = formatBillDate(document.getElementById('f_date').value);
  const custName = document.getElementById('f_customerName').value || '-';
  const custId = document.getElementById('f_customerId').value || '(new)';
  const phone = document.getElementById('f_phone').value || '-';
  const email = document.getElementById('f_email').value || '';
  const address = document.getElementById('f_address').value || '';
  const deliveryAddress = document.getElementById('f_deliveryAddress').value || '';
  const companyName = vLine_(document.getElementById('f_companyName').value);
  const customerGstin = vLine_(document.getElementById('f_customerGstin').value).toUpperCase();
  const paymentMethod = document.getElementById('f_paymentMethod').value;

  const billerSel = document.getElementById('f_billerId');
  const billerName = state.session.role === 'biller'
    ? state.session.billerName
    : (billerSel && billerSel.value
        ? ((state.billers.find(b => b.billerId === billerSel.value) || {}).name || billerSel.value)
        : '-');

  const bankOverride = getToggleOverrideForPreview_('billBankToggleField', 'f_showBankToggle');
  const { totalsHtml, footHtml } = buildBillTotalsAndFooterHtml(totals, totalQty, s, billerName, '', bankOverride);
  const grand = (totals.tax && totals.tax.grandTotal != null) ? totals.tax.grandTotal : totals.netAmount;
  window.__lastPreviewGrandTotal = grand;
  updateAdvancePendingHint_();

  // Description is internal-only - never shown on the customer-facing live preview.
  const descHtml = '';

  let advanceHtml = '';
  const modeEl = document.getElementById('f_billMode');
  if (modeEl && modeEl.value === 'ADVANCE') {
    const adv = Number((document.getElementById('f_advanceAmount') || {}).value) || 0;
    const pending = Math.max(0, Math.round((grand - adv) * 100) / 100);
    advanceHtml =
      '<div class="bill-advance-box">' +
      '<div class="row"><span>Advance Received</span><span>' + formatMoney(adv) + '</span></div>' +
      '<div class="row pending"><span>Pending Balance (Yet to Receive)</span><span>' + formatMoney(pending) + '</span></div>' +
      '<div class="row status"><span>Status</span><span>Advance Received (Incomplete)</span></div>' +
      '</div>';
  }

  const paper = document.getElementById('billPaper');
  paper.innerHTML = `
    ${buildCompanyHeadHtml(s, billId)}
    ${buildCustomerMetaHtml({
      date, custName, custId, phone, email, companyName, customerGstin,
      paymentLabel: paymentMethodLabel(paymentMethod),
      address, deliveryAddress
    })}
    ${descHtml}
    ${buildBillItemsTableHtml(totals)}
    ${totalsHtml}
    ${advanceHtml}
    ${footHtml}
  `;
  fitBillScale_('billScaleOuter', 'billPaper');
}

// -------------------------------------------------------------------------
// 11. SAVE BILL
// -------------------------------------------------------------------------
document.getElementById('saveBillBtn').addEventListener('click', saveBill);

function checkStockShortages_(items) {
  const requested = {};
  (items || []).forEach(it => {
    const key = String(it.name).trim().toLowerCase();
    requested[key] = (requested[key] || 0) + (Number(it.qty) || 0);
  });
  const shortages = [];
  Object.keys(requested).forEach(key => {
    const product = findProductByName_(key);
    if (product && product.stock !== null && product.stock !== undefined && requested[key] > product.stock) {
      shortages.push({ name: product.name, available: product.stock, requested: requested[key] });
    }
  });
  return shortages;
}

// Mirrors the backend's stock deduction locally so every screen (the
// billing row badges, and the Inventory menu) reflects the new numbers
// immediately, without waiting for a fresh fetch from the sheet.
function applyLocalStockDeduction_(items) {
  (items || []).forEach(it => {
    const product = findProductByName_(it.name);
    if (product && product.stock !== null && product.stock !== undefined) {
      // Not clamped to zero on purpose - if a shortage warning was
      // overridden, the Inventory menu should honestly show the resulting
      // negative count as an "oversold" flag rather than hide it.
      product.stock = product.stock - (Number(it.qty) || 0);
    }
  });
}

// Customer name rule for Create Bill. A name that already belongs to a
// customer on this number (picked from the list, or matched) is accepted
// exactly as it was saved - older records may predate the naming rules.
function billCustomerNameCheck_() {
  const raw = document.getElementById('f_customerName').value;
  const res = vPersonName_(raw, 'Customer Name', true);
  if (!res.error) return res;
  const name = vLine_(raw);
  const key = name.toLowerCase();
  const phone = normalizeMobile_(document.getElementById('f_phone').value);
  const known = (document.getElementById('f_customerId').value && currentCustLookupKey_() === matchedKey_) ||
    (phone && phone === phonePick_.phone && phonePick_.customers.some(c => c.name.toLowerCase() === key));
  return (known && name) ? vRes_(name) : res;
}

// Full check of the Create Bill form. Marks every problem field at once and
// returns the cleaned values that actually get sent (trimmed, phone reduced
// to 10 digits, etc.) - the server re-checks the same rules on its side.
function validateBillForm() {
  clearErrorsIn_(document.getElementById('view-billing'));
  const discountsOn = document.getElementById('f_showDiscountToggle').classList.contains('on');
  const checks = [
    ['f_date', vDate_(document.getElementById('f_date').value, 'Date'), 'date'],
    ['f_phone', vMobile_(document.getElementById('f_phone').value, 'Phone Number', true), 'phone'],
    ['f_customerName', billCustomerNameCheck_(), 'customerName'],
    ['f_email', vEmail_(document.getElementById('f_email').value, 'Email', false), 'email'],
    ['f_address', vAddress_(document.getElementById('f_address').value, 'Address'), 'address'],
    ['f_deliveryAddress', vAddress_(document.getElementById('f_deliveryAddress').value, 'Delivery Address'), 'deliveryAddress'],
    ['f_companyName', vOrgName_(document.getElementById('f_companyName').value, 'Company Name', 80), 'companyName'],
    ['f_customerGstin', vGstin_(document.getElementById('f_customerGstin').value, 'Customer GSTIN'), 'customerGstin']
  ];
  if (discountsOn) checks.push(['f_totalDiscountPct', vPercent_(document.getElementById('f_totalDiscountPct').value, 'Additional Discount %'), 'discountPercent']);
  const descEl = document.getElementById('f_description');
  if (descEl) checks.push(['f_description', vMultiText_(descEl.value, 'Description', 500), 'description']);

  // Line items - every filled-in row must be complete and sensible. A row
  // left completely untouched (no service, price 0) is simply ignored, as
  // before. A row with a price but no service is flagged instead of being
  // silently dropped from the bill.
  const items = [];
  let n = 0;
  document.querySelectorAll('#productRows .product-row').forEach(row => {
    n++;
    const nameEl = row.querySelector('.row-product-input');
    const priceEl = row.querySelector('.row-price');
    const qtyEl = row.querySelector('.row-qty');
    const discEl = row.querySelector('.row-discount');
    const nameRaw = vLine_(nameEl.value);
    const priceRaw = priceEl.value;
    if (!nameRaw) {
      if (Number(priceRaw) > 0) checks.push([nameEl, vRes_('', 'Line ' + n + ': choose a product, or remove this line with ✕.')]);
      return;
    }
    const known = findProductByName_(nameRaw);
    const nameRes = known ? vRes_(nameRaw) : vProductName_(nameRaw, 'Line ' + n + ' product');
    const priceRes = vMoney_(priceRaw, 'Line ' + n + ' price', true);
    const qtyRes = vInt_(qtyEl.value, 'Line ' + n + ' qty', 1, VLIMIT.QTY_MAX, true);
    const discRes = discountsOn ? vPercent_(discEl ? discEl.value : 0, 'Line ' + n + ' discount %') : vRes_(0);
    checks.push([nameEl, nameRes], [priceEl, priceRes], [qtyEl, qtyRes]);
    if (discountsOn && discEl) checks.push([discEl, discRes]);
    if (!nameRes.error && !priceRes.error && !qtyRes.error && !discRes.error) {
      items.push({ name: nameRes.value, price: priceRes.value, qty: qtyRes.value, discountPercent: discRes.value });
    }
  });

  const result = applyChecks_(checks);
  if (!result.ok) { toast(result.firstError, 'error'); return null; }
  if (!items.length) { toast('Add at least one product line.', 'error'); return null; }
  // No limit on the number of lines - a bill holds as many items as it has.
  result.values.items = items;
  if (!discountsOn) result.values.discountPercent = 0;
  return result.values;
}

async function saveBill() {
  const statusEl = document.getElementById('billerStatus');
  statusEl.textContent = ''; statusEl.className = 'biller-status';

  const clean = validateBillForm();
  if (!clean) return;

  // A biller who logged in with their own ID is already known to the server
  // through their session - no password is asked again. Only when the Super
  // Admin bills on behalf of a biller is that biller's password needed.
  let billerId = '', billerPassword = '';
  if (state.session.role === 'biller') {
    billerId = state.session.billerId;
  } else {
    billerId = document.getElementById('f_billerId').value;
    billerPassword = document.getElementById('f_billerPassword').value;
    if (!billerId || !billerPassword) {
      statusEl.textContent = 'Choose the biller and enter their password to save the bill.';
      statusEl.className = 'biller-status err';
      return;
    }
  }

  const taxOverride = getToggleOverrideForPreview_('billTaxToggleField', 'f_showTaxToggle');
  const bankOverride = getToggleOverrideForPreview_('billBankToggleField', 'f_showBankToggle');

  const billMode = (document.getElementById('f_billMode') || {}).value || 'FULL';
  const advanceRaw = (document.getElementById('f_advanceAmount') || {}).value || '';
  const descEl = document.getElementById('f_description');
  const payload = {
    date: clean.date,
    customerId: document.getElementById('f_customerId').value || '',
    customerName: clean.customerName,
    phone: clean.phone,
    email: clean.email,
    address: clean.address,
    deliveryAddress: clean.deliveryAddress,
    companyName: clean.companyName,
    customerGstin: clean.customerGstin,
    description: descEl ? descEl.value : '',
    paymentMethod: document.getElementById('f_paymentMethod').value,
    billMode: billMode,
    advanceAmount: billMode === 'ADVANCE' ? advanceRaw : 0,
    items: clean.items,
    billerId, billerPassword,
    taxOverride: taxOverride === undefined ? '' : (taxOverride ? 'TRUE' : 'FALSE'),
    bankOverride: bankOverride === undefined ? '' : (bankOverride ? 'TRUE' : 'FALSE'),
    discountPercent: clean.discountPercent,
    saveToken: billSaveToken_
  };

  // Client-side advance sanity check (server re-validates against true grand total).
  if (billMode === 'ADVANCE') {
    const adv = Number(advanceRaw);
    const grand = window.__lastPreviewGrandTotal != null ? window.__lastPreviewGrandTotal : 0;
    if (!(adv > 0) || (grand > 0 && !(adv < grand))) {
      statusEl.textContent = 'Advance amount must be greater than 0 and less than the Grand Total. Use Full Payment if the full amount is received.';
      statusEl.className = 'biller-status err';
      toast(statusEl.textContent, 'error');
      return;
    }
  }

  // Soft stock-shortage guard: warn (don't silently block) if this bill
  // would take a tracked product below zero - the biller can still choose
  // to proceed (e.g. counting error, or stock arriving same day).
  const shortages = checkStockShortages_(payload.items);
  if (shortages.length) {
    const msg = shortages.map(s => s.name + ': only ' + s.available + ' in stock, this bill needs ' + s.requested).join('\n');
    if (!confirm('Stock warning - this bill goes below available stock for:\n\n' + msg + '\n\nSave the bill anyway?')) {
      return;
    }
  }

  const btn = document.getElementById('saveBillBtn');
  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const r = await apiPost('saveBill', payload);
    // The biller's password (Super Admin billing on someone's behalf) is
    // cleared from the screen the moment it has been used.
    document.getElementById('f_billerPassword').value = '';
    if (!r.ok) {
      statusEl.textContent = r.error || 'Failed to save bill.';
      statusEl.className = 'biller-status err';
      if (r.dbFull) {
        openDbFullModal_({ percentUsed: null });
      } else {
        markServerFieldError_(r, BILL_FIELD_IDS_);
        toast(r.error || 'Failed to save bill', 'error');
      }
      return;
    }
    statusEl.textContent = 'Bill saved successfully as ' + r.billId + '.';
    statusEl.className = 'biller-status ok';
    document.getElementById('f_billId').value = r.billId;
    document.getElementById('f_customerId').value = r.customerId;
    state.lastSavedBill = r;

    // Mirror the backend's stock deduction locally so the badges on this
    // screen - and the Inventory menu, if the biller flips over to it -
    // reflect the new numbers immediately, without a round trip.
    applyLocalStockDeduction_(payload.items);
    refreshAllStockBadges();
    if (document.getElementById('view-inventory').classList.contains('active')) renderInventoryTable();

    const badge = document.getElementById('statusBadge');
    badge.style.display = 'inline-block';
    if (r.paymentStatus === 'Incomplete') {
      badge.textContent = 'Advance Received (Incomplete)';
      badge.className = 'badge pending';
    } else {
      badge.textContent = 'Cash Collected';
      badge.className = 'badge cash';
    }
    toast(r.paymentStatus === 'Incomplete' ? ('Incomplete bill ' + r.billId + ' saved! Moved to Incomplete Bills.') : ('Bill ' + r.billId + ' saved!'), 'success');
    if (r.paymentStatus === 'Incomplete' && canSeeIncompleteMenu_()) {
      apiGet('getIncompleteBills').then(ir => {
        if (ir && ir.ok) updateIncompleteBadge_((ir.bills || []).length);
      }).catch(() => {});
    }
    renderPreview();

    // Freeze exactly what's on screen right now into the print snapshot,
    // and point printing at it. This is what actually gets printed/PDF'd
    // from the Share popup - even minutes from now, even after the form
    // below has already reset itself for the next bill.
    document.getElementById('printSnapshot').innerHTML = document.getElementById('billPaper').innerHTML;
    document.body.setAttribute('data-print-target', 'printSnapshot');

    openShareModal(r.billId,
      r.paymentStatus === 'Incomplete'
        ? ('Incomplete bill ' + r.billId + ' saved! Share advance details?')
        : ('Bill ' + r.billId + ' saved! Share it?'),
      {
      customerName: payload.customerName,
      date: formatBillDate(payload.date),
      items: payload.items,
      totalDiscountPct: payload.discountPercent || 0,
      taxOverride: payload.taxOverride === 'TRUE',
      paymentMethod: payload.paymentMethod,
      paymentStatus: r.paymentStatus || 'Cash Collected',
      advanceAmount: Number(r.advanceAmount) || 0,
      pendingAmount: Number(r.pendingAmount) || 0,
      grandTotal: r.grandTotal != null ? Number(r.grandTotal) : undefined,
      description: payload.description || '',
      phone: payload.phone,
      email: payload.email,
      // For the thermal receipt (same values the saved bill shows)
      customerId: r.customerId,
      address: payload.address,
      companyName: payload.companyName,
      customerGstin: payload.customerGstin,
      billerName: r.billerName || (state.session.role === 'biller'
        ? state.session.billerName
        : ((state.billers.find(b => b.billerId === billerId) || {}).name || billerId)),
      bankOverride: payload.bankOverride === 'TRUE' ? true : (payload.bankOverride === 'FALSE' ? false : undefined)
    });

    setTimeout(resetBillingForm, 1500);
  } catch (err) {
    // Safe to retry: the same saveToken goes with it, so if the first
    // attempt DID reach the server, the retry returns that same bill
    // instead of creating a duplicate.
    statusEl.textContent = 'Could not confirm the save (connection problem). Press Save again - it will not create a duplicate bill.';
    statusEl.className = 'biller-status err';
  } finally {
    btn.disabled = false; btn.textContent = 'Save & Generate Bill';
  }
}




// Server-side rejections name the field they're about (r.field) - show the
// message right under that field, the same as a browser-side check would.
const BILL_FIELD_IDS_ = {
  date: 'f_date', customerName: 'f_customerName', phone: 'f_phone', email: 'f_email',
  address: 'f_address', deliveryAddress: 'f_deliveryAddress', discountPercent: 'f_totalDiscountPct',
  companyName: 'f_companyName', customerGstin: 'f_customerGstin'
};
function markServerFieldError_(r, idMap) {
  if (!r || !r.field || !idMap || !idMap[r.field]) return;
  const el = document.getElementById(idMap[r.field]);
  if (el) { setFieldError_(el, r.error || 'Please check this field.'); try { el.focus(); } catch (e) { /* ignore */ } }
}

async function resetBillingForm() {
  // clear all product rows
  document.getElementById('productRows').innerHTML = '';
  rowCounter = 0;

  // clear customer & bill detail fields
  document.getElementById('f_customerName').value = '';
  document.getElementById('f_phone').value = '';
  document.getElementById('f_email').value = '';
  document.getElementById('f_address').value = '';
  document.getElementById('f_deliveryAddress').value = '';
  document.getElementById('f_companyName').value = '';
  document.getElementById('f_customerGstin').value = '';
  document.getElementById('f_customerId').value = '';
  document.getElementById('custMatchHint').textContent = '';
  hidePhoneCustomerList_(); // the next bill starts with no number, so no list
  const descEl = document.getElementById('f_description');
  if (descEl) descEl.value = '';
  const modeEl = document.getElementById('f_billMode');
  if (modeEl) modeEl.value = 'FULL';
  const advEl = document.getElementById('f_advanceAmount');
  if (advEl) advEl.value = '';
  const advWrap = document.getElementById('f_advanceWrap');
  if (advWrap) advWrap.style.display = 'none';
  document.getElementById('f_paymentMethod').value = 'Cash';
  document.getElementById('f_billerPassword').value = '';
  document.getElementById('f_totalDiscountPct').value = '';

  // clear any red "required field" highlights
  document.querySelectorAll('.field.has-error').forEach(f => f.classList.remove('has-error'));

  // clear status message and badge from the previous bill
  document.getElementById('billerStatus').textContent = '';
  document.getElementById('billerStatus').className = 'biller-status';
  document.getElementById('statusBadge').style.display = 'none';

  // fetch a fresh Bill ID for the next bill - also picks up any access
  // changes Super Admin made mid-session (e.g. revoking this biller's
  // tax/bank access), so the very next bill already reflects it.
  try {
    const r = await apiGet('bootstrap');
    if (r.ok) {
      state.products = r.products;
      state.customers = r.customers || [];
      state.billers = r.billers;
      document.getElementById('f_billId').value = r.nextBillId;
      loadSessionRole_(r.me); // picks up any access change the Super Admin just made
    }
  } catch (err) { /* keep old bill id shown if this fails */ }

  setBillDateToday_();
  billSaveToken_ = newSaveToken_(); // the next bill is a different bill
  lastCustLookupKey_ = ''; matchedKey_ = '';
  clearErrorsIn_(document.getElementById('view-billing'));
  applyRoleToUI(); // also resets Tax/Bank/Discount toggles to their per-bill defaults
  addProductRow();
  recalcTotals();
  renderPreview();
}






// -------------------------------------------------------------------------
// 12. (Download/Print PDF from the Create Bill screen was removed here -
//     it now lives in the post-save Share Bill popup, see SHARE BILL
//     section below. This closes the "print an unsaved bill" gap: nothing
//     can be printed or PDF'd until a bill actually has a BillID.)
// -------------------------------------------------------------------------

// -------------------------------------------------------------------------
// 13. DASHBOARD - six independent widgets, each with its own filter
//     (Filter By: Customer ID / Product, Filter Value with live-search
//     autocomplete, and an optional Date Range). A widget only sends a
//     dimension filter (customerId/product) to the server once BOTH
//     "Filter By" and "Filter Value" are set; until then it behaves as
//     unfiltered on that dimension. Date Range can be applied on its own
//     at any time. A "Clear Filter" button appears once any filter
//     (dimension and/or date) is active on that widget.
// -------------------------------------------------------------------------
const DASH_WIDGET_KEYS = ['sc', 'sa', 'qs', 'uc', 'pc', 'bb', 'pm'];

document.getElementById('refreshDashboardBtn').addEventListener('click', loadDashboard);

function todayLocalStr_() {
  const p = getISTParts_(new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

// A bill can be back-dated but never future-dated: the date picker itself
// stops at today (IST), and the save check enforces the same.
function setBillDateToday_() {
  const el = document.getElementById('f_date');
  const today = todayLocalStr_();
  el.value = today;
  el.setAttribute('max', today);
  el.setAttribute('min', '2000-01-01');
}

function chartFilterTemplate_(key) {
  return `
    <div class="cf-row">
      <span class="cf-pill">Filter By</span>
      <select class="cf-select" id="${key}_filterBy">
        <option value="">None</option>
        <option value="customer">Customer ID</option>
        <option value="product">Product</option>
      </select>
    </div>
    <div class="cf-row">
      <span class="cf-pill">Filter Value</span>
      <div class="cf-input-wrap">
        <input type="text" class="cf-input" id="${key}_filterValueInput" placeholder="Select Filter By first" disabled autocomplete="off">
        <input type="hidden" id="${key}_filterValueHidden">
        <div class="cf-dropdown" id="${key}_filterDropdown"></div>
      </div>
    </div>
    <div class="cf-row cf-daterow">
      <span class="cf-pill">Date Range</span>
    </div>
    <div class="cf-date-inputs">
      <input type="date" class="cf-date" id="${key}_dateFrom" title="From date">
      <input type="date" class="cf-date" id="${key}_dateTo" title="To date">
    </div>
    <button type="button" class="cf-clear" id="${key}_clearBtn">&#10005; Clear Filter</button>
  `;
}

function initDashboardFilters() {
  document.querySelectorAll('.chart-filter[data-key]').forEach(panel => {
    const key = panel.dataset.key;
    panel.innerHTML = chartFilterTemplate_(key);
    wireChartFilter_(key);
  });
}

function wireChartFilter_(key) {
  const byEl = document.getElementById(key + '_filterBy');
  const valInput = document.getElementById(key + '_filterValueInput');
  const valHidden = document.getElementById(key + '_filterValueHidden');
  const dropdown = document.getElementById(key + '_filterDropdown');
  const fromEl = document.getElementById(key + '_dateFrom');
  const toEl = document.getElementById(key + '_dateTo');
  const clearBtn = document.getElementById(key + '_clearBtn');
  const today = todayLocalStr_();
  fromEl.setAttribute('max', today);
  toEl.setAttribute('max', today);

  function openFilterDropdown(query) {
    const mode = byEl.value;
    if (!mode) { dropdown.classList.remove('show'); return; }
    const raw = query.trim();
    const q = raw.toLowerCase();
    let html = '';
    if (mode === 'customer') {
      const customers = state.customers || [];
      const matches = !q ? customers : customers.filter(c =>
        (c.name || '').toLowerCase().includes(q) ||
        String(c.id || '').toLowerCase().includes(q) ||
        String(c.phone || '').includes(q));
      html = matches.slice(0, 40).map(c =>
        `<div class="dropdown-item" data-value="${escapeHtml(String(c.id))}" data-label="${escapeHtml(String(c.id))} - ${escapeHtml(c.name)}">
           <b>${escapeHtml(String(c.id))}</b> - ${escapeHtml(c.name)}${c.phone ? ' &middot; ' + escapeHtml(String(c.phone)) : ''}
         </div>`).join('');
      // Always offer a manual fallback so the filter never gets stuck -
      // whether the customer list is still loading, genuinely empty, or
      // simply doesn't contain what was typed (e.g. an exact Customer ID
      // the user already knows, like "PAT-0001").
      if (raw) {
        const exact = customers.some(c => String(c.id).toLowerCase() === q);
        if (!exact) {
          html += `<div class="dropdown-item add-new" data-value="${escapeHtml(raw)}" data-label="${escapeHtml(raw)}">Use "${escapeHtml(raw)}" as Customer ID</div>`;
        }
      }
      if (!html) html = '<div class="dropdown-item no-match">Start typing a customer name, ID or phone…</div>';
    } else if (mode === 'product') {
      const products = state.products || [];
      const matches = !q ? products : products.filter(p => p.name.toLowerCase().includes(q));
      html = matches.slice(0, 40).map(p =>
        `<div class="dropdown-item" data-value="${escapeHtml(p.name)}" data-label="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>`).join('');
      if (raw) {
        const exact = products.some(p => p.name.toLowerCase() === q);
        if (!exact) {
          html += `<div class="dropdown-item add-new" data-value="${escapeHtml(raw)}" data-label="${escapeHtml(raw)}">Use "${escapeHtml(raw)}" as Product</div>`;
        }
      }
      if (!html) html = '<div class="dropdown-item no-match">Start typing a product name…</div>';
    }
    dropdown.innerHTML = html;
    dropdown.classList.add('show');
  }

  byEl.addEventListener('change', () => {
    valInput.value = ''; valHidden.value = '';
    dropdown.classList.remove('show');
    if (byEl.value) {
      valInput.disabled = false;
      valInput.placeholder = byEl.value === 'customer' ? 'Type customer name, ID or phone…' : 'Type product name…';
    } else {
      valInput.disabled = true;
      valInput.placeholder = 'Select Filter By first';
    }
    fetchAndRenderWidget(key);
  });

  valInput.addEventListener('focus', () => { if (byEl.value) openFilterDropdown(valInput.value); });
  valInput.addEventListener('input', () => { valHidden.value = ''; openFilterDropdown(valInput.value); });
  valInput.addEventListener('blur', () => setTimeout(() => dropdown.classList.remove('show'), 150));

  dropdown.addEventListener('mousedown', (e) => {
    const item = e.target.closest('.dropdown-item');
    if (!item || !item.dataset.value) return;
    valInput.value = item.dataset.label;
    valHidden.value = item.dataset.value;
    dropdown.classList.remove('show');
    fetchAndRenderWidget(key);
  });

  function clampFuture(el) {
    if (el.value && el.value > today) el.value = today;
  }
  fromEl.addEventListener('change', () => {
    clampFuture(fromEl);
    if (toEl.value && fromEl.value && fromEl.value > toEl.value) toEl.value = fromEl.value;
    fetchAndRenderWidget(key);
  });
  toEl.addEventListener('change', () => {
    clampFuture(toEl);
    if (fromEl.value && toEl.value && toEl.value < fromEl.value) fromEl.value = toEl.value;
    fetchAndRenderWidget(key);
  });

  clearBtn.addEventListener('click', () => {
    byEl.value = '';
    valInput.value = ''; valHidden.value = '';
    valInput.disabled = true; valInput.placeholder = 'Select Filter By first';
    fromEl.value = ''; toEl.value = '';
    dropdown.classList.remove('show');
    fetchAndRenderWidget(key);
  });
}

// Reads one widget's filter panel into the request params the server expects.
// Returns null if the panel isn't built yet.
function widgetParams_(key) {
  const byEl = document.getElementById(key + '_filterBy');
  if (!byEl) return null;
  const filterBy = byEl.value;
  const filterValue = document.getElementById(key + '_filterValueHidden').value;
  const dateFrom = document.getElementById(key + '_dateFrom').value;
  const dateTo = document.getElementById(key + '_dateTo').value;
  const params = {};
  if (dateFrom) params.dateFrom = dateFrom;
  if (dateTo) params.dateTo = dateTo;
  if (filterBy === 'customer' && filterValue) params.customerId = filterValue;
  if (filterBy === 'product' && filterValue) params.product = filterValue;
  const active = !!(dateFrom || dateTo || (filterBy && filterValue));
  document.getElementById(key + '_clearBtn').classList.toggle('show', active);
  return params;
}

// Each widget remembers its latest request. If filters are changed quickly,
// an older (slower) answer arriving last can no longer overwrite the newer one.
const widgetRequestSeq_ = {};

// Fetches once for a GROUP of widgets that share identical filters, then
// renders each of them from that single answer.
async function fetchWidgetGroup_(keys, params) {
  const seqs = {};
  keys.forEach(key => {
    seqs[key] = (widgetRequestSeq_[key] = (widgetRequestSeq_[key] || 0) + 1);
    const card = document.querySelector('.dash-card[data-widget="' + key + '"]');
    if (card) card.classList.add('loading');
  });
  console.log('[dashboard]', keys.join(','), 'requesting with params:', params);
  try {
    const r = await apiGet('getDashboardData', params);
    if (!r.ok) { toast('Failed to load dashboard data', 'error'); return; }
    checkBackendBuild_(r.serverBuild);
    console.log('[dashboard]', keys.join(','), 'server saw:', r.data && r.data.debug, '| mode:', r.data && r.data.mode);
    keys.forEach(key => { if (widgetRequestSeq_[key] === seqs[key]) renderWidgetResult_(key, r.data); });
  } catch (err) {
    toast('Failed to load dashboard data', 'error');
  } finally {
    keys.forEach(key => {
      if (widgetRequestSeq_[key] !== seqs[key]) return; // a newer request owns the spinner now
      const card = document.querySelector('.dash-card[data-widget="' + key + '"]');
      if (card) card.classList.remove('loading');
    });
  }
}

async function fetchAndRenderWidget(key) {
  const params = widgetParams_(key);
  if (!params) return; // panels not yet initialized
  return fetchWidgetGroup_([key], params);
}

function renderWidgetResult_(key, d) {
  if (key === 'sc') setKpi('kpiSalesCount', d.totalSalesCount);
  else if (key === 'sa') setKpi('kpiSalesAmount', '₹' + (d.totalSalesAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 }));
  else if (key === 'qs') setKpi('kpiQtySold', d.totalQtySold);
  else if (key === 'uc') setKpi('kpiCustomers', d.uniqueCustomers);
  else if (key === 'pc') drawBarChart(d.productChart || []);
  else if (key === 'bb') drawDonutChart(d.billerChart || []);
  else if (key === 'pm') {
    const pal = (state.themeChartPalette && state.themeChartPalette.length) ? state.themeChartPalette : DEFAULT_CHART_PALETTE_;
    drawPieChart([
      { label: 'Cash', value: d.cashAmount || 0, color: pal[0] },
      { label: 'Bank', value: d.bankAmount || 0, color: pal[1] }
    ]);
  }
}

function setKpi(elId, value) {
  document.getElementById(elId).textContent = value;
}

// Opening the Dashboard used to send SEVEN identical requests at once (one
// per widget) - each making the server re-read every bill and bill line.
// Widgets with the same filters (normally all of them) now share ONE
// request; only a widget with its own filter gets its own.
function loadDashboard() {
  const groups = {};
  DASH_WIDGET_KEYS.forEach(key => {
    const params = widgetParams_(key);
    if (!params) return;
    const sig = JSON.stringify(Object.keys(params).sort().map(k => [k, params[k]]));
    (groups[sig] = groups[sig] || { params: params, keys: [] }).keys.push(key);
  });
  Object.keys(groups).forEach(sig => fetchWidgetGroup_(groups[sig].keys, groups[sig].params));
  loadCustomCharts();
}

function drawBarChart(items) {
  const container = document.getElementById('productBarChart');
  if (!items.length) { container.innerHTML = '<p style="color:var(--muted);font-size:13px;">No data for this filter.</p>'; return; }

  const palette = (state.themeChartPalette && state.themeChartPalette.length) ? state.themeChartPalette : DEFAULT_CHART_PALETTE_;
  function colorForIndex(i) { return palette[i % palette.length]; }
  const maxQty = Math.max(...items.map(i => i.qty), 1);
  const barW = 46, gap = 22, chartH = 200, leftPad = 10;
  const labelSpace = 120; // room below the bars for the vertical product-name label
  const width = items.length * (barW + gap) + leftPad * 2;
  let bars = '';
  items.forEach((it, idx) => {
    const h = Math.max(4, (it.qty / maxQty) * (chartH - 40));
    const x = leftPad + idx * (barW + gap);
    const y = chartH - h - 24;
    const color = colorForIndex(idx);
    const labelX = x + barW / 2;
    const labelY = chartH + 6;
    bars += `
      <g>
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="6" fill="${color}"></rect>
        <text x="${x + barW / 2}" y="${y - 8}" text-anchor="middle" font-size="12" font-weight="700" fill="#182322">${it.qty}</text>
        <text x="${x + barW / 2}" y="${chartH - 6}" text-anchor="middle" font-size="10" fill="#8A9A96">₹${Math.round(it.amount)}</text>
        <text x="${labelX}" y="${labelY}" text-anchor="start" transform="rotate(90 ${labelX} ${labelY})" font-size="10" fill="#4B5A57">${escapeHtml(truncate(String(it.name), 18))}</text>
      </g>`;
  });
  container.innerHTML = `<svg viewBox="0 0 ${width} ${chartH + labelSpace}" width="100%" style="max-width:${width}px; overflow:visible;">${bars}</svg>`;
}

function drawPieChart(items) {
  const container = document.getElementById('paymentPieChart');
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total) { container.innerHTML = '<p style="color:var(--muted);font-size:13px;">No payment data yet.</p>'; return; }
  const r = 70, cx = 90, cy = 90;
  let angleStart = -90, paths = '';
  // A slice that is the ONLY non-zero one (100% share) has its arc start
  // and end point land on the exact same spot, which draws an invisible
  // zero-length path. Draw a plain full circle for that case instead.
  const nonZero = items.filter(i => i.value > 0);
  if (nonZero.length === 1) {
    paths = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${nonZero[0].color}"></circle>`;
  } else {
    items.forEach(it => {
      if (it.value <= 0) return;
      const frac = it.value / total;
      const angleEnd = angleStart + frac * 360;
      paths += describeArc(cx, cy, r, angleStart, angleEnd, it.color);
      angleStart = angleEnd;
    });
  }
  const legend = items.map(it =>
    `<div style="display:flex;align-items:center;gap:6px;font-size:12px;margin-top:4px;">
      <span style="width:10px;height:10px;border-radius:3px;background:${it.color};display:inline-block;"></span>
      ${escapeHtml(it.label)}: ₹${it.value.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (${Math.round(it.value / total * 100)}%)
    </div>`).join('');
  container.innerHTML = `
    <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
      <svg width="180" height="180" viewBox="0 0 180 180">${paths}</svg>
      <div>${legend}</div>
    </div>`;
}

function drawDonutChart(items) {
  const container = document.getElementById('billerDonutChart');
  if (!container) return;
  const palette = (state.themeChartPalette && state.themeChartPalette.length) ? state.themeChartPalette : DEFAULT_CHART_PALETTE_;
  const withColor = items.map((it, idx) => ({ label: it.label, value: it.value, amount: it.amount || 0, color: palette[idx % palette.length] }));
  const total = withColor.reduce((s, i) => s + i.value, 0);
  if (!total) { container.innerHTML = '<p style="color:var(--muted);font-size:13px;">No biller data yet.</p>'; return; }
  const r = 70, hole = 40, cx = 90, cy = 90;
  let angleStart = -90, paths = '';
  // Same single-slice edge case as the pie chart above.
  const nonZero = withColor.filter(i => i.value > 0);
  if (nonZero.length === 1) {
    paths = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${nonZero[0].color}"></circle>`;
  } else {
    withColor.forEach(it => {
      if (it.value <= 0) return;
      const frac = it.value / total;
      const angleEnd = angleStart + frac * 360;
      paths += describeArc(cx, cy, r, angleStart, angleEnd, it.color);
      angleStart = angleEnd;
    });
  }
  // Punch a hole in the middle so the pie reads as a donut.
  paths += `<circle cx="${cx}" cy="${cy}" r="${hole}" fill="#FFFFFF"></circle>`;
  const legend = withColor.map(it =>
    `<div style="display:flex;align-items:center;gap:6px;font-size:12px;margin-top:4px;">
      <span style="width:10px;height:10px;border-radius:3px;background:${it.color};display:inline-block;"></span>
      ${escapeHtml(it.label)}: ₹${it.amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })} - ${it.value} bill${it.value === 1 ? '' : 's'} (${Math.round(it.value / total * 100)}%)
    </div>`).join('');
  container.innerHTML = `
    <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
      <svg width="180" height="180" viewBox="0 0 180 180">${paths}</svg>
      <div>${legend}</div>
    </div>`;
}

function describeArc(cx, cy, r, startAngle, endAngle, color) {
  const s = polarToCartesian(cx, cy, r, endAngle);
  const e = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `<path d="M ${cx} ${cy} L ${s.x} ${s.y} A ${r} ${r} 0 ${largeArc} 0 ${e.x} ${e.y} Z" fill="${color}"></path>`;
}
function polarToCartesian(cx, cy, r, angleDeg) {
  const a = (angleDeg - 90) * Math.PI / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

// -------------------------------------------------------------------------
// 13b. CUSTOM DASHBOARD CHARTS - Super Admin builds these on top of the
// fixed default widgets above. See apiGetCustomChartData in Code.gs for the
// actual aggregation; everything here is just fetching + drawing + the
// builder form. Reuses the exact same SVG techniques as the default bar/
// pie/donut charts (describeArc/polarToCartesian above), just generalized
// to work off plain labels[]/values[] instead of the default widgets'
// specific data shape.
// -------------------------------------------------------------------------
function formatChartNumber_(n, isMoney) {
  n = Number(n) || 0;
  const rounded = Math.round(n);
  return (isMoney ? '\u20B9' : '') + rounded.toLocaleString('en-IN');
}

function drawGenericBarChart(container, labels, values, isMoney) {
  if (!labels.length) { container.innerHTML = '<p style="color:var(--muted);font-size:13px;">No data yet.</p>'; return; }
  const palette = (state.themeChartPalette && state.themeChartPalette.length) ? state.themeChartPalette : DEFAULT_CHART_PALETTE_;
  const maxVal = Math.max.apply(null, values.concat([1]));
  const barW = 46, gap = 22, chartH = 200, leftPad = 10;
  const labelSpace = 120;
  const width = labels.length * (barW + gap) + leftPad * 2;
  let bars = '';
  labels.forEach((label, idx) => {
    const val = values[idx];
    const h = Math.max(4, (val / maxVal) * (chartH - 40));
    const x = leftPad + idx * (barW + gap);
    const y = chartH - h - 24;
    const color = palette[idx % palette.length];
    const labelX = x + barW / 2;
    const labelY = chartH + 6;
    bars += `
      <g>
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="6" fill="${color}"></rect>
        <text x="${x + barW / 2}" y="${y - 8}" text-anchor="middle" font-size="11" font-weight="700" fill="#182322">${formatChartNumber_(val, isMoney)}</text>
        <text x="${labelX}" y="${labelY}" text-anchor="start" transform="rotate(90 ${labelX} ${labelY})" font-size="10" fill="#4B5A57">${escapeHtml(truncate(label, 18))}</text>
      </g>`;
  });
  container.innerHTML = `<svg viewBox="0 0 ${width} ${chartH + labelSpace}" width="100%" style="max-width:${width}px; overflow:visible;">${bars}</svg>`;
}

function drawGenericPieOrDonut_(container, labels, values, isDonut, isMoney) {
  const palette = (state.themeChartPalette && state.themeChartPalette.length) ? state.themeChartPalette : DEFAULT_CHART_PALETTE_;
  const total = values.reduce((s, v) => s + v, 0);
  if (!total) { container.innerHTML = '<p style="color:var(--muted);font-size:13px;">No data yet.</p>'; return; }
  const items = labels.map((label, i) => ({ label, value: values[i], color: palette[i % palette.length] }));
  const r = 70, hole = isDonut ? 40 : 0, cx = 90, cy = 90;
  let angleStart = -90, paths = '';
  const nonZero = items.filter(i => i.value > 0);
  if (nonZero.length === 1) {
    paths = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${nonZero[0].color}"></circle>`;
  } else {
    items.forEach(it => {
      if (it.value <= 0) return;
      const frac = it.value / total;
      const angleEnd = angleStart + frac * 360;
      paths += describeArc(cx, cy, r, angleStart, angleEnd, it.color);
      angleStart = angleEnd;
    });
  }
  if (isDonut) paths += `<circle cx="${cx}" cy="${cy}" r="${hole}" fill="#FFFFFF"></circle>`;
  const legend = items.map(it =>
    `<div style="display:flex;align-items:center;gap:6px;font-size:12px;margin-top:4px;">
      <span style="width:10px;height:10px;border-radius:3px;background:${it.color};display:inline-block;"></span>
      ${escapeHtml(it.label)}: ${formatChartNumber_(it.value, isMoney)} (${Math.round(it.value / total * 100)}%)
    </div>`).join('');
  container.innerHTML = `
    <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
      <svg width="180" height="180" viewBox="0 0 180 180">${paths}</svg>
      <div>${legend}</div>
    </div>`;
}

function drawNumberCard_(container, total, isMoney, color) {
  const safeColor = /^#[0-9A-Fa-f]{6}$/.test(String(color || '')) ? color : 'var(--primary)';
  container.innerHTML = `<div style="font-size:38px;font-weight:800;color:${safeColor};line-height:1.2;">${formatChartNumber_(total, isMoney)}</div>`;
}

async function loadCustomCharts() {
  const r = await apiGet('getCustomCharts');
  if (!r.ok) return;
  state.customCharts = r.charts;
  renderCustomChartsGrid_();
}

function renderCustomChartsGrid_() {
  const grid = document.getElementById('customChartsGrid');
  const emptyHint = document.getElementById('customChartsEmptyHint');
  const addBtn = document.getElementById('addCustomChartBtn');
  if (!grid) return;
  const isAdmin = state.session.role !== 'biller';
  addBtn.style.display = isAdmin ? '' : 'none';

  if (!state.customCharts.length) {
    grid.innerHTML = '';
    emptyHint.style.display = isAdmin ? 'block' : 'none';
    return;
  }
  emptyHint.style.display = 'none';

  grid.innerHTML = state.customCharts.map((c, idx) => `
    <div class="dash-card chart-card wide">
      <div class="dash-card-main">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
          <h4>${escapeHtml(c.name)}</h4>
          ${isAdmin ? `
            <div style="display:flex;gap:4px;flex-shrink:0;">
              <button class="icon-btn" data-action="moveUp" data-id="${c.chartId}" title="Move up" ${idx === 0 ? 'disabled' : ''}>&#8593;</button>
              <button class="icon-btn" data-action="moveDown" data-id="${c.chartId}" title="Move down" ${idx === state.customCharts.length - 1 ? 'disabled' : ''}>&#8595;</button>
              <button class="icon-btn icon-btn-edit" data-action="editChart" data-id="${c.chartId}" title="Edit">&#9998;</button>
              <button class="icon-btn icon-btn-danger" data-action="deleteChart" data-id="${c.chartId}" title="Delete">&#128465;</button>
            </div>` : ''}
        </div>
        <div id="customChart_${c.chartId}"><p style="color:var(--muted);font-size:13px;">Loading...</p></div>
      </div>
    </div>
  `).join('');

  state.customCharts.forEach(c => loadOneCustomChartData_(c));

  grid.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', () => handleCustomChartAction_(btn.dataset.action, btn.dataset.id));
  });
}

async function loadOneCustomChartData_(def) {
  const container = document.getElementById('customChart_' + def.chartId);
  if (!container) return;
  const r = await apiGet('getCustomChartData', { chartId: def.chartId });
  if (!r.ok) { container.innerHTML = '<p style="color:var(--danger);font-size:13px;">' + escapeHtml(r.error || 'Could not load') + '</p>'; return; }
  const isMoney = def.metric === 'sum' && (def.metricField === 'TotalAmount' || def.metricField === 'LineTotal');
  if (r.type === 'number') drawNumberCard_(container, r.total, isMoney, def.color);
  else if (r.type === 'bar') drawGenericBarChart(container, r.labels, r.values, isMoney);
  else if (r.type === 'pie') drawGenericPieOrDonut_(container, r.labels, r.values, false, isMoney);
  else if (r.type === 'donut') drawGenericPieOrDonut_(container, r.labels, r.values, true, isMoney);
}

async function handleCustomChartAction_(action, chartId) {
  const chart = state.customCharts.find(c => c.chartId === chartId);
  if (!chart) return;

  if (action === 'editChart') { openChartBuilder_(chart); return; }

  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin credentials in Admin Settings first.', 'error');
    return;
  }

  if (action === 'deleteChart') {
    if (!confirm('Delete chart "' + chart.name + '"? This cannot be undone.')) return;
    const r = await apiPost('deleteCustomChart', Object.assign({ chartId }, creds));
    if (r.ok) { toast('Chart deleted', 'success'); loadCustomCharts(); }
    else toast(r.error, 'error');
    return;
  }

  if (action === 'moveUp' || action === 'moveDown') {
    const idx = state.customCharts.findIndex(c => c.chartId === chartId);
    const swapWith = action === 'moveUp' ? idx - 1 : idx + 1;
    if (swapWith < 0 || swapWith >= state.customCharts.length) return;
    const newOrder = state.customCharts.map(c => c.chartId);
    const tmp = newOrder[idx]; newOrder[idx] = newOrder[swapWith]; newOrder[swapWith] = tmp;
    const r = await apiPost('reorderCustomCharts', Object.assign({ orderedChartIds: newOrder }, creds));
    if (r.ok) loadCustomCharts();
    else toast(r.error, 'error');
  }
}

const CHART_DIMENSION_OPTIONS_ = {
  bills: [['BillerName', 'Biller'], ['PaymentMethod', 'Payment Method'], ['PaymentStatus', 'Payment Status'], ['CustomerName', 'Customer'], ['CompanyName', 'Company'], ['Date', 'Date (day)'], ['Month', 'Month'], ['Year', 'Year']],
  billitems: [['ProductName', 'Product']],
  customers: [], products: []
};
const CHART_DIMENSION_LABELS_ = Object.assign.apply(null, [{}].concat(
  Object.keys(CHART_DIMENSION_OPTIONS_).map(k => Object.fromEntries(CHART_DIMENSION_OPTIONS_[k]))
));
const CHART_METRIC_FIELD_OPTIONS_ = {
  bills: [['TotalAmount', 'Total Amount (\u20B9)'], ['TotalQty', 'Total Quantity']],
  billitems: [['LineTotal', 'Line Total (\u20B9)'], ['Qty', 'Quantity']],
  customers: [], products: []
};
const CHART_METRIC_FIELD_LABELS_ = Object.assign.apply(null, [{}].concat(
  Object.keys(CHART_METRIC_FIELD_OPTIONS_).map(k => Object.fromEntries(CHART_METRIC_FIELD_OPTIONS_[k]))
));
const CHART_DATASOURCE_HINTS_ = {
  bills: 'Best for anything about a whole sale: which biller sold it, how it was paid, which customer bought it, or when. <b>Tip:</b> for "Top 10 Customers by amount spent", pick Bills &rarr; Group By: Customer &rarr; Sum of Total Amount.',
  billitems: 'Best for product-level questions - which products sell the most, by quantity or by revenue. <b>Tip:</b> for "Top 10 Products Sold", pick Bill Items &rarr; Group By: Product &rarr; Sum of Quantity (or Sum of Line Total for revenue instead of quantity).',
  customers: 'The Customers list itself only has names/contacts, not sales history - so this only supports a simple running total ("Total Customers"). For anything involving how much a customer spent or bought, use <b>Bills</b> above instead, grouped by Customer.',
  products: 'The Products list itself only has names/prices, not sales history - so this only supports a simple running total ("Total Products"). For anything involving how much of a product sold, use <b>Bill Items</b> above instead, grouped by Product.'
};

function updateChartBuilderDynamicFields_() {
  const dataSource = document.getElementById('cb_dataSource').value;
  const isNumberOnlySource = dataSource === 'customers' || dataSource === 'products';
  const typeSelect = document.getElementById('cb_type');
  const metricSelect = document.getElementById('cb_metric');

  document.getElementById('cb_dataSourceHint').innerHTML = CHART_DATASOURCE_HINTS_[dataSource] || '';

  if (isNumberOnlySource) {
    typeSelect.value = 'number'; typeSelect.disabled = true;
    metricSelect.value = 'count'; metricSelect.disabled = true;
  } else {
    typeSelect.disabled = false; metricSelect.disabled = false;
  }

  const dimSelect = document.getElementById('cb_dimension');
  dimSelect.innerHTML = (CHART_DIMENSION_OPTIONS_[dataSource] || []).map(o => `<option value="${o[0]}">${o[1]}</option>`).join('');

  const metricFieldSelect = document.getElementById('cb_metricField');
  metricFieldSelect.innerHTML = (CHART_METRIC_FIELD_OPTIONS_[dataSource] || []).map(o => `<option value="${o[0]}">${o[1]}</option>`).join('');

  const isNumberType = typeSelect.value === 'number';
  document.getElementById('cb_dimensionField').style.display = isNumberType ? 'none' : '';
  document.getElementById('cb_topNField').style.display = isNumberType ? 'none' : '';
  document.getElementById('cb_sortDirField').style.display = isNumberType ? 'none' : '';
  document.getElementById('cb_metricFieldWrap').style.display = (metricSelect.value === 'sum' || metricSelect.value === 'average') ? '' : 'none';
  // Color only makes sense for a Number Card - bar/pie/donut charts already
  // cycle through the full Chart Colors palette automatically.
  const colorField = document.getElementById('cb_colorField');
  if (colorField) colorField.style.display = isNumberType ? '' : 'none';
  renderChartBuilderDescription_();
}

// A one-sentence, plain-English readout of exactly what the chart being
// built will show - updates on every change, so there's never any guessing
// about what a combination of dropdowns actually means before saving it.
function renderChartBuilderDescription_() {
  const box = document.getElementById('cb_description');
  if (!box) return;
  const type = document.getElementById('cb_type').value;
  const dataSource = document.getElementById('cb_dataSource').value;
  const metric = document.getElementById('cb_metric').value;
  const metricField = document.getElementById('cb_metricField').value;
  const dimension = document.getElementById('cb_dimension').value;
  const topN = Number(document.getElementById('cb_topN').value) || 0;
  const sortDir = document.getElementById('cb_sortDir').value;

  const sourceLabel = { bills: 'Bills', billitems: 'Bill Items', customers: 'Customers', products: 'Products' }[dataSource] || dataSource;
  const fieldLabel = CHART_METRIC_FIELD_LABELS_[metricField] || metricField;
  const dimLabel = CHART_DIMENSION_LABELS_[dimension] || dimension;

  let measurePhrase;
  if (metric === 'count') measurePhrase = `the number of ${sourceLabel.toLowerCase()}`;
  else if (metric === 'average') measurePhrase = `the average ${fieldLabel}`;
  else measurePhrase = `the total ${fieldLabel}`;

  let sentence;
  if (type === 'number') {
    sentence = `This will show one number: ${measurePhrase}, across every ${sourceLabel.toLowerCase()} record.`;
  } else {
    const rankPhrase = topN > 0 ? `the ${topN} ${dimLabel.toLowerCase()}s with the ${sortDir === 'asc' ? 'lowest' : 'highest'} ${metric === 'average' ? 'average' : 'total'}` : `every ${dimLabel.toLowerCase()}`;
    sentence = `This will show ${measurePhrase}, broken down by ${dimLabel}, for ${rankPhrase}, as a ${type} chart.`;
  }
  box.textContent = sentence;
}
['cb_name', 'cb_dimension', 'cb_metricField', 'cb_topN', 'cb_sortDir'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderChartBuilderDescription_);
  document.getElementById(id).addEventListener('change', renderChartBuilderDescription_);
});
['cb_dataSource', 'cb_type', 'cb_metric'].forEach(id => {
  document.getElementById(id).addEventListener('change', updateChartBuilderDynamicFields_);
});

function openChartBuilder_(existing) {
  document.getElementById('chartBuilderTitle').textContent = existing ? 'Edit Chart' : 'New Chart';
  document.getElementById('cb_chartId').value = existing ? existing.chartId : '';
  document.getElementById('cb_name').value = existing ? existing.name : '';
  document.getElementById('cb_dataSource').value = existing ? existing.dataSource : 'bills';
  document.getElementById('cb_type').value = existing ? existing.type : 'bar';
  document.getElementById('cb_type').disabled = false;
  document.getElementById('cb_metric').value = existing ? existing.metric : 'sum';
  document.getElementById('cb_metric').disabled = false;
  updateChartBuilderDynamicFields_();
  if (existing) {
    document.getElementById('cb_dimension').value = existing.dimension || '';
    document.getElementById('cb_metricField').value = existing.metricField || '';
    document.getElementById('cb_topN').value = existing.topN || '';
    document.getElementById('cb_sortDir').value = existing.sortDir || 'desc';
  } else {
    document.getElementById('cb_topN').value = '';
    document.getElementById('cb_sortDir').value = 'desc';
  }
  const colorEl = document.getElementById('cb_color');
  if (colorEl) colorEl.value = (existing && existing.color) || (state.themeChartPalette && state.themeChartPalette[0]) || '#EB343A';
  document.getElementById('chartBuilderStatus').textContent = '';
  clearErrorsIn_(document.getElementById('chartBuilderModal'));
  document.getElementById('chartBuilderModal').classList.add('show');
}

document.getElementById('addCustomChartBtn').addEventListener('click', () => openChartBuilder_(null));
document.getElementById('cb_cancel').addEventListener('click', () => document.getElementById('chartBuilderModal').classList.remove('show'));

document.getElementById('cb_save').addEventListener('click', async () => {
  const statusEl = document.getElementById('chartBuilderStatus');
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    statusEl.textContent = 'Enter Super Admin credentials in Admin Settings first.';
    statusEl.className = 'biller-status err';
    return;
  }
  clearErrorsIn_(document.getElementById('chartBuilderModal'));
  const isNumberCard = document.getElementById('cb_type').value === 'number';
  const chartCheck = applyChecks_([
    ['cb_name', vFreeText_(document.getElementById('cb_name').value, 'Chart name', 60, true, 2), 'name'],
    ['cb_topN', isNumberCard ? vRes_(0) : vInt_(document.getElementById('cb_topN').value.trim(), 'Show Top', 0, 100, false, 0), 'topN']
  ]);
  if (!chartCheck.ok) {
    statusEl.textContent = chartCheck.firstError;
    statusEl.className = 'biller-status err';
    return;
  }
  const name = chartCheck.values.name;
  const chartIdVal = document.getElementById('cb_chartId').value;
  const colorEl = document.getElementById('cb_color');
  const payload = Object.assign({
    name,
    type: document.getElementById('cb_type').value,
    dataSource: document.getElementById('cb_dataSource').value,
    dimension: document.getElementById('cb_dimension').value,
    metric: document.getElementById('cb_metric').value,
    metricField: document.getElementById('cb_metricField').value,
    topN: chartCheck.values.topN,
    sortDir: document.getElementById('cb_sortDir').value,
    color: (document.getElementById('cb_type').value === 'number' && colorEl) ? colorEl.value : ''
  }, chartIdVal ? { chartId: chartIdVal } : {}, creds);
  const r = await apiPost('saveCustomChart', payload);
  if (r.ok) {
    toast('Chart saved', 'success');
    document.getElementById('chartBuilderModal').classList.remove('show');
    loadCustomCharts();
  } else {
    statusEl.textContent = r.error || 'Could not save chart';
    statusEl.className = 'biller-status err';
  }
});

initDashboardFilters();


// -------------------------------------------------------------------------
// 14. LOOKUP / EDIT BILL
// -------------------------------------------------------------------------
document.getElementById('lookupBtn').addEventListener('click', doLookup);

// ---- Advance / Incomplete bill mode on Create Bill ----
(function wireBillMode_() {
  const modeEl = document.getElementById('f_billMode');
  const wrap = document.getElementById('f_advanceWrap');
  const advEl = document.getElementById('f_advanceAmount');
  if (!modeEl || !wrap) return;
  const sync = () => {
    const isAdv = modeEl.value === 'ADVANCE';
    wrap.style.display = isAdv ? '' : 'none';
    if (!isAdv && advEl) advEl.value = '';
    updateAdvancePendingHint_();
    renderPreview();
  };
  modeEl.addEventListener('change', sync);
  if (advEl) {
    advEl.addEventListener('input', () => { updateAdvancePendingHint_(); renderPreview(); });
  }
})();

function updateAdvancePendingHint_() {
  const hint = document.getElementById('f_pendingHint');
  const modeEl = document.getElementById('f_billMode');
  if (!hint || !modeEl || modeEl.value !== 'ADVANCE') return;
  // Approximate grand total from live preview totals already computed in DOM.
  const totalEl = document.getElementById('totalAmount');
  let grand = 0;
  if (totalEl) {
    const n = Number(String(totalEl.textContent || '').replace(/[^0-9.]/g, ''));
    if (isFinite(n)) grand = n;
  }
  // Prefer more accurate live calc if available from last preview.
  if (window.__lastPreviewGrandTotal != null) grand = window.__lastPreviewGrandTotal;
  const adv = Number((document.getElementById('f_advanceAmount') || {}).value) || 0;
  const pending = Math.max(0, Math.round((grand - adv) * 100) / 100);
  hint.textContent = 'Yet to Receive (Pending Balance): ₹' + pending.toFixed(2) +
    (grand > 0 ? '  (Grand Total ₹' + grand.toFixed(2) + ')' : '');
}

document.getElementById('refreshIncompleteBtn') && document.getElementById('refreshIncompleteBtn').addEventListener('click', () => loadIncompleteBills());
document.getElementById('incompleteBackBtn') && document.getElementById('incompleteBackBtn').addEventListener('click', () => {
  document.getElementById('incompleteDetailPanel').style.display = 'none';
  document.getElementById('incompleteListWrap').style.display = '';
  loadIncompleteBills();
});
document.getElementById('incompleteSearchInput') && document.getElementById('incompleteSearchInput').addEventListener('input', () => renderIncompleteBillList_(state._incompleteBills || []));
document.getElementById('refreshCancelledBtn') && document.getElementById('refreshCancelledBtn').addEventListener('click', () => loadCancelledBills());
document.getElementById('cancelledBackBtn') && document.getElementById('cancelledBackBtn').addEventListener('click', () => {
  document.getElementById('cancelledDetailPanel').style.display = 'none';
  document.getElementById('cancelledListWrap').style.display = '';
  loadCancelledBills();
});
document.getElementById('cancelledSearchInput') && document.getElementById('cancelledSearchInput').addEventListener('input', () => renderCancelledBillList_(state._cancelledBills || []));

document.getElementById('lookupBillId').addEventListener('keydown', e => { if (e.key === 'Enter') doLookup(); });

// The search box takes EITHER a Bill ID ("12", "cbe12", "KLG-CBE-000012") OR a
// 10-digit phone number ("9876543210", "+91 98765 43210"). A phone number
// lists every bill on that number - everyone on it - to open from.
// (Bill IDs are 6 digits, so a full mobile number can never be mistaken
// for one.)
function lookupLooksLikePhone_(raw) {
  const v = String(raw || '').trim();
  return /^[\d\s+\-()]+$/.test(v) && /^[6-9]\d{9}$/.test(normalizeMobile_(v));
}

// Remembers the phone search a bill was opened from, so "Back to bills"
// works - also after saving a correction to that bill.
let lookupPhoneCtx_ = null; // { phone, filter, openedBillId }

async function doLookup() {
  const inputEl = document.getElementById('lookupBillId');
  const resultBox = document.getElementById('lookupResult');
  const raw = String(inputEl.value || '').trim();
  if (!raw) {
    resultBox.innerHTML = '<p class="field-hint">Enter a Bill ID, phone, customer name, company, or description.</p>';
    return;
  }

  // Pure phone number -> dedicated completed-bills list for that number.
  if (lookupLooksLikePhone_(raw)) {
    const phone = normalizeMobile_(raw);
    inputEl.value = phone;
    lookupPhoneCtx_ = null;
    return runPhoneBillSearch_(phone, 'all');
  }

  // Bill-ID-shaped query: try direct open first.
  const billId = normalizeBillId_(raw);
  const looksLikeId = /^[A-Z0-9\-]+$/i.test(raw) && /\d/.test(raw) && raw.length <= 24 && !/\s/.test(raw);
  if (looksLikeId && billId) {
    const ctx = (lookupPhoneCtx_ && lookupPhoneCtx_.openedBillId === billId) ? lookupPhoneCtx_ : null;
    lookupPhoneCtx_ = ctx;
    inputEl.value = billId;
    resultBox.innerHTML = '<p>Searching...</p>';
    const r = await apiGet('getBill', { billId });
    if (r.ok) {
      const st = String(r.bill.paymentStatus || '').trim();
      if (st === 'Incomplete') {
        resultBox.innerHTML = '<p class="field-hint">Bill <b>' + escapeHtml(billId) + '</b> is an <b>Incomplete</b> (advance) bill. Open it from the <b>Incomplete Bills</b> menu to collect the balance and close it. It will appear here only after closure.</p>';
        return;
      }
      if (st === 'Cancelled') {
        resultBox.innerHTML = '<p class="field-hint">Bill <b>' + escapeHtml(billId) + '</b> was <b>Cancelled</b>. Open it from the <b>Cancelled Bills</b> menu to review the reason and history.</p>';
        return;
      }
      renderLookupResult(r.bill);
      addLookupBackBar_(resultBox, ctx);
      return;
    }
    // Not found as ID - fall through to multi-field search with original query.
    inputEl.value = raw;
  }

  // Multi-field search (name / company / description / partial ID).
  lookupPhoneCtx_ = null;
  resultBox.innerHTML = '<p>Searching...</p>';
  const sr = await apiGet('searchBills', { q: raw });
  if (!sr.ok) {
    const msg = /Unknown GET action/.test(sr.error || '')
      ? 'Multi-field search needs the latest Code.gs deployment. You can still search by Bill ID or phone.'
      : (sr.error || 'Search failed.');
    resultBox.innerHTML = '<p style="color:var(--danger);">' + escapeHtml(msg) + '</p>';
    return;
  }
  if (!sr.bills || !sr.bills.length) {
    resultBox.innerHTML = '<p class="field-hint">No completed bills matched your search. Incomplete bills appear only in the Incomplete Bills menu until closed.</p>';
    return;
  }
  if (sr.bills.length === 1) {
    resultBox.innerHTML = '<p>Opening...</p>';
    const br = await apiGet('getBill', { billId: sr.bills[0].billId });
    if (br.ok) { renderLookupResult(br.bill); return; }
  }
  renderSearchBillList_(sr);
}

function renderSearchBillList_(sr) {
  const resultBox = document.getElementById('lookupResult');
  resultBox.textContent = '';
  const bills = sr.bills || [];
  const wrap = document.createElement('div');
  wrap.className = 'phone-bills';
  const head = document.createElement('div');
  head.className = 'phone-bills-head';
  const title = document.createElement('h3');
  title.textContent = bills.length + (bills.length === 1 ? ' completed bill' : ' completed bills') + ' matched';
  head.appendChild(title);
  if (sr.truncated) {
    const note = document.createElement('p');
    note.className = 'phone-bills-note';
    note.textContent = 'Showing the latest ' + bills.length + ' matches.';
    head.appendChild(note);
  }
  wrap.appendChild(head);
  const listEl = document.createElement('div');
  listEl.className = 'phone-bills-list';
  bills.forEach(b => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'phone-bill-row';
    row.setAttribute('aria-label', 'Open bill ' + b.billId);
    const when = document.createElement('span'); when.className = 'pb-when';
    const d = document.createElement('span'); d.className = 'pb-date'; d.textContent = shortDate_(b.date) || '-';
    const id = document.createElement('span'); id.className = 'pb-id'; id.textContent = b.billId;
    when.append(d, id);
    const who = document.createElement('span'); who.className = 'pb-who';
    who.textContent = (b.customerName || '(no name)') + (b.companyName ? ' - ' + b.companyName : '');
    if (b.description) {
      const snip = document.createElement('span'); snip.className = 'pb-pid';
      snip.textContent = b.description.length > 60 ? b.description.slice(0, 60) + '…' : b.description;
      who.appendChild(snip);
    }
    const amt = document.createElement('span'); amt.className = 'pb-amt';
    const money = document.createElement('span'); money.className = 'pb-money'; money.textContent = formatMoney(b.totalAmount);
    const meta = document.createElement('span'); meta.className = 'pb-meta';
    const bits = [];
    if (b.paymentStatus) bits.push(b.paymentStatus);
    if (b.closedBy) bits.push('Closed by ' + b.closedBy);
    if (!b.editable) bits.push('Archived');
    meta.textContent = bits.join(' · ');
    amt.append(money, meta);
    row.append(when, who, amt);
    row.addEventListener('click', () => {
      document.getElementById('lookupBillId').value = b.billId;
      doLookup();
    });
    listEl.appendChild(row);
  });
  wrap.appendChild(listEl);
  resultBox.appendChild(wrap);
}

function addLookupBackBar_(resultBox, ctx) {
  if (!ctx) return;
  const bar = document.createElement('div');
  bar.className = 'lookup-back';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-outline btn-sm';
  btn.textContent = '← Back to bills for ' + ctx.phone;
  btn.addEventListener('click', () => {
    document.getElementById('lookupBillId').value = ctx.phone;
    // Re-fetched (not a stale copy) so a correction just saved shows up.
    runPhoneBillSearch_(ctx.phone, ctx.filter);
  });
  bar.appendChild(btn);
  resultBox.insertBefore(bar, resultBox.firstChild);
}

let phoneBillSearchSeq_ = 0;
async function runPhoneBillSearch_(phone, filter) {
  const resultBox = document.getElementById('lookupResult');
  const seq = ++phoneBillSearchSeq_;
  resultBox.innerHTML = '<p>Searching all bills for ' + escapeHtml(phone) + '...</p>';
  let r;
  try { r = await apiGet('getBillsByPhone', { phone }); } catch (e) { r = { ok: false, error: 'Network error - please try again.' }; }
  if (seq !== phoneBillSearchSeq_) return; // a newer search has started
  if (!r.ok) {
    // Website updated but Code.gs not redeployed yet -> explain, don't confuse.
    const msg = /Unknown GET action/.test(r.error || '')
      ? 'Phone search needs the latest Code.gs to be deployed. You can still search by Bill ID.'
      : (r.error || 'Search failed.');
    resultBox.innerHTML = `<p style="color:var(--danger);">${escapeHtml(msg)}</p>`;
    return;
  }
  renderPhoneBillList_(r, filter || 'all');
}

// Bills for one number: customer filter chips (when several customers
// have bills) + one tappable row per bill, newest first.
function renderPhoneBillList_(r, filter) {
  const resultBox = document.getElementById('lookupResult');
  resultBox.textContent = '';
  const bills = r.bills || [];
  const wrap = document.createElement('div');
  wrap.className = 'phone-bills';

  const head = document.createElement('div');
  head.className = 'phone-bills-head';
  const title = document.createElement('h3');
  title.textContent = bills.length
    ? (r.total === 1 ? '1 bill' : r.total + ' bills') + ' for ' + r.phone
    : 'No bills found for ' + r.phone;
  head.appendChild(title);
  if (r.truncated) {
    const note = document.createElement('p');
    note.className = 'phone-bills-note';
    note.textContent = 'Showing the latest ' + bills.length + '. Search by Bill ID for older ones.';
    head.appendChild(note);
  }
  wrap.appendChild(head);
  if (!bills.length) {
    const empty = document.createElement('p');
    empty.className = 'phone-bills-note';
    empty.textContent = 'Check the number, or search by Bill ID instead.';
    wrap.appendChild(empty);
    resultBox.appendChild(wrap);
    return;
  }

  // Customers on this number, in order of their most recent bill.
  const customers = [];
  const byId = {};
  bills.forEach(b => {
    const key = b.customerId || ('name:' + b.customerName.toLowerCase());
    if (!byId[key]) { byId[key] = { key, name: b.customerName, id: b.customerId, count: 0 }; customers.push(byId[key]); }
    byId[key].count++;
  });
  if (filter !== 'all' && !byId[filter]) filter = 'all';

  const listEl = document.createElement('div');
  listEl.className = 'phone-bills-list';
  const drawRows = () => {
    listEl.textContent = '';
    bills.filter(b => filter === 'all' || (b.customerId || ('name:' + b.customerName.toLowerCase())) === filter).forEach(b => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'phone-bill-row';
      row.setAttribute('aria-label', 'Open bill ' + b.billId);
      const when = document.createElement('span'); when.className = 'pb-when';
      const d = document.createElement('span'); d.className = 'pb-date'; d.textContent = shortDate_(b.date) || '-';
      const id = document.createElement('span'); id.className = 'pb-id'; id.textContent = b.billId;
      when.append(d, id);
      const who = document.createElement('span'); who.className = 'pb-who';
      who.textContent = (b.customerName || '(no name)') + (b.companyName ? ' - ' + b.companyName : '');
      if (b.customerId) { const pid = document.createElement('span'); pid.className = 'pb-pid'; pid.textContent = b.customerId; who.appendChild(pid); }
      const amt = document.createElement('span'); amt.className = 'pb-amt';
      const money = document.createElement('span'); money.className = 'pb-money'; money.textContent = formatMoney(b.totalAmount);
      const meta = document.createElement('span'); meta.className = 'pb-meta';
      meta.textContent = [b.paymentMethod === 'Bank' ? 'Bank' : (b.paymentMethod ? 'Cash' : ''), b.editable ? '' : 'Archived'].filter(Boolean).join(' · ');
      amt.append(money, meta);
      row.append(when, who, amt);
      row.addEventListener('click', () => {
        lookupPhoneCtx_ = { phone: r.phone, filter: filter, openedBillId: b.billId };
        document.getElementById('lookupBillId').value = b.billId;
        doLookup();
      });
      listEl.appendChild(row);
    });
  };

  if (customers.length > 1) {
    const chips = document.createElement('div');
    chips.className = 'phone-bills-chips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Show bills for');
    const addChip = (key, label) => {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'pb-chip' + (filter === key ? ' active' : '');
      c.setAttribute('aria-pressed', filter === key ? 'true' : 'false');
      c.textContent = label;
      c.addEventListener('click', () => {
        filter = key;
        chips.querySelectorAll('.pb-chip').forEach(x => { const on = x === c; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        drawRows();
      });
      chips.appendChild(c);
    };
    addChip('all', 'All (' + bills.length + ')');
    customers.forEach(p => addChip(p.key, p.name + (p.id ? ' · ' + p.id : '') + ' (' + p.count + ')'));
    wrap.appendChild(chips);
  }
  drawRows();
  wrap.appendChild(listEl);
  resultBox.appendChild(wrap);
}

let editRowCounter = 0;

function addEditProductRow(item, formCtx) {
  // formCtx: { rowsId, discountToggleId, recalc } — defaults match Find/Edit Bill.
  formCtx = formCtx || {};
  const rowsId = formCtx.rowsId || 'editProductRows';
  const discToggleId = formCtx.discountToggleId || 'edit_showDiscountToggle';
  const recalcFn = formCtx.recalc || recalcEditTotals;
  const host = document.getElementById(rowsId);
  if (!host) return;

  editRowCounter++;
  const wrap = document.createElement('div');
  wrap.className = 'product-row';
  wrap.id = 'editrow_' + editRowCounter;

  wrap.innerHTML = `
    <div>
      <span class="mini-label">Product</span>
      <input type="text" class="erow-name" value="${escapeHtml(item ? item.name : '')}">
    </div>
    <div>
      <span class="mini-label">Price (₹)</span>
      <input type="number" class="erow-price" min="0" step="0.01" value="${item ? Number(item.price) : 0}">
    </div>
    <div>
      <span class="mini-label">Qty</span>
      <input type="number" class="erow-qty" min="1" step="1" value="${item ? Number(item.qty) : 1}">
    </div>
    <div class="erow-discount-wrap" style="display:none;">
      <span class="mini-label">Discount %</span>
      <input type="number" class="erow-discount" min="0" max="100" step="0.01" value="${item && item.discountPercent ? Number(item.discountPercent) : 0}" placeholder="0">
    </div>
    <div>
      <span class="mini-label">Line Total</span>
      <div class="line-total">₹0.00</div>
    </div>
    <button class="remove-row" title="Remove">✕</button>
  `;
  host.appendChild(wrap);
  decorateInputs_(wrap);

  const priceInput = wrap.querySelector('.erow-price');
  const qtyInput = wrap.querySelector('.erow-qty');
  const discountInput = wrap.querySelector('.erow-discount');
  const lineTotalEl = wrap.querySelector('.line-total');
  const removeBtn = wrap.querySelector('.remove-row');

  const discToggle = document.getElementById(discToggleId);
  const discToggleOn = discToggle && discToggle.classList.contains('on');
  wrap.querySelector('.erow-discount-wrap').style.display = discToggleOn ? '' : 'none';

  function recalcRow() {
    const gross = (Number(priceInput.value) || 0) * (Number(qtyInput.value) || 0);
    const discPct = Math.min(100, Math.max(0, Number(discountInput.value) || 0));
    const total = gross - (gross * discPct / 100);
    lineTotalEl.textContent = formatMoney(total);
    recalcFn();
  }
  priceInput.addEventListener('input', recalcRow);
  qtyInput.addEventListener('input', recalcRow);
  discountInput.addEventListener('input', recalcRow);
  removeBtn.addEventListener('click', () => { wrap.remove(); recalcFn(); });

  recalcRow();
}

function getEditLineItems() {
  const discOn = document.getElementById('edit_showDiscountToggle') && document.getElementById('edit_showDiscountToggle').classList.contains('on');
  return Array.from(document.querySelectorAll('#editProductRows .product-row')).map(row => {
    const name = row.querySelector('.erow-name').value.trim();
    const price = Number(row.querySelector('.erow-price').value) || 0;
    const qty = Number(row.querySelector('.erow-qty').value) || 0;
    const discInput = row.querySelector('.erow-discount');
    const discountPercent = (discOn && discInput) ? Math.min(100, Math.max(0, Number(discInput.value) || 0)) : 0;
    return { name, price, qty, discountPercent };
  }).filter(i => i.name && i.qty > 0);
}

function getEditToggleOverride_(fieldId, btnId) {
  const field = document.getElementById(fieldId);
  if (!field || field.style.display === 'none') return false;
  const btn = document.getElementById(btnId);
  return btn ? btn.classList.contains('on') : false;
}

function getEditBillLevelDiscountPct_() {
  const discOn = document.getElementById('edit_showDiscountToggle') && document.getElementById('edit_showDiscountToggle').classList.contains('on');
  if (!discOn) return 0;
  const el = document.getElementById('edit_totalDiscountPct');
  return el ? Math.min(100, Math.max(0, Number(el.value) || 0)) : 0;
}

function recalcEditTotals() {
  const items = getEditLineItems();
  const taxOverride = getEditToggleOverride_('editTaxToggleField', 'edit_showTaxToggle');
  const totalDiscPct = getEditBillLevelDiscountPct_();
  const totals = computeBillTotals(items, totalDiscPct, taxOverride);
  document.getElementById('editTotalQty').textContent = totals.items.reduce((s, i) => s + i.qty, 0);
  document.getElementById('editTotalAmount').textContent = formatMoney(totals.grandTotal);
  return totals;
}





// Makes a bill preview show at its TRUE fixed-width design (matching print/
// PDF/email exactly - see .bill-scale-inner's 800px width in style.css)
// instead of reflowing narrower on a phone, which used to make it look like
// a cramped, differently-designed mini version rather than a small photo of
// the real document. Shrinks the whole thing down with a CSS transform
// (which preserves every proportion exactly) and then sets the OUTER
// wrapper's height to match, since a transform doesn't affect layout flow
// on its own and would otherwise leave a tall gap of blank space below.
function fitBillScale_(outerId, innerId) {
  const outer = document.getElementById(outerId);
  const inner = document.getElementById(innerId);
  if (!outer || !inner) return;
  const apply = () => {
    const scale = Math.min(1, outer.clientWidth / 800);
    inner.style.transform = 'scale(' + scale + ')';
    outer.style.height = (inner.scrollHeight * scale) + 'px';
  };
  apply();
  // Re-fit on resize/rotate - rAF-throttled so a drag-resize doesn't spam layout work.
  if (!outer._fitBillScaleBound) {
    outer._fitBillScaleBound = true;
    let raf = null;
    window.addEventListener('resize', () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(apply);
    });
  }
}

function buildBillAdvanceHtml_(bill) {
  if (!bill) return '';
  const status = String(bill.paymentStatus || '').trim();
  const advance = Number(bill.advanceAmount) || 0;
  const pending = Number(bill.pendingAmount) || 0;
  const closure = Number(bill.closureAmount) || 0;
  const isIncomplete = status === 'Incomplete';
  if (!isIncomplete && !(advance > 0)) return '';
  let html = '<div class="bill-advance-box">';
  html += '<div class="row"><span>Advance Received</span><span>' + formatMoney(advance) + '</span></div>';
  if (isIncomplete) {
    html += '<div class="row pending"><span>Pending Balance (Yet to Receive)</span><span>' + formatMoney(pending) + '</span></div>';
    html += '<div class="row status"><span>Status</span><span>Advance Received (Incomplete)</span></div>';
  } else if (closure > 0) {
    html += '<div class="row"><span>Balance Collected on Closure</span><span>' + formatMoney(closure) + '</span></div>';
    if (bill.closedBy) html += '<div class="row status"><span>Closed by</span><span>' + escapeHtml(String(bill.closedBy)) + '</span></div>';
  }
  html += '</div>';
  return html;
}

function buildBillDescriptionHtml_(billOrText) {
  // Description is internal staff-only. Never render on customer bill paper / PDF / print.
  return '';
}

function renderLookupBillPaper(bill) {
  const s = state.settings || {};
  const taxOverride = bill.taxOverride === 'TRUE';
  const bankOverride = bill.bankOverride === 'TRUE' ? true : (bill.bankOverride === 'FALSE' ? false : undefined);
  const items = (bill.items || []).map(i => ({ name: i.name, price: Number(i.price), qty: Number(i.qty), discountPercent: Number(i.discountPercent) || 0, hsn: i.hsn || '' }));
  const totals = computeBillTotals(items, Number(bill.discountPercent) || 0, taxOverride);
  const { totalsHtml, footHtml } = buildBillTotalsAndFooterHtml(totals, bill.totalQty, s, bill.billerName || '', bill.versionNote || '', bankOverride);

  return `
    <div class="bill-paper bill-scale-inner" id="lookupBillPaper">
      ${buildCompanyHeadHtml(s, bill.billId)}
      ${buildCustomerMetaHtml({
        date: formatBillDate(bill.date),
        custName: bill.customerName || '-',
        custId: bill.customerId || '-',
        phone: bill.phone || '-',
        email: bill.email || '',
        companyName: bill.companyName || '',
        customerGstin: bill.customerGstin || '',
        paymentLabel: paymentMethodLabel(bill.paymentMethod),
        address: bill.address || '',
        deliveryAddress: bill.deliveryAddress || ''
      })}
      ${buildBillDescriptionHtml_(bill)}
      ${buildBillItemsTableHtml(totals)}
      ${totalsHtml}
      ${buildBillAdvanceHtml_(bill)}
      ${footHtml}
    </div>
  `;
}






function renderLookupResult(bill) {
  const resultBox = document.getElementById('lookupResult');
  const isBillerEditor = state.session.role === 'biller';
  const isEditable = bill.editable !== false; // absent/undefined = editable, for back-compat
  const rowsHtml = bill.items.map(i => `
    <tr><td>${escapeHtml(i.name)}</td><td>${formatMoney(i.price)}</td><td>${i.qty}</td><td>${formatMoney(i.total)}</td></tr>
  `).join('');

  // You're already signed in, so no username/password is asked here - the
  // server checks your session (and, for a biller, the Find/Edit switch).
  const gateHeaderHtml = isBillerEditor
    ? `<h4>&#9999;&#65039; Edit This Bill</h4>
       <p class="field-hint" style="margin:-4px 0 12px;">Editing as <b>${escapeHtml(state.session.billerName)}</b> (${escapeHtml(state.session.billerId)}) - no extra login needed, you're already signed in.</p>`
    : `<h4>&#9999;&#65039; Super Admin - Edit This Bill</h4>
       <p class="field-hint" style="margin:-4px 0 12px;">Every change is recorded with the reason you give below.</p>`;
  const gateCredsHtml = '';

  // A bill living in an archived spreadsheet (see the Reports & Row Limits
  // note in Admin Settings) is intentionally read-only - same principle as
  // not editing a closed financial year's books. Everything else about it
  // (view, download, print, share) still works exactly the same.
  const archivedNoticeHtml = !isEditable ? `
    <div class="superadmin-gate">
      <h4>&#128274; Read-Only - Archived Invoice</h4>
      <p class="field-hint" style="margin:-4px 0 0;">
        This invoice lives in <b>${escapeHtml(bill.source || 'an archived spreadsheet')}</b> and can no longer be edited.
        You can still view, download, print, or share it above.
      </p>
    </div>` : '';

  const canEditTax = isBillerEditor ? (!!state.session.canAccessTax && state.settings.ShowTaxOnBill !== false) : (state.settings.ShowTaxOnBill !== false);
  const canEditBank = isBillerEditor ? (!!state.session.canAccessBank && state.settings.ShowBankDetails !== false) : (state.settings.ShowBankDetails !== false);
  const canEditDiscount = isBillerEditor ? (!!state.session.canAccessDiscount && state.settings.ShowDiscountOption !== false) : (state.settings.ShowDiscountOption !== false);

  const editSectionHtml = isEditable ? `
      <div class="superadmin-gate">
        ${gateHeaderHtml}
        ${gateCredsHtml}

        <div class="form-grid" style="margin-top:12px;">
          <div class="field span-2"><label>Internal note <span class="opt">(staff only)</span></label><textarea id="edit_description" rows="2">${escapeHtml(bill.description || '')}</textarea></div>
          <div class="field"><label>Customer Name</label><input id="edit_customerName" type="text" value="${escapeHtml(bill.customerName || '')}"></div>
          <div class="field"><label>Phone Number</label><input id="edit_phone" type="tel" value="${escapeHtml(normalizeMobile_(bill.phone) || '')}"></div>
          <div class="field"><label>Email</label><input id="edit_email" type="email" value="${escapeHtml(bill.email || '')}"></div>
          <div class="field"><label>Company Name <span class="opt">(optional)</span></label><input id="edit_companyName" type="text" value="${escapeHtml(bill.companyName || '')}"></div>
          <div class="field"><label>Customer GSTIN <span class="opt">(optional)</span></label><input id="edit_customerGstin" type="text" value="${escapeHtml(bill.customerGstin || '')}"></div>
          <div class="field"><label>Payment Method</label>
            <select id="edit_paymentMethod">
              <option value="Cash" ${bill.paymentMethod === 'Cash' ? 'selected' : ''}>Cash in Hand</option>
              <option value="Bank" ${bill.paymentMethod === 'Bank' ? 'selected' : ''}>Bank Transaction</option>
            </select>
          </div>
          <div class="field span-2"><label>Address</label><textarea id="edit_address" rows="2">${escapeHtml(bill.address || '')}</textarea></div>
          <div class="field span-2"><label>Delivery Address</label><textarea id="edit_deliveryAddress" rows="2">${escapeHtml(bill.deliveryAddress || '')}</textarea></div>
          <div class="field"><label>Payment Status</label>
            <select id="edit_status">
              <option value="Cash Collected" ${bill.paymentStatus === 'Cash Collected' ? 'selected' : ''}>Cash Collected</option>
              <option value="Pending" ${bill.paymentStatus === 'Pending' ? 'selected' : ''}>Pending</option>
              <option value="Paid" ${bill.paymentStatus === 'Paid' ? 'selected' : ''}>Paid</option>
              <option value="Failed" ${bill.paymentStatus === 'Failed' ? 'selected' : ''}>Failed</option>
            </select>
          </div>
          <div class="field span-2"><label>Reason For Change <span style="color:var(--warn);">*required</span></label><input id="edit_note" type="text" placeholder="e.g. Customer requested address correction" required></div>
        </div>

        <div class="bill-toggles-wrap" style="margin-top:14px;">
          <div class="field" id="editTaxToggleField" style="display:${canEditTax ? '' : 'none'};">
            <label>Apply Tax to this bill?</label>
            <button type="button" class="toggle" id="edit_showTaxToggle"></button>
            <span id="edit_showTaxLabel" class="field-hint"></span>
          </div>
          <div class="field" id="editBankToggleField" style="display:${canEditBank ? '' : 'none'};">
            <label>Show Bank Details?</label>
            <button type="button" class="toggle" id="edit_showBankToggle"></button>
            <span id="edit_showBankLabel" class="field-hint"></span>
          </div>
          <div class="field" id="editDiscountToggleField" style="display:${canEditDiscount ? '' : 'none'};">
            <label>Apply Discount?</label>
            <button type="button" class="toggle" id="edit_showDiscountToggle"></button>
            <span id="edit_showDiscountLabel" class="field-hint"></span>
          </div>
          <div class="field" id="edit_totalDiscountWrap" style="display:none;min-width:140px;">
            <label>Additional Discount %</label>
            <input id="edit_totalDiscountPct" type="number" min="0" max="100" step="0.01" value="${Number(bill.discountPercent) || 0}" placeholder="0">
          </div>
        </div>

        <h4 style="margin-top:18px;">Products</h4>
        <div id="editProductRows"></div>
        <button id="addEditRowBtn" class="btn btn-outline btn-sm" style="margin-top:6px;">+ Add Product Row</button>
        <div class="totals-strip" style="margin-top:12px;">
          <div class="t-item">
            <div class="t-label">Total Qty</div>
            <div class="t-value" id="editTotalQty">0</div>
          </div>
          <div class="t-item">
            <div class="t-label">Total Amount</div>
            <div class="t-value" id="editTotalAmount">₹0.00</div>
          </div>
        </div>

        <button id="saveEditBtn" class="btn btn-primary btn-sm" style="margin-top:14px;">Save Correction</button>
      </div>` : archivedNoticeHtml;

  resultBox.innerHTML = `
    <div class="panel">
      <h3>Bill ${escapeHtml(bill.billId)} ${bill.versionNote ? '<span style="color:var(--warn);font-weight:600;font-size:11px;">(edited)</span>' : ''}${!isEditable ? ' <span class="report-chip">' + escapeHtml(bill.source || 'Archived') + '</span>' : ''}</h3>
      <div class="bill-meta-grid" style="margin-bottom:14px;">
        <div>Date: <b>${escapeHtml(billDisplayDate_(bill.date))}</b></div>
        <div>Payment: <b>${escapeHtml(bill.paymentMethod)}</b> - <b>${escapeHtml(bill.paymentStatus)}</b></div>
        <div>Customer: <b>${escapeHtml(bill.customerName)}</b> (${escapeHtml(bill.customerId)})</div>
        ${bill.companyName ? `<div>Company: <b>${escapeHtml(bill.companyName)}</b></div>` : ''}
        <div>Phone: <b>${escapeHtml(bill.phone)}</b></div>
        <div>Billed by: <b>${escapeHtml(bill.billerName || '')}</b></div>
        <div>Total: <b>${formatMoney(bill.totalAmount)}</b> (Qty ${bill.totalQty})</div>
        <div>Created: <b>${escapeHtml(formatISTDateTime_(bill.createdAt))}</b></div>
        ${bill.updatedBy ? `<div>Last Edited: <b>${escapeHtml(formatISTDateTime_(bill.updatedAt))}</b> by <b>${escapeHtml(bill.updatedBy)}</b></div>` : ''}
      </div>
      <div class="table-scroll">
        <table class="lookup-table" style="min-width:500px;">
          <thead><tr><th>Product</th><th>Price</th><th>Qty</th><th>Total</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${bill.versionNote ? `<p style="margin-top:10px;color:var(--warn);font-size:12.5px;font-weight:600;">${escapeHtml(bill.versionNote)}</p>` : ''}

      ${editSectionHtml}
    </div>

    <div class="panel" style="margin-top:16px;">
      <h3>PDF Version</h3>
      <p class="field-hint" style="margin:-4px 0 12px;">Shown at the exact size and proportions it will print, download or email at - scaled to fit your screen, not reflowed to it.</p>
      <button id="lookupDownloadPdfBtn" class="btn btn-accent btn-sm print-hide" style="margin-bottom:14px;">&#11015;&#65039; Download / Print A4 PDF</button>
      <button id="lookupShareBtn" class="btn btn-outline btn-sm print-hide" style="margin-bottom:14px; margin-left:8px;">&#128228; Share Bill</button>
      <div class="bill-scale-outer" id="lookupBillScaleOuter">${renderLookupBillPaper(bill)}</div>
    </div>
  `;

  // From this point on, Print/Save-as-PDF (in the Share popup below) should
  // print THIS bill, not whatever was last saved on the Create Bill screen.
  document.body.setAttribute('data-print-target', 'lookupBillPaper');
  fitBillScale_('lookupBillScaleOuter', 'lookupBillPaper');

  if (!isEditable) {
    document.getElementById('lookupDownloadPdfBtn').addEventListener('click', () => window.print());
    document.getElementById('lookupShareBtn').addEventListener('click', () => {
      openShareModal(bill.billId, 'Share Bill ' + bill.billId, shareDataFromBill_(bill));
    });
    return; // no edit form was rendered, so nothing else below applies
  }

  decorateInputs_(resultBox);
  document.getElementById('editProductRows').innerHTML = '';
  bill.items.forEach(it => addEditProductRow(it));

  // Initialize the Tax / Bank / Discount toggles from what was actually
  // saved on this bill - not from the shop-wide defaults - so re-opening
  // an edit shows exactly what the customer's copy shows.
  setToggleState_('edit_showTaxToggle', 'edit_showTaxLabel', bill.taxOverride === 'TRUE');
  setToggleState_('edit_showBankToggle', 'edit_showBankLabel', bill.bankOverride !== 'FALSE');
  const hasExistingDiscount = (Number(bill.discountPercent) || 0) > 0 || (bill.items || []).some(i => (Number(i.discountPercent) || 0) > 0);
  setToggleState_('edit_showDiscountToggle', 'edit_showDiscountLabel', hasExistingDiscount);
  document.getElementById('edit_totalDiscountWrap').style.display = hasExistingDiscount ? '' : 'none';
  document.querySelectorAll('#editProductRows .erow-discount-wrap').forEach(el => { el.style.display = hasExistingDiscount ? '' : 'none'; });
  recalcEditTotals();

  document.getElementById('edit_showTaxToggle').addEventListener('click', () => {
    setToggleState_('edit_showTaxToggle', 'edit_showTaxLabel', !document.getElementById('edit_showTaxToggle').classList.contains('on'));
    recalcEditTotals();
  });
  document.getElementById('edit_showBankToggle').addEventListener('click', () => {
    setToggleState_('edit_showBankToggle', 'edit_showBankLabel', !document.getElementById('edit_showBankToggle').classList.contains('on'));
  });
  document.getElementById('edit_showDiscountToggle').addEventListener('click', () => {
    const nowOn = !document.getElementById('edit_showDiscountToggle').classList.contains('on');
    setToggleState_('edit_showDiscountToggle', 'edit_showDiscountLabel', nowOn);
    document.getElementById('edit_totalDiscountWrap').style.display = nowOn ? '' : 'none';
    document.querySelectorAll('#editProductRows .erow-discount-wrap').forEach(el => { el.style.display = nowOn ? '' : 'none'; });
    if (!nowOn) {
      document.getElementById('edit_totalDiscountPct').value = '';
      document.querySelectorAll('#editProductRows .erow-discount').forEach(inp => { inp.value = ''; });
    }
    recalcEditTotals();
  });
  document.getElementById('edit_totalDiscountPct').addEventListener('input', recalcEditTotals);

  document.getElementById('addEditRowBtn').addEventListener('click', () => addEditProductRow(null));

  document.getElementById('lookupDownloadPdfBtn').addEventListener('click', () => {
    window.print();
  });

  document.getElementById('lookupShareBtn').addEventListener('click', () => {
    openShareModal(bill.billId, 'Share Bill ' + bill.billId, shareDataFromBill_(bill));
  });

  document.getElementById('saveEditBtn').addEventListener('click', async () => {
    const editRoot = document.getElementById('lookupResult');
    clearErrorsIn_(editRoot);
    const val = id => document.getElementById(id).value;

    // Same rules as Create Bill, but - exactly like the server - only for
    // fields that were actually changed, so an older bill whose stored
    // value predates these rules can still be corrected elsewhere.
    const checks = [];
    const ifChanged = (id, original, validator) => {
      if (vLine_(val(id)) !== vLine_(original)) checks.push([id, validator(val(id))]);
    };
    ifChanged('edit_customerName', bill.customerName, v => vPersonName_(v, 'Customer Name', true));
    if (normalizeMobile_(val('edit_phone')) !== normalizeMobile_(bill.phone)) checks.push(['edit_phone', vMobile_(val('edit_phone'), 'Phone Number', true)]);
    ifChanged('edit_email', bill.email, v => vEmail_(v, 'Email', false));
    ifChanged('edit_address', bill.address, v => vAddress_(v, 'Address'));
    ifChanged('edit_deliveryAddress', bill.deliveryAddress, v => vAddress_(v, 'Delivery Address'));
    ifChanged('edit_companyName', bill.companyName, v => vOrgName_(v, 'Company Name', 80));
    ifChanged('edit_customerGstin', bill.customerGstin, v => vGstin_(v, 'Customer GSTIN'));
    const noteRes = vFreeText_(val('edit_note'), 'Reason For Change', VLIMIT.NOTE_MAX, true, 3);
    checks.push(['edit_note', noteRes.error && !vLine_(val('edit_note')) ? vRes_('', 'Please enter a reason for this change before saving.') : noteRes]);

    const discOn = document.getElementById('edit_showDiscountToggle').classList.contains('on');
    if (discOn) checks.push(['edit_totalDiscountPct', vPercent_(val('edit_totalDiscountPct'), 'Additional Discount %')]);

    const knownNames = {};
    (bill.items || []).forEach(i => { knownNames[vLine_(i.name).toLowerCase()] = true; });
    const items = [];
    let n = 0;
    document.querySelectorAll('#editProductRows .product-row').forEach(row => {
      n++;
      const nameEl = row.querySelector('.erow-name');
      const priceEl = row.querySelector('.erow-price');
      const qtyEl = row.querySelector('.erow-qty');
      const discEl = row.querySelector('.erow-discount');
      const nameRaw = vLine_(nameEl.value);
      if (!nameRaw) {
        if (Number(priceEl.value) > 0) checks.push([nameEl, vRes_('', 'Line ' + n + ': enter a product, or remove this line with ✕.')]);
        return;
      }
      const isKnown = knownNames[nameRaw.toLowerCase()] || findProductByName_(nameRaw);
      const nameRes = isKnown ? vRes_(nameRaw) : vProductName_(nameRaw, 'Line ' + n + ' product');
      const priceRes = vMoney_(priceEl.value, 'Line ' + n + ' price', true);
      const qtyRes = vInt_(qtyEl.value, 'Line ' + n + ' qty', 1, VLIMIT.QTY_MAX, true);
      const discRes = discOn ? vPercent_(discEl ? discEl.value : 0, 'Line ' + n + ' discount %') : vRes_(0);
      checks.push([nameEl, nameRes], [priceEl, priceRes], [qtyEl, qtyRes]);
      if (discOn && discEl) checks.push([discEl, discRes]);
      if (!nameRes.error && !priceRes.error && !qtyRes.error && !discRes.error) {
        items.push({ name: nameRes.value, price: priceRes.value, qty: qtyRes.value, discountPercent: discRes.value });
      }
    });

    const result = applyChecks_(checks);
    if (!result.ok) { toast(result.firstError, 'error'); return; }
    if (!items.length) { toast('Add at least one product line.', 'error'); return; }

    const taxOverride = getEditToggleOverride_('editTaxToggleField', 'edit_showTaxToggle') ? 'TRUE' : 'FALSE';
    const bankOverride = getEditToggleOverride_('editBankToggleField', 'edit_showBankToggle') ? 'TRUE' : 'FALSE';
    const totalDiscountPct = getEditBillLevelDiscountPct_();

    const saveBtn = document.getElementById('saveEditBtn');
    saveBtn.disabled = true; saveBtn.textContent = 'Saving...';
    let r;
    try {
      r = await apiPost('updateBill', {
        billId: bill.billId,
        versionNote: noteRes.value,
        fields: {
          description: vMulti_((document.getElementById('edit_description') || { value: '' }).value),
          customerName: vLine_(val('edit_customerName')),
          phone: val('edit_phone').trim(),
          email: vLine_(val('edit_email')),
          address: vMulti_(val('edit_address')),
          deliveryAddress: vMulti_(val('edit_deliveryAddress')),
          companyName: vLine_(val('edit_companyName')),
          customerGstin: vLine_(val('edit_customerGstin')).toUpperCase(),
          paymentMethod: val('edit_paymentMethod'),
          paymentStatus: val('edit_status'),
          taxOverride: taxOverride,
          bankOverride: bankOverride,
          discountPercent: totalDiscountPct,
          items: items
        }
      });
    } catch (err) {
      toast('Network error while saving the correction - please try again.', 'error');
      return;
    } finally {
      saveBtn.disabled = false; saveBtn.textContent = 'Save Correction';
    }
    if (r.ok) {
      toast('Bill updated', 'success');
      doLookup();
      // Editing a bill's items can change tracked stock on the backend
      // (old quantities restored, new ones deducted) - re-sync the local
      // product list so it's not left showing stale numbers anywhere.
      refreshProductsFromServer_();
    } else {
      markServerFieldError_(r, {
        customerName: 'edit_customerName', phone: 'edit_phone', email: 'edit_email', address: 'edit_address',
        deliveryAddress: 'edit_deliveryAddress', versionNote: 'edit_note', discountPercent: 'edit_totalDiscountPct',
        companyName: 'edit_companyName', customerGstin: 'edit_customerGstin'
      });
      toast(r.error || 'Update failed', 'error');
    }
  });
}

// Light re-fetch of just the products list (with live stock) - used after
// any action where the backend may have changed stock without the frontend
// having computed the exact new numbers itself (e.g. editing a saved bill).
async function refreshProductsFromServer_() {
  try {
    const r = await apiGet('getProducts');
    if (r.ok) {
      state.products = r.products;
      refreshAllStockBadges();
      if (document.getElementById('view-inventory').classList.contains('active')) renderInventoryTable();
    }
  } catch (err) { /* non-critical - next natural refresh will catch up */ }
}

// -------------------------------------------------------------------------
// 15. ADMIN SETTINGS
// -------------------------------------------------------------------------
document.querySelectorAll('.admin-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    document.querySelectorAll('.admin-pane').forEach(p => p.classList.remove('active'));
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
    if (tab.dataset.tab === 'billers') renderBillerTable();
    if (tab.dataset.tab === 'products') {
      renderProductTable();
      // The start-up list only has ACTIVE products - fetch the full list so
      // an inactive product is visible here and can be switched back on.
      refreshProductsFromServer_().then(() => { if (tab.classList.contains('active') && productEditingId === null) renderProductTable(); });
    }
    if (tab.dataset.tab === 'theme') renderAllThemePreviews_();
  });
});

// -------------------------------------------------------------------------
// 15b. THEME - live preview on every color pick, Save/Reset call the
// dedicated theme endpoints (see apiUpdateTheme / apiResetTheme in Code.gs).
// -------------------------------------------------------------------------
const THEME_LIVE_PREVIEW_COLOR_IDS_ = [
  'theme_sidebarFrom', 'theme_sidebarTo', 'theme_sidebarText', 'theme_navActiveBg', 'theme_navActiveText',
  'theme_buttonFrom', 'theme_buttonTo', 'theme_buttonText', 'theme_buttonHoverFrom', 'theme_buttonHoverTo',
  'theme_outlineText', 'theme_outlineBorder', 'theme_outlineHoverBg', 'theme_outlineHoverText',
  'theme_billHeader', 'theme_heading', 'theme_muted', 'theme_bg', 'theme_surface', 'theme_border',
  'theme_loginBgFrom', 'theme_loginBgTo', 'theme_loginCardBg', 'theme_loginHeading', 'theme_loginText',
  'theme_pageHeading', 'theme_pageSubheading', 'theme_sectionHeading',
  'theme_tabActiveText', 'theme_tabInactiveText', 'theme_tabIndicatorFrom', 'theme_tabIndicatorTo',
  'theme_gateBg', 'theme_gateBorder', 'theme_gateTitle', 'theme_billLayout',
  'theme_billNameBold', 'theme_billNameItalic', 'theme_billNameUnderline',
  'theme_billInfoBold', 'theme_billInfoItalic', 'theme_billInfoUnderline',
  'theme_billFont', 'theme_billDiscount', 'theme_billLogoWidth', 'theme_billLogoHeight'
].concat(Array.from({ length: 12 }, (_, i) => 'theme_chart' + i));

THEME_LIVE_PREVIEW_COLOR_IDS_.forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  const evt = (el.type === 'checkbox' || el.tagName === 'SELECT') ? 'change' : 'input';
  el.addEventListener(evt, renderAllThemePreviews_);
});
['theme_sidebarStyle', 'theme_buttonStyle', 'theme_loginBgStyle', 'theme_tabIndicatorStyle'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', () => { toggleThemeGradientFields_(); renderAllThemePreviews_(); });
});

// Logo size quick-presets (Square / Wide rectangle / Tall rectangle) - just
// fill in the same two Width/Height number fields a manual entry would, so
// there's exactly one code path (no separate "preset mode" to keep in sync).
document.querySelectorAll('.theme-preset-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.getElementById('theme_billLogoWidth').value = btn.dataset.w;
    document.getElementById('theme_billLogoHeight').value = btn.dataset.h;
    renderAllThemePreviews_();
  });
});

// Reads a checkbox as the 'TRUE'/'FALSE' strings the backend Settings sheet
// stores everywhere else (see ShowTaxOnBill etc.) - keeps every boolean in
// this app consistent, rather than inventing a JS-boolean-only field just
// for the new bill typography switches.
function boolFieldVal_(id) {
  const el = document.getElementById(id);
  return el && el.checked ? 'TRUE' : 'FALSE';
}

function collectThemeFieldsFromForm_() {
  const fv = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  return {
    ThemeSidebarStyle: fv('theme_sidebarStyle'),
    ThemeSidebarFrom: fv('theme_sidebarFrom'),
    ThemeSidebarTo: fv('theme_sidebarTo'),
    ThemeSidebarText: fv('theme_sidebarText'),
    ThemeNavActiveBg: fv('theme_navActiveBg'),
    ThemeNavActiveText: fv('theme_navActiveText'),
    ThemeButtonStyle: fv('theme_buttonStyle'),
    ThemeButtonFrom: fv('theme_buttonFrom'),
    ThemeButtonTo: fv('theme_buttonTo'),
    ThemeButtonText: fv('theme_buttonText'),
    ThemeBillHeaderColor: fv('theme_billHeader'),
    ThemeHeadingColor: fv('theme_heading'),
    ThemeMutedColor: fv('theme_muted'),
    ThemeBgColor: fv('theme_bg'),
    ThemeSurfaceColor: fv('theme_surface'),
    ThemeBorderColor: fv('theme_border'),
    ThemeChartPalette: Array.from({ length: 12 }, (_, i) => fv('theme_chart' + i)).filter(Boolean).join(','),

    ThemeLoginBgStyle: fv('theme_loginBgStyle'),
    ThemeLoginBgFrom: fv('theme_loginBgFrom'),
    ThemeLoginBgTo: fv('theme_loginBgTo'),
    ThemeLoginCardBg: fv('theme_loginCardBg'),
    ThemeLoginHeadingColor: fv('theme_loginHeading'),
    ThemeLoginTextColor: fv('theme_loginText'),

    ThemePageHeadingColor: fv('theme_pageHeading'),
    ThemePageSubheadingColor: fv('theme_pageSubheading'),
    ThemeSectionHeadingColor: fv('theme_sectionHeading'),

    ThemeTabActiveTextColor: fv('theme_tabActiveText'),
    ThemeTabInactiveTextColor: fv('theme_tabInactiveText'),
    ThemeTabIndicatorStyle: fv('theme_tabIndicatorStyle'),
    ThemeTabIndicatorFrom: fv('theme_tabIndicatorFrom'),
    ThemeTabIndicatorTo: fv('theme_tabIndicatorTo'),

    ThemeGateBgColor: fv('theme_gateBg'),
    ThemeGateBorderColor: fv('theme_gateBorder'),
    ThemeGateTitleColor: fv('theme_gateTitle'),

    ThemeBillCompanyNameBold: boolFieldVal_('theme_billNameBold'),
    ThemeBillCompanyNameItalic: boolFieldVal_('theme_billNameItalic'),
    ThemeBillCompanyNameUnderline: boolFieldVal_('theme_billNameUnderline'),
    ThemeBillCompanyInfoBold: boolFieldVal_('theme_billInfoBold'),
    ThemeBillCompanyInfoItalic: boolFieldVal_('theme_billInfoItalic'),
    ThemeBillCompanyInfoUnderline: boolFieldVal_('theme_billInfoUnderline'),
    ThemeBillHeaderLayout: fv('theme_billLayout'),

    ThemeBillFontFamily: fv('theme_billFont'),
    ThemeBillDiscountColor: fv('theme_billDiscount'),
    // Clamped to the same 20-400px the field allows, so an emptied or
    // out-of-range box can never save a broken logo size.
    ThemeBillLogoWidth: String(Math.min(400, Math.max(20, Math.round(Number(fv('theme_billLogoWidth')) || 96)))),
    ThemeBillLogoHeight: String(Math.min(400, Math.max(20, Math.round(Number(fv('theme_billLogoHeight')) || 58)))),

    ThemeButtonHoverFrom: fv('theme_buttonHoverFrom'),
    ThemeButtonHoverTo: fv('theme_buttonHoverTo'),
    ThemeOutlineText: fv('theme_outlineText'),
    ThemeOutlineBorder: fv('theme_outlineBorder'),
    ThemeOutlineHoverBg: fv('theme_outlineHoverBg'),
    ThemeOutlineHoverText: fv('theme_outlineHoverText')
  };
}

document.getElementById('saveThemeBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin username & password above first.', 'error');
    return;
  }
  const themeFields = collectThemeFieldsFromForm_();
  const r = await apiPost('updateTheme', Object.assign({}, themeFields, creds));
  if (r.ok) {
    toast('Theme saved - applying now for everyone.', 'success');
    Object.assign(state.settings, themeFields);
    applyTheme_(state.settings);
    if (document.getElementById('view-dashboard').classList.contains('active')) loadDashboard(); // only redraw if it is on screen
    renderPreview();
  } else {
    toast(r.error || 'Could not save theme', 'error');
  }
});

document.getElementById('resetThemeBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin username & password above first.', 'error');
    return;
  }
  if (!confirm('Reset the theme back to the original default colors for everyone?')) return;
  const r = await apiPost('resetTheme', creds);
  if (r.ok) {
    toast('Theme reset to default.', 'success');
    // Pull every Theme* field back from the server (see apiGetSettingsPublic
    // in Code.gs, which serves them from the same THEME_SETTING_DEFAULTS
    // list Reset just wrote) rather than duplicating every default value
    // here a second time - one source of truth for "what is default".
    await reloadFullSettings_();
    applyTheme_(state.settings);
    if (document.getElementById('view-dashboard').classList.contains('active')) loadDashboard();
    renderPreview();
  } else {
    toast(r.error || 'Could not reset theme', 'error');
  }
});

// This is what actually answers "how will I know when it's time to
// archive?" - runs automatically every time Super Admin opens Admin
// Settings (billers never see this; they can't reach this screen at all).
// The live percentage itself is shown per-database in the "Database(s)
// Status" cards (see renderDatabaseStatus_) - this function's job is just
// the proactive warning toast, fired once per sitting so it informs
// without nagging on every click.
let capacityWarningShownThisSession_ = false;
async function checkSpreadsheetCapacity_() {
  if (state.session.role === 'biller') return;
  try {
    const r = await apiGet('getCapacityStatus');
    if (!r.ok || capacityWarningShownThisSession_) return;
    if (r.blocked) {
      capacityWarningShownThisSession_ = true;
      toast('This database is full - click "Add New Database" in Admin Settings to keep billing.', 'error');
    } else if (r.warning) {
      capacityWarningShownThisSession_ = true;
      toast('This spreadsheet is at ' + r.percentUsed + '% capacity - see "Data Continuity & Row Limits" in Admin Settings.', 'error');
    }
  } catch (err) {
    // Non-critical - the per-database cards still show the real number
    // once Admin Settings actually loads, even if this proactive check fails.
  }
}

// -------------------------------------------------------------------------
// 6c. DATABASE-FULL GATE - shown on the Create Bill screen (both roles).
//     Runs whenever that screen is opened, and also fires as a fallback if
//     saveBill() itself ever gets rejected server-side for the same reason
//     (belt-and-braces: the UI check should always catch it first, this
//     just guarantees billing can never silently fail instead).
// -------------------------------------------------------------------------
async function checkBillingCapacityGate_() {
  try {
    const r = await apiGet('getCapacityStatus');
    if (!r.ok) return;
    const saveBtn = document.getElementById('saveBillBtn');
    if (r.blocked) {
      if (saveBtn) saveBtn.disabled = true;
      openDbFullModal_(r);
    } else {
      if (saveBtn) saveBtn.disabled = false;
      closeDbFullModal_();
    }
  } catch (err) {
    // Non-critical - if this check itself fails, saveBill()'s own
    // server-side check still has the final say.
  }
}

function openDbFullModal_(capacityInfo) {
  const modal = document.getElementById('dbFullModal');
  if (!modal) return;
  const isAdmin = state.session.role !== 'biller';
  document.getElementById('dbFullAdminActions').style.display = isAdmin ? 'block' : 'none';
  document.getElementById('dbFullBillerNote').style.display = isAdmin ? 'none' : 'block';
  const pctEl = document.getElementById('dbFullPercentText');
  if (pctEl && capacityInfo && capacityInfo.percentUsed != null) {
    pctEl.textContent = capacityInfo.percentUsed + '% full';
  }
  modal.classList.add('show');
}

function closeDbFullModal_() {
  const modal = document.getElementById('dbFullModal');
  if (modal) modal.classList.remove('show');
}

document.getElementById('dbFullCloseBtn') && document.getElementById('dbFullCloseBtn').addEventListener('click', closeDbFullModal_);

document.getElementById('dbFullGoToAdminBtn') && document.getElementById('dbFullGoToAdminBtn').addEventListener('click', () => {
  closeDbFullModal_();
  document.querySelector('.nav-item[data-view="admin"]').click();
});

// -------------------------------------------------------------------------
// 6d. ONE-CLICK "ADD NEW DATABASE" - calls the automatic backend endpoint
//     (apiAutoExpandDatabase in Code.gs). No spreadsheet ID to copy, no
//     Apps Script editor involved - this is the entire enhancement from
//     the Super Admin's side: type the credentials already on this screen,
//     click one button, wait a few seconds.
// -------------------------------------------------------------------------
async function addNewDatabaseAutomatic_(triggerBtn) {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter your Super Admin username and password above first.', 'error');
    return;
  }
  if (!confirm(
    'This will:\n\n' +
    '1. Create a brand-new database (Google Spreadsheet)\n' +
    '2. Copy your Settings, Billers, Products and Customers into it\n' +
    '3. Archive the current database as read-only\n' +
    '4. Switch all new billing to the new database - immediately\n\n' +
    'This cannot be easily undone once new bills are saved against the new database. Continue?'
  )) return;

  const originalLabel = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = 'Creating new database…'; }
  try {
    const r = await apiPost('autoExpandDatabase', creds);
    if (!r.ok) {
      toast(r.error || 'Could not create the new database.', 'error');
      return;
    }
    toast('New database created and switched - billing continues normally.', 'success');
    const resultBox = document.getElementById('dbExpandResult');
    if (resultBox) {
      resultBox.style.display = 'block';
      resultBox.innerHTML =
        '<b>Done!</b> New database: <b>' + escapeHtml(r.newSpreadsheetName || '') + '</b><br>' +
        'Old database archived as: <b>' + escapeHtml(r.archivedLabel || '') + '</b><br>' +
        '<a href="' + escapeHtml(r.newSpreadsheetUrl || '') + '" target="_blank" rel="noopener">Open the new spreadsheet &rarr;</a>';
    }
    closeDbFullModal_();
    checkSpreadsheetCapacity_();
    checkBillingCapacityGate_();
  } catch (err) {
    toast('Network error while creating the new database.', 'error');
  } finally {
    if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = originalLabel; }
  }
}

document.getElementById('addNewDatabaseBtn') && document.getElementById('addNewDatabaseBtn').addEventListener('click', (e) => addNewDatabaseAutomatic_(e.currentTarget));
document.getElementById('dbFullAddNewDatabaseBtn') && document.getElementById('dbFullAddNewDatabaseBtn').addEventListener('click', (e) => addNewDatabaseAutomatic_(e.currentTarget));

// -------------------------------------------------------------------------
// DATA STATUS & RESET TOOLS - see apiGetDataDiagnostics / apiResetToActiveOnly
// in Code.gs for exactly why invoice/customer/product numbering can drift
// from what's actually in the spreadsheet, and what "Reset" actually does.
// -------------------------------------------------------------------------
document.getElementById('checkDataStatusBtn') && document.getElementById('checkDataStatusBtn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter your Super Admin username and password above first.', 'error');
    return;
  }
  const original = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = 'Checking...';
  try {
    const r = await apiPost('getDataDiagnostics', creds);
    const box = document.getElementById('dataStatusResult');
    if (!r.ok) {
      box.innerHTML = '<div class="ds-db-card ds-db-error">' + escapeHtml(r.error || 'Could not check status') + '</div>';
      return;
    }
    box.innerHTML = renderDatabaseStatus_(r);
  } catch (err) {
    toast('Network error while checking status.', 'error');
  } finally {
    btn.disabled = false; btn.innerHTML = original;
  }
});

// One card per database this app knows about (the active one, plus every
// archive) - a colored name pill, an Active/Archived badge, a capacity
// progress bar, row counts, and (active only) the Next ID predictions.
// Shared by both the Refresh button and the "reset done" confirmation.
function renderDatabaseStatus_(r) {
  const cards = [renderDbCard_(r.active, true)].concat((r.archives || []).map(a => renderDbCard_(a, false)));
  return '<div class="ds-db-list">' + cards.join('') + '</div>';
}

function renderDbCard_(db, isActive) {
  if (db.reachable === false) {
    return `
      <div class="ds-db-card ds-db-archived">
        <div class="ds-db-top">
          <div class="ds-db-name-pill ds-db-pill-muted">${escapeHtml(db.label || 'Archive')}</div>
          <span class="ds-db-badge ds-db-badge-archived">Archived</span>
        </div>
        <div class="ds-db-unreachable">&#9888;&#65039; Not reachable right now - deleted or unshared.</div>
      </div>`;
  }
  const pct = Math.min(100, Math.round((db.percentUsed || 0) * 10) / 10);
  const counts = db.rowCounts;

  // Active: capacity bar, then a plain 2-column list - "Bills / Customers /
  // Products" on the left, "Next Bill / Next Customer / Next Product" on
  // the right, lined up row by row. Archived: just the row counts, single
  // column, no capacity bar and no Next IDs (a frozen database has neither).
  const progressHtml = isActive ? `
      <div class="ds-db-progress">
        <div class="ds-db-progress-bar"><div class="ds-db-progress-fill" style="width:${pct}%;"></div></div>
        <span class="ds-db-progress-text">${pct}% / 100%</span>
      </div>` : '';

  const rowsHtml = !counts ? '' : isActive ? `
      <div class="ds-db-rows">
        <div class="ds-db-row"><span class="ds-db-row-label">Bills</span><span class="ds-db-row-value">${counts.bills}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Next Bills</span><span class="ds-db-row-value">${escapeHtml(db.nextBillId)}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Customers</span><span class="ds-db-row-value">${counts.customers}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Next Customers</span><span class="ds-db-row-value">${escapeHtml(db.nextCustomerId)}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Products</span><span class="ds-db-row-value">${counts.products}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Next Products</span><span class="ds-db-row-value">${escapeHtml(db.nextProductId)}</span></div>
      </div>` : `
      <div class="ds-db-rows ds-db-rows-single">
        <div class="ds-db-row"><span class="ds-db-row-label">Bills</span><span class="ds-db-row-value">${counts.bills}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Customers</span><span class="ds-db-row-value">${counts.customers}</span></div>
        <div class="ds-db-row"><span class="ds-db-row-label">Products</span><span class="ds-db-row-value">${counts.products}</span></div>
      </div>`;

  return `
    <div class="ds-db-card ${isActive ? 'ds-db-active' : 'ds-db-archived'}">
      <div class="ds-db-top">
        <div class="ds-db-name-pill ${isActive ? '' : 'ds-db-pill-muted'}">${escapeHtml(db.name)}</div>
        <span class="ds-db-badge ${isActive ? 'ds-db-badge-active' : 'ds-db-badge-archived'}">${isActive ? 'Active' : 'Archived'}</span>
      </div>
      ${db.url ? '<div class="ds-db-sheetname"><a href="' + escapeHtml(db.url) + '" target="_blank" rel="noopener">Open sheet &rarr;</a></div>' : ''}
      ${progressHtml}
      ${rowsHtml}
    </div>`;
}

document.getElementById('resetToActiveOnlyBtn') && document.getElementById('resetToActiveOnlyBtn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter your Super Admin username and password above first.', 'error');
    return;
  }
  if (!confirm(
    'This will:\n\n' +
    '1. Forget any archive spreadsheets currently linked (they are NOT deleted - just unlinked, so Reports and Find Bill stop including them)\n' +
    '2. Reset the next Invoice / Customer / Product numbers to match ONLY what\'s actually in THIS spreadsheet right now\n\n' +
    'Use this after manually clearing rows directly in the sheet, or after testing "Add New Database" and deciding to start over. Continue?'
  )) return;

  const original = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = 'Resetting...';
  try {
    const r = await apiPost('resetToActiveOnly', creds);
    if (!r.ok) { toast(r.error || 'Reset failed', 'error'); return; }
    toast('Reset done - numbering now matches this spreadsheet only.', 'success');
    document.getElementById('checkDataStatusBtn').click();
    checkSpreadsheetCapacity_();
  } catch (err) {
    toast('Network error while resetting.', 'error');
  } finally {
    btn.disabled = false; btn.innerHTML = original;
  }
});

// Non-destructive counterpart to Reset above: re-syncs the Invoice/Customer/
// Product counters to what's actually in the sheet (active spreadsheet +
// any linked archives) WITHOUT forgetting or unlinking those archives. Use
// this after hand-editing an id directly in the sheet.
document.getElementById('refreshNumberingBtn') && document.getElementById('refreshNumberingBtn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter your Super Admin username and password above first.', 'error');
    return;
  }
  if (!confirm(
    'This will re-check the Invoice / Customer / Product numbers against what\'s actually in the spreadsheet ' +
    '(including any linked archives) and update the next-number counters to match - useful after hand-editing an ' +
    'id directly in the sheet.\n\nLinked archives are kept exactly as they are - nothing is forgotten or deleted. Continue?'
  )) return;

  const original = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = 'Refreshing...';
  try {
    const r = await apiPost('refreshNumbering', creds);
    if (!r.ok) { toast(r.error || 'Refresh failed', 'error'); return; }
    toast(
      'Numbering refreshed' + (r.archivesScanned ? ' (scanned ' + r.archivesScanned + ' linked archive' + (r.archivesScanned === 1 ? '' : 's') + ')' : '') + '.',
      'success'
    );
    document.getElementById('checkDataStatusBtn').click();
    checkSpreadsheetCapacity_();
  } catch (err) {
    toast('Network error while refreshing numbering.', 'error');
  } finally {
    btn.disabled = false; btn.innerHTML = original;
  }
});

function getSuperAdminCreds() {
  return {
    superAdminUser: document.getElementById('admin_su_user').value,
    superAdminPass: document.getElementById('admin_su_pass').value
  };
}

function renderBillerTable() {
  const tbody = document.getElementById('billerTableBody');
  tbody.innerHTML = state.billers.map(b => `
    <tr>
      <td>${escapeHtml(b.billerId)}</td>
      <td>${escapeHtml(b.name)}</td>
      <td><button class="toggle ${b.active ? 'on' : ''}" data-id="${b.billerId}" data-action="toggle"></button></td>
      <td><button class="toggle ${b.canAccessTax ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessTax"></button></td>
      <td><button class="toggle ${b.canAccessBank ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessBank"></button></td>
      <td><button class="toggle ${b.canAccessDiscount ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessDiscount" title="Can apply discounts per bill"></button></td>
      <td><button class="toggle ${b.canAccessDashboard ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessDashboard" title="Can view the Dashboard menu"></button></td>
      <td><button class="toggle ${b.canAccessFindEdit ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessFindEdit"></button></td>
      <td><button class="toggle ${b.canAccessStockView ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessStockView" title="Can view the Inventory menu"></button></td>
      <td><button class="toggle ${b.canAccessStockEdit ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessStockEdit" title="Can add / edit stock quantities"></button></td>
      <td><button class="toggle ${b.canAccessReportDownload ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessReportDownload" title="Can download Reports as Excel"></button></td>
      <td><button class="toggle ${b.canAccessLetterpad ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessLetterpad" title="Can open the Letterpad menu (type + print only, nothing is saved)"></button></td>
      <td><button class="toggle ${b.canAccessIncompleteBills !== false ? 'on' : ''}" data-id="${b.billerId}" data-action="access" data-field="canAccessIncompleteBills" title="Can view and close Incomplete (advance) bills"></button></td>
      <td class="row-actions">
        <button class="icon-btn icon-btn-edit" data-id="${b.billerId}" data-action="edit" title="Edit ${escapeHtml(b.name)}" aria-label="Edit">&#9998;</button>
        <button class="icon-btn icon-btn-danger" data-id="${b.billerId}" data-action="delete" title="Delete ${escapeHtml(b.name)}" aria-label="Delete">&#128465;</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => handleBillerAction(btn.dataset.action, btn.dataset.id, btn.dataset.field, btn));
  });
}

async function handleBillerAction(action, billerId, field, btnEl) {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin username & password above first.', 'error');
    return;
  }

  if (action === 'toggle' || action === 'access') {
    // Optimistic update: flip the switch (and the underlying data) the
    // instant it's clicked, so it feels as snappy as any normal toggle -
    // then confirm with the server in the background and quietly revert
    // if the save didn't actually go through. Two Apps Script round trips
    // (save, then re-fetch the whole table) were what made this feel slow
    // before; now there's zero visible wait for the common case.
    const b = state.billers.find(x => x.billerId === billerId);
    if (!b) return;
    const key = action === 'toggle' ? 'active' : field;
    const previousValue = !!b[key];
    const newValue = !previousValue;

    b[key] = newValue;
    if (btnEl) btnEl.classList.toggle('on', newValue);

    const apiAction = action === 'toggle' ? 'toggleBiller' : 'setBillerAccess';
    const payload = action === 'toggle' ? { billerId, ...creds } : { billerId, field, value: newValue, ...creds };
    const r = await apiPost(apiAction, payload);

    if (!r.ok) {
      b[key] = previousValue;
      if (btnEl) btnEl.classList.toggle('on', previousValue);
      toast(r.error || 'Update failed', 'error');
      return;
    }

    if (action === 'toggle') {
      toast('Biller status updated', 'success');
    } else if (field === 'canAccessStockEdit' && newValue) {
      // Stock Edit auto-grants Stock View server-side - that OTHER toggle
      // may have just changed too, so this one case still needs a quiet
      // background refresh to pick it up (doesn't block the click itself).
      toast('Stock Edit access granted (Stock View enabled automatically)', 'success');
      refreshBillers();
    } else if (field === 'canAccessStockView' && !newValue) {
      toast('Stock View access removed (Stock Edit disabled automatically)', 'success');
      refreshBillers();
    } else {
      toast('Access updated', 'success');
    }
  } else if (action === 'delete') {
    if (!confirm('Delete biller ' + billerId + '?')) return;
    const r = await apiPost('deleteBiller', { billerId, ...creds });
    if (r.ok) { await refreshBillers(); toast('Biller deleted', 'success'); }
    else toast(r.error, 'error');
  } else if (action === 'edit') {
    const b = state.billers.find(x => x.billerId === billerId);
    openBillerModal(b);
  }
}

async function refreshBillers() {
  const r = await apiGet('getBillers');
  if (r.ok) { state.billers = r.billers; renderBillerTable(); populateBillerDropdown(); }
}

document.getElementById('addBillerBtn').addEventListener('click', () => openBillerModal(null));

function openBillerModal(biller) {
  document.getElementById('billerModalTitle').textContent = biller ? 'Edit Biller' : 'Add Biller';
  document.getElementById('bm_editId').value = biller ? biller.billerId : '';
  document.getElementById('bm_name').value = biller ? biller.name : '';
  document.getElementById('bm_password').value = '';
  clearErrorsIn_(document.getElementById('billerModal'));
  document.getElementById('billerModal').classList.add('show');
}
document.getElementById('bm_cancel').addEventListener('click', () => document.getElementById('billerModal').classList.remove('show'));
document.getElementById('bm_save').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) { toast('Enter Super Admin credentials above first.', 'error'); return; }
  const editId = document.getElementById('bm_editId').value;
  const existing = editId ? state.billers.find(x => x.billerId === editId) : null;
  clearErrorsIn_(document.getElementById('billerModal'));
  const rawName = document.getElementById('bm_name').value;
  // An existing biller's unchanged name is always accepted as-is.
  const nameRes = (existing && vLine_(rawName) === vLine_(existing.name)) ? vRes_(vLine_(rawName)) : vPersonName_(rawName, 'Biller Name', true);
  const passRes = vPassword_(document.getElementById('bm_password').value, 'Password', 6, !editId);
  const check = applyChecks_([['bm_name', nameRes, 'name'], ['bm_password', passRes, 'password']]);
  if (!check.ok) { toast(check.firstError, 'error'); return; }
  const btn = document.getElementById('bm_save');
  btn.disabled = true;
  try {
    const r = await apiPost('saveBiller', { editBillerId: editId || null, name: check.values.name, password: check.values.password, ...creds });
    if (r.ok) {
      document.getElementById('billerModal').classList.remove('show');
      await refreshBillers();
      toast('Biller saved', 'success');
    } else {
      markServerFieldError_(r, { name: 'bm_name', password: 'bm_password' });
      toast(r.error, 'error');
    }
  } catch (err) {
    toast('Network error while saving the biller.', 'error');
  } finally {
    btn.disabled = false;
  }
});

// Shop settings save

// Full settings (bank details, GSTIN, toggles...) only come with the logged-in
// bootstrap - the public getSettings call carries just name, logo and colours.
async function reloadFullSettings_() {
  try {
    const r = await apiGet('bootstrap');
    if (r.ok) {
      state.settings = r.settings;
      state.products = r.products;
      state.billers = r.billers;
      state.customers = r.customers || [];
      loadSessionRole_(r.me);
    }
  } catch (e) { /* keep what is on screen */ }
}


document.getElementById('refreshDashboardSheetBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) { toast('Enter Super Admin credentials above first.', 'error'); return; }
  const r = await apiPost('refreshDashboardSheet', creds);
  if (r.ok) toast('Dashboard sheet & charts refreshed', 'success');
  else toast(r.error || 'Refresh failed', 'error');
});





// Validates a group of Settings inputs - [inputId, settingsKey, validator].
// Like the server, only fields that were actually CHANGED are checked, so a
// value saved before these rules existed never blocks saving something
// else. Each changed field is shown back in its cleaned form (e.g. a link
// gets its missing https:// added). Returns the values to send, or null.
function collectSettings_(fields) {
  const checks = [], out = {};
  fields.forEach(([id, key, validate]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const raw = el.value;
    const stored = state.settings[key];
    if (vLine_(raw) === vLine_(stored == null ? '' : stored)) { out[key] = raw.trim(); return; }
    const res = validate(raw);
    checks.push([el, res]);
    if (!res.error) { out[key] = res.value; el.value = res.value; }
  });
  const result = applyChecks_(checks);
  if (!result.ok) { toast(result.firstError, 'error'); return null; }
  return out;
}
const upperNoSpace_ = v => v.toUpperCase().replace(/\s/g, '');

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) { toast('Enter Super Admin credentials above first.', 'error'); return; }
  clearErrorsIn_(document.getElementById('tab-shop'));
  const values = collectSettings_([
    ['s_logo', 'LogoURL', v => vUrl_(v, 'App Logo URL')],
    ['s_printLogo', 'PrintLogoURL', v => vUrl_(v, 'Bill Logo URL')],
    ['s_letterheadLogo', 'LetterheadLogoURL', v => vUrl_(v, 'Letterhead Logo URL')],
    ['s_companyName', 'CompanyName', v => vFreeText_(v, 'Shop Name', 80, true, 2)],
    ['s_appTitle', 'AppTitle', v => vFreeText_(v, 'App Title', 60, false)],
    ['s_phone', 'Phone', v => vShopPhone_(v, 'Phone')],
    ['s_address', 'Address', v => vAddress_(v, 'Address')],
    ['s_website', 'Website', v => vPattern_(v, 'Website', VR.WEBSITE, 100, 'is not a valid website (e.g. www.example.com).', x => x.replace(/\s/g, ''))],
    ['s_gst', 'GSTNumber', v => vPattern_(v, 'GST Number', VR.GSTIN, 15, 'must be a valid 15-character GSTIN (e.g. 33ABCDE1234F1Z5).', upperNoSpace_)],
    ['s_socialWhatsapp', 'SocialWhatsApp', v => vMobile_(v, 'WhatsApp Number', false)],
    ['s_socialInstagram', 'SocialInstagram', v => vUrl_(v, 'Instagram URL')],
    ['s_socialFacebook', 'SocialFacebook', v => vUrl_(v, 'Facebook URL')],
    ['s_socialLinkedin', 'SocialLinkedIn', v => vUrl_(v, 'LinkedIn URL')],
    ['s_socialYoutube', 'SocialYouTube', v => vUrl_(v, 'YouTube URL')]
  ]);
  if (!values) return;
  const payload = Object.assign({}, creds, values);
  const btn = document.getElementById('saveSettingsBtn');
  btn.disabled = true;
  try {
    const r = await apiPost('updateSettings', payload);
    if (r.ok) {
      toast('Shop details saved', 'success');
      // Keep local state in sync even if a stale backend omits a field
      state.settings = Object.assign({}, state.settings, values);
      await reloadFullSettings_();
      applySettingsToUI();
      renderPreview();
    } else {
      markServerFieldError_(r, SETTINGS_FIELD_IDS_);
      toast(r.error, 'error');
    }
  } catch (err) {
    toast('Network error while saving shop details.', 'error');
  } finally {
    btn.disabled = false;
  }
});

const SETTINGS_FIELD_IDS_ = {
  LogoURL: 's_logo', PrintLogoURL: 's_printLogo', LetterheadLogoURL: 's_letterheadLogo', AppTitle: 's_appTitle', TermsText: 's_terms',
  CompanyName: 's_companyName', Phone: 's_phone',
  Address: 's_address', Website: 's_website', GSTNumber: 's_gst', SocialWhatsApp: 's_socialWhatsapp',
  SocialInstagram: 's_socialInstagram', SocialFacebook: 's_socialFacebook', SocialLinkedIn: 's_socialLinkedin',
  SocialYouTube: 's_socialYoutube', CompanyEmail: 's_companyEmail', CGSTPercent: 's_cgst', SGSTPercent: 's_sgst',
  BankName: 's_bankName', BankAccountNo: 's_bankAccountNo', BankIFSC: 's_bankIFSC',
  BankAccountHolder: 's_bankAccountHolder', AuthorizedSignatoryLabel: 's_signatoryLabel',
  newSuperAdminUser: 'acc_newUser', newSuperAdminPass: 'acc_newPass'
};


function updateTermsCharHint_() {
  const el = document.getElementById('s_terms');
  const hint = document.getElementById('s_termsHint');
  if (!el || !hint) return;
  const n = (el.value || '').length;
  const max = VLIMIT.TERMS_MAX || 800;
  hint.textContent = 'Shown at the bottom of every bill when enabled. ' + n + ' / ' + max + ' characters. Each line becomes one numbered point.';
  hint.style.color = n > max ? 'var(--danger)' : '';
}
document.getElementById('s_terms') && document.getElementById('s_terms').addEventListener('input', updateTermsCharHint_);


function syncBackupNameModeUI_() {
  const mode = (document.getElementById('s_backupNameMode') || {}).value || 'sheet';
  const wrap = document.getElementById('s_backupNamePrefixWrap');
  if (wrap) wrap.style.opacity = mode === 'custom' ? '1' : '0.55';
  const inp = document.getElementById('s_backupNamePrefix');
  if (inp) inp.disabled = mode !== 'custom';
}

function renderBackupStatusPanel_(s) {
  const panel = document.getElementById('backupStatusPanel');
  const sourceInfo = document.getElementById('backupSourceInfo');
  s = s || state.settings || {};
  const sched = s.BackupSchedule || 'daily';
  const hour = s.BackupHour != null ? Number(s.BackupHour) : 2;
  const ret = s.BackupRetention != null ? Number(s.BackupRetention) : 1;
  const hourLabel = (function () {
    const h = ((hour % 24) + 24) % 24;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ':00 ' + ampm;
  })();
  const schedLabel = ({ off: 'Off', daily: 'Every day', weekly: 'Every week (Sunday)', monthly: 'Every month (1st)' })[sched] || sched;
  const retLabel = ret === 0 ? 'Keep every backup' : (ret === 1 ? 'Replace previous (keep only latest)' : ('Keep last ' + ret + ' backups'));
  let last = 'Not yet run from this app';
  if (s.BackupLastAt) {
    try {
      const d = new Date(s.BackupLastAt);
      last = isNaN(d.getTime()) ? s.BackupLastAt : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
    } catch (e) { last = s.BackupLastAt; }
  }
  const folder = escapeHtml(s.BackupFolderName || ('KLG Billing Backups - ' + (s.BranchCode || 'CBE')));
  const sourceName = s.BackupSourceSpreadsheetName || '—';
  const sourceId = s.BackupSourceSpreadsheetId || '';
  const nameMode = s.BackupNameMode === 'custom' ? 'Custom prefix' : 'Spreadsheet name (automatic)';
  const prefix = s.BackupNamePrefix || '';
  const exampleBase = (s.BackupNameMode === 'custom' && prefix) ? prefix : (sourceName !== '—' ? sourceName : 'YourSheetName');
  if (sourceInfo) {
    sourceInfo.innerHTML =
      '<div><b>Spreadsheet being backed up:</b> ' + escapeHtml(sourceName) + '</div>' +
      (sourceId ? ('<div><b>Spreadsheet ID:</b> <code style="font-size:11px;">' + escapeHtml(sourceId) + '</code></div>') : '') +
      '<div style="margin-top:4px;">This is always the <b>active</b> sheet this app is connected to. A new database sheet or a renamed sheet is used automatically.</div>';
  }
  if (panel) {
    panel.innerHTML =
      '<div><b>Schedule:</b> ' + escapeHtml(schedLabel) + (sched === 'off' ? '' : (' at ' + escapeHtml(hourLabel))) + '</div>' +
      '<div><b>Retention:</b> ' + escapeHtml(retLabel) + '</div>' +
      '<div><b>Drive folder:</b> ' + folder + '</div>' +
      '<div><b>File name style:</b> ' + escapeHtml(nameMode) +
        (s.BackupNameMode === 'custom' && prefix ? (' (“' + escapeHtml(prefix) + '”)') : '') + '</div>' +
      '<div><b>Example next file:</b> ' + escapeHtml(exampleBase + ' - Backup yyyy-MM-dd_HH-mm') + '</div>' +
      '<div><b>Last backup:</b> ' + escapeHtml(last) + '</div>' +
      '<div><b>Last file:</b> ' + (s.BackupLastName ? escapeHtml(s.BackupLastName) : '—') + '</div>';
  }
}

document.getElementById('s_backupNameMode') && document.getElementById('s_backupNameMode').addEventListener('change', syncBackupNameModeUI_);

document.getElementById('saveBackupSettingsBtn') && document.getElementById('saveBackupSettingsBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin credentials at the top of Admin Settings first.', 'error');
    return;
  }
  const status = document.getElementById('backupStatus');
  const btn = document.getElementById('saveBackupSettingsBtn');
  const mode = (document.getElementById('s_backupNameMode') || {}).value || 'sheet';
  const prefix = ((document.getElementById('s_backupNamePrefix') || {}).value || '').trim();
  if (mode === 'custom' && !prefix) {
    toast('Enter a custom name prefix, or switch back to “Spreadsheet name”.', 'error');
    return;
  }
  const payload = Object.assign({}, creds, {
    BackupSchedule: (document.getElementById('s_backupSchedule') || {}).value || 'daily',
    BackupHour: (document.getElementById('s_backupHour') || {}).value || '2',
    BackupRetention: (document.getElementById('s_backupRetention') || {}).value || '1',
    BackupFolderName: ((document.getElementById('s_backupFolderName') || {}).value || '').trim(),
    BackupNameMode: mode,
    BackupNamePrefix: prefix
  });
  btn.disabled = true;
  if (status) status.textContent = 'Saving backup settings...';
  try {
    const r = await apiPost('updateSettings', payload);
    if (!r.ok) {
      toast(r.error || 'Could not save backup settings.', 'error');
      if (status) status.textContent = r.error || 'Failed.';
      return;
    }
    const branch = (state.settings && state.settings.BranchCode) || 'CBE';
    state.settings = Object.assign({}, state.settings, {
      BackupSchedule: payload.BackupSchedule,
      BackupHour: Number(payload.BackupHour),
      BackupRetention: Number(payload.BackupRetention),
      BackupFolderNameRaw: payload.BackupFolderName,
      BackupFolderName: payload.BackupFolderName || ('KLG Billing Backups - ' + branch),
      BackupNameMode: payload.BackupNameMode,
      BackupNamePrefix: payload.BackupNamePrefix
    });
    renderBackupStatusPanel_(state.settings);
    toast('Backup settings saved. Timer updated.', 'success');
    if (status) status.textContent = 'Saved. Folder, file name and schedule will be used on the next backup.';
  } catch (e) {
    toast(String(e), 'error');
    if (status) status.textContent = String(e);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('runBackupNowBtn') && document.getElementById('runBackupNowBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin credentials at the top of Admin Settings first.', 'error');
    return;
  }
  const status = document.getElementById('backupStatus');
  const btn = document.getElementById('runBackupNowBtn');
  btn.disabled = true;
  if (status) status.textContent = 'Creating backup in Google Drive...';
  try {
    const r = await apiPost('runBackupNow', creds);
    if (!r.ok) {
      toast(r.error || 'Backup failed.', 'error');
      if (status) status.textContent = r.error || 'Failed.';
      return;
    }
    state.settings = Object.assign({}, state.settings, {
      BackupLastAt: new Date().toISOString(),
      BackupLastName: r.name || state.settings.BackupLastName,
      BackupSourceSpreadsheetName: r.sourceName || state.settings.BackupSourceSpreadsheetName
    });
    renderBackupStatusPanel_(state.settings);
    toast(r.message || 'Backup completed.', 'success');
    if (status) status.textContent = r.message || 'Backup completed.';
  } catch (e) {
    toast(String(e), 'error');
    if (status) status.textContent = String(e);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('saveInvoiceSettingsBtn').addEventListener('click', async () => {
  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) { toast('Enter Super Admin credentials above first.', 'error'); return; }
  clearErrorsIn_(document.getElementById('tab-invoice'));
  const values = collectSettings_([
    ['s_companyEmail', 'CompanyEmail', v => vEmail_(v, 'Shop Email', false)],
    ['s_cgst', 'CGSTPercent', v => vPercent_(v, 'CGST %')],
    ['s_sgst', 'SGSTPercent', v => vPercent_(v, 'SGST %')],
    ['s_bankName', 'BankName', v => vPattern_(v, 'Bank Name', VR.ORG_NAME, 60, 'can only contain letters, numbers, spaces and . , & \' ( ) -')],
    ['s_bankAccountNo', 'BankAccountNo', v => vPattern_(v, 'Account Number', VR.ACCOUNT_NO, 18, 'must be 9 to 18 digits (digits only).', x => x.replace(/\s/g, ''))],
    ['s_bankIFSC', 'BankIFSC', v => vPattern_(v, 'IFSC Code', VR.IFSC, 11, 'must be a valid 11-character IFSC (e.g. YESB0000123).', upperNoSpace_)],
    ['s_bankAccountHolder', 'BankAccountHolder', v => vPattern_(v, 'Account Holder Name', VR.ORG_NAME, 80, 'can only contain letters, numbers, spaces and . , & \' ( ) -')],
    ['s_signatoryLabel', 'AuthorizedSignatoryLabel', v => vFreeText_(v, 'Signatory Label', 40, false)],
    ['s_terms', 'TermsText', v => vMultiText_(v, 'Terms & Conditions', VLIMIT.TERMS_MAX)]
  ]);
  if (!values) return;
  const payload = Object.assign({}, creds, values, {
    CGSTPercent: Number(values.CGSTPercent) || 0,
    SGSTPercent: Number(values.SGSTPercent) || 0,
    AuthorizedSignatoryLabel: values.AuthorizedSignatoryLabel || 'Authorized Signatory',
    ShowCompanyEmail: document.getElementById('s_showCompanyEmail').value,
    ShowTaxOnBill: document.getElementById('s_showTaxOnBill').value,
    ShowBankDetails: document.getElementById('s_showBankDetails').value,
    ShowDiscountOption: document.getElementById('s_showDiscountOption').value,
    ShowAuthorizedSignatory: document.getElementById('s_showAuthorizedSignatory').value,
    ShowHSNOnBill: document.getElementById('s_showHsn').value,
    ShowAmountInWords: document.getElementById('s_showWords').value,
    ShowTerms: document.getElementById('s_showTerms').value
  });
  const btn = document.getElementById('saveInvoiceSettingsBtn');
  btn.disabled = true;
  try {
    const r = await apiPost('updateSettings', payload);
    if (r.ok) {
      toast('Invoice / Tax settings saved', 'success');
      await reloadFullSettings_();
      applySettingsToUI(); refreshBillToggleVisibility_(); renderPreview();
    } else {
      markServerFieldError_(r, SETTINGS_FIELD_IDS_);
      toast(r.error, 'error');
    }
  } catch (err) {
    toast('Network error while saving invoice settings.', 'error');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('saveAccountBtn').addEventListener('click', async () => {
  const statusEl = document.getElementById('accountStatus');
  statusEl.textContent = ''; statusEl.className = 'biller-status';

  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    statusEl.textContent = 'Enter your CURRENT Super Admin username & password above first.';
    statusEl.className = 'biller-status err';
    return;
  }
  clearErrorsIn_(document.getElementById('tab-account'));
  const newUser = vLine_(document.getElementById('acc_newUser').value);
  const newPass = document.getElementById('acc_newPass').value;
  const confirmPass = document.getElementById('acc_confirmPass').value;

  if (!newUser && !newPass) {
    statusEl.textContent = 'Enter a new username and/or a new password to change.';
    statusEl.className = 'biller-status err';
    return;
  }
  const checks = [];
  if (newUser) {
    checks.push(['acc_newUser', (newUser.length < 3 || newUser.length > 40 || !VR.ADMIN_USER.test(newUser))
      ? vRes_(newUser, 'New username must be 3 to 40 characters - letters, numbers, spaces and . _ - @ only.')
      : vRes_(newUser)]);
  }
  if (newPass) {
    checks.push(['acc_newPass', vPassword_(newPass, 'New password', 8, true)]);
    checks.push(['acc_confirmPass', newPass === confirmPass ? vRes_(confirmPass) : vRes_(confirmPass, 'New password and confirmation do not match.')]);
  }
  const accCheck = applyChecks_(checks);
  if (!accCheck.ok) {
    statusEl.textContent = accCheck.firstError;
    statusEl.className = 'biller-status err';
    return;
  }

  const btn = document.getElementById('saveAccountBtn');
  btn.disabled = true; btn.textContent = 'Updating...';
  try {
    const r = await apiPost('updateSettings', {
      ...creds,
      newSuperAdminUser: newUser || undefined,
      newSuperAdminPass: newPass || undefined
    });
    if (r.ok) {
      toast('Login updated - please log in again with your new credentials', 'success');
      // Shared key list (includes the session token, which this hand-typed
      // list used to miss - the old login's token lingered in the tab).
      clearSession_();
      setTimeout(() => location.reload(), 1200);
    } else {
      markServerFieldError_(r, SETTINGS_FIELD_IDS_);
      statusEl.textContent = r.error || 'Could not update login.';
      statusEl.className = 'biller-status err';
    }
  } catch (err) {
    statusEl.textContent = 'Network error while updating login.';
    statusEl.className = 'biller-status err';
  } finally {
    btn.disabled = false; btn.textContent = 'Update My Login';
  }
});

// Products tab - locked by default. Clicking the pencil icon enables that
// row's Name/Price for editing; Save/Cancel then commit or discard. Active/
// Inactive is a one-click toggle (auto-saves immediately, like Billers).
// All edits/deletes require Super Admin credentials entered above.
let productEditingId = null;

function renderProductTable() {
  const tbody = document.getElementById('productTableBody');
  tbody.innerHTML = state.products.map(p => productRowHtml_(p)).join('');
  decorateInputs_(tbody);
  tbody.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => handleProductRowAction_(btn.dataset.action, btn.dataset.id));
  });
}

function productRowHtml_(p) {
  const editing = String(p.id) === String(productEditingId);
  const activeToggle = `<button class="toggle ${p.active ? 'on' : ''}" data-id="${p.id}" data-action="toggleActive" title="${p.active ? 'Active' : 'Inactive'}"></button>`;
  const stockCell = (p.stock === null || p.stock === undefined)
    ? '<span style="color:var(--muted);">Not tracked</span>'
    : `<b>${p.stock}</b>`;

  if (editing) {
    return `
      <tr data-id="${p.id}" class="editing">
        <td>${escapeHtml(p.id)}</td>
        <td><input type="text" class="pt-name" value="${escapeHtml(p.name)}"></td>
        <td><input type="text" class="pt-hsn" value="${escapeHtml(p.hsn || '')}" placeholder="optional" style="width:100px;"></td>
        <td><input type="number" class="pt-price" min="0" step="0.01" value="${Number(p.defaultPrice)}"></td>
        <td>${stockCell}</td>
        <td>${activeToggle}</td>
        <td class="row-actions">
          <button class="btn btn-primary btn-sm" data-id="${p.id}" data-action="save">Save</button>
          <button class="btn btn-outline btn-sm" data-id="${p.id}" data-action="cancel">Cancel</button>
        </td>
      </tr>`;
  }
  return `
    <tr data-id="${p.id}">
      <td>${escapeHtml(p.id)}</td>
      <td>${escapeHtml(p.name)}</td>
      <td>${p.hsn ? escapeHtml(p.hsn) : '<span style="color:var(--muted);">-</span>'}</td>
      <td>${formatMoney(p.defaultPrice)}</td>
      <td>${stockCell}</td>
      <td>${activeToggle}</td>
      <td class="row-actions">
        <button class="btn btn-outline btn-sm icon-btn" data-id="${p.id}" data-action="edit" title="Edit">&#9998;</button>
        <button class="btn btn-danger btn-sm icon-btn" data-id="${p.id}" data-action="delete" title="Delete">&#128465;</button>
      </td>
    </tr>`;
}

async function handleProductRowAction_(action, productId) {
  const p = state.products.find(x => String(x.id) === String(productId));
  if (!p) return;

  if (action === 'edit') {
    productEditingId = productId;
    renderProductTable();
    return;
  }

  if (action === 'cancel') {
    productEditingId = null;
    renderProductTable();
    return;
  }

  const creds = getSuperAdminCreds();
  if (!creds.superAdminUser || !creds.superAdminPass) {
    toast('Enter Super Admin username & password above first.', 'error');
    return;
  }

  if (action === 'toggleActive') {
    const r = await apiPost('updateProduct', { productId, name: p.name, defaultPrice: p.defaultPrice, hsn: p.hsn || '', active: !p.active, ...creds });
    if (r.ok) { p.active = !p.active; toast('Product status updated', 'success'); renderProductTable(); }
    else toast(r.error || 'Failed to update', 'error');
    return;
  }

  if (action === 'save') {
    const row = document.querySelector('#productTableBody tr[data-id="' + productId + '"]');
    const nameEl = row.querySelector('.pt-name');
    const priceEl = row.querySelector('.pt-price');
    const hsnEl = row.querySelector('.pt-hsn');
    // Unchanged (older) names are accepted as-is; a renamed one must follow
    // the rules and must not clash with another product - stock and sales
    // are matched by name, so two identical names would mix them up.
    const nameRes = vLine_(nameEl.value) === vLine_(p.name) ? vRes_(vLine_(nameEl.value)) : vProductName_(nameEl.value, 'Product name');
    const clash = !nameRes.error && state.products.find(x => String(x.id) !== String(productId) && vLine_(x.name).toLowerCase() === nameRes.value.toLowerCase());
    const check = applyChecks_([
      [nameEl, clash ? vRes_(nameRes.value, '"' + clash.name + '" already exists in the list.') : nameRes, 'name'],
      [priceEl, vMoney_(priceEl.value, 'Default Price', true), 'price'],
      [hsnEl, vHsn_(hsnEl.value, 'HSN Code'), 'hsn']
    ]);
    if (!check.ok) { toast(check.firstError, 'error'); return; }
    const name = check.values.name, defaultPrice = check.values.price, hsn = check.values.hsn || '';
    const r = await apiPost('updateProduct', { productId, name, defaultPrice, hsn, active: p.active, ...creds });
    if (r.ok) {
      p.name = name; p.defaultPrice = defaultPrice; p.hsn = hsn;
      productEditingId = null;
      toast('Product updated', 'success');
      renderProductTable();
    } else toast(r.error || 'Failed to update', 'error');
    return;
  }

  if (action === 'delete') {
    if (!confirm('Delete product "' + p.name + '"? This cannot be undone.')) return;
    const r = await apiPost('deleteProduct', { productId, ...creds });
    if (r.ok) {
      state.products = state.products.filter(x => String(x.id) !== String(productId));
      if (productEditingId === productId) productEditingId = null;
      toast('Product deleted', 'success');
      renderProductTable();
    } else toast(r.error || 'Failed to delete', 'error');
  }
}

document.getElementById('addProductBtnAdmin').addEventListener('click', async () => {
  clearErrorsIn_(document.getElementById('tab-products'));
  const nameRes = vProductName_(document.getElementById('np_name').value, 'Product name');
  const clash = !nameRes.error && state.products.find(x => vLine_(x.name).toLowerCase() === nameRes.value.toLowerCase());
  const check = applyChecks_([
    ['np_name', clash ? vRes_(nameRes.value, '"' + clash.name + '" already exists in the list.') : nameRes, 'name'],
    ['np_price', vMoney_(document.getElementById('np_price').value, 'Default Price', false), 'price'],
    ['np_hsn', vHsn_(document.getElementById('np_hsn').value, 'HSN Code'), 'hsn'],
    ['np_stock', vInt_(document.getElementById('np_stock').value.trim(), 'Starting Stock', 0, VLIMIT.STOCK_MAX, false, ''), 'stock']
  ]);
  if (!check.ok) { toast(check.firstError, 'error'); return; }
  const { name, price } = check.values;
  const hasStock = check.values.stock !== '';
  const payload = { name, defaultPrice: price, hsn: check.values.hsn || '' };
  if (hasStock) payload.stock = check.values.stock;
  const btn = document.getElementById('addProductBtnAdmin');
  btn.disabled = true;
  try {
    const r = await apiPost('addProduct', payload);
    if (r.ok) {
      state.products.push({ id: r.productId, name, defaultPrice: price, hsn: payload.hsn, active: true, stock: hasStock ? check.values.stock : null, lowStockThreshold: 5 });
      renderProductTable();
      document.getElementById('np_name').value = ''; document.getElementById('np_price').value = ''; document.getElementById('np_stock').value = ''; document.getElementById('np_hsn').value = '';
      toast('Product added', 'success');
    } else {
      markServerFieldError_(r, { name: 'np_name', defaultPrice: 'np_price', stock: 'np_stock', hsn: 'np_hsn' });
      toast(r.error, 'error');
    }
  } catch (err) {
    toast('Network error while adding the product.', 'error');
  } finally {
    btn.disabled = false;
  }
});

// -------------------------------------------------------------------------
// 15b. INVENTORY (LIVE STOCK) VIEW
// -------------------------------------------------------------------------
async function loadInventory() {
  try {
    const r = await apiGet('getProducts');
    if (r.ok) state.products = r.products;
  } catch (err) { /* fall back to whatever is already in state.products */ }
  renderInventoryTable();
  loadInventoryLog_();
}

document.getElementById('refreshInventoryBtn').addEventListener('click', loadInventory);
document.getElementById('invSearch').addEventListener('input', renderInventoryTable);

function inventoryStockStatus_(p) {
  if (p.stock === null || p.stock === undefined) return { cls: 'na', label: 'Not Tracked' };
  const threshold = p.lowStockThreshold != null ? p.lowStockThreshold : 5;
  if (p.stock <= 0) return { cls: 'out', label: p.stock < 0 ? 'Oversold' : 'Out of Stock' };
  if (p.stock <= threshold) return { cls: 'low', label: 'Low Stock' };
  return { cls: 'ok', label: 'In Stock' };
}

function renderInventoryTable() {
  const canEdit = canEditInventory_();
  const actionsHeader = document.getElementById('invActionsHeader');
  if (actionsHeader) actionsHeader.style.display = canEdit ? '' : 'none';

  const q = (document.getElementById('invSearch').value || '').trim().toLowerCase();
  const list = state.products
    .filter(p => !q || p.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));

  let tracked = 0, low = 0, out = 0;
  state.products.forEach(p => {
    if (p.stock === null || p.stock === undefined) return;
    tracked++;
    const threshold = p.lowStockThreshold != null ? p.lowStockThreshold : 5;
    if (p.stock <= 0) out++;
    else if (p.stock <= threshold) low++;
  });
  document.getElementById('invTrackedCount').textContent = tracked;
  document.getElementById('invLowCount').textContent = low;
  document.getElementById('invOutCount').textContent = out;

  const tbody = document.getElementById('inventoryTableBody');
  document.getElementById('invEmptyHint').style.display = list.length ? 'none' : 'block';

  tbody.innerHTML = list.map(p => {
    const status = inventoryStockStatus_(p);
    const isTracked = p.stock !== null && p.stock !== undefined;
    const stockDisplay = isTracked ? p.stock : '-';
    const thresholdDisplay = p.lowStockThreshold != null ? p.lowStockThreshold : 5;

    let actionsCell = '';
    if (canEdit) {
      if (!isTracked) {
        actionsCell = `<button class="btn btn-outline btn-sm inv-track-btn" data-id="${p.id}" data-action="startTracking">+ Start Tracking</button>`;
      } else {
        actionsCell = `
          <div class="inv-edit-row">
            <button type="button" class="inv-step-btn" data-id="${p.id}" data-action="step" data-delta="-1" title="Decrease by 1">&minus;</button>
            <input type="number" class="inv-stock-input" data-id="${p.id}" value="${p.stock}" min="0">
            <button type="button" class="inv-step-btn" data-id="${p.id}" data-action="step" data-delta="1" title="Increase by 1">+</button>
            <button class="btn btn-primary btn-sm" data-id="${p.id}" data-action="saveStock">Save</button>
          </div>`;
      }
    }

    return `
      <tr data-id="${p.id}">
        <td>${escapeHtml(p.name)}${p.active === false ? ' <span style="color:var(--muted);font-size:11px;">(inactive)</span>' : ''}</td>
        <td class="inv-stock-cell">${stockDisplay}</td>
        <td>${(canEdit && isTracked) ? `<input type="number" class="inv-threshold-input" data-id="${p.id}" value="${thresholdDisplay}" min="0">` : thresholdDisplay}</td>
        <td><span class="inv-status-badge ${status.cls}">${status.label}</span></td>
        ${canEdit ? `<td>${actionsCell}</td>` : ''}
      </tr>`;
  }).join('');

  if (!canEdit) return;
  decorateInputs_(tbody);
  tbody.querySelectorAll('button[data-action]').forEach(btn => {
    btn.addEventListener('click', () => handleInventoryAction_(btn.dataset.action, btn.dataset.id, btn.dataset.delta));
  });
}

// Stock changes are authorized by the logged-in session on the server (a
// biller needs the Stock Edit switch) - nobody is asked for a password here.
function getStockAuthPayload_() { return {}; }
function requireSuperAdminForInventory_() { return true; }

async function handleInventoryAction_(action, productId, deltaAttr) {
  const p = state.products.find(x => String(x.id) === String(productId));
  if (!p) return;

  if (action === 'step') {
    // Local-only nudge - nothing is written until "Save" is pressed, so a
    // stray click never silently changes the sheet.
    const row = document.querySelector('#inventoryTableBody tr[data-id="' + productId + '"]');
    const input = row.querySelector('.inv-stock-input');
    const delta = Number(deltaAttr) || 0;
    input.value = Math.min(VLIMIT.STOCK_MAX, Math.max(0, (Number(input.value) || 0) + delta));
    clearFieldError_(input);
    return;
  }

  if (action === 'startTracking') {
    if (!requireSuperAdminForInventory_()) return;
    const val = prompt('Starting stock count for "' + p.name + '" (whole number):', '0');
    if (val === null) return;
    const res = vInt_(String(val).trim(), 'Starting stock', 0, VLIMIT.STOCK_MAX, true);
    if (res.error) { toast(res.error, 'error'); return; }
    const n = res.value;
    const r = await apiPost('setProductStock', Object.assign({ productId, mode: 'set', value: n }, getStockAuthPayload_()));
    if (r.ok) {
      p.stock = r.newStock;
      toast(p.name + ' is now tracked (' + r.newStock + ' in stock)', 'success');
      renderInventoryTable(); refreshAllStockBadges(); loadInventoryLog_();
    } else toast(r.error || 'Failed to set stock', 'error');
    return;
  }

  if (action === 'saveStock') {
    if (!requireSuperAdminForInventory_()) return;
    const row = document.querySelector('#inventoryTableBody tr[data-id="' + productId + '"]');
    const stockInput = row.querySelector('.inv-stock-input');
    const thresholdInput = row.querySelector('.inv-threshold-input');
    // An emptied box used to save as 0 stock without any warning.
    const checks = [[stockInput, vInt_(stockInput.value.trim(), 'Stock', 0, VLIMIT.STOCK_MAX, true), 'stock']];
    if (thresholdInput) checks.push([thresholdInput, vInt_(thresholdInput.value.trim(), 'Low stock alert', 0, VLIMIT.THRESHOLD_MAX, true), 'threshold']);
    const check = applyChecks_(checks);
    if (!check.ok) { toast(check.firstError, 'error'); return; }
    const newStock = check.values.stock;
    const payload = Object.assign({ productId, mode: 'set', value: newStock }, getStockAuthPayload_());
    if (thresholdInput) payload.lowStockThreshold = check.values.threshold;
    const r = await apiPost('setProductStock', payload);
    if (r.ok) {
      p.stock = r.newStock;
      if (thresholdInput) p.lowStockThreshold = check.values.threshold;
      toast('Stock updated for ' + p.name, 'success');
      renderInventoryTable(); refreshAllStockBadges(); loadInventoryLog_();
    } else toast(r.error || 'Failed to update stock', 'error');
  }
}

async function loadInventoryLog_() {
  const el = document.getElementById('inventoryLog');
  if (!el) return;
  try {
    const r = await apiGet('getStockLog');
    if (!r.ok || !r.log || !r.log.length) { el.innerHTML = '<div class="inv-log-empty">No stock activity yet.</div>'; return; }
    el.innerHTML = r.log.map(entry => {
      const deltaNum = Number(entry.delta) || 0;
      const deltaCls = deltaNum > 0 ? 'pos' : (deltaNum < 0 ? 'neg' : '');
      const deltaLabel = (deltaNum > 0 ? '+' : '') + deltaNum;
      return `<div class="inv-log-row">
        <span>${escapeHtml(entry.productName)} - ${escapeHtml(entry.changeType)}${entry.billId ? ' (' + escapeHtml(entry.billId) + ')' : ''}</span>
        <span class="inv-log-delta ${deltaCls}">${deltaLabel} &rarr; ${entry.newStock}</span>
      </div>`;
    }).join('');
  } catch (err) {
    el.innerHTML = '<div class="inv-log-empty">Could not load recent activity.</div>';
  }
}

// -------------------------------------------------------------------------
// 16. REPORTS - read-only, per-column-filterable data views. Accessible to
//     EVERY signed-in user (biller or Super Admin) with no permission gate
//     and no editing controls anywhere in this section, by design. All
//     filter/column-visibility state lives only in this browser tab's own
//     `reportState` object - nothing here is written back to the sheet or
//     shared with any other person's session, so two people filtering the
//     same report at the same time never affect each other.
// -------------------------------------------------------------------------
const REPORT_CONFIGS = {
  universal: {    label: 'Universal Report', apiAction: 'getUniversalReport', primaryKey: null,
    // One row per PRODUCT LINE SOLD - a customer who bought 10 products
    // across 3 bills shows up as 10 rows here, not 3. BillID repeats
    // across a bill's own rows on purpose (it has one row per product on
    // that bill) - that's not a duplicate, it's the same bill's line items.
    // No single column is unique per row here (that's expected at this
    // granularity), so unlike other reports there's no "primary key"
    // column locked/highlighted - every column is just a normal filter.
    columns: [
      { key: 'billId',           label: 'Bill ID',            type: 'text',   visible: true },
      { key: 'invoiceDate',      label: 'Invoice Date',       type: 'date',   visible: true },
      { key: 'invoiceTime',      label: 'Invoice Time',       type: 'text',   visible: true },
      { key: 'customerId',       label: 'Customer ID',        type: 'text',   visible: true },
      { key: 'customerName',     label: 'Customer Name',      type: 'text',   visible: true },
      { key: 'companyName',      label: 'Company Name',       type: 'text',   visible: true },
      { key: 'customerGstin',    label: 'Customer GSTIN',     type: 'text',   visible: false },
      { key: 'phone',            label: 'Phone',               type: 'text',   visible: true },
      { key: 'email',            label: 'Email',               type: 'text',   visible: false },
      { key: 'address',          label: 'Address',             type: 'text',   visible: false },
      { key: 'deliveryAddress',  label: 'Delivery Address',    type: 'text',   visible: false },
      { key: 'productName',      label: 'Product',             type: 'text',   visible: true },
      { key: 'hsn',              label: 'HSN',                 type: 'text',   visible: false },
      { key: 'unitPrice',        label: 'Unit Price',          type: 'number', visible: true, format: 'money', noSum: true },
      { key: 'qty',              label: 'Qty',                 type: 'number', visible: true },
      { key: 'grossAmount',      label: 'Gross Amount',        type: 'number', visible: true, format: 'money' },
      // Discount breakdown - the item's own % discount first, then the
      // bill-level "additional discount" % on what's left (see
      // computeBillTotals_ on the server). The two "% " columns are rates
      // (not money) so they're marked noSum - averaging/summing a
      // percentage across rows isn't a meaningful number. The two "Amount"
      // columns ARE money and unique per row, so they sum correctly with
      // no double-counting even across a whole bill's product lines.
      { key: 'itemDiscountPercent', label: 'Item Discount %',      type: 'number', visible: true, format: 'percent', noSum: true },
      { key: 'itemDiscountAmount',  label: 'Item Discount Amount', type: 'number', visible: true, format: 'money' },
      { key: 'billDiscountPercent', label: 'Bill Discount %',      type: 'number', visible: true, format: 'percent', noSum: true },
      { key: 'billDiscountAmount',  label: 'Bill Discount Amount', type: 'number', visible: true, format: 'money' },
      { key: 'lineTotal',        label: 'Net Line Total',      type: 'number', visible: true, format: 'money' },
      { key: 'paymentMethod',    label: 'Payment Method',      type: 'text',   visible: true, format: 'chip' },
      { key: 'paymentStatus',    label: 'Payment Status',      type: 'text',   visible: true, format: 'chip' },
      // These two repeat once per product line on the same bill (they're
      // the WHOLE BILL's totals, not this line's) - summed naively they'd
      // over-count. dedupeBy tells the totals footer to count each BillID
      // only once, so the footer is always correct no matter what's filtered.
      { key: 'totalQty',         label: 'Bill Total Qty',      type: 'number', visible: false, dedupeBy: 'billId' },
      { key: 'totalAmount',      label: 'Bill Total Amount',   type: 'number', visible: true, format: 'money', dedupeBy: 'billId' },
      { key: 'billerId',         label: 'Biller ID',           type: 'text',   visible: false },
      { key: 'billerName',       label: 'Biller',              type: 'text',   visible: true },
      { key: 'createdAt',        label: 'Created At',          type: 'text',   visible: false },
      { key: 'updatedAt',        label: 'Last Updated',        type: 'text',   visible: false },
      { key: 'updatedBy',        label: 'Updated By',          type: 'text',   visible: false },
      { key: 'versionNote',      label: 'Version Note',        type: 'text',   visible: false },
      { key: 'showTaxOverride',  label: 'Tax Shown Override',  type: 'text',   visible: false },
      { key: 'showBankOverride', label: 'Bank Shown Override', type: 'text',   visible: false },
      { key: 'description',      label: 'Description',         type: 'text',   visible: true },
      { key: 'advanceAmount',    label: 'Advance Received',    type: 'number', visible: true, format: 'money', dedupeBy: 'billId' },
      { key: 'advanceReceivedAt',label: 'Advance Date & Time', type: 'text',   visible: false },
      { key: 'advanceReceivedBy',label: 'Advance Collected By',type: 'text',   visible: false },
      { key: 'closureAmount',    label: 'Closure Amount',      type: 'number', visible: true, format: 'money', dedupeBy: 'billId' },
      { key: 'closedAt',         label: 'Closure Date & Time', type: 'text',   visible: true },
      { key: 'closedBy',         label: 'Closed By',           type: 'text',   visible: true },
      { key: 'closurePaymentMethod', label: 'Closure Payment Method', type: 'text', visible: false, format: 'chip' },
      { key: 'pendingAmount',    label: 'Pending Balance',     type: 'number', visible: true, format: 'money', dedupeBy: 'billId' },
      { key: 'auditSummary',     label: 'Full Action History', type: 'text',   visible: false },
      { key: 'isFirstLineOfBill',label: 'First Line Of Bill',  type: 'text',   visible: false },
      { key: 'source',           label: 'Source Spreadsheet',  type: 'text',   visible: false }
    ]
  },
  daily: {
    label: 'Daily Report', apiAction: 'getDailyReport', primaryKey: null,
    // One row per (Date, Product) - but ONLY on a day that product actually
    // had something happen to it (stock added, or it sold). A quiet day
    // for a product simply has no row; nothing is padded in to fill a
    // calendar grid.
    columns: [
      { key: 'date',          label: 'Date',            type: 'date',   visible: true },
      { key: 'product',       label: 'Product',         type: 'text',   visible: true },
      { key: 'addedToStock',  label: 'Added To Stock',  type: 'number', visible: true },
      { key: 'qtySold',       label: 'Qty Sold',        type: 'number', visible: true },
      // Gross -> Item Discount -> Bill Discount -> Net, same breakdown as
      // the Universal Report (see computeBillTotals_ on the server). "Net
      // Revenue" is what was ACTUALLY EARNED that day, after BOTH discount
      // types are taken off Gross Revenue - read that column, not Gross
      // Revenue, as "the real revenue for the day".
      { key: 'grossRevenue',  label: 'Gross Revenue',       type: 'number', visible: true, format: 'money' },
      { key: 'itemDiscount',  label: 'Item Discount',       type: 'number', visible: true, format: 'money' },
      { key: 'billDiscount',  label: 'Bill Discount',       type: 'number', visible: true, format: 'money' },
      { key: 'revenue',       label: 'Net Revenue (Actually Earned)', type: 'number', visible: true, format: 'money' }
    ]
  },
  inventoryLog: {
    label: 'Inventory Log Report', apiAction: 'getInventoryLogReport', primaryKey: null,
    columns: [
      { key: 'date',        label: 'Date',      type: 'date',   visible: true },
      { key: 'time',        label: 'Time',      type: 'text',   visible: true },
      { key: 'billerId',    label: 'Biller ID',   type: 'text',   visible: true },
      { key: 'performedBy', label: 'Biller Name', type: 'text',   visible: true },
      { key: 'role',        label: 'Role',      type: 'text',   visible: false, format: 'chip' },
      { key: 'product',     label: 'Product',   type: 'text',   visible: true },
      { key: 'action',      label: 'Action',    type: 'text',   visible: true, format: 'chip' },
      { key: 'change',      label: 'Change',    type: 'number', visible: true, format: 'signed' },
      { key: 'newStock',    label: 'New Stock', type: 'number', visible: true, noSum: true },
      { key: 'billId',      label: 'Bill ID',   type: 'text',   visible: false },
      { key: 'source',      label: 'Source Spreadsheet', type: 'text', visible: false }
    ]
  }
};

const reportState = { active: 'universal', data: {}, loaded: {}, sourceTruncated: {}, filters: {}, visibleCols: {} };
Object.keys(REPORT_CONFIGS).forEach(key => {
  reportState.filters[key] = {};
  reportState.visibleCols[key] = new Set(REPORT_CONFIGS[key].columns.filter(c => c.visible).map(c => c.key));
});

document.querySelectorAll('.report-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.report-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    reportState.active = tab.dataset.report;
    closeReportColumnsPopover();
    loadReport(reportState.active);
  });
});

document.getElementById('refreshReportBtn').addEventListener('click', () => loadReport(reportState.active, true));

document.getElementById('reportClearFiltersBtn').addEventListener('click', () => {
  reportState.filters[reportState.active] = {};
  renderReportShell();
  toast('Filters cleared', 'success');
});

async function loadReport(key, forceRefresh) {
  const config = REPORT_CONFIGS[key];
  const loadingHint = document.getElementById('reportLoadingHint');

  if (!reportState.loaded[key] || forceRefresh) {
    loadingHint.textContent = 'Loading ' + config.label + '…';
    loadingHint.style.display = 'block';
    try {
      const r = await apiGet(config.apiAction);
      if (r.ok) {
        reportState.data[key] = r.rows;
        reportState.loaded[key] = true;
        reportState.sourceTruncated[key] = !!r.truncated;
      } else {
        toast(r.error || 'Failed to load report', 'error');
        reportState.data[key] = reportState.data[key] || [];
      }
    } catch (err) {
      toast('Failed to load report', 'error');
      reportState.data[key] = reportState.data[key] || [];
    }
    loadingHint.style.display = 'none';
  }
  if (reportState.active === key) renderReportShell();
}

// Builds the header row + the per-column filter row (inputs carry over
// whatever's already in reportState.filters, so switching tabs and coming
// back - or toggling a column's visibility - never loses a typed filter).
// Only rebuilt on tab switch / column-visibility change, never on every
// keystroke, so the filter inputs never lose focus while typing.
function renderReportShell() {
  const key = reportState.active;
  const config = REPORT_CONFIGS[key];
  const visible = reportState.visibleCols[key];
  const cols = config.columns.filter(c => visible.has(c.key));

  document.getElementById('reportHeaderRow').innerHTML = cols.map(c => {
    const isPk = c.key === config.primaryKey;
    return `<th class="report-th${isPk ? ' report-pk-col' : ''}">${isPk ? '&#128273; ' : ''}${escapeHtml(c.label)}</th>`;
  }).join('');

  const filterRow = document.getElementById('reportFilterRow');
  filterRow.innerHTML = cols.map(c => `<th>${reportFilterCellHtml_(key, c)}</th>`).join('');

  cols.forEach(c => {
    if (c.type === 'text') {
      const input = filterRow.querySelector('[data-filter-key="' + c.key + '"]');
      input.addEventListener('input', () => {
        reportState.filters[key][c.key] = { value: input.value };
        renderReportRows();
      });
    } else if (c.type === 'number') {
      const opSel = filterRow.querySelector('[data-filter-op="' + c.key + '"]');
      const valInput = filterRow.querySelector('[data-filter-val="' + c.key + '"]');
      const update = () => { reportState.filters[key][c.key] = { op: opSel.value, value: valInput.value }; renderReportRows(); };
      opSel.addEventListener('change', update);
      valInput.addEventListener('input', update);
    } else if (c.type === 'date') {
      const fromInput = filterRow.querySelector('[data-filter-from="' + c.key + '"]');
      const toInput = filterRow.querySelector('[data-filter-to="' + c.key + '"]');
      const update = () => { reportState.filters[key][c.key] = { from: fromInput.value, to: toInput.value }; renderReportRows(); };
      fromInput.addEventListener('change', update);
      toInput.addEventListener('change', update);
    }
  });

  const sourceHint = document.getElementById('reportSourceCapHint');
  if (reportState.sourceTruncated[key]) {
    sourceHint.style.display = 'block';
    sourceHint.textContent = 'Showing the ' + (reportState.data[key] || []).length.toLocaleString() +
      ' most recent records. Older history still lives in the sheet - see the "Reports & row limits" note in Admin Settings for archiving guidance.';
  } else {
    sourceHint.style.display = 'none';
  }

  renderReportColumnsList_();
  renderReportRows();
}

function reportFilterCellHtml_(reportKey, col) {
  const f = reportState.filters[reportKey][col.key] || {};
  if (col.type === 'text') {
    return `<input type="text" class="report-filter-input" data-filter-key="${col.key}" placeholder="Filter..." value="${escapeHtml(f.value || '')}">`;
  }
  if (col.type === 'number') {
    const op = f.op || '=';
    return `
      <div class="report-filter-cell-num">
        <select data-filter-op="${col.key}">
          <option value="=" ${op === '=' ? 'selected' : ''}>=</option>
          <option value=">=" ${op === '>=' ? 'selected' : ''}>&ge;</option>
          <option value="<=" ${op === '<=' ? 'selected' : ''}>&le;</option>
        </select>
        <input type="number" data-filter-val="${col.key}" placeholder="value" value="${f.value !== undefined && f.value !== null ? f.value : ''}">
      </div>`;
  }
  if (col.type === 'date') {
    return `
      <div class="report-filter-cell-date">
        <input type="date" data-filter-from="${col.key}" title="From" value="${f.from || ''}">
        <input type="date" data-filter-to="${col.key}" title="To" value="${f.to || ''}">
      </div>`;
  }
  return '';
}

// Rebuilds ONLY the tbody - this is what runs on every keystroke, so it has
// to stay cheap and must never touch the filter inputs themselves.
function renderReportRows() {
  const key = reportState.active;
  const config = REPORT_CONFIGS[key];
  const visible = reportState.visibleCols[key];
  const cols = config.columns.filter(c => visible.has(c.key));
  const rawRows = reportState.data[key] || [];
  const filtered = filterReportRows_(rawRows, reportState.filters[key], config);

  document.getElementById('reportRowCount').textContent =
    filtered.length.toLocaleString() + ' of ' + rawRows.length.toLocaleString() + ' rows';
  document.getElementById('reportEmptyHint').style.display = (rawRows.length && !filtered.length) ? 'block' : 'none';

  const MAX_RENDER = 800; // keeps the browser snappy; narrow filters to see more precisely
  const toRender = filtered.slice(0, MAX_RENDER);

  document.getElementById('reportTableBody').innerHTML = toRender.map(row => (
    '<tr>' + cols.map(c => {
      const isPk = c.key === config.primaryKey;
      return `<td class="${isPk ? 'report-pk-col' : ''}">${formatReportCell_(c, row[c.key])}</td>`;
    }).join('') + '</tr>'
  )).join('');

  renderReportTotalsRow_(cols, filtered);

  const renderCapHint = document.getElementById('reportRenderCapHint');
  if (filtered.length > MAX_RENDER) {
    renderCapHint.style.display = 'block';
    renderCapHint.textContent = 'Showing the first ' + MAX_RENDER.toLocaleString() + ' matching rows of ' +
      filtered.length.toLocaleString() + ' - add another filter to narrow it down further.';
  } else {
    renderCapHint.style.display = 'none';
  }
}

// A totals footer that's always safe to trust - it computes over the FULL
// filtered set (not just what's rendered, so it stays right even past the
// 800-row render cap), and it knows which columns are genuinely additive
// vs. which repeat per bill line. A column marked dedupeBy counts each
// unique value of that key (e.g. each BillID) exactly once before adding -
// this is what makes "Bill Total Amount" sum correctly no matter how many
// product lines each bill has, instead of over-counting like a plain
// spreadsheet SUM() would. Columns marked noSum (unit prices, running
// stock balances) are skipped entirely rather than showing a misleading
// number.
function computeReportColumnTotal_(col, rows) {
  if (col.type !== 'number' || col.noSum) return null;
  if (col.dedupeBy) {
    const seen = new Set();
    let sum = 0;
    rows.forEach(r => {
      const k = r[col.dedupeBy];
      if (k === undefined || k === null || !seen.has(k)) {
        if (k !== undefined && k !== null) seen.add(k);
        sum += Number(r[col.key]) || 0;
      }
    });
    return sum;
  }
  return rows.reduce((s, r) => s + (Number(r[col.key]) || 0), 0);
}

function renderReportTotalsRow_(cols, filteredRows) {
  const tfoot = document.getElementById('reportTotalsRow');
  if (!tfoot) return;
  if (!filteredRows.length) { tfoot.innerHTML = ''; tfoot.style.display = 'none'; return; }

  let labelWritten = false;
  tfoot.innerHTML = cols.map(col => {
    const total = computeReportColumnTotal_(col, filteredRows);
    if (total === null) {
      if (!labelWritten) { labelWritten = true; return '<td class="report-totals-label">&Sigma; Totals (matching filters)</td>'; }
      return '<td></td>';
    }
    const display = col.format === 'money' ? formatMoney(total) : total.toLocaleString();
    const note = col.dedupeBy ? ' <span class="report-totals-note">(once per bill)</span>' : '';
    if (!labelWritten) { labelWritten = true; return `<td class="report-totals-label">&Sigma; ${display}${note}</td>`; }
    return `<td class="report-totals-value">${display}${note}</td>`;
  }).join('');
  tfoot.style.display = '';
}

function filterReportRows_(rows, filters, config) {
  const activeCols = config.columns.filter(c => filters[c.key]);
  if (!activeCols.length) return rows;
  return rows.filter(row => {
    for (const col of activeCols) {
      const f = filters[col.key];
      const val = row[col.key];
      if (col.type === 'text') {
        if (f.value) {
          const q = f.value.trim().toLowerCase();
          if (q && !String(val === null || val === undefined ? '' : val).toLowerCase().includes(q)) return false;
        }
      } else if (col.type === 'number') {
        if (f.value !== '' && f.value !== undefined && f.value !== null) {
          if (val === null || val === undefined) return false;
          const target = Number(f.value);
          if (!isNaN(target)) {
            const num = Number(val) || 0;
            const op = f.op || '=';
            if (op === '=' && num !== target) return false;
            if (op === '>=' && num < target) return false;
            if (op === '<=' && num > target) return false;
          }
        }
      } else if (col.type === 'date') {
        if (f.from && String(val) < f.from) return false;
        if (f.to && String(val) > f.to) return false;
      }
    }
    return true;
  });
}

function formatReportCell_(col, value) {
  if (value === null || value === undefined || value === '') {
    return (col.type === 'number' && value === null) ? '<span class="report-na">&mdash;</span>' : '';
  }
  if (col.format === 'money') return formatMoney(value);
  if (col.format === 'percent') return (Number(value) || 0) + '%';
  if (col.format === 'status') {
    const cls = String(value).toLowerCase() === 'active' ? 'ok' : 'out';
    return `<span class="inv-status-badge ${cls}">${escapeHtml(String(value))}</span>`;
  }
  if (col.format === 'chip') return `<span class="report-chip">${escapeHtml(String(value))}</span>`;
  if (col.format === 'signed') {
    const n = Number(value) || 0;
    const cls = n > 0 ? 'pos' : (n < 0 ? 'neg' : '');
    return `<span class="report-chip ${cls}">${n > 0 ? '+' : ''}${n}</span>`;
  }
  return escapeHtml(String(value));
}

// ---- Column show/hide popover ----
document.getElementById('reportColumnsBtn').addEventListener('click', () => {
  const pop = document.getElementById('reportColumnsPopover');
  pop.style.display = (pop.style.display === 'none' || !pop.style.display) ? 'block' : 'none';
});
document.getElementById('reportColumnsCancelBtn').addEventListener('click', closeReportColumnsPopover);
document.addEventListener('click', (e) => {
  const pop = document.getElementById('reportColumnsPopover');
  const btn = document.getElementById('reportColumnsBtn');
  if (pop.style.display === 'block' && !pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
    closeReportColumnsPopover();
  }
});
function closeReportColumnsPopover() {
  const pop = document.getElementById('reportColumnsPopover');
  if (pop) pop.style.display = 'none';
}

document.getElementById('reportColumnsApplyBtn').addEventListener('click', () => {
  const key = reportState.active;
  const config = REPORT_CONFIGS[key];
  const checked = Array.from(document.querySelectorAll('#reportColumnsList input[type="checkbox"]:checked')).map(cb => cb.value);
  // The primary-key column can never be hidden - a report without its
  // unique identifier column stops being a report and starts being a
  // confusing list of numbers.
  if (config.primaryKey && checked.indexOf(config.primaryKey) === -1) checked.push(config.primaryKey);
  reportState.visibleCols[key] = new Set(checked);
  // Hiding a column also drops its filter - an invisible filter silently
  // narrowing rows the person can no longer see would be confusing, not
  // convenient.
  Object.keys(reportState.filters[key]).forEach(colKey => {
    if (!reportState.visibleCols[key].has(colKey)) delete reportState.filters[key][colKey];
  });
  closeReportColumnsPopover();
  renderReportShell();
  toast('Columns updated', 'success');
});

function renderReportColumnsList_() {
  const key = reportState.active;
  const config = REPORT_CONFIGS[key];
  const visible = reportState.visibleCols[key];
  document.getElementById('reportColumnsList').innerHTML = config.columns.map(c => {
    const isPk = c.key === config.primaryKey;
    return `<label>
      <input type="checkbox" value="${c.key}" ${visible.has(c.key) ? 'checked' : ''} ${isPk ? 'disabled' : ''}>
      ${escapeHtml(c.label)}${isPk ? ' <span style="color:var(--muted);font-size:11px;">(always shown)</span>' : ''}
    </label>`;
  }).join('');
}

// ---- Download Excel ----------------------------------------------------
// Gated by canDownloadReports_() (Super Admin always; a biller needs the
// CanAccessReportDownload toggle in Admin Settings). The button itself is
// shown/hidden in applyRoleToUI(); this click handler is just a second,
// server-agnostic line of defense so a stale/tampered tab can't trigger it -
// nothing here ever calls the server, so there's nothing to enforce there.
document.getElementById('reportDownloadBtn').addEventListener('click', () => {
  if (!canDownloadReports_()) { toast('You do not have access to download reports.', 'error'); return; }
  const key = reportState.active;
  if (!reportState.loaded[key] || !(reportState.data[key] || []).length) {
    toast('Nothing to download yet - load the report first.', 'error');
    return;
  }
  document.getElementById('reportDownloadModal').classList.add('show');
});
document.getElementById('reportDownloadCancelBtn').addEventListener('click', () => {
  document.getElementById('reportDownloadModal').classList.remove('show');
});
document.getElementById('reportDownloadFilteredBtn').addEventListener('click', () => {
  document.getElementById('reportDownloadModal').classList.remove('show');
  exportReportToExcel_('filtered');
});
document.getElementById('reportDownloadEntireBtn').addEventListener('click', () => {
  document.getElementById('reportDownloadModal').classList.remove('show');
  exportReportToExcel_('entire');
});

// mode: 'filtered' -> exactly what's currently on screen (the columns the
//       person has chosen to show via the Columns popover, narrowed by
//       whatever filters are currently typed into the filter row).
//       'entire'    -> the whole report exactly as the server returned it:
//       every column, every loaded row, ignoring filters/column-visibility
//       entirely - a full export regardless of what's currently on screen.
// Either way the header row always matches the data columns 1:1, in the
// same left-to-right order, because both come from the same `cols` array.
function exportReportToExcel_(mode) {
  const key = reportState.active;
  const config = REPORT_CONFIGS[key];
  const rawRows = reportState.data[key] || [];

  const cols = (mode === 'filtered')
    ? config.columns.filter(c => reportState.visibleCols[key].has(c.key))
    : config.columns.slice();
  const rows = (mode === 'filtered')
    ? filterReportRows_(rawRows, reportState.filters[key], config)
    : rawRows;

  if (!rows.length) { toast('No rows to download for this choice.', 'error'); return; }

  const headers = cols.map(c => c.label);
  const dataRows = rows.map(row => cols.map(c => {
    const v = row[c.key];
    if (v === null || v === undefined || v === '') return '';
    if (c.type === 'number') { const n = Number(v); return isNaN(n) ? '' : n; }
    return String(v);
  }));

  const xml = buildExcelXml_(config.label, headers, dataRows);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const filename = config.label.replace(/\s+/g, '_') + '_' + (mode === 'filtered' ? 'Filtered' : 'Entire') + '_' + stamp + '.xls';
  downloadFileFromString_(filename, xml, 'application/vnd.ms-excel;charset=utf-8');

  let msg = 'Downloaded ' + rows.length.toLocaleString() + ' row' + (rows.length === 1 ? '' : 's') +
    ' (' + cols.length + ' column' + (cols.length === 1 ? '' : 's') + ')';
  if (mode === 'entire' && reportState.sourceTruncated[key]) {
    msg += ' - server already caps this report at its most recent records; see "Reports & row limits" in Admin Settings.';
  }
  toast(msg, 'success');
}

// Builds a real Excel workbook using the Excel 2003 "SpreadsheetML" XML
// format - Excel/LibreOffice/Google Sheets all open it natively as a
// genuine worksheet (typed cells, proper column headers), with no
// third-party zip/xlsx library needed in the browser. Numbers are written
// with ss:Type="Number" so Excel treats them as real numbers (sums,
// formatting) rather than text.
function buildExcelXml_(sheetLabel, headers, rows) {
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeSheetName = esc(sheetLabel).slice(0, 31) || 'Report';

  const headerCells = headers.map(h => `<Cell ss:StyleID="Header"><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('');
  const bodyRows = rows.map(r => '<Row>' + r.map(cell => {
    const isNum = typeof cell === 'number' && isFinite(cell);
    return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${esc(cell)}</Data></Cell>`;
  }).join('') + '</Row>').join('');

  return '<?xml version="1.0"?>\n' +
    '<?mso-application progid="Excel.Sheet"?>\n' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
    'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
    'xmlns:x="urn:schemas-microsoft-com:office:excel" ' +
    'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    '<Styles><Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#EB343A" ss:Pattern="Solid"/></Style></Styles>' +
    '<Worksheet ss:Name="' + safeSheetName + '"><Table>' +
    '<Row>' + headerCells + '</Row>' +
    bodyRows +
    '</Table></Worksheet></Workbook>';
}

function downloadFileFromString_(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// -------------------------------------------------------------------------
// 17. UTILITIES
// -------------------------------------------------------------------------
function formatMoney(n) { return '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/** Compute tax from an already-discounted net amount. A 0% rate is treated
 *  as off. Tax is OFF by default - it only applies when taxOverride is
 *  strictly true (the toggle for THIS bill was explicitly switched on). */
function computeTax(subTotal, taxOverride) {
  const s = state.settings || {};
  const cgstPct = Number(s.CGSTPercent) || 0;
  const sgstPct = Number(s.SGSTPercent) || 0;
  const showTax = taxOverride === true;
  const cgst = cgstPct > 0 ? Math.round(subTotal * cgstPct) / 100 : 0;
  const sgst = sgstPct > 0 ? Math.round(subTotal * sgstPct) / 100 : 0;
  const taxTotal = cgst + sgst;
  const showTaxSection = showTax && (cgstPct > 0 || sgstPct > 0);
  return {
    cgstPct: cgstPct > 0 ? cgstPct : 0,
    sgstPct: sgstPct > 0 ? sgstPct : 0,
    cgstAmount: cgst,
    sgstAmount: sgst,
    taxTotal,
    // Tax only ever lands in the grand total when explicitly switched on
    // for this bill - never silently added just because a CGST/SGST % is
    // configured in Admin Settings.
    grandTotal: subTotal + (showTaxSection ? taxTotal : 0),
    showTaxSection
  };
}

/** Single source of truth for turning line items + an optional bill-level
 *  discount % into every number the bill needs. Mirrors computeBillTotals_
 *  in Code.gs exactly, so the live preview always matches what gets saved.
 *  Discount order: each item's own % first, then the bill-level "additional
 *  discount" % on what's left, then tax (if on) on what's left after that. */
function computeBillTotals(items, totalDiscountPct, taxOverride) {
  let grossSubtotal = 0, itemDiscountTotal = 0;
  const lineDetails = (items || []).map(it => {
    const price = Number(it.price) || 0;
    const qty = Number(it.qty) || 0;
    const discPct = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
    const gross = price * qty;
    const lineDiscountAmount = gross * discPct / 100;
    const lineTotal = gross - lineDiscountAmount;
    grossSubtotal += gross;
    itemDiscountTotal += lineDiscountAmount;
    return { name: it.name, price, qty, discountPercent: discPct, gross, lineTotal, hsn: it.hsn != null ? String(it.hsn) : productHsn_(it.name) };
  });
  const afterItemDiscount = grossSubtotal - itemDiscountTotal;
  const totalDiscPct = Math.min(100, Math.max(0, Number(totalDiscountPct) || 0));
  const totalDiscountAmount = afterItemDiscount * totalDiscPct / 100;
  const netAmount = afterItemDiscount - totalDiscountAmount;
  const tax = computeTax(netAmount, taxOverride);
  return {
    items: lineDetails,
    grossSubtotal,
    itemDiscountTotal,
    afterItemDiscount,
    totalDiscPct,
    totalDiscountAmount,
    netAmount,
    tax,
    grandTotal: tax.grandTotal
  };
}

// HSN code of a product in the list (by name) - '' when not set.
function productHsn_(name) {
  const p = findProductByName_(name);
  return p && p.hsn ? String(p.hsn) : '';
}

/** Product rows table - shared by the live preview and the Find/Edit /
 *  emailed-PDF views. Only shows a Discount column at all when at least one
 *  item actually has a discount, to keep an ordinary bill uncluttered. The
 *  HSN column appears when it's switched on in Admin Settings -> Invoice. */
function buildBillItemsTableHtml(totals) {
  const s = state.settings || {};
  const hasDisc = totals.itemDiscountTotal > 0.004;
  const showHsn = s.ShowHSNOnBill === true;
  const cols = 5 + (hasDisc ? 1 : 0) + (showHsn ? 1 : 0);
  const head = `<tr><th class="sn">#</th><th>Product</th>${showHsn ? '<th>HSN</th>' : ''}<th class="num">Price</th><th class="num">Qty</th>${hasDisc ? '<th class="num">Discount</th>' : ''}<th class="num">Total</th></tr>`;
  const body = totals.items.length
    ? totals.items.map((i, k) => `
        <tr>
          <td class="sn">${k + 1}</td>
          <td>${escapeHtml(i.name)}</td>
          ${showHsn ? `<td>${escapeHtml(i.hsn || '-')}</td>` : ''}
          <td class="num">${formatMoney(i.price)}</td>
          <td class="num">${i.qty}</td>
          ${hasDisc ? `<td class="num disc">${i.discountPercent > 0 ? '-' + i.discountPercent + '%' : '-'}</td>` : ''}
          <td class="num">${formatMoney(i.lineTotal)}</td>
        </tr>`).join('')
    : `<tr><td colspan="${cols}" style="text-align:center;color:var(--muted);padding:14px;">No products added yet</td></tr>`;
  return `<table class="bill-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

/** Build totals + footer HTML shared by live preview and lookup print. */
function buildBillTotalsAndFooterHtml(totals, totalQty, s, billerName, versionNote, bankOverride) {
  const tax = totals.tax;
  const hasItemDisc = totals.itemDiscountTotal > 0.004;
  const hasAnyDisc = hasItemDisc || totals.totalDiscPct > 0;
  let totalsHtml = `
    <div class="bill-totals">
      <div class="row"><span>Total Qty</span><span>${totalQty}</span></div>
      <div class="row"><span>Item Subtotal</span><span>${formatMoney(totals.grossSubtotal)}</span></div>`;
  if (hasItemDisc) {
    totalsHtml += `<div class="row disc"><span>Item Discounts</span><span>-${formatMoney(totals.itemDiscountTotal)}</span></div>`;
  }
  if (totals.totalDiscPct > 0) {
    totalsHtml += `<div class="row disc"><span>Additional Discount (${totals.totalDiscPct}%)</span><span>-${formatMoney(totals.totalDiscountAmount)}</span></div>`;
  }
  if (hasAnyDisc) {
    totalsHtml += `<div class="row"><span>Net Amount</span><span>${formatMoney(totals.netAmount)}</span></div>`;
  }
  if (tax.showTaxSection) {
    if (tax.cgstPct >= 1) {
      totalsHtml += `<div class="row"><span>CGST @ ${tax.cgstPct}%</span><span>${formatMoney(tax.cgstAmount)}</span></div>`;
    }
    if (tax.sgstPct >= 1) {
      totalsHtml += `<div class="row"><span>SGST @ ${tax.sgstPct}%</span><span>${formatMoney(tax.sgstAmount)}</span></div>`;
    }
    totalsHtml += `<div class="row"><span>Tax Total</span><span>${formatMoney(tax.taxTotal)}</span></div>`;
  }
  totalsHtml += `
      <div class="row grand"><span>Grand Total</span><span>${formatMoney(tax.grandTotal)}</span></div>
    </div>`;
  if (s.ShowAmountInWords !== false && totals.items.length) {
    totalsHtml += `<div class="bill-words">Amount in words: <b>${escapeHtml(amountInWordsIN_(tax.grandTotal))}</b></div>`;
  }
  if (s.ShowTerms === true && String(s.TermsText || '').trim()) {
    const lines = String(s.TermsText).split(/\n+/).map(l => l.trim()).filter(Boolean);
    totalsHtml += `<div class="bill-terms"><div class="bill-terms-title">Terms and Conditions</div><ol>${lines.map(l => '<li>' + escapeHtml(l) + '</li>').join('')}</ol></div>`;
  }

  let bankHtml = '';
  const showBank = (bankOverride === undefined || bankOverride === null) ? (s.ShowBankDetails !== false) : !!bankOverride;
  if (showBank) {
    const parts = [];
    if (s.BankName) parts.push(`Bank: <b>${escapeHtml(s.BankName)}</b>`);
    if (s.BankAccountNo) parts.push(`A/c: <b>${escapeHtml(s.BankAccountNo)}</b>`);
    if (s.BankIFSC) parts.push(`IFSC: <b>${escapeHtml(s.BankIFSC)}</b>`);
    if (s.BankAccountHolder) parts.push(`Holder: <b>${escapeHtml(s.BankAccountHolder)}</b>`);
    if (parts.length) bankHtml = `<div class="bill-bank">${parts.join(' &nbsp;·&nbsp; ')}</div>`;
  }

  let signHtml = '';
  if (s.ShowAuthorizedSignatory !== false) {
    const label = s.AuthorizedSignatoryLabel || 'Authorized Signatory';
    signHtml = `
      <div class="bill-sign">
        <div class="sign-for">For ${escapeHtml(s.CompanyName || '')}</div>
        <div class="sign-box"></div>
        <div class="sign-label">${escapeHtml(label)}</div>
      </div>`;
  }

  const footHtml = `
    <div class="bill-foot">
      <div class="bill-foot-main">
        Billed by: <b>${escapeHtml(billerName || '-')}</b><br>
        ${versionNote ? `<span class="version-note">${escapeHtml(versionNote)}</span><br>` : ''}
        Thank you for your business with ${escapeHtml(s.CompanyName || 'us')}!
        ${bankHtml}
      </div>
      ${signHtml}
    </div>`;

  return { totalsHtml, footHtml, tax };
}

// -------------------------------------------------------------------------
// 16b. SHARE BILL - Email (sends PDF via server) / WhatsApp (opens chat
//      with the bill details pre-filled, ready to send).
// -------------------------------------------------------------------------
let shareMethod = null;

function openShareModal(billId, titleText, shareData) {
  document.getElementById('share_billId').value = billId;
  document.getElementById('shareBillTitle').textContent = titleText || ('Share Bill ' + billId);
  document.getElementById('shareEmailField').style.display = 'none';
  document.getElementById('shareWhatsappField').style.display = 'none';
  document.getElementById('share_send').style.display = 'none';
  // Pre-filled with the customer's own email / WhatsApp number (still fully
  // editable) - saves retyping what's already on the bill.
  const sd = shareData || {};
  const sdMobile = normalizeMobile_(sd.phone);
  document.getElementById('share_email').value = vEmail_(sd.email, 'Email', false).error ? '' : vLine_(sd.email);
  document.getElementById('share_phone').value = /^[6-9]\d{9}$/.test(sdMobile) ? '91' + sdMobile : '';
  clearErrorsIn_(document.getElementById('shareBillModal'));
  document.getElementById('shareStatus').textContent = '';
  document.getElementById('shareStatus').className = 'biller-status';
  shareMethod = null;
  state.shareData = shareData; // { customerName, date, items, totalDiscountPct, taxOverride, paymentMethod }
  markCounterPrinter_();
  document.getElementById('shareBillModal').classList.add('show');
}

document.getElementById('share_cancel').addEventListener('click', () => {
  document.getElementById('shareBillModal').classList.remove('show');
});

document.getElementById('shareViaEmailBtn').addEventListener('click', () => {
  shareMethod = 'email';
  document.getElementById('shareEmailField').style.display = 'block';
  document.getElementById('shareWhatsappField').style.display = 'none';
  document.getElementById('share_send').style.display = 'inline-block';
  document.getElementById('share_send').textContent = 'Send Email';
});

// Renders the exact same branded HTML the customer's email will contain
// (see apiGetEmailPreview / buildBrandedEmailShell_ in Code.gs) inside a
// sandboxed iframe, so there's no surprise between what the biller previews
// and what actually lands in the customer's inbox.
document.getElementById('shareEmailPreviewBtn').addEventListener('click', async () => {
  const billId = document.getElementById('share_billId').value;
  const btn = document.getElementById('shareEmailPreviewBtn');
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Loading preview...';
  try {
    const r = await apiGet('getEmailPreview', { billId });
    if (!r.ok) { toast(r.error || 'Could not load email preview', 'error'); return; }
    document.getElementById('emailPreviewFrame').srcdoc = r.html;
    document.getElementById('emailPreviewModal').classList.add('show');
  } catch (err) {
    toast('Network error while loading email preview.', 'error');
  } finally {
    btn.disabled = false; btn.textContent = original;
  }
});
document.getElementById('emailPreview_close').addEventListener('click', () => {
  document.getElementById('emailPreviewModal').classList.remove('show');
});
// "Send Email" from inside the preview is a shortcut for the same Send
// button in the Share modal underneath - one send code path, not two.
document.getElementById('emailPreview_send').addEventListener('click', () => {
  document.getElementById('emailPreviewModal').classList.remove('show');
  document.getElementById('share_send').click();
});

document.getElementById('shareViaWhatsappBtn').addEventListener('click', () => {
  shareMethod = 'whatsapp';
  document.getElementById('shareWhatsappField').style.display = 'block';
  document.getElementById('shareEmailField').style.display = 'none';
  document.getElementById('share_send').style.display = 'inline-block';
  document.getElementById('share_send').textContent = 'Open WhatsApp';
});

// Print and "Save as PDF" both just open the browser's print dialog - the
// same dialog lets the person choose a physical printer OR "Save as PDF"
// as the destination, so one handler covers both buttons. Print CSS
// (see style.css) hides everything on the page except the bill itself,
// including this modal, so it's always the finished, saved bill that
// prints - never a half-filled form.
document.getElementById('sharePrintBtn').addEventListener('click', () => window.print());
document.getElementById('shareDownloadPdfBtn').addEventListener('click', () => window.print());

// =========================================================================
// 16c. THERMAL RECEIPTS - 58 mm / 80 mm / 112 mm roll printers
//
// A receipt is NOT the A4 bill shrunk down - each roll width gets its own
// layout, built for how thermal printers actually behave:
//   - Pure black only. Thermal heads can't print grey; grey text comes out
//     as a speckled dot pattern, so every colour is #000.
//   - Text sized in points for a 203-dpi head (nothing below 7.5pt).
//   - The printable strip is narrower than the paper (58 -> 48 mm,
//     80 -> 72 mm, 112 -> 104 mm), so content sits inside it, centred.
//   - The page is EXACTLY as long as the receipt: its height is measured
//     after rendering and written into @page, so the printer stops at the
//     end of the receipt instead of feeding a full A4 length of blank roll.
//   - A little blank tail at the end so the auto-cutter (which sits above
//     the print head) never slices through the last line.
// Numbers come from computeBillTotals() - the very same function the A4
// bill and the live preview use - so a receipt can never disagree with the
// bill. Nothing here talks to the server or the database.
// =========================================================================
const RECEIPT_SIZES = {
  58:  { paper: 58,  print: 48,  base: 8,    small: 7.5, title: 11.5, grand: 12.5, logoH: 14, layout: 'stack' },
  80:  { paper: 80,  print: 72,  base: 9,    small: 8,   title: 13.5, grand: 14.5, logoH: 18, layout: 'cols' },
  112: { paper: 112, print: 104, base: 10,   small: 8.5, title: 15.5, grand: 16.5, logoH: 22, layout: 'wide' }
};
const RECEIPT_FEED_MM = 9;     // blank tail for the cutter
const RECEIPT_PREF_KEY = 'klg_receipt_prefs';

function receiptPrefs_() {
  try {
    const p = JSON.parse(localStorage.getItem(RECEIPT_PREF_KEY) || '{}');
    return { size: RECEIPT_SIZES[p.size] ? Number(p.size) : 80, logo: p.logo !== false };
  } catch (e) { return { size: 80, logo: true }; }
}
function saveReceiptPrefs_(p) {
  try { localStorage.setItem(RECEIPT_PREF_KEY, JSON.stringify(p)); } catch (e) { /* private mode - fine */ }
}
// Tags the receipt size this phone/PC printed last as "this counter's
// printer" in the Share popup, so the right roll is the obvious choice.
function markCounterPrinter_() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(RECEIPT_PREF_KEY) || 'null'); } catch (e) { saved = null; }
  document.querySelectorAll('#shareReceiptRow button[data-size]').forEach(btn => {
    const mine = !!saved && Number(btn.dataset.size) === Number(saved.size);
    btn.classList.toggle('is-counter', mine);
    const tag = btn.querySelector('.counter-tag');
    if (tag) tag.hidden = !mine;
  });
}

// ---- Amount in words, Indian system (lakh / crore) ----------------------
const IN_ONES_ = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const IN_TENS_ = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function inWordsBelow100_(n) { return n < 20 ? IN_ONES_[n] : IN_TENS_[Math.floor(n / 10)] + (n % 10 ? ' ' + IN_ONES_[n % 10] : ''); }
function inWordsBelow1000_(n) {
  const h = Math.floor(n / 100), r = n % 100;
  return (h ? IN_ONES_[h] + ' Hundred' + (r ? ' ' : '') : '') + (r ? inWordsBelow100_(r) : '');
}
function intToWordsIN_(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(intToWordsIN_(crore) + ' Crore');
  if (lakh) parts.push(inWordsBelow100_(lakh) + ' Lakh');
  if (thousand) parts.push(inWordsBelow100_(thousand) + ' Thousand');
  if (n) parts.push(inWordsBelow1000_(n));
  return parts.join(' ');
}
// 1250.5 -> "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only"
function amountInWordsIN_(amount) {
  const paiseTotal = Math.round((Number(amount) || 0) * 100);
  const rupees = Math.floor(paiseTotal / 100), paise = paiseTotal % 100;
  let out = 'Rupees ' + intToWordsIN_(rupees);
  if (paise) out += ' and ' + inWordsBelow100_(paise) + ' Paise';
  return out + ' Only';
}

// Everything a receipt shows, worked out once from the bill + shop settings.
function buildReceiptModel_(billId, sd) {
  const s = state.settings || {};
  const items = (sd.items || []).map(i => ({ name: String(i.name || ''), price: Number(i.price) || 0, qty: Number(i.qty) || 0, discountPercent: Number(i.discountPercent) || 0 }));
  const totals = computeBillTotals(items, Number(sd.totalDiscountPct) || 0, sd.taxOverride === true);
  const showBank = (sd.bankOverride === undefined || sd.bankOverride === null) ? (s.ShowBankDetails !== false) : !!sd.bankOverride;
  const logo = s.PrintLogoURL || s.LogoURL || '';
  const now = getISTParts_(new Date());
  const h = Number(now.hour), ampm = h >= 12 ? 'PM' : 'AM';
  return {
    s, billId: String(billId || ''), totals,
    totalQty: totals.items.reduce((a, i) => a + i.qty, 0),
    date: billDisplayDate_(sd.date),
    customerName: vLine_(sd.customerName) || '-',
    customerId: String(sd.customerId || ''),
    companyName: vLine_(sd.companyName || ''),
    customerGstin: vLine_(sd.customerGstin || ''),
    phone: normalizeMobile_(sd.phone) || String(sd.phone || ''),
    address: vLine_(sd.address || ''),
    billerName: vLine_(sd.billerName || ''),
    paymentLabel: paymentMethodLabel(sd.paymentMethod),
    paymentStatus: String(sd.paymentStatus || '').trim(),
    advanceAmount: Number(sd.advanceAmount) || 0,
    pendingAmount: Number(sd.pendingAmount) || 0,
    description: vLine_(sd.description || ''),
    showBank,
    logo: /^https?:\/\//i.test(logo) ? logo : '',
    printedAt: shortDate_(now.year + '-' + now.month + '-' + now.day) + ', ' + ((h % 12) || 12) + ':' + now.minute + ' ' + ampm
  };
}

// Money without the symbol for table columns ("1,250.00"), with it for totals.
function rcptNum_(n) { return (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function rcptMoney_(n) { return '₹' + rcptNum_(n); }

function buildReceiptDocHtml_(m, sizeKey, opts) {
  const z = RECEIPT_SIZES[sizeKey];
  const s = m.s;
  const e = escapeHtml;
  const t = m.totals, tax = t.tax;
  const side = ((z.paper - z.print) / 2).toFixed(1);
  const hasItemDisc = t.itemDiscountTotal > 0.004;

  // ---- Header -----------------------------------------------------------
  const addrLines = String(s.Address || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
  let head = '';
  if (opts.logo && m.logo) head += `<img class="logo" src="${e(m.logo)}" alt="">`;
  head += `<div class="shop">${e(s.CompanyName || 'Kovai Lakshmi Grinders')}</div>`;
  if (addrLines.length) head += `<div class="c">${addrLines.map(e).join('<br>')}</div>`;
  const contact = [];
  if (s.Phone) contact.push('Ph: ' + e(prettyPhone_(s.Phone)));
  if (sizeKey !== 58 && s.ShowCompanyEmail !== false && s.CompanyEmail) contact.push(e(s.CompanyEmail));
  if (contact.length) head += `<div class="c">${contact.join(sizeKey === 58 ? '<br>' : ' &nbsp;|&nbsp; ')}</div>`;
  if (sizeKey !== 58 && s.Website) head += `<div class="c">${e(s.Website)}</div>`;
  if (s.GSTNumber) head += `<div class="c b">GSTIN: ${e(s.GSTNumber)}</div>`;

  const docTitle = (m.paymentStatus === 'Incomplete') ? 'ADVANCE INVOICE' : 'INVOICE';

  // ---- Bill + customer details (label : value rows) ----------------------
  const kv = (k, v) => `<div class="k">${k}</div><div class="colon">:</div><div class="v">${v}</div>`;
  let meta = kv('Bill No', `<b>${e(m.billId)}</b>`) + kv('Date', e(m.date));
  meta += kv('Customer', `<b>${e(m.customerName)}</b>`);
  if (m.companyName) meta += kv('Company', e(m.companyName));
  if (m.customerGstin) meta += kv('GSTIN', e(m.customerGstin));
  if (m.customerId) meta += kv('Customer ID', e(m.customerId));
  if (m.phone) meta += kv('Phone', e(m.phone));
  if (sizeKey === 112 && m.address) meta += kv('Address', e(m.address));

  // ---- Items: a different layout per roll width ---------------------------
  let itemsHtml = '';
  if (z.layout === 'stack') {
    // 58 mm: ~32 characters a line - name on its own line, the maths below.
    itemsHtml = '<div class="items">' + t.items.map(i => `
      <div class="it">
        <div class="it-name">${e(i.name)}</div>
        <div class="it-row"><span>${i.qty} x ${rcptNum_(i.price)}${i.discountPercent > 0 ? ' <span class="disc">-' + i.discountPercent + '%</span>' : ''}</span><span class="b">${rcptNum_(i.lineTotal)}</span></div>
      </div>`).join('') + '</div>';
  } else {
    // 80 / 112 mm: one CSS grid for the header and every row, so columns
    // line up exactly like a table - but WITHOUT a table. Chrome on Windows
    // (at some zoom / display-scaling levels) clipped the bottom of table
    // header text and drew the thin line under it as broken dots. The line
    // is now its own element, drawn exactly like the dashed separators.
    const wide = z.layout === 'wide';
    const showDiscCol = wide && hasItemDisc;
    const cols = (wide ? ['n'] : []).concat(['l', 'num', 'num'], showDiscCol ? ['num'] : [], ['num']);
    const heads = (wide ? ['#'] : []).concat(['Item', 'Qty', 'Rate'], showDiscCol ? ['Disc'] : [], ['Amount']);
    let cells = heads.map((h, k) => `<div class="ih ${cols[k]}">${h}</div>`).join('') + '<div class="irule"></div>';
    t.items.forEach((i, k) => {
      const discNote = (!showDiscCol && i.discountPercent > 0) ? `<div class="disc">Disc ${i.discountPercent}% (-${rcptNum_(i.gross - i.lineTotal)})</div>` : '';
      if (wide) cells += `<div class="ic n">${k + 1}</div>`;
      cells += `<div class="ic l">${e(i.name)}${discNote}</div><div class="ic num">${i.qty}</div><div class="ic num">${rcptNum_(i.price)}</div>`;
      if (showDiscCol) cells += `<div class="ic num">${i.discountPercent > 0 ? i.discountPercent + '%' : '-'}</div>`;
      cells += `<div class="ic num b">${rcptNum_(i.lineTotal)}</div>`;
    });
    const tpl = cols.map(c => c === 'l' ? 'minmax(0, 1fr)' : 'auto').join(' ');
    itemsHtml = `<div class="igrid" style="grid-template-columns:${tpl};">${cells}</div>`;
  }

  // ---- Totals -------------------------------------------------------------
  const row = (k, v, cls) => `<div class="tr${cls ? ' ' + cls : ''}"><span>${k}</span><span>${v}</span></div>`;
  let tot = row('Items / Qty', t.items.length + ' / ' + m.totalQty);
  tot += row('Subtotal', rcptMoney_(t.grossSubtotal));
  if (hasItemDisc) tot += row('Item discount', '-' + rcptMoney_(t.itemDiscountTotal));
  if (t.totalDiscPct > 0) tot += row('Addl. discount (' + t.totalDiscPct + '%)', '-' + rcptMoney_(t.totalDiscountAmount));
  if (hasItemDisc || t.totalDiscPct > 0) tot += row('Net amount', rcptMoney_(t.netAmount));
  if (tax.showTaxSection) {
    if (tax.cgstPct >= 1) tot += row('CGST @ ' + tax.cgstPct + '%', rcptMoney_(tax.cgstAmount));
    if (tax.sgstPct >= 1) tot += row('SGST @ ' + tax.sgstPct + '%', rcptMoney_(tax.sgstAmount));
  }
  const saved = t.itemDiscountTotal + t.totalDiscountAmount;

  // ---- Footer -------------------------------------------------------------
  let foot = row('Paid by', e(m.paymentLabel));
  if (m.paymentStatus === 'Incomplete') {
    foot += row('Status', 'ADVANCE / INCOMPLETE');
    foot += row('Advance recd', rcptMoney_(m.advanceAmount));
    foot += row('Pending bal', rcptMoney_(m.pendingAmount));
  }
  // Description is internal-only - not printed on customer thermal receipts.
  if (m.billerName) foot += row('Billed by', e(m.billerName));
  let bank = '';
  if (sizeKey !== 58 && m.showBank) {
    const b = [];
    if (s.BankName) b.push(e(s.BankName));
    if (s.BankAccountNo) b.push('A/c ' + e(s.BankAccountNo));
    if (s.BankIFSC) b.push('IFSC ' + e(s.BankIFSC));
    if (s.BankAccountHolder) b.push(e(s.BankAccountHolder));
    if (b.length) bank = `<div class="bank"><b>Bank:</b> ${b.join(' · ')}</div>`;
  }

  const css = `
    @page { size: ${z.paper}mm 200mm; margin: 0; }
    * { box-sizing: border-box; color: #000 !important; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body {
      width: ${z.paper}mm; padding: 3mm ${side}mm ${RECEIPT_FEED_MM}mm;
      font-family: Arial, Helvetica, "Liberation Sans", sans-serif;
      font-size: ${z.base}pt; line-height: 1.4;
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }
    .r { width: ${z.print}mm; }
    .center { text-align: center; }
    .b { font-weight: 700; }
    .logo { display: block; margin: 0 auto 1.5mm; max-width: 70%; max-height: ${z.logoH}mm; object-fit: contain;
            filter: grayscale(1) contrast(1.25); }
    .shop { font-size: ${z.title}pt; font-weight: 700; line-height: 1.25; margin-bottom: .8mm; text-transform: uppercase; letter-spacing: .02em; }
    .c { font-size: ${z.small}pt; }
    .hr { border-top: 1px dashed #000; margin: 1.6mm 0; height: 0; }
    .hr2 { border-top: 1.6px solid #000; border-bottom: 1.6px solid #000; height: 2px; margin: 1.6mm 0; }
    .doc { font-weight: 700; letter-spacing: .25em; font-size: ${z.base + 0.5}pt; line-height: 1.4; }
    .meta { display: grid; grid-template-columns: auto auto minmax(0, 1fr); column-gap: 1.4mm; row-gap: .3mm; line-height: 1.4; }
    .meta .k { white-space: nowrap; }
    .meta .v { min-width: 0; overflow-wrap: anywhere; }
    .igrid { display: grid; column-gap: 1.6mm; align-items: start; }
    .ih { font-size: ${z.small}pt; font-weight: 700; line-height: 1.45; padding-bottom: .6mm; white-space: nowrap; }
    .irule { grid-column: 1 / -1; border-top: 1px solid #000; height: 0; margin-bottom: .4mm; }
    .ic { line-height: 1.4; padding: .7mm 0 .5mm; }
    .igrid .num { text-align: right; white-space: nowrap; }
    .igrid .l { text-align: left; min-width: 0; overflow-wrap: anywhere; }
    .igrid .n { text-align: left; white-space: nowrap; }
    .disc { font-size: ${z.small}pt; line-height: 1.4; }
    .it { padding: .7mm 0; }
    .it + .it { border-top: 1px dashed #000; }
    .it-name { font-weight: 700; }
    .it-row, .tr { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; line-height: 1.4; }
    .tr span:last-child { text-align: right; white-space: nowrap; }
    .tr { padding: .2mm 0; }
    .grand { font-size: ${z.grand}pt; font-weight: 700; padding: .8mm 0; line-height: 1.3; }
    .grand span { white-space: nowrap; }
    .grand-long { font-size: ${z.grand - 2.5}pt; }
    .words { font-size: ${z.small}pt; font-style: italic; margin-top: .6mm; }
    .saved { font-weight: 700; margin-top: .8mm; }
    .terms-title { font-size: ${z.small}pt; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; margin-top: .8mm; }
    .terms-line { font-size: ${z.small}pt; line-height: 1.35; margin-top: .3mm; }
    .bank { font-size: ${z.small}pt; margin-top: 1mm; }
    .thanks { font-weight: 700; font-size: ${z.base + 0.5}pt; margin-top: .5mm; }
    .tiny { font-size: ${z.small}pt; }
    .end { font-size: ${z.small}pt; letter-spacing: .3em; margin-top: 1.2mm; }
  `;

  const body = `
  <div class="r">
    <div class="center">${head}</div>
    <div class="hr2"></div>
    <div class="center doc">${docTitle}</div>
    <div class="hr"></div>
    <div class="meta">${meta}</div>
    <div class="hr"></div>
    ${itemsHtml}
    <div class="hr"></div>
    ${tot}
    <div class="hr2"></div>
    ${row(sizeKey === 58 ? 'TOTAL' : 'GRAND TOTAL', rcptMoney_(tax.grandTotal), 'grand' + (rcptMoney_(tax.grandTotal).length > (sizeKey === 58 ? 10 : 12) ? ' grand-long' : ''))}
    <div class="hr2"></div>
    ${(sizeKey !== 58 && s.ShowAmountInWords !== false) ? `<div class="words">${e(amountInWordsIN_(tax.grandTotal))}</div>` : ''}
    ${saved > 0.004 ? `<div class="center saved">You saved ${rcptMoney_(saved)} today</div>` : ''}
    ${(() => {
      if (sizeKey === 58 || s.ShowTerms !== true || !String(s.TermsText || '').trim()) return '';
      const lines = String(s.TermsText).split(/\n+/).map(l => l.trim()).filter(Boolean);
      if (!lines.length) return '';
      return '<div class="hr"></div><div class="terms-title">Terms and Conditions</div>' +
        lines.map(l => '<div class="terms-line">• ' + e(l) + '</div>').join('');
    })()}
    <div class="hr"></div>
    ${foot}
    ${bank}
    <div class="hr"></div>
    <div class="center">
      <div class="thanks">Thank you for your business!</div>
      <div class="tiny" style="margin-top:1mm;">Computer-generated receipt</div>
      <div class="tiny">Printed ${e(m.printedAt)}</div>
      <div class="end">* * * * *</div>
    </div>
  </div>`;

  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<title>Receipt ' + e(m.billId) + ' (' + sizeKey + 'mm)</title>' +
    '<style id="rcptBase">' + css + '</style>' +
    '<style id="rcptPage"></style>' +
    '</head><body>' + body + '</body></html>';
}

// Writes a receipt into an iframe, waits for the logo (with a ceiling so a
// slow or broken logo can never block printing), then sets @page to the
// receipt's real measured length. Resolves once the frame is ready.
function renderReceiptIntoFrame_(frame, html, paperMm) {
  return new Promise(resolve => {
    // Each render gets a token. If the person switches size again before a
    // slow logo has loaded, the older render's late finish is ignored - it
    // can never stamp its page size onto the receipt now showing.
    const token = Date.now().toString(36) + Math.random().toString(36).slice(2);
    frame.dataset.rtoken = token;
    const doc = frame.contentWindow.document;
    doc.open(); doc.write(html); doc.close();
    const finish = () => {
      if (frame.dataset.rtoken !== token) return resolve(null);
      // Hide a logo that failed to load rather than print a broken-image box.
      Array.from(doc.images).forEach(img => { if (!img.complete || !img.naturalWidth) img.style.display = 'none'; });
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (frame.dataset.rtoken !== token) return resolve(null);
        // Measure the receipt itself - NOT the document's scrollHeight, which
        // is never smaller than the preview window's current height (so
        // switching from a long 58 mm receipt to a shorter 80 mm one used to
        // keep the old, longer page and feed blank paper).
        const px = Math.ceil(doc.body.getBoundingClientRect().height);
        const mm = Math.ceil(px * 25.4 / 96) + 1;
        doc.getElementById('rcptPage').textContent = '@page { size: ' + paperMm + 'mm ' + mm + 'mm; margin: 0; }';
        resolve({ heightPx: px, heightMm: mm });
      }));
    };
    const imgs = Array.from(doc.images).filter(i => !i.complete);
    if (!imgs.length) return finish();
    let left = imgs.length, done = false;
    const one = () => { if (--left <= 0 && !done) { done = true; finish(); } };
    imgs.forEach(i => { i.addEventListener('load', one, { once: true }); i.addEventListener('error', one, { once: true }); });
    setTimeout(() => { if (!done) { done = true; finish(); } }, 3500);
  });
}

// ---- Receipt preview window ----------------------------------------------
const receiptView_ = { size: 80, logo: true, billId: '', data: null, ready: false };

function openReceiptPreview_(sizeKey) {
  const sd = state.shareData;
  const billId = document.getElementById('share_billId').value;
  if (!sd || !billId || !(sd.items || []).length) { toast('Open a saved bill first.', 'error'); return; }
  const prefs = receiptPrefs_();
  receiptView_.size = RECEIPT_SIZES[sizeKey] ? sizeKey : prefs.size;
  receiptView_.logo = prefs.logo;
  receiptView_.billId = billId;
  receiptView_.data = sd;
  document.getElementById('receiptTitle').textContent = 'Thermal Receipt - ' + billId;
  document.getElementById('receiptLogoToggle').checked = receiptView_.logo;
  document.getElementById('receiptModal').classList.add('show');
  drawReceiptPreview_();
}

async function drawReceiptPreview_() {
  const z = RECEIPT_SIZES[receiptView_.size];
  document.querySelectorAll('#receiptSizeTabs button').forEach(b => {
    const on = Number(b.dataset.size) === receiptView_.size;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const printBtn = document.getElementById('receiptPrintBtn');
  printBtn.disabled = true;
  receiptView_.ready = false;
  const frame = document.getElementById('receiptFrame');
  // Shown at true physical width - 80 mm on screen is 80 mm of paper.
  frame.style.width = z.paper + 'mm';
  const model = buildReceiptModel_(receiptView_.billId, receiptView_.data);
  const html = buildReceiptDocHtml_(model, receiptView_.size, { logo: receiptView_.logo });
  const res = await renderReceiptIntoFrame_(frame, html, z.paper);
  if (!res) return; // a newer size was picked meanwhile - it draws itself
  frame.style.height = res.heightPx + 'px';
  fitReceiptPaper_();
  document.getElementById('receiptInfo').textContent =
    z.paper + ' mm roll · prints ' + z.print + ' mm wide · ' + (res.heightMm / 10).toFixed(1) + ' cm of paper';
  receiptView_.ready = true;
  printBtn.disabled = false;
  printBtn.textContent = 'Print ' + z.paper + ' mm receipt';
}

// True size when it fits; scaled down (never up) when the screen is
// narrower than the roll - e.g. a 112 mm receipt on a phone.
function fitReceiptPaper_() {
  const stage = document.querySelector('#receiptModal .receipt-stage');
  const paper = document.querySelector('#receiptModal .receipt-paper');
  const frame = document.getElementById('receiptFrame');
  paper.style.transform = '';
  paper.style.marginBottom = '';
  const avail = stage.clientWidth - 24;
  const w = frame.offsetWidth;
  if (avail > 0 && w > avail) {
    const k = avail / w;
    paper.style.transform = 'scale(' + k.toFixed(4) + ')';
    paper.style.marginBottom = (-(frame.offsetHeight * (1 - k))).toFixed(1) + 'px';
  }
}
window.addEventListener('resize', () => {
  if (document.getElementById('receiptModal').classList.contains('show')) fitReceiptPaper_();
});

function printReceipt_() {
  if (!receiptView_.ready) return;
  saveReceiptPrefs_({ size: receiptView_.size, logo: receiptView_.logo });
  markCounterPrinter_();
  const frame = document.getElementById('receiptFrame');
  try {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } catch (e) {
    toast('Could not open the print dialog. Please try again.', 'error');
  }
}

document.querySelectorAll('#shareReceiptRow button[data-size]').forEach(b => {
  b.addEventListener('click', () => openReceiptPreview_(Number(b.dataset.size)));
});
document.querySelectorAll('#receiptSizeTabs button').forEach(b => {
  b.addEventListener('click', () => { receiptView_.size = Number(b.dataset.size); drawReceiptPreview_(); });
});
document.getElementById('receiptLogoToggle').addEventListener('change', e => {
  receiptView_.logo = e.target.checked;
  drawReceiptPreview_();
});
document.getElementById('receiptPrintBtn').addEventListener('click', printReceipt_);
document.getElementById('receiptClose').addEventListener('click', () => {
  document.getElementById('receiptModal').classList.remove('show');
});

function buildShareMessageText(billId, d) {
  const totals = computeBillTotals(d.items, d.totalDiscountPct || 0, d.taxOverride === true);
  const itemLines = totals.items.map(it => {
    const discSuffix = it.discountPercent > 0 ? ` (-${it.discountPercent}%)` : '';
    return `- ${it.name} x${it.qty}${discSuffix} = ${formatMoney(it.lineTotal)}`;
  }).join('\n');
  const discountLines = [];
  if (totals.itemDiscountTotal > 0.004) discountLines.push(`Item Discounts: -₹${totals.itemDiscountTotal.toFixed(2)}`);
  if (totals.totalDiscPct > 0) discountLines.push(`Additional Discount (${totals.totalDiscPct}%): -₹${totals.totalDiscountAmount.toFixed(2)}`);
  const discountBlock = discountLines.length ? `\n${discountLines.join('\n')}\nNet Amount: ₹${totals.netAmount.toFixed(2)}\n` : '';
  const taxLine = totals.tax.showTaxSection ? `Tax Total: ₹${totals.tax.taxTotal.toFixed(2)}\n` : '';
  const company = (state.settings && state.settings.CompanyName) || 'us';
  const status = String(d.paymentStatus || '').trim();
  const isIncomplete = status === 'Incomplete';
  const advance = Number(d.advanceAmount) || 0;
  const pending = Number(d.pendingAmount) || 0;
  const grand = (d.grandTotal != null && isFinite(Number(d.grandTotal))) ? Number(d.grandTotal) : totals.grandTotal;
  let statusBlock = '';
  if (isIncomplete) {
    statusBlock =
      `\nStatus: ADVANCE RECEIVED (INCOMPLETE BILL)` +
      `\nAdvance Received: ${formatMoney(advance)}` +
      `\nPending Balance (Yet to Receive): ${formatMoney(pending)}` +
      `\n`;
  } else if (advance > 0) {
    statusBlock =
      `\nAdvance Received earlier: ${formatMoney(advance)}` +
      ((Number(d.closureAmount) || 0) > 0 ? `\nBalance collected on closure: ${formatMoney(d.closureAmount)}` : '') +
      `\n`;
  }
  // Description is internal-only - never include in customer WhatsApp text.
  const descBlock = '';
  const intro = isIncomplete
    ? `Hello ${d.customerName || 'Customer'},\n\nHere is your *advance / incomplete* invoice from ${company}. Part payment has been received; the balance is still pending:\n\n`
    : `Hello ${d.customerName || 'Customer'},\n\nHere is your invoice from ${company}:\n\n`;
  return intro +
    `Bill ID: ${billId}\nDate: ${billDisplayDate_(d.date)}${descBlock}\nItems:\n${itemLines}\n${discountBlock}${taxLine}\n` +
    `Grand Total: ${formatMoney(grand)}\nPayment Method: ${paymentMethodLabel(d.paymentMethod)}${statusBlock}\n` +
    (isIncomplete
      ? `Please pay the pending balance of ${formatMoney(pending)} to complete this bill.\n\n`
      : '') +
    `Thank you for your business!` + (state.settings && state.settings.Phone ? `\nFor any help, call us at ${prettyPhone_(state.settings.Phone)}.` : '');
}

/** Build shareData object from a full apiGetBill bill (for Incomplete / Find-Edit share). */
function shareDataFromBill_(bill) {
  return {
    customerName: bill.customerName,
    date: formatBillDate(bill.date),
    items: (bill.items || []).map(i => ({
      name: i.name,
      price: Number(i.price),
      qty: Number(i.qty),
      discountPercent: Number(i.discountPercent) || 0
    })),
    totalDiscountPct: Number(bill.discountPercent) || 0,
    taxOverride: bill.taxOverride === 'TRUE' || bill.taxOverride === true,
    paymentMethod: bill.paymentMethod,
    paymentStatus: bill.paymentStatus,
    advanceAmount: Number(bill.advanceAmount) || 0,
    pendingAmount: Number(bill.pendingAmount) || 0,
    closureAmount: Number(bill.closureAmount) || 0,
    grandTotal: bill.grandTotal != null ? Number(bill.grandTotal) : undefined,
    description: bill.description || '',
    phone: bill.phone,
    email: bill.email,
    customerId: bill.customerId,
    address: bill.address,
    companyName: bill.companyName,
    customerGstin: bill.customerGstin,
    billerName: bill.billerName,
    bankOverride: bill.bankOverride === 'TRUE' ? true : (bill.bankOverride === 'FALSE' ? false : undefined)
  };
}

/** Point A4 print/PDF at an accurate paper for this bill (incl. advance block). */
function prepareSharePrintSnapshot_(bill) {
  const html = renderLookupBillPaper(bill);
  // renderLookupBillPaper wraps in #lookupBillPaper; for share print we use printSnapshot.
  const inner = html.replace('id="lookupBillPaper"', 'id="printSnapshotInner"');
  document.getElementById('printSnapshot').innerHTML = inner;
  document.body.setAttribute('data-print-target', 'printSnapshot');
}

document.getElementById('share_send').addEventListener('click', async () => {
  const billId = document.getElementById('share_billId').value;
  const statusEl = document.getElementById('shareStatus');
  const btn = document.getElementById('share_send');

  if (shareMethod === 'email') {
    const emailRes = vEmail_(document.getElementById('share_email').value, 'Customer email', true);
    if (emailRes.error) {
      setFieldError_(document.getElementById('share_email'), emailRes.error);
      statusEl.textContent = emailRes.error;
      statusEl.className = 'biller-status err';
      return;
    }
    const email = emailRes.value;
    btn.disabled = true; btn.textContent = 'Sending...';
    try {
      const r = await apiPost('emailBillPdf', { billId, email });
      if (r.ok) {
        statusEl.textContent = 'Emailed to ' + email + '.';
        statusEl.className = 'biller-status ok';
        toast('Bill emailed successfully', 'success');
      } else if (r.error && /unknown get action/i.test(r.error)) {
        // The request likely took long enough that Google's own servers redirected the
        // confirmation and lost the response - but the email itself was almost certainly
        // already sent by the time this happens. Reassure rather than alarm.
        statusEl.textContent = 'This took a little longer than usual to confirm, but the email to ' +
          email + ' has most likely already been sent. Please check with the customer before resending.';
        statusEl.className = 'biller-status ok';
      } else {
        statusEl.textContent = r.error || 'Could not send email.';
        statusEl.className = 'biller-status err';
      }
    } catch (err) {
      statusEl.textContent = 'Network error while sending email.';
      statusEl.className = 'biller-status err';
    } finally {
      btn.disabled = false; btn.textContent = 'Send Email';
    }

  } else if (shareMethod === 'whatsapp') {
    // Digits only. A plain 10-digit Indian mobile gets 91 added; anything
    // else must already be a full international number (11-15 digits).
    const phone = waNumber_(document.getElementById('share_phone').value);
    const validWa = /^91[6-9]\d{9}$/.test(phone) || (!/^91/.test(phone) && /^[1-9]\d{10,14}$/.test(phone));
    if (!validWa) {
      const msg = 'Enter the WhatsApp number as 10 digits, or with country code (e.g. 919876543210) - digits only.';
      setFieldError_(document.getElementById('share_phone'), msg);
      statusEl.textContent = msg;
      statusEl.className = 'biller-status err';
      return;
    }
    document.getElementById('share_phone').value = phone;
    const msg = buildShareMessageText(billId, state.shareData);
    window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(msg), '_blank');
    statusEl.textContent = 'WhatsApp opened in a new tab - tap Send there to deliver it.';
    statusEl.className = 'biller-status ok';
  }
});

// -------------------------------------------------------------------------
// 18. INIT - auto restore session on reload (per browser tab)
// -------------------------------------------------------------------------
(async function init() {
  decorateInputs_(document);
  updatePaymentNote();
  // Theme the login screen itself from Admin Settings, even before anyone
  // is logged in - the CSS fallback colors only ever act as a backup if
  // this fails, never the real source.
  if (/^PASTE_/.test(CONFIG.API_URL)) {
    const errBox = document.getElementById('loginError');
    errBox.textContent = 'Setup not finished: paste your Apps Script Web App URL into CONFIG.API_URL at the top of app.js (see SETUP_GUIDE.md).';
    errBox.style.display = 'block';
    return;
  }
  try {
    const themeRes = await apiGet('getSettings');
    if (themeRes.ok) {
      applyTheme_(themeRes.settings);
      applyBrandingToUI_(themeRes.settings);
      if (themeRes.setupDone === false) {
        const errBox = document.getElementById('loginError');
        errBox.textContent = 'First-time setup: open the Google Sheet, click the "KLG Billing" menu and choose "Set / change Super Admin login". Then log in here.';
        errBox.style.display = 'block';
      }
    }
  } catch (err) { /* CSS fallback colors cover this */ }

  // A session ticket from earlier in this same tab? Pick up where we left
  // off - the server checks the ticket is still valid during bootstrap.
  if (sessionToken_()) {
    document.getElementById('loginScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    bootstrapApp();
  }
})();

// ---- Keep the backend awake while the app is open ------------------------
// A tiny "ping" every 4 minutes while this tab is visible keeps Google's
// server for this app warm, so saving a bill or opening a screen doesn't
// hit a slow "cold start". (The server also wakes itself every 10 minutes -
// see keepWarm in Code.gs.) Costs nothing noticeable; pauses when hidden.
let keepAliveTimer_ = null;
function startKeepAlive_() {
  if (keepAliveTimer_) return;
  keepAliveTimer_ = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    fetch(CONFIG.API_URL + '?action=ping', { cache: 'no-store' }).catch(() => { /* offline - fine */ });
  }, 4 * 60 * 1000);
}

// =========================================================================
// 19. LETTERPAD  (type -> print / Save as PDF ; NOTHING is ever saved)
//
// This whole section is deliberately self-contained and read-only towards
// the rest of the app:
//   - it never calls apiGet / apiPost, so it can never touch the database;
//   - it never writes to sessionStorage / localStorage, so nothing survives
//     a reload (that is the explicitly requested behaviour);
//   - it prints through its OWN hidden iframe with its own stylesheet, so
//     the existing bill/lookup print pipeline (body[data-print-target] in
//     style.css, and the global @page margins there) is left completely
//     untouched.
//
// The A4 sheet is sized in real millimetres and is intentionally NOT
// responsive - what is on screen is exactly what comes out of the printer.
// =========================================================================

// --- Real-world page geometry. Everything below is derived from these, and
//     the SAME numbers are used on screen and in the print document, so the
//     two can never drift apart. ---
const LP_PAGE = {
  widthMm: 210,      // A4 width
  heightMm: 297,     // A4 height
  headMm: 38,        // predefined letterhead band (white, full logo)
  footMm: 46,        // predefined address / contact band
  padTopMm: 8,
  padSideMm: 16,
  padBottomMm: 6
};
LP_PAGE.contentMm = LP_PAGE.heightMm - LP_PAGE.headMm - LP_PAGE.footMm; // 221mm

// --- The paper stylesheet. Injected into the app's <head> for the on-screen
//     sheet AND written verbatim into the print iframe, so "what you see" and
//     "what you print" are the same CSS, not two hand-kept copies. ---
const LP_PAPER_CSS = `
.lp-sheet, .lp-band, .lp-body, .lp-body * {
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.lp-sheet {
  width: ${LP_PAGE.widthMm}mm;
  min-height: ${LP_PAGE.heightMm}mm;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  color: #222222;
  font-family: Georgia, 'Times New Roman', Times, serif;
  /* Mobile Safari/Chrome silently boost the font size of text sitting
     inside a wide box that's viewed through a narrower, horizontally-
     scrolling viewport ("text autosizing") - the sheet here is exactly
     that shape. That inflation is invisible (no layout property changes),
     it just makes each character wider, so lines wrap earlier and the
     text never reaches the sheet's true right-hand edge. Turning it off
     keeps the on-screen font size exactly what lp-body specifies, on
     every device, so wrapping matches the real printed width. */
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}
.lp-band { flex: 0 0 auto; box-sizing: border-box; overflow: hidden; background: #ffffff; }
/* Letterhead, following the shop's own design: white bands, the full logo
   on top, a thin red->orange rule under the header and above the footer. */
.lp-band-head {
  height: ${LP_PAGE.headMm}mm;
  display: flex; flex-direction: column; justify-content: flex-end;
  padding: 5mm 14mm 0 14mm;
}
.lp-head-logo-wrap { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; min-height: 0; }
.lp-band-head .lp-logo { height: 25mm; width: auto; max-width: 182mm; display: block; object-fit: contain; }
.lp-rule {
  height: 0.9mm; width: 100%; flex: 0 0 auto;
  background-color: #EB343A;
  background-image: linear-gradient(90deg, #EB343A 0%, #F48F33 100%);
  border-radius: 0.45mm;
}
.lp-band-head .lp-rule { margin-top: 3.5mm; }
.lp-band-foot {
  height: ${LP_PAGE.footMm}mm;
  color: #1F1B1B;
  padding: 0 12mm 3mm 12mm;
  text-align: center;
}
.lp-band-foot .lp-rule { margin-bottom: 3mm; }
.lp-foot-addr { font-size: 9.5pt; line-height: 1.35; margin-bottom: 2.2mm; }
.lp-foot-addr b { font-weight: 700; }
.lp-foot-title { font-size: 9pt; font-weight: 700; letter-spacing: .3px; margin-bottom: 2mm; }
.lp-foot-grid {
  display: grid; grid-template-columns: repeat(4, max-content); justify-content: center;
  gap: 1.8mm 7mm; margin-bottom: 2mm; text-align: left;
}
.lp-foot-item { display: flex; align-items: center; gap: 1.6mm; font-size: 8pt; line-height: 1.2; white-space: nowrap; }
.lp-foot-item img { width: 4.6mm; height: 4.6mm; display: block; flex: 0 0 auto; }
.lp-foot-copy { font-size: 7pt; color: #7A706E; padding-top: 1mm; }
.lp-body {
  width: ${LP_PAGE.widthMm}mm;
  min-height: ${LP_PAGE.contentMm}mm;
  box-sizing: border-box;
  padding: ${LP_PAGE.padTopMm}mm ${LP_PAGE.padSideMm}mm ${LP_PAGE.padBottomMm}mm ${LP_PAGE.padSideMm}mm;
  font-family: Georgia, 'Times New Roman', Times, serif;
  font-size: 12pt;
  line-height: 1.5;
  color: #222222;
  outline: none;
  word-wrap: break-word;
  overflow-wrap: break-word;
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}
.lp-body p { margin: 0 0 8px 0; }
.lp-body h1 { font-size: 20pt; margin: 0 0 10px; }
.lp-body h2 { font-size: 17pt; margin: 0 0 9px; }
.lp-body h3 { font-size: 14pt; margin: 0 0 8px; }
.lp-body h4 { font-size: 12.5pt; margin: 0 0 8px; }
.lp-body ul, .lp-body ol { margin: 0 0 8px 0; padding-left: 26px; }
.lp-body li { margin-bottom: 3px; }
.lp-body blockquote {
  margin: 0 0 8px 0; padding: 2px 0 2px 12px;
  border-left: 3px solid #F48F33; color: #444444;
}
.lp-body pre {
  font-family: Consolas, 'Courier New', monospace; font-size: 10.5pt;
  margin: 0 0 8px 0; white-space: pre-wrap;
}
.lp-body hr { border: 0; border-top: 1px solid #999999; margin: 10px 0; }
.lp-body table { border-collapse: collapse; margin: 0 0 8px 0; }
.lp-body table td, .lp-body table th { border: 1px solid #888888; padding: 4px 7px; }
.lp-body img { max-width: 100%; }
.lp-sign-block { margin-top: 14mm; }
`;

// --- Print-only additions. Used ONLY inside the letterpad's private print
//     iframe - never added to the main document, so the app's own print
//     rules and @page margins are not affected in any way.
//
//     Each physical page is built by hand as one .lp-page block (see
//     lpPaginateBody_ / lpPrint_ below) rather than left to the browser's
//     own <thead>/<tfoot> table pagination. That table technique looks
//     correct on paper but several browsers (Chrome included) do not
//     reliably repeat a <tfoot> on every printed page - the footer can end
//     up on only one page, or not sitting at that page's true bottom edge.
//     Building each page explicitly removes that guesswork entirely: the
//     footer's position is decided by this layout, not by the print
//     engine's own pagination heuristics.
//
//     .lp-page is also centred (margin: 0 auto) rather than left-aligned,
//     so if the destination paper turns out to be wider than A4 (e.g. the
//     print dialog's Paper size is set to Letter instead of A4 - a browser/
//     OS setting no website can change), the extra width is split evenly on
//     both sides instead of showing up as a single blank strip down one
//     edge. ---
const LP_PRINT_CSS = `
@page { size: A4; margin: 0; }
html, body { margin: 0; padding: 0; background: #ffffff; }
.lp-page {
  width: ${LP_PAGE.widthMm}mm;
  height: ${LP_PAGE.heightMm}mm;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  page-break-after: always;
  break-after: page;
}
.lp-page:last-child { page-break-after: auto; break-after: auto; }
.lp-page .lp-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
`;

const LP_EMPTY_HTML = '<p><br></p>';

// ---- Letterhead header & footer, built from Admin Settings -> Shop Details,
//      so each branch's letterpad shows its own address, numbers and handles
//      without touching any code. On paper a link is useless, so each icon
//      carries its handle as text (e.g. "lakshmi.grinders").
const LP_ICON_BASE = 'https://kovailakshmi.in/cbe-billing/BILLING/';
function lpHandleFromUrl_(url, kind) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  let path = raw.replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  let last = decodeURIComponent(path.split('/').filter(Boolean).pop() || '');
  if (kind === 'facebook') {
    // ".../p/kovai-Lakshmi-Grinders-100088313569360/" -> "Kovai Lakshmi Grinders"
    last = last.replace(/-\d{6,}$/, '').replace(/[-_.]+/g, ' ').trim()
      .replace(/\b\w/g, c => c.toUpperCase());
  }
  return last || raw.replace(/^https?:\/\//i, '');
}
function renderLetterpadBands_() {
  const head = document.getElementById('lpHeader');
  const foot = document.getElementById('lpFooter');
  if (!head || !foot) return;
  const s = state.settings || {};
  const company = s.CompanyName || 'Kovai Lakshmi Grinders';
  const logo = s.LetterheadLogoURL || (LP_ICON_BASE + 'FULL-LOGO.png');
  head.innerHTML =
    '<div class="lp-head-logo-wrap"><img class="lp-logo" src="' + escapeHtml(logo) + '" alt="' + escapeHtml(company) + '"></div>' +
    '<div class="lp-rule"></div>';

  const items = [];
  if (s.Phone) items.push(['PHONE.png', 'Phone', prettyPhone_(s.Phone)]);
  if (s.SocialWhatsApp) items.push(['WA.png', 'WhatsApp', prettyPhone_(s.SocialWhatsApp)]);
  if (s.CompanyEmail) items.push(['MAIL.png', 'Email', s.CompanyEmail]);
  if (s.SocialInstagram) items.push(['INSTA.png', 'Instagram', lpHandleFromUrl_(s.SocialInstagram)]);
  if (s.SocialFacebook) items.push(['FACEBOOK.png', 'Facebook', lpHandleFromUrl_(s.SocialFacebook, 'facebook')]);
  if (s.SocialLinkedIn) items.push(['LINKEDIN.png', 'LinkedIn', lpHandleFromUrl_(s.SocialLinkedIn)]);
  if (s.SocialYouTube) items.push(['YOUTUBE.png', 'YouTube', lpHandleFromUrl_(s.SocialYouTube)]);
  if (s.Website) items.push(['WEBSITE.png', 'Website', String(s.Website).replace(/^https?:\/\//i, '').replace(/\/$/, '')]);
  const addr = String(s.Address || '').replace(/\n+/g, ', ');
  foot.innerHTML =
    '<div class="lp-rule"></div>' +
    '<div class="lp-foot-addr"><b>' + escapeHtml(company) + '</b>' + (addr ? ' - ' + escapeHtml(addr) : '') + '</div>' +
    (items.length ? '<div class="lp-foot-title">Connect With Us</div>' +
      '<div class="lp-foot-grid">' + items.map(it =>
        '<div class="lp-foot-item"><img src="' + LP_ICON_BASE + it[0] + '" alt="' + it[1] + '"><span>' + escapeHtml(it[2]) + '</span></div>'
      ).join('') + '</div>' : '') +
    '<div class="lp-foot-copy">&copy; ' + new Date().getFullYear() + ' ' + escapeHtml(company) + '. All Rights Reserved.</div>';
}

const lpState = {
  ready: false,
  savedRange: null,
  pxPerMm: 96 / 25.4   // refreshed from a real probe element at init
};

// -------------------------------------------------------------------------
// 19a. SET-UP  (runs once, the first time the Letterpad menu is opened)
// -------------------------------------------------------------------------

// =========================================================================
// INCOMPLETE BILLS (Advance received, awaiting closure)
// =========================================================================
state._incompleteBills = [];

async function loadIncompleteBills() {
  const list = document.getElementById('incompleteList');
  const empty = document.getElementById('incompleteEmptyHint');
  if (!list) return;
  list.innerHTML = '<p class="field-hint">Loading incomplete bills…</p>';
  if (empty) empty.style.display = 'none';
  try {
    const r = await apiGet('getIncompleteBills');
    if (!r.ok) {
      const msg = /Unknown GET action/.test(r.error || '')
        ? 'Incomplete Bills needs the latest Code.gs deployment.'
        : (r.error || 'Could not load incomplete bills.');
      list.innerHTML = '<p style="color:var(--danger);">' + escapeHtml(msg) + '</p>';
      updateIncompleteBadge_(0);
      return;
    }
    state._incompleteBills = r.bills || [];
    updateIncompleteBadge_(state._incompleteBills.length);
    renderIncompleteBillList_(state._incompleteBills);
  } catch (e) {
    list.innerHTML = '<p style="color:var(--danger);">Network error loading incomplete bills.</p>';
  }
}

function updateIncompleteBadge_(n) {
  const badge = document.getElementById('incompleteNavBadge');
  if (!badge) return;
  if (n > 0) {
    badge.textContent = String(n);
    badge.style.display = '';
  } else {
    badge.style.display = 'none';
  }
}

async function loadCancelledBills() {
  const list = document.getElementById('cancelledList');
  const empty = document.getElementById('cancelledEmptyHint');
  if (!list) return;
  list.innerHTML = '<p class="field-hint">Loading cancelled bills…</p>';
  if (empty) empty.style.display = 'none';
  try {
    const r = await apiGet('getCancelledBills');
    if (!r.ok) {
      list.innerHTML = '<p style="color:var(--danger);">' + escapeHtml(r.error || 'Failed to load') + '</p>';
      updateCancelledBadge_(0);
      return;
    }
    state._cancelledBills = r.bills || [];
    updateCancelledBadge_(state._cancelledBills.length);
    renderCancelledBillList_(state._cancelledBills);
  } catch (e) {
    list.innerHTML = '<p style="color:var(--danger);">Network error loading cancelled bills.</p>';
    updateCancelledBadge_(0);
  }
}

function updateCancelledBadge_(n) {
  const badge = document.getElementById('cancelledNavBadge');
  if (!badge) return;
  const count = Number(n) || 0;
  badge.textContent = String(count);
  badge.style.display = count > 0 ? '' : 'none';
}

function renderCancelledBillList_(bills) {
  const list = document.getElementById('cancelledList');
  const empty = document.getElementById('cancelledEmptyHint');
  if (!list) return;
  list.innerHTML = '';
  const q = vLine_((document.getElementById('cancelledSearchInput') || {}).value || '').toLowerCase();
  let rows = bills || [];
  if (q) {
    rows = rows.filter(b => {
      const hay = [b.billId, b.phone, b.customerName, b.companyName, b.description, b.versionNote, b.updatedBy]
        .map(x => String(x || '').toLowerCase()).join(' ');
      return hay.indexOf(q) >= 0;
    });
  }
  if (!rows.length) {
    if (empty) empty.style.display = '';
    return;
  }
  if (empty) empty.style.display = 'none';
  const wrap = document.createElement('div');
  wrap.className = 'phone-bills-list';
  const listEl = document.createElement('div');
  rows.forEach(b => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'phone-bill-row';
    const when = document.createElement('span'); when.className = 'pb-when';
    const d = document.createElement('span'); d.className = 'pb-date'; d.textContent = shortDate_(b.date) || '-';
    const id = document.createElement('span'); id.className = 'pb-id'; id.textContent = b.billId;
    when.append(d, id);
    if (b.updatedBy) {
      const by = document.createElement('span'); by.className = 'pb-meta'; by.textContent = 'Cancelled by ' + b.updatedBy;
      when.appendChild(by);
    }
    const who = document.createElement('span'); who.className = 'pb-who';
    who.textContent = (b.customerName || '(no name)') + (b.customerId ? ' (' + b.customerId + ')' : '');
    if (b.phone) {
      const ph = document.createElement('span'); ph.className = 'pb-pid'; ph.textContent = b.phone;
      who.appendChild(ph);
    }
    const reason = String(b.versionNote || '');
    if (reason) {
      const sn = document.createElement('span'); sn.className = 'pb-pid';
      sn.textContent = reason.length > 90 ? reason.slice(0, 90) + '…' : reason;
      who.appendChild(sn);
    }
    const amt = document.createElement('span'); amt.className = 'pb-amt';
    const total = document.createElement('span'); total.className = 'pb-money'; total.textContent = 'Total: ' + formatMoney(b.grandTotal != null ? b.grandTotal : b.netAmount);
    const adv = document.createElement('span'); adv.className = 'pb-meta';
    adv.textContent = 'Advance was: ' + formatMoney(b.advanceAmount || 0);
    amt.append(total, adv);
    row.append(when, who, amt);
    row.addEventListener('click', () => openCancelledBillDetail(b.billId));
    listEl.appendChild(row);
  });
  wrap.appendChild(listEl);
  list.appendChild(wrap);
}

async function openCancelledBillDetail(billId) {
  document.getElementById('cancelledListWrap').style.display = 'none';
  const panel = document.getElementById('cancelledDetailPanel');
  const body = document.getElementById('cancelledDetailBody');
  panel.style.display = '';
  body.innerHTML = '<p class="field-hint">Loading…</p>';
  const r = await apiGet('getBill', { billId });
  if (!r.ok) {
    body.innerHTML = '<p style="color:var(--danger);">' + escapeHtml(r.error || 'Not found') + '</p>';
    return;
  }
  const bill = r.bill;
  if (String(bill.paymentStatus) !== 'Cancelled') {
    body.innerHTML = '<p class="field-hint">This bill is not cancelled (status: ' + escapeHtml(String(bill.paymentStatus || '')) + ').</p>';
    return;
  }
  const hist = (bill.actionHistory || []).map(e =>
    '<li><b>' + escapeHtml(e.action || '') + '</b> — ' + escapeHtml(e.byLabel || e.byName || '') +
    (e.at ? ' <span class="field-hint">(' + escapeHtml(String(e.at)) + ')</span>' : '') +
    (e.note ? '<div class="field-hint">' + escapeHtml(e.note) + '</div>' : '') + '</li>'
  ).join('');
  body.innerHTML = `
    <div class="panel">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;">
        <div>
          <h3 style="margin:0 0 6px;">&#128683; Cancelled Bill <span style="color:var(--danger);">${escapeHtml(bill.billId)}</span></h3>
          <div class="field-hint">Date: <b>${escapeHtml(formatBillDate(bill.date))}</b> · Customer: <b>${escapeHtml(bill.customerName || '')}</b>
            ${bill.customerId ? '(' + escapeHtml(bill.customerId) + ')' : ''} · Phone: <b>${escapeHtml(bill.phone || '')}</b></div>
          <div class="field-hint">Originally billed by: ${escapeHtml(bill.billerName || '')}</div>
        </div>
        <div style="text-align:right;">
          <div><span class="badge cancelled">Cancelled</span></div>
          <div class="field-hint" style="margin-top:6px;">Advance was: <b>${formatMoney(bill.advanceAmount || 0)}</b></div>
          <div class="field-hint">Grand Total was: <b>${formatMoney(bill.grandTotal != null ? bill.grandTotal : bill.totalAmount)}</b></div>
        </div>
      </div>
      ${bill.versionNote ? '<div style="margin-top:12px;padding:10px 12px;background:#fff5f5;border:1px solid #f0c2c2;border-radius:8px;"><b>Cancellation note</b><div class="field-hint" style="margin-top:4px;">' + escapeHtml(bill.versionNote) + '</div></div>' : ''}
      ${hist ? '<div style="margin-top:12px;"><h4 style="margin:0 0 4px;">Action History</h4><ul class="incomplete-history">' + hist + '</ul></div>' : ''}
    </div>
    <div class="panel" style="margin-top:14px;">
      <h3>Bill Snapshot</h3>
      <p class="field-hint" style="margin:-4px 0 12px;">Read-only record of what was on the bill when it was cancelled.</p>
      <div class="bill-scale-outer" id="cancelledBillScaleOuter">${renderLookupBillPaper(bill)}</div>
    </div>`;
  const outer = document.getElementById('cancelledBillScaleOuter');
  if (outer) {
    const paper = outer.querySelector('.bill-paper');
    if (paper) paper.id = 'cancelledBillPaper';
    fitBillScale_('cancelledBillScaleOuter', 'cancelledBillPaper');
  }
}



function renderIncompleteBillList_(bills) {
  const list = document.getElementById('incompleteList');
  const empty = document.getElementById('incompleteEmptyHint');
  if (!list) return;
  const q = String((document.getElementById('incompleteSearchInput') || {}).value || '').trim().toLowerCase();
  const filtered = !q ? bills : bills.filter(b => {
    const hay = [b.billId, b.phone, b.customerName, b.companyName, b.description].map(x => String(x || '').toLowerCase()).join(' ');
    return hay.indexOf(q) !== -1;
  });
  list.textContent = '';
  if (!filtered.length) {
    if (empty) {
      empty.style.display = '';
      empty.textContent = bills.length ? 'No incomplete bills match your filter.' : 'No incomplete bills right now.';
    }
    return;
  }
  if (empty) empty.style.display = 'none';
  const wrap = document.createElement('div');
  wrap.className = 'phone-bills';
  const listEl = document.createElement('div');
  listEl.className = 'phone-bills-list';
  filtered.forEach(b => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'phone-bill-row';
    const when = document.createElement('span'); when.className = 'pb-when';
    const d = document.createElement('span'); d.className = 'pb-date'; d.textContent = shortDate_(b.date) || '-';
    const id = document.createElement('span'); id.className = 'pb-id'; id.textContent = b.billId;
    when.append(d, id);
    if (b.billerName) {
      const by = document.createElement('span'); by.className = 'pb-meta'; by.textContent = 'Created by ' + b.billerName;
      when.appendChild(by);
    }
    const who = document.createElement('span'); who.className = 'pb-who';
    who.textContent = (b.customerName || '(no name)') + (b.customerId ? ' (' + b.customerId + ')' : '');
    if (b.phone) {
      const ph = document.createElement('span'); ph.className = 'pb-pid'; ph.textContent = b.phone;
      who.appendChild(ph);
    }
    if (b.description) {
      const sn = document.createElement('span'); sn.className = 'pb-pid';
      sn.textContent = b.description.length > 70 ? b.description.slice(0, 70) + '…' : b.description;
      who.appendChild(sn);
    }
    const amt = document.createElement('span'); amt.className = 'pb-amt';
    const total = document.createElement('span'); total.className = 'pb-money'; total.textContent = 'Total: ' + formatMoney(b.grandTotal != null ? b.grandTotal : b.netAmount);
    const rec = document.createElement('span'); rec.className = 'pb-meta'; rec.style.color = 'var(--success)';
    rec.textContent = 'Received: ' + formatMoney(b.advanceAmount || 0);
    const pend = document.createElement('span'); pend.className = 'pb-money'; pend.style.color = 'var(--warn)';
    pend.textContent = 'Yet to Receive: ' + formatMoney(b.pendingAmount || 0);
    amt.append(total, rec, pend);
    row.append(when, who, amt);
    row.addEventListener('click', () => openIncompleteBillDetail(b.billId));
    listEl.appendChild(row);
  });
  wrap.appendChild(listEl);
  list.appendChild(wrap);
}

async function openIncompleteBillDetail(billId) {
  document.getElementById('incompleteListWrap').style.display = 'none';
  const panel = document.getElementById('incompleteDetailPanel');
  const body = document.getElementById('incompleteDetailBody');
  panel.style.display = '';
  body.innerHTML = '<p class="field-hint">Loading bill…</p>';
  const r = await apiGet('getBill', { billId });
  if (!r.ok) {
    body.innerHTML = '<p style="color:var(--danger);">' + escapeHtml(r.error || 'Bill not found') + '</p>';
    return;
  }
  const bill = r.bill;
  if (String(bill.paymentStatus) !== 'Incomplete') {
    body.innerHTML = '<p class="field-hint">This bill is no longer incomplete (status: ' + escapeHtml(String(bill.paymentStatus || '')) + ').</p>';
    return;
  }

  state._incompleteOpenBill = bill;
  const isBillerEditor = state.session.role === 'biller';
  const isEditable = bill.editable !== false;
  const canEditTax = isBillerEditor ? (!!state.session.canAccessTax && state.settings.ShowTaxOnBill !== false) : (state.settings.ShowTaxOnBill !== false);
  const canEditBank = isBillerEditor ? (!!state.session.canAccessBank && state.settings.ShowBankDetails !== false) : (state.settings.ShowBankDetails !== false);
  const canEditDiscount = isBillerEditor ? (!!state.session.canAccessDiscount && state.settings.ShowDiscountOption !== false) : (state.settings.ShowDiscountOption !== false);
  const closerLabel = isBillerEditor
    ? ('Biller: ' + state.session.billerName + ' (' + state.session.billerId + ')')
    : 'Super Admin';
  const hist = (bill.actionHistory || []).map(e =>
    '<li><b>' + escapeHtml(e.action || '') + '</b> — ' + escapeHtml(e.byLabel || e.byName || '') +
    (e.at ? ' <span class="field-hint">(' + escapeHtml(String(e.at)) + ')</span>' : '') +
    (e.note ? '<div class="field-hint">' + escapeHtml(e.note) + '</div>' : '') + '</li>'
  ).join('');

  const editorLabel = isBillerEditor
    ? 'Editing as <b>' + escapeHtml(state.session.billerName) + '</b> (' + escapeHtml(state.session.billerId) + ') — no extra login needed.'
    : 'Every change is recorded with the reason you give below.';

  body.innerHTML = `
    <div class="panel">
      <div class="lookup-bill-head" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;margin-bottom:10px;">
        <div>
          <h3 style="margin:0 0 6px;">&#9203; Incomplete Bill <span style="color:var(--primary);">${escapeHtml(bill.billId)}</span></h3>
          <div class="field-hint">Date: <b>${escapeHtml(formatBillDate(bill.date))}</b> · Customer: <b>${escapeHtml(bill.customerName || '')}</b>
            ${bill.customerId ? '(' + escapeHtml(bill.customerId) + ')' : ''} · Phone: <b>${escapeHtml(bill.phone || '')}</b></div>
          <div class="field-hint">Created: ${escapeHtml(String(bill.createdAt || ''))} · Billed by: ${escapeHtml(bill.billerName || '')}</div>
        </div>
        <div style="text-align:right;">
          <div><span class="badge pending">Advance Received (Incomplete)</span></div>
          <div class="field-hint" style="margin-top:6px;">Advance: <b style="color:var(--success)">${formatMoney(bill.advanceAmount || 0)}</b></div>
          <div class="field-hint">Pending: <b style="color:var(--warn)">${formatMoney(bill.pendingAmount || 0)}</b></div>
          <div class="field-hint">Grand Total: <b>${formatMoney(bill.grandTotal != null ? bill.grandTotal : bill.totalAmount)}</b></div>
        </div>
      </div>
      ${hist ? '<div style="margin-top:8px;"><h4 style="margin:0 0 4px;">Action History</h4><ul class="incomplete-history">' + hist + '</ul></div>' : ''}
    </div>

    <div class="panel" style="margin-top:14px;">
      <h3>Bill Preview</h3>
      <p class="field-hint" style="margin:-4px 0 12px;">Exact A4 layout — print, PDF and email use this same design, including advance &amp; pending.</p>
      <div class="bill-scale-outer" id="incBillScaleOuter">${renderLookupBillPaper(Object.assign({}, bill, { /* id inside paper */ }))}</div>
    </div>

    ${isEditable ? `
    <div class="panel superadmin-gate" style="margin-top:14px;">
      <h4>&#9999;&#65039; Edit Incomplete Bill</h4>
      <p class="field-hint" style="margin:-4px 0 10px;">${editorLabel}</p>
      <p class="field-hint" style="margin:0 0 12px;background:var(--warn-soft);border:1px solid var(--line);border-radius:8px;padding:8px 10px;">
        <b>This does not close the bill.</b> Advance already received stays locked. Pending balance updates automatically if the grand total changes. Use the closure panel below only when the final balance is collected.
      </p>
      <div class="form-grid">
        <div class="field span-2"><label>Internal note <span class="opt">(staff only)</span></label><textarea id="inc_description" rows="2">${escapeHtml(bill.description || '')}</textarea></div>
        <div class="field"><label>Customer Name</label><input id="inc_customerName" type="text" value="${escapeHtml(bill.customerName || '')}"></div>
        <div class="field"><label>Phone Number</label><input id="inc_phone" type="tel" inputmode="numeric" value="${escapeHtml(bill.phone || '')}"></div>
        <div class="field"><label>Email</label><input id="inc_email" type="email" value="${escapeHtml(bill.email || '')}"></div>
        <div class="field"><label>Company Name <span class="opt">(optional)</span></label><input id="inc_companyName" type="text" value="${escapeHtml(bill.companyName || '')}"></div>
        <div class="field"><label>Customer GSTIN <span class="opt">(optional)</span></label><input id="inc_customerGstin" type="text" value="${escapeHtml(bill.customerGstin || '')}"></div>
        <div class="field"><label>Payment Method</label>
          <select id="inc_paymentMethod">
            <option value="Cash" ${bill.paymentMethod === 'Cash' ? 'selected' : ''}>Cash in Hand</option>
            <option value="Bank" ${bill.paymentMethod === 'Bank' ? 'selected' : ''}>Bank Transaction</option>
          </select>
        </div>
        <div class="field span-2"><label>Address</label><textarea id="inc_address" rows="2">${escapeHtml(bill.address || '')}</textarea></div>
        <div class="field span-2"><label>Delivery Address</label><textarea id="inc_deliveryAddress" rows="2">${escapeHtml(bill.deliveryAddress || '')}</textarea></div>
        <div class="field" id="incTaxToggleField" style="display:${canEditTax ? '' : 'none'};">
          <label>Apply Tax to This Bill?</label>
          <div class="toggle-row">
            <button type="button" class="toggle" id="inc_showTaxToggle"></button>
            <span class="toggle-row-label" id="inc_showTaxLabel">Hidden</span>
          </div>
        </div>
        <div class="field" id="incBankToggleField" style="display:${canEditBank ? '' : 'none'};">
          <label>Show Bank Details on This Bill</label>
          <div class="toggle-row">
            <button type="button" class="toggle" id="inc_showBankToggle"></button>
            <span class="toggle-row-label" id="inc_showBankLabel">Shown</span>
          </div>
        </div>
        <div class="field" id="incDiscountToggleField" style="display:${canEditDiscount ? '' : 'none'};">
          <label>Apply Discount?</label>
          <div class="toggle-row">
            <button type="button" class="toggle" id="inc_showDiscountToggle"></button>
            <span class="toggle-row-label" id="inc_showDiscountLabel">Hidden</span>
          </div>
        </div>
        <div class="field" id="inc_totalDiscountWrap" style="display:none;">
          <label>Additional Discount on Whole Bill (%)</label>
          <input id="inc_totalDiscountPct" type="number" min="0" max="100" step="0.01" value="${Number(bill.discountPercent) || ''}">
        </div>
      </div>

      <h4 style="margin:16px 0 8px;">Products</h4>
      <div id="incEditProductRows"></div>
      <div class="add-product-bar" style="margin-top:8px;">
        <button type="button" id="incAddEditRowBtn" class="btn btn-outline btn-sm">+ Add Product Row</button>
      </div>
      <div class="totals-strip" style="margin-top:10px;">
        <div class="t-item"><div class="t-label">Total Qty</div><div class="t-value" id="incEditTotalQty">0</div></div>
        <div class="t-item"><div class="t-label">Grand Total</div><div class="t-value" id="incEditTotalAmount">&#8377;0.00</div></div>
        <div class="t-item"><div class="t-label">Advance (locked)</div><div class="t-value" style="color:var(--success)">${formatMoney(bill.advanceAmount || 0)}</div></div>
        <div class="t-item"><div class="t-label">Pending (auto)</div><div class="t-value" id="incEditPendingAmount" style="color:var(--warn)">${formatMoney(bill.pendingAmount || 0)}</div></div>
      </div>

      <div class="field" style="margin-top:14px;">
        <label>Reason for this correction <span style="color:var(--danger)">*</span></label>
        <textarea id="inc_note" rows="2" placeholder="Required — e.g. corrected quantity / updated delivery address"></textarea>
        <div class="field-hint">Saved in the audit trail. The bill stays Incomplete until you close it below.</div>
      </div>
      <button type="button" class="btn btn-primary" id="incSaveEditBtn" style="margin-top:10px;">Save Correction (keep Incomplete)</button>
      <div id="incEditStatus" class="biller-status"></div>
    </div>` : `
    <div class="panel superadmin-gate" style="margin-top:14px;">
      <h4>&#128274; Read-Only</h4>
      <p class="field-hint" style="margin:0;">This incomplete bill is in an archived database and cannot be edited or closed here.</p>
    </div>`}

    <div class="panel superadmin-gate" style="margin-top:14px;${isEditable ? '' : 'opacity:.7;pointer-events:none;'}">
      <h4>&#9989; Close &amp; Complete Bill</h4>
      <p class="field-hint" style="margin:-4px 0 12px;">Only when the final balance is collected. Closing as: <b>${escapeHtml(closerLabel)}</b></p>
      <div class="form-grid">
        <div class="field"><label>Yet to Receive (Expected Balance)</label>
          <input type="text" id="inc_expectedPendingDisplay" disabled value="${formatMoney(bill.pendingAmount || 0)}"></div>
        <div class="field"><label>Final Amount Received (₹) <span style="color:var(--danger)">*</span></label>
          <input id="close_receivedAmount" type="number" min="0" step="0.01" value="${Number(bill.pendingAmount || 0)}"></div>
        <div class="field"><label>Payment Method for Balance</label>
          <select id="close_paymentMethod"><option value="Cash">Cash in Hand</option><option value="Bank">Bank Transaction</option></select></div>
        <div class="field span-2"><label>Closure Note <span class="opt">(optional)</span></label>
          <textarea id="close_note" rows="2" placeholder="Optional remarks"></textarea></div>
      </div>
      <button type="button" class="btn btn-primary" id="confirmCloseBillBtn">Confirm &amp; Close Bill</button>
      <div id="closeBillStatus" class="biller-status"></div>
    </div>

    <div class="panel" style="margin-top:14px; border:1px solid #f0c2c2;${isEditable ? '' : 'opacity:.7;pointer-events:none;'}">
      <h4 style="color:var(--danger);">&#128683; Cancel / Reject this Sale</h4>
      <p class="field-hint" style="margin:-4px 0 12px;">
        Use only when the customer backs out or the sale will not complete. Stock is restored automatically.
        ${Number(bill.advanceAmount) > 0 ? '<b>Advance of ' + formatMoney(bill.advanceAmount) + ' was already received</b> — process any refund separately if needed.' : ''}
        The bill moves to <b>Cancelled Bills</b> (not Find / Edit).
      </p>
      <div class="field">
        <label>Reason for cancellation <span style="color:var(--danger)">*</span></label>
        <textarea id="inc_cancelReason" rows="2" placeholder="Required — e.g. customer cancelled, wrong product, payment failed"></textarea>
      </div>
      <button type="button" class="btn btn-outline btn-sm" id="incCancelBillBtn" style="margin-top:10px;color:var(--danger);border-color:#e8a0a0;">Cancel this Bill</button>
      <div id="incCancelStatus" class="biller-status"></div>
    </div>

    <div class="panel" style="margin-top:14px;">
      <h3>Share this Incomplete Bill</h3>
      <p class="field-hint" style="margin:-4px 0 12px;">Email, WhatsApp, print or PDF — each copy shows advance received and pending balance.</p>
      <button type="button" class="btn btn-outline btn-sm" id="incompleteShareBtn">&#128228; Share / Print / Email</button>
    </div>`;

  // Fix preview paper id so scale works (renderLookupBillPaper uses lookupBillPaper)
  const scaleOuter = document.getElementById('incBillScaleOuter');
  if (scaleOuter) {
    const paper = scaleOuter.querySelector('.bill-paper');
    if (paper) paper.id = 'incBillPaper';
    fitBillScale_('incBillScaleOuter', 'incBillPaper');
  }

  if (isEditable) {
    wireIncompleteEditForm_(bill, { canEditTax, canEditBank, canEditDiscount });
  }

  const closeBtn = document.getElementById('confirmCloseBillBtn');
  if (closeBtn && isEditable) closeBtn.addEventListener('click', () => closeIncompleteBill_(bill));
  const shareBtn = document.getElementById('incompleteShareBtn');
  if (shareBtn) {
    shareBtn.addEventListener('click', () => {
      const live = state._incompleteOpenBill || bill;
      prepareSharePrintSnapshot_(live);
      openShareModal(live.billId, 'Share Incomplete Bill ' + live.billId, shareDataFromBill_(live));
    });
  }
  const cancelBtn = document.getElementById('incCancelBillBtn');
  if (cancelBtn && isEditable) {
    cancelBtn.addEventListener('click', () => cancelIncompleteBill_(bill));
  }
}

const INC_EDIT_CTX_ = {
  rowsId: 'incEditProductRows',
  discountToggleId: 'inc_showDiscountToggle',
  recalc: function () { return recalcIncEditTotals_(); }
};

function getIncEditLineItems_() {
  const discOn = document.getElementById('inc_showDiscountToggle') && document.getElementById('inc_showDiscountToggle').classList.contains('on');
  return Array.from(document.querySelectorAll('#incEditProductRows .product-row')).map(row => {
    const name = row.querySelector('.erow-name').value.trim();
    const price = Number(row.querySelector('.erow-price').value) || 0;
    const qty = Number(row.querySelector('.erow-qty').value) || 0;
    const discInput = row.querySelector('.erow-discount');
    const discountPercent = discOn ? Math.min(100, Math.max(0, Number(discInput && discInput.value) || 0)) : 0;
    return { name, price, qty, discountPercent };
  }).filter(i => i.name && i.qty > 0);
}

function recalcIncEditTotals_() {
  const bill = state._incompleteOpenBill || {};
  const items = getIncEditLineItems_();
  const taxOn = document.getElementById('inc_showTaxToggle') && document.getElementById('inc_showTaxToggle').classList.contains('on');
  const discOn = document.getElementById('inc_showDiscountToggle') && document.getElementById('inc_showDiscountToggle').classList.contains('on');
  const totalDiscPct = discOn ? Math.min(100, Math.max(0, Number((document.getElementById('inc_totalDiscountPct') || {}).value) || 0)) : 0;
  const totals = computeBillTotals(items, totalDiscPct, taxOn);
  const qtyEl = document.getElementById('incEditTotalQty');
  const amtEl = document.getElementById('incEditTotalAmount');
  const pendEl = document.getElementById('incEditPendingAmount');
  if (qtyEl) qtyEl.textContent = totals.items.reduce((s, i) => s + i.qty, 0);
  if (amtEl) amtEl.textContent = formatMoney(totals.grandTotal);
  const advance = Number(bill.advanceAmount) || 0;
  const pending = Math.max(0, Math.round((totals.grandTotal - advance) * 100) / 100);
  if (pendEl) pendEl.textContent = formatMoney(pending);
  const exp = document.getElementById('inc_expectedPendingDisplay');
  if (exp) exp.value = formatMoney(pending);
  const closeAmt = document.getElementById('close_receivedAmount');
  if (closeAmt && document.activeElement !== closeAmt) closeAmt.value = pending;
  // Live preview refresh
  const previewBill = Object.assign({}, bill, {
    customerName: (document.getElementById('inc_customerName') || {}).value || bill.customerName,
    phone: (document.getElementById('inc_phone') || {}).value || bill.phone,
    email: (document.getElementById('inc_email') || {}).value || bill.email,
    companyName: (document.getElementById('inc_companyName') || {}).value || bill.companyName,
    customerGstin: (document.getElementById('inc_customerGstin') || {}).value || bill.customerGstin,
    address: (document.getElementById('inc_address') || {}).value || bill.address,
    deliveryAddress: (document.getElementById('inc_deliveryAddress') || {}).value || bill.deliveryAddress,
    description: (document.getElementById('inc_description') || {}).value || bill.description,
    paymentMethod: (document.getElementById('inc_paymentMethod') || {}).value || bill.paymentMethod,
    discountPercent: totalDiscPct,
    taxOverride: taxOn ? 'TRUE' : 'FALSE',
    bankOverride: (document.getElementById('inc_showBankToggle') && document.getElementById('inc_showBankToggle').classList.contains('on')) ? 'TRUE' : 'FALSE',
    items: items.map(i => ({ name: i.name, price: i.price, qty: i.qty, discountPercent: i.discountPercent, total: i.price * i.qty * (1 - (i.discountPercent || 0) / 100) })),
    totalQty: items.reduce((s, i) => s + i.qty, 0),
    totalAmount: totals.netAmount,
    grandTotal: totals.grandTotal,
    pendingAmount: pending,
    paymentStatus: 'Incomplete'
  });
  const outer = document.getElementById('incBillScaleOuter');
  if (outer) {
    outer.innerHTML = renderLookupBillPaper(previewBill);
    const paper = outer.querySelector('.bill-paper');
    if (paper) paper.id = 'incBillPaper';
    fitBillScale_('incBillScaleOuter', 'incBillPaper');
  }
  return totals;
}

function wireIncompleteEditForm_(bill, perms) {
  setToggleState_('inc_showTaxToggle', 'inc_showTaxLabel', bill.taxOverride === 'TRUE');
  setToggleState_('inc_showBankToggle', 'inc_showBankLabel', bill.bankOverride !== 'FALSE' && state.settings.ShowBankDetails !== false);
  const hasExistingDiscount = (Number(bill.discountPercent) || 0) > 0 || (bill.items || []).some(i => (Number(i.discountPercent) || 0) > 0);
  setToggleState_('inc_showDiscountToggle', 'inc_showDiscountLabel', hasExistingDiscount);
  const discWrap = document.getElementById('inc_totalDiscountWrap');
  if (discWrap) discWrap.style.display = hasExistingDiscount ? '' : 'none';

  const rowsHost = document.getElementById('incEditProductRows');
  if (rowsHost) rowsHost.innerHTML = '';
  (bill.items || []).forEach(it => addEditProductRow({
    name: it.name, price: it.price, qty: it.qty, discountPercent: it.discountPercent
  }, INC_EDIT_CTX_));
  if (!(bill.items || []).length) addEditProductRow(null, INC_EDIT_CTX_);
  document.querySelectorAll('#incEditProductRows .erow-discount-wrap').forEach(el => {
    el.style.display = hasExistingDiscount ? '' : 'none';
  });
  recalcIncEditTotals_();

  const bindToggle = (btnId, labelId, after) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.addEventListener('click', () => {
      setToggleState_(btnId, labelId, !btn.classList.contains('on'));
      if (after) after();
      recalcIncEditTotals_();
    });
  };
  bindToggle('inc_showTaxToggle', 'inc_showTaxLabel');
  bindToggle('inc_showBankToggle', 'inc_showBankLabel');
  bindToggle('inc_showDiscountToggle', 'inc_showDiscountLabel', () => {
    const on = document.getElementById('inc_showDiscountToggle').classList.contains('on');
    document.getElementById('inc_totalDiscountWrap').style.display = on ? '' : 'none';
    document.querySelectorAll('#incEditProductRows .erow-discount-wrap').forEach(el => { el.style.display = on ? '' : 'none'; });
    if (!on) {
      document.getElementById('inc_totalDiscountPct').value = '';
      document.querySelectorAll('#incEditProductRows .erow-discount').forEach(inp => { inp.value = ''; });
    }
  });

  const discPct = document.getElementById('inc_totalDiscountPct');
  if (discPct) discPct.addEventListener('input', recalcIncEditTotals_);
  ['inc_customerName', 'inc_phone', 'inc_email', 'inc_companyName', 'inc_customerGstin', 'inc_address', 'inc_deliveryAddress', 'inc_description', 'inc_paymentMethod'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', recalcIncEditTotals_);
    if (el && el.tagName === 'SELECT') el.addEventListener('change', recalcIncEditTotals_);
  });

  const addBtn = document.getElementById('incAddEditRowBtn');
  if (addBtn) addBtn.addEventListener('click', () => addEditProductRow(null, INC_EDIT_CTX_));

  const saveBtn = document.getElementById('incSaveEditBtn');
  if (saveBtn) saveBtn.addEventListener('click', () => saveIncompleteBillEdits_(bill));
}

async function saveIncompleteBillEdits_(originalBill) {
  const status = document.getElementById('incEditStatus');
  const saveBtn = document.getElementById('incSaveEditBtn');
  if (status) { status.textContent = ''; status.className = 'biller-status'; }
  clearErrorsIn_(document.getElementById('incompleteDetailBody'));

  const noteRes = vFreeText_((document.getElementById('inc_note') || {}).value, 'Reason For Change', VLIMIT.NOTE_MAX, true, 3);
  if (noteRes.error) {
    markServerFieldError_({ field: 'versionNote', error: noteRes.error }, { versionNote: 'inc_note' });
    toast(noteRes.error, 'error');
    return;
  }

  const items = getIncEditLineItems_();
  if (!items.length) {
    toast('Add at least one product line.', 'error');
    return;
  }

  const taxOverride = document.getElementById('incTaxToggleField') && document.getElementById('incTaxToggleField').style.display !== 'none'
    ? (document.getElementById('inc_showTaxToggle').classList.contains('on') ? 'TRUE' : 'FALSE')
    : 'FALSE';
  const bankOverride = document.getElementById('incBankToggleField') && document.getElementById('incBankToggleField').style.display !== 'none'
    ? (document.getElementById('inc_showBankToggle').classList.contains('on') ? 'TRUE' : 'FALSE')
    : undefined;
  const discOn = document.getElementById('inc_showDiscountToggle') && document.getElementById('inc_showDiscountToggle').classList.contains('on');
  const totalDiscountPct = discOn ? Math.min(100, Math.max(0, Number((document.getElementById('inc_totalDiscountPct') || {}).value) || 0)) : 0;

  const totals = computeBillTotals(items, totalDiscountPct, taxOverride === 'TRUE');
  const advance = Number(originalBill.advanceAmount) || 0;
  // Pending floors at 0. If advance already covers the new total, the bill
  // can be closed with ₹0 balance due — do not block the save.

  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
  let res;
  try {
    res = await apiPost('updateBill', {
      billId: originalBill.billId,
      versionNote: noteRes.value,
      fields: {
        description: vMulti_((document.getElementById('inc_description') || {}).value || ''),
        customerName: vLine_((document.getElementById('inc_customerName') || {}).value || ''),
        phone: ((document.getElementById('inc_phone') || {}).value || '').trim(),
        email: vLine_((document.getElementById('inc_email') || {}).value || ''),
        address: vMulti_((document.getElementById('inc_address') || {}).value || ''),
        deliveryAddress: vMulti_((document.getElementById('inc_deliveryAddress') || {}).value || ''),
        companyName: vLine_((document.getElementById('inc_companyName') || {}).value || ''),
        customerGstin: vLine_((document.getElementById('inc_customerGstin') || {}).value || '').toUpperCase(),
        paymentMethod: (document.getElementById('inc_paymentMethod') || {}).value || originalBill.paymentMethod,
        // Keep Incomplete — never force close via edit
        paymentStatus: 'Incomplete',
        taxOverride: taxOverride,
        bankOverride: bankOverride === undefined ? undefined : bankOverride,
        discountPercent: totalDiscountPct,
        items: items
      }
    });
  } catch (err) {
    toast('Network error while saving the correction — please try again.', 'error');
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save Correction (keep Incomplete)'; }
    return;
  }
  if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save Correction (keep Incomplete)'; }

  if (!res.ok) {
    markServerFieldError_(res, {
      customerName: 'inc_customerName', phone: 'inc_phone', email: 'inc_email', address: 'inc_address',
      deliveryAddress: 'inc_deliveryAddress', versionNote: 'inc_note', discountPercent: 'inc_totalDiscountPct',
      companyName: 'inc_companyName', customerGstin: 'inc_customerGstin', description: 'inc_description'
    });
    if (status) { status.textContent = res.error || 'Update failed'; status.className = 'biller-status err'; }
    toast(res.error || 'Update failed', 'error');
    return;
  }

  const newPending = Math.max(0, Math.round((totals.grandTotal - advance) * 100) / 100);
  if (newPending <= 0.004) {
    toast('Correction saved. Pending is ₹0 — advance covers this bill. You can close it below with no further collection.', 'success');
    if (status) { status.textContent = 'Saved. Pending ₹0 — ready to close whenever you want.'; status.className = 'biller-status ok'; }
  } else {
    toast('Correction saved — bill stays Incomplete. Pending balance updated.', 'success');
    if (status) { status.textContent = 'Saved. Bill remains Incomplete.'; status.className = 'biller-status ok'; }
  }
  refreshProductsFromServer_();
  // Reload detail with fresh server data (new pending, history, preview)
  openIncompleteBillDetail(originalBill.billId);
  loadIncompleteBills(); // refresh list counts in background
}

async function cancelIncompleteBill_(bill) {
  const status = document.getElementById('incCancelStatus');
  const btn = document.getElementById('incCancelBillBtn');
  const reasonEl = document.getElementById('inc_cancelReason');
  const reason = (reasonEl && reasonEl.value) || '';
  const noteRes = vFreeText_(reason, 'Cancellation Reason', VLIMIT.NOTE_MAX, true, 3);
  if (noteRes.error) {
    markServerFieldError_({ field: 'cancellationReason', error: noteRes.error }, { cancellationReason: 'inc_cancelReason' });
    toast(noteRes.error, 'error');
    return;
  }
  const advance = Number(bill.advanceAmount) || 0;
  const warn = advance > 0
    ? ('Cancel bill ' + bill.billId + '?\n\nAdvance of ' + formatMoney(advance) + ' was already received — handle any refund outside this app if needed.\n\nStock will be restored. This cannot be undone from here.')
    : ('Cancel bill ' + bill.billId + '?\n\nStock will be restored. This cannot be undone from here.');
  if (!confirm(warn)) return;
  if (status) { status.textContent = ''; status.className = 'biller-status'; }
  if (btn) { btn.disabled = true; btn.textContent = 'Cancelling…'; }
  try {
    const r = await apiPost('cancelIncompleteBill', {
      billId: bill.billId,
      cancellationReason: noteRes.value
    });
    if (!r.ok) {
      if (status) { status.textContent = r.error || 'Could not cancel'; status.className = 'biller-status err'; }
      if (btn) { btn.disabled = false; btn.textContent = 'Cancel this Bill'; }
      toast(r.error || 'Could not cancel', 'error');
      return;
    }
    toast(r.message || ('Bill ' + bill.billId + ' cancelled.'), 'success');
    document.getElementById('incompleteDetailPanel').style.display = 'none';
    document.getElementById('incompleteListWrap').style.display = '';
    await loadIncompleteBills();
    if (canSeeIncompleteMenu_()) {
      loadCancelledBills();
    }
    refreshProductsFromServer_();
  } catch (e) {
    if (status) { status.textContent = 'Network error'; status.className = 'biller-status err'; }
    if (btn) { btn.disabled = false; btn.textContent = 'Cancel this Bill'; }
  }
}

async function closeIncompleteBill_(bill) {

  const status = document.getElementById('closeBillStatus');
  const btn = document.getElementById('confirmCloseBillBtn');
  const received = (document.getElementById('close_receivedAmount') || {}).value;
  const method = (document.getElementById('close_paymentMethod') || {}).value || 'Cash';
  const note = (document.getElementById('close_note') || {}).value || '';
  if (status) { status.textContent = ''; status.className = 'biller-status'; }
  if (btn) { btn.disabled = true; btn.textContent = 'Closing…'; }
  try {
    const r = await apiPost('closeIncompleteBill', {
      billId: bill.billId,
      receivedAmount: received,
      paymentMethod: method,
      closureNote: note
    });
    if (!r.ok) {
      if (status) { status.textContent = r.error || 'Could not close bill'; status.className = 'biller-status err'; }
      if (btn) { btn.disabled = false; btn.textContent = 'Confirm & Close Bill'; }
      return;
    }
    toast('Bill ' + bill.billId + ' closed and moved to Find / Edit Bill!', 'success');
    state.lastSavedBill = bill.billId;
    document.getElementById('incompleteDetailPanel').style.display = 'none';
    document.getElementById('incompleteListWrap').style.display = '';
    await loadIncompleteBills();
    // Offer share for the completed bill.
    try {
      const full = await apiGet('getBill', { billId: bill.billId });
      if (full.ok) {
        prepareSharePrintSnapshot_(full.bill);
        openShareModal(full.bill.billId, 'Bill ' + full.bill.billId + ' closed! Share it?', shareDataFromBill_(full.bill));
      }
    } catch (e) { /* ignore */ }
  } catch (e) {
    if (status) { status.textContent = 'Network error'; status.className = 'biller-status err'; }
    if (btn) { btn.disabled = false; btn.textContent = 'Confirm & Close Bill'; }
  }
}

function initLetterpad_() {
  const body = document.getElementById('lpBody');
  if (!body) return;

  if (!lpState.ready) {
    lpInjectPaperCss_();
    lpBindToolbar_();
    body.innerHTML = LP_EMPTY_HTML;
    lpState.ready = true;
  }

  lpMeasurePxPerMm_();
  lpRefreshStatus_();
}

// Adds LP_PAPER_CSS to the page exactly once. Every selector in it is
// .lp-* scoped, so it cannot reach any existing element.
function lpInjectPaperCss_() {
  if (document.getElementById('lpPaperStyle')) return;
  const st = document.createElement('style');
  st.id = 'lpPaperStyle';
  st.textContent = LP_PAPER_CSS;
  document.head.appendChild(st);
}

// Millimetres are only meaningful on screen once we know how many CSS pixels
// the browser is currently giving us per mm. The probe is placed INSIDE the
// zoomed wrapper so it is affected by the zoom setting in exactly the same
// way the sheet is - that keeps the page-break guides correct at every zoom.
function lpMeasurePxPerMm_() {
  const wrap = document.getElementById('lpBodyWrap');
  if (!wrap) return;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;top:0;left:0;height:100mm;width:0;visibility:hidden;pointer-events:none;';
  wrap.appendChild(probe);
  const h = probe.offsetHeight;
  probe.remove();
  if (h > 0) lpState.pxPerMm = h / 100;
}

// -------------------------------------------------------------------------
// 19b. SELECTION HELPERS
//
// Toolbar <select> menus steal focus from the editor, which collapses the
// user's selection. So the last selection made inside the letterpad body is
// remembered and put back before any dropdown-driven command runs - this is
// what makes "select a sentence, then pick a font size" behave like Word.
// -------------------------------------------------------------------------
function lpIsInBody_(node) {
  const body = document.getElementById('lpBody');
  if (!body || !node) return false;
  return node === body || body.contains(node.nodeType === 1 ? node : node.parentNode);
}

function lpSaveSelection_() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const r = sel.getRangeAt(0);
  if (lpIsInBody_(r.commonAncestorContainer)) lpState.savedRange = r.cloneRange();
}

function lpRestoreSelection_() {
  const body = document.getElementById('lpBody');
  if (!body) return;
  body.focus();
  const sel = window.getSelection();
  if (lpState.savedRange && lpIsInBody_(lpState.savedRange.commonAncestorContainer)) {
    sel.removeAllRanges();
    sel.addRange(lpState.savedRange);
  }
}

function lpCurrentRange_() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const r = sel.getRangeAt(0);
  return lpIsInBody_(r.commonAncestorContainer) ? r : null;
}

// Runs a document.execCommand against the letterpad, always in CSS mode so
// the result is inline styles (which survive copy/paste and print cleanly)
// rather than deprecated <font> tags.
function lpExec_(cmd, value) {
  lpRestoreSelection_();
  try { document.execCommand('styleWithCSS', false, true); } catch (e) { /* not supported - harmless */ }
  try { document.execCommand(cmd, false, value === undefined ? null : value); } catch (e) { /* ignore */ }
  lpSaveSelection_();
  lpRefreshStatus_();
  lpSyncToolbarFromSelection_();
}

// -------------------------------------------------------------------------
// 19c. FORMATTING COMMANDS
// -------------------------------------------------------------------------

// execCommand('fontSize') only understands the legacy 1-7 scale, which has no
// point sizes at all. The standard workaround: apply size 7, then swap the
// <font size="7"> tags it produced for spans carrying the real pt value.
function lpSetFontSize_(pt) {
  const body = document.getElementById('lpBody');
  if (!body || !pt) return;
  lpRestoreSelection_();
  try { document.execCommand('styleWithCSS', false, false); } catch (e) { /* ignore */ }
  document.execCommand('fontSize', false, '7');
  body.querySelectorAll('font[size="7"]').forEach(f => {
    const span = document.createElement('span');
    span.style.fontSize = pt + 'pt';
    while (f.firstChild) span.appendChild(f.firstChild);
    f.parentNode.replaceChild(span, f);
  });
  try { document.execCommand('styleWithCSS', false, true); } catch (e) { /* ignore */ }
  lpSaveSelection_();
  lpRefreshStatus_();
}

// The block elements the current selection touches. Used by the paragraph
// level settings (line spacing, space-after) which apply per paragraph, not
// per character.
function lpBlocksInSelection_() {
  const body = document.getElementById('lpBody');
  const range = lpCurrentRange_();
  if (!body || !range) return [];
  const blockTags = 'P,DIV,H1,H2,H3,H4,H5,H6,LI,BLOCKQUOTE,PRE,TD,TH';
  const all = Array.from(body.querySelectorAll(blockTags));
  const hit = all.filter(el => range.intersectsNode(el));
  if (hit.length) return hit;
  // Selection sits in a bare text node with no block wrapper yet.
  let n = range.commonAncestorContainer;
  if (n.nodeType === 3) n = n.parentNode;
  while (n && n !== body && !blockTags.split(',').includes(n.nodeName)) n = n.parentNode;
  return (n && n !== body) ? [n] : [body];
}

function lpApplyToBlocks_(styleProp, value) {
  lpRestoreSelection_();
  lpBlocksInSelection_().forEach(el => { el.style[styleProp] = value; });
  lpSaveSelection_();
  lpRefreshStatus_();
}

// --- Change case -------------------------------------------------------
// Applied to the SELECTED text only, and applied in a way that keeps every
// bit of formatting inside the selection (bold words stay bold, coloured
// words stay coloured). The selection is cloned, only its text nodes are
// rewritten, and the result is put back with insertHTML - which also means
// Ctrl+Z undoes it like any normal edit.
function lpChangeCase_(mode) {
  const range = lpCurrentRange_();
  if (!range || range.collapsed) {
    toast('Select some text first, then choose a case.', 'error');
    return;
  }
  const holder = document.createElement('div');
  holder.appendChild(range.cloneContents());

  const textNodes = [];
  const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT, null);
  let n;
  while ((n = walker.nextNode())) textNodes.push(n);
  if (!textNodes.length) return;

  const combined = textNodes.map(t => t.nodeValue).join('');
  const converted = lpConvertCase_(combined, mode);

  if (converted.length === combined.length) {
    // Normal path - re-slice the converted string back across the same text
    // nodes, so "Sentence case" can see the whole sentence even when it is
    // split across <b> / <span> boundaries.
    let at = 0;
    textNodes.forEach(t => {
      const len = t.nodeValue.length;
      t.nodeValue = converted.substr(at, len);
      at += len;
    });
  } else {
    // Rare locale case where changing case changes the string length
    // (e.g. the German sharp s). Fall back to converting node by node.
    textNodes.forEach(t => { t.nodeValue = lpConvertCase_(t.nodeValue, mode); });
  }

  lpRestoreSelection_();
  document.execCommand('insertHTML', false, holder.innerHTML);
  lpSaveSelection_();
  lpRefreshStatus_();
}

function lpConvertCase_(str, mode) {
  if (mode === 'upper') return str.toUpperCase();
  if (mode === 'lower') return str.toLowerCase();
  if (mode === 'toggle') {
    return str.replace(/[a-zA-Z\u00C0-\u024F]/g, ch =>
      ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase());
  }
  if (mode === 'title') {
    return str.toLowerCase().replace(/(^|[\s"'(\[\-\/])(\p{L})/gu, (m, pre, ch) => pre + ch.toUpperCase());
  }
  if (mode === 'sentence') {
    const lower = str.toLowerCase();
    return lower.replace(/(^\s*|[.!?]\s+|\n\s*)(\p{L})/gu, (m, pre, ch) => pre + ch.toUpperCase());
  }
  return str;
}

// hiliteColor is the standard highlight command; backColor is the older
// fallback some engines still want. Either can throw, so both are guarded.
function lpHilite_(color) {
  try { document.execCommand('styleWithCSS', false, true); } catch (e) { /* ignore */ }
  let done = false;
  try { done = document.execCommand('hiliteColor', false, color); } catch (e) { done = false; }
  if (!done) {
    try { document.execCommand('backColor', false, color); } catch (e) { /* ignore */ }
  }
}

// --- Inserts -----------------------------------------------------------
function lpInsertHtml_(html) {
  lpRestoreSelection_();
  document.execCommand('insertHTML', false, html);
  lpSaveSelection_();
  lpRefreshStatus_();
}

function lpInsertTable_() {
  const rows = parseInt(prompt('How many rows?', '3'), 10);
  if (!rows || rows < 1) return;
  const cols = parseInt(prompt('How many columns?', '3'), 10);
  if (!cols || cols < 1) return;
  if (rows > 60 || cols > 12) {
    toast('Please keep it under 60 rows and 12 columns.', 'error');
    return;
  }
  let html = '<table style="width:100%;"><tbody>';
  for (let r = 0; r < rows; r++) {
    html += '<tr>';
    for (let c = 0; c < cols; c++) html += '<td><br></td>';
    html += '</tr>';
  }
  html += '</tbody></table><p><br></p>';
  lpInsertHtml_(html);
}

function lpInsertDate_() {
  const d = new Date();
  const months = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  lpInsertHtml_(escapeHtml(d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear()));
}

function lpInsertSignature_() {
  lpInsertHtml_(
    '<div class="lp-sign-block"><p>Warm regards,</p><p><br></p><p><br></p>' +
    '<p><b>For ' + escapeHtml((state.settings || {}).CompanyName || 'Kovai Lakshmi Grinders') + '</b></p>' +
    '<p>Authorized Signatory</p></div><p><br></p>'
  );
}

// -------------------------------------------------------------------------
// 19d. STATUS  (word count, page count, page-break guide lines)
// -------------------------------------------------------------------------
function lpRefreshStatus_() {
  const body = document.getElementById('lpBody');
  const wrap = document.getElementById('lpBodyWrap');
  if (!body || !wrap) return;

  // Placeholder
  const hasContent = body.textContent.trim().length > 0 ||
    body.querySelector('img, hr, table') !== null;
  body.classList.toggle('lp-is-empty', !hasContent);

  // Word count
  const words = body.textContent.trim() ? body.textContent.trim().split(/\s+/).length : 0;
  const wc = document.getElementById('lpWordCount');
  if (wc) wc.textContent = words + (words === 1 ? ' word' : ' words');

  // Page count + guide lines at each printed page boundary
  const pageH = LP_PAGE.contentMm * lpState.pxPerMm;
  const totalH = wrap.offsetHeight;
  const pages = Math.max(1, Math.ceil((totalH - 1) / pageH));

  const pc = document.getElementById('lpPageCount');
  if (pc) pc.textContent = pages + (pages === 1 ? ' page' : ' pages');

  const guides = document.getElementById('lpGuides');
  if (guides) {
    let html = '';
    for (let i = 1; i < pages; i++) {
      html += '<div class="lp-guide" style="top:' + (i * pageH) + 'px;">' +
        '<span>Page ' + i + ' ends here &middot; header and footer repeat on page ' + (i + 1) + '</span></div>';
    }
    guides.innerHTML = html;
  }
}

// Lights up the B / I / U style buttons to match wherever the caret is.
function lpSyncToolbarFromSelection_() {
  const map = { bold: 'bold', italic: 'italic', underline: 'underline', strikeThrough: 'strikeThrough' };
  Object.keys(map).forEach(cmd => {
    let on = false;
    try { on = document.queryCommandState(cmd); } catch (e) { on = false; }
    const btn = document.querySelector('.lp-tb-btn[data-lpcmd="' + cmd + '"]');
    if (btn) btn.classList.toggle('is-active', !!on);
  });
}

// -------------------------------------------------------------------------
// 19e. WIRING  (bound exactly once, from initLetterpad_)
// -------------------------------------------------------------------------
function lpBindToolbar_() {
  const body = document.getElementById('lpBody');
  const toolbar = document.getElementById('lpToolbar');
  if (!body || !toolbar) return;

  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* ignore */ }

  // Plain command buttons. mousedown->preventDefault keeps the caret and the
  // selection exactly where they were instead of the button stealing focus.
  toolbar.querySelectorAll('.lp-tb-btn[data-lpcmd]').forEach(btn => {
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', () => lpExec_(btn.dataset.lpcmd));
  });

  // Dropdowns
  const onSelect = (id, fn, reset) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('mousedown', () => lpSaveSelection_());
    el.addEventListener('change', () => {
      if (el.value !== '') fn(el.value);
      if (reset) el.value = '';
    });
  };
  onSelect('lpBlockStyle', v => lpExec_('formatBlock', '<' + v + '>'));
  onSelect('lpFontFamily', v => lpExec_('fontName', v));
  onSelect('lpFontSize', v => lpSetFontSize_(v));
  onSelect('lpLineHeight', v => lpApplyToBlocks_('lineHeight', v), true);
  onSelect('lpSpaceAfter', v => lpApplyToBlocks_('marginBottom', v + 'px'), true);
  onSelect('lpChangeCase', v => lpChangeCase_(v), true);

  // Colours
  const foreInput = document.getElementById('lpForeColor');
  const backInput = document.getElementById('lpBackColor');
  if (foreInput) {
    foreInput.addEventListener('mousedown', () => lpSaveSelection_());
    foreInput.addEventListener('input', () => {
      document.getElementById('lpForeSwatch').style.background = foreInput.value;
      lpExec_('foreColor', foreInput.value);
    });
  }
  if (backInput) {
    backInput.addEventListener('mousedown', () => lpSaveSelection_());
    backInput.addEventListener('input', () => {
      document.getElementById('lpBackSwatch').style.background = backInput.value;
      lpRestoreSelection_();
      lpHilite_(backInput.value);
      lpSaveSelection_();
      lpRefreshStatus_();
    });
  }
  const clearHi = document.getElementById('lpClearHighlight');
  if (clearHi) {
    clearHi.addEventListener('mousedown', e => e.preventDefault());
    clearHi.addEventListener('click', () => {
      lpRestoreSelection_();
      lpHilite_('transparent');
      lpSaveSelection_();
    });
  }

  // Insert buttons
  [['lpInsertHr', () => lpInsertHtml_('<hr><p><br></p>')],
   ['lpInsertTable', lpInsertTable_],
   ['lpInsertDate', lpInsertDate_],
   ['lpInsertSign', lpInsertSignature_]].forEach(([id, fn]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('mousedown', e => e.preventDefault());
    el.addEventListener('click', fn);
  });

  // Zoom - screen only. The print iframe never sees this, so zooming can
  // never change what actually comes out of the printer.
  const zoom = document.getElementById('lpZoom');
  if (zoom) {
    zoom.addEventListener('change', () => {
      const wrap = document.getElementById('lpZoomWrap');
      if (wrap) wrap.style.zoom = zoom.value;
      // Re-measure: CSS zoom changes how many pixels a millimetre is worth.
      setTimeout(() => { lpMeasurePxPerMm_(); lpRefreshStatus_(); }, 0);
    });
  }

  // Editor events
  body.addEventListener('input', () => { lpSaveSelection_(); lpRefreshStatus_(); });
  body.addEventListener('keyup', () => { lpSaveSelection_(); lpSyncToolbarFromSelection_(); });
  body.addEventListener('mouseup', () => { lpSaveSelection_(); lpSyncToolbarFromSelection_(); });
  body.addEventListener('focus', () => lpSaveSelection_());

  // Paste: honour the "paste as plain text" checkbox, and always strip the
  // junk (scripts, positioned elements) Word/browsers like to bring along.
  body.addEventListener('paste', e => {
    const plainOnly = document.getElementById('lpPastePlain');
    if (plainOnly && plainOnly.checked) {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, text);
      lpRefreshStatus_();
    } else {
      setTimeout(() => {
        body.querySelectorAll('script, style, link, meta, iframe, object, embed').forEach(el => el.remove());
        lpRefreshStatus_();
      }, 0);
    }
  });

  // Ctrl+P inside the Letterpad should print the LETTERPAD, not fall through
  // to the app's bill print pipeline (which would produce a blank page here,
  // because no data-print-target is set for this screen).
  document.addEventListener('keydown', e => {
    const view = document.getElementById('view-letterpad');
    if (!view || !view.classList.contains('active')) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P')) {
      e.preventDefault();
      lpPrint_();
    }
  });

  // Reset (with the confirm popup)
  const resetBtn = document.getElementById('lpResetBtn');
  const modal = document.getElementById('lpResetModal');
  const waitBtn = document.getElementById('lpResetWaitBtn');
  const okBtn = document.getElementById('lpResetOkBtn');
  if (resetBtn && modal) {
    resetBtn.addEventListener('click', () => modal.classList.add('show'));
  }
  if (waitBtn) waitBtn.addEventListener('click', () => modal.classList.remove('show'));
  if (modal) {
    // Clicking the dark backdrop counts as "wait" - it closes the popup and
    // changes nothing, same as the Wait button.
    modal.addEventListener('click', e => { if (e.target === modal) modal.classList.remove('show'); });
  }
  if (okBtn) {
    okBtn.addEventListener('click', () => {
      body.innerHTML = LP_EMPTY_HTML;
      lpState.savedRange = null;
      modal.classList.remove('show');
      lpRefreshStatus_();
      body.focus();
      toast('Letterpad cleared.', 'success');
    });
  }

  const printBtn = document.getElementById('lpPrintBtn');
  if (printBtn) printBtn.addEventListener('click', () => lpPrint_());

  window.addEventListener('resize', () => {
    const view = document.getElementById('view-letterpad');
    if (view && view.classList.contains('active')) { lpMeasurePxPerMm_(); lpRefreshStatus_(); }
  });
}

// -------------------------------------------------------------------------
// 19f. PAGINATION  (print-time only)
//
// The body's own top-level blocks (paragraphs, headings, lists, tables...)
// are measured once in a hidden, off-screen clone and bucketed into
// page-sized chunks. Each chunk becomes the body of its own full
// header+body+footer .lp-page (built in lpPrint_ below). Blocks are never
// split mid-element - only distributed at their own boundaries - so a
// paragraph or list item is never cut in half by a page break.
// -------------------------------------------------------------------------

// Kept a few mm short of the true 221mm content budget (LP_PAGE.contentMm)
// so that print-engine rounding (CSS mm resolved at the print engine's own
// DPI, which is not always identical to how the same mm value measures
// here) can never tip a line over onto an unwanted extra, near-empty page.
const LP_PRINT_SAFETY_MM = 5;

// Returns an array of HTML strings, one per printed page's body content.
// Falls back to a single page (the body's own HTML, unchanged) whenever
// there is nothing sensible to measure - so a short, single-page letter,
// still the overwhelmingly common case, prints exactly as before.
function lpPaginateBody_(bodyEl) {
  if (!bodyEl.childNodes.length) return [bodyEl.innerHTML || LP_EMPTY_HTML];

  // Work on a detached clone - this must never touch what the user is
  // actively editing.
  const source = document.createElement('div');
  source.innerHTML = bodyEl.innerHTML;

  // A contenteditable region can occasionally leave a bare run of text
  // sitting directly in the body (not inside a <p>), typically after a
  // paste. Wrap any such run so every top-level node is a normal,
  // measurable block element.
  Array.from(source.childNodes).forEach(n => {
    if (n.nodeType === 3 && n.nodeValue.trim()) {
      const wrap = document.createElement('p');
      source.insertBefore(wrap, n);
      wrap.appendChild(n);
    }
  });
  const blocks = Array.from(source.childNodes).filter(n => n.nodeType === 1);
  if (!blocks.length) return [bodyEl.innerHTML || LP_EMPTY_HTML];

  // Measured off-screen, at the CSS reference resolution (96px = 1in =
  // 25.4mm - fixed by the CSS spec, independent of the actual screen's own
  // DPI or of the on-screen zoom applied to the live editor). The host
  // carries the real .lp-body class so it inherits the exact same padding,
  // font and line-height the printed page will use, at the printed page's
  // real full width, so the measured heights match the real print output.
  const host = document.createElement('div');
  host.className = 'lp-body';
  host.style.cssText =
    'position:absolute; left:-99999px; top:0; visibility:hidden; ' +
    'width:' + LP_PAGE.widthMm + 'mm; height:auto; min-height:0; overflow:visible;';
  blocks.forEach(b => host.appendChild(b));
  document.body.appendChild(host);

  const pxPerMm = 96 / 25.4;
  const budgetPx = (LP_PAGE.contentMm - LP_PRINT_SAFETY_MM) * pxPerMm;

  const hostChildren = Array.from(host.children);
  const pages = [];
  let pageStart = 0;
  let pageTop = hostChildren.length ? hostChildren[0].offsetTop : 0;

  hostChildren.forEach((el, i) => {
    const bottom = (el.offsetTop + el.offsetHeight) - pageTop;
    if (bottom > budgetPx && i > pageStart) {
      pages.push(hostChildren.slice(pageStart, i).map(e => e.outerHTML).join(''));
      pageStart = i;
      pageTop = el.offsetTop;
    }
  });
  pages.push(hostChildren.slice(pageStart).map(e => e.outerHTML).join(''));

  host.remove();
  return pages.length ? pages : [bodyEl.innerHTML || LP_EMPTY_HTML];
}

// -------------------------------------------------------------------------
// 19g. PRINT / SAVE AS PDF
//
// Printed from a private, throwaway iframe carrying its own stylesheet.
// That is deliberate: the app's existing @media print block hides everything
// except body[data-print-target] and sets a 5mm @page margin for invoices.
// A letterhead needs a 0mm margin (the bands run edge to edge), and @page
// cannot be scoped per element - so rather than touch those shared rules and
// risk the bill layout, the letterpad simply prints somewhere else entirely.
//
// Every page is built from lpPaginateBody_'s chunks, each wrapped in its own
// full header+body+footer .lp-page - see the comment on LP_PRINT_CSS for why
// this replaced the earlier <thead>/<tfoot> table approach.
// -------------------------------------------------------------------------
function lpPrint_() {
  const body = document.getElementById('lpBody');
  const header = document.getElementById('lpHeader');
  const footer = document.getElementById('lpFooter');
  if (!body || !header || !footer) return;

  if (!body.textContent.trim() && !body.querySelector('img, hr, table')) {
    toast('The letterpad is empty - type something first.', 'error');
    return;
  }

  const headerHtml = header.outerHTML;
  const footerHtml = footer.outerHTML;
  const pagesHtml = lpPaginateBody_(body).map(chunk =>
    '<div class="lp-page">' + headerHtml +
    '<div class="lp-body">' + chunk + '</div>' +
    footerHtml + '</div>'
  ).join('');

  const docHtml =
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<title>' + escapeHtml(((state.settings || {}).CompanyName || 'Kovai Lakshmi Grinders') + ' - Letter') + '</title>' +
    '<style>' + LP_PAPER_CSS + LP_PRINT_CSS + '</style>' +
    '</head><body>' + pagesHtml + '</body></html>';

  const old = document.getElementById('lpPrintFrame');
  if (old) old.remove();

  const frame = document.createElement('iframe');
  frame.id = 'lpPrintFrame';
  frame.setAttribute('aria-hidden', 'true');
  // Was a 0x0, visibility:hidden iframe. Desktop browsers happily print a
  // hidden/zero-size iframe's document at its own real size regardless -
  // but mobile Chrome/Safari's print pipeline only outputs what the iframe
  // element itself is actually laid out and painted as on screen, so a 0x0
  // or visibility:hidden frame prints as a blank page there (this is the
  // "downloads only a white sheet" bug on phones). Giving it real A4
  // dimensions and hiding it purely by pushing it off-canvas - never
  // visibility:hidden, never display:none - keeps it invisible to the user
  // while giving every browser, mobile included, real content to render.
  frame.style.cssText =
    'position:fixed;top:0;left:-99999px;width:' + LP_PAGE.widthMm + 'mm;' +
    'height:' + LP_PAGE.heightMm + 'mm;border:0;';
  document.body.appendChild(frame);

  const fdoc = frame.contentWindow.document;
  fdoc.open();
  fdoc.write(docHtml);
  fdoc.close();

  // The letterhead logo and the contact icons are remote images. Printing
  // before they have arrived would silently produce a letter with gaps in
  // the header and footer, so wait for them (with a ceiling, so a slow or
  // unreachable image can never leave the user stuck).
  const imgs = Array.from(fdoc.images || []);
  let pending = imgs.filter(i => !i.complete).length;
  let fired = false;

  const go = () => {
    if (fired) return;
    fired = true;
    // A fixed setTimeout here used to guess how long the browser needs to
    // lay out and paint the freshly-written iframe before printing it. On
    // a phone right after typing, the main thread is often still busy
    // (keyboard closing, autocorrect settling), so a guessed delay can run
    // out before the paint actually happens - producing a blank print on
    // the first try, then working a moment later once the device is idle
    // again. Two chained requestAnimationFrame calls instead explicitly
    // wait for the browser to confirm a real paint has happened, so this
    // can no longer race ahead of the content actually being drawn.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          try {
            frame.contentWindow.focus();
            frame.contentWindow.print();
          } catch (e) {
            toast('Could not open the print dialog. Please try again.', 'error');
          }
        }, 60);
      });
    });
  };

  if (pending === 0) {
    go();
  } else {
    imgs.forEach(img => {
      if (img.complete) return;
      const done = () => { pending--; if (pending <= 0) go(); };
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
    });
    setTimeout(go, 6000); // hard ceiling
  }

  // Clean the iframe up afterwards. Removing it too early can cancel the
  // print dialog in some browsers, so this waits for afterprint and keeps a
  // long fallback timer for browsers that never fire it.
  try {
    frame.contentWindow.addEventListener('afterprint', () => {
      setTimeout(() => { const f = document.getElementById('lpPrintFrame'); if (f) f.remove(); }, 500);
    });
  } catch (e) { /* ignore */ }
  setTimeout(() => { const f = document.getElementById('lpPrintFrame'); if (f) f.remove(); }, 120000);
}
