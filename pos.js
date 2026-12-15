import { config } from './config.js?v=21';
import { loadCartCore } from './cart-core.js?v=21';
import { setupAccounting } from './accounting.js?v=28';

const $ = id => document.getElementById(id);
const levels = { normal: 'หวานปกติ', less: 'หวานน้อย', none: 'ไม่หวาน', extra: 'หวานมาก' };
const money = satang => (satang / 100).toLocaleString('th-TH', { style: 'currency', currency: 'THB' });
const node = (tag, text) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
};
const button = (text, action) => {
  const element = node('button', text);
  element.type = 'button';
  element.onclick = action;
  return element;
};
const sweetCodes = { normal: 0, less: 1, none: 2, extra: 3 };
const cartCore = await loadCartCore().catch(error => {
  $('status').textContent = 'โหลดระบบตะกร้าไม่ได้ กรุณาเปิดหน้าใหม่ขณะออนไลน์';
  throw error;
});

function cartTotal(items) {
  const capacity = cartCore.cart_capacity();
  let cups = 0;
  let total = 0;
  for (const item of items) {
    const quantity = Number.isInteger(item.qty) ? item.qty : 1;
    cups += quantity;
    if (quantity < 1 || cups > capacity) return -1;
    if (!Number.isInteger(item.price) || item.price < 0 || item.price > 2147483647) return -1;
    for (let cup = 0; cup < quantity; cup++) {
      total = cartCore.add_line(total, item.price, sweetCodes[item.sweet ?? 'normal'] ?? -1);
      if (total < 0) return -1;
    }
  }
  return total;
}

let session;
let staff;
let products = [];
let cart = [];
let selectedCategory = '';
let pending;
let unreadablePending = false;
let saving = false;
const status = message => { $('status').textContent = message; };
const report = error => status(error.message);
const pendingKey = () => 'chalawan-pending:' + staff.user_id;

const sessionKey = 'chalawan-session:' + config.url;
let sessionRefresh;
let rememberSession = false;

function readSession(persistent) {
  try {
    const storage = persistent ? localStorage : sessionStorage;
    const saved = JSON.parse(storage.getItem(sessionKey));
    if (saved?.access_token && saved.refresh_token && Number.isFinite(saved.expires_at)) return saved;
  } catch { /* Storage may be blocked. */ }
}

function saveSession(value) {
  session = value;
  for (const persistent of [false, true]) {
    try {
      const storage = persistent ? localStorage : sessionStorage;
      if (value && persistent === rememberSession) storage.setItem(sessionKey, JSON.stringify(value));
      else storage.removeItem(sessionKey);
    } catch { /* The current tab can still operate with its in-memory session. */ }
  }
}

function withTimeout(promise, message) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), REQUEST_TIMEOUT_MS); })
  ]);
}

function sessionLock(action) {
  const run = navigator.locks ? navigator.locks.request(sessionKey, action) : action();
  return withTimeout(run, 'เชื่อมต่อระบบไม่ได้ กรุณาลองใหม่');
}

function normalizeSession(data) {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + data.expires_in,
    user_id: data.user?.id
  };
}

function renewSession() {
  if (!session) return;
  sessionRefresh ??= sessionLock(async () => {
    const saved = readSession(rememberSession);
    if (saved?.user_id === session?.user_id && saved) session = saved;
    if (!session || session.expires_at > Date.now() / 1000 + 60) return;
    try {
      const renewed = await api('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: session.refresh_token }
      });
      saveSession(normalizeSession(renewed));
    } catch (error) {
      if ([400, 401, 403].includes(error.httpStatus)) {
        saveSession(undefined);
        if (staff) location.reload();
        throw new Error('การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่');
      }
      throw error;
    }
  }).finally(() => { sessionRefresh = undefined; });
  return sessionRefresh;
}

const REQUEST_TIMEOUT_MS = 12000;
const slowNetworkError = () => new Error('เชื่อมต่อระบบไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่');
function fetchWithTimeout(url, options) {
  if (AbortSignal.timeout) return fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function api(path, { method = 'GET', body, ...extraHeaders } = {}) {
  const dataRequest = path.startsWith('/rest/');
  if (dataRequest) await renewSession();
  let response;
  try {
    response = await fetchWithTimeout(config.url.replace(/\/$/, '') + path, {
      method,
      headers: {
        apikey: config.publishableKey,
        ...(dataRequest && session ? { Authorization: ['Bearer', session.access_token].join(' ') } : {}),
        'Content-Type': 'application/json',
        ...extraHeaders
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw slowNetworkError();
    throw error;
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const loginFailure = path.startsWith('/auth/v1/token') && [400, 401, 403].includes(response.status);
    const error = new Error(loginFailure ? 'เข้าสู่ระบบไม่ได้ กรุณาตรวจอีเมล รหัสผ่าน และการเปิดใช้งานบัญชีจากอีเมลคำเชิญ'
      : response.status === 401 ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'
      : response.status === 429 ? 'มีคำขอมากเกินไป โปรดลองใหม่'
      : response.status >= 500 ? 'เซิร์ฟเวอร์ขัดข้อง โปรดลองใหม่' : 'บันทึกหรือโหลดข้อมูลไม่สำเร็จ กรุณาตรวจข้อมูลและสิทธิ์');
    error.httpStatus = response.status;
    error.rejected = [400, 403, 409, 422].includes(response.status);
    error.accountUnverified = data?.message === 'Verified account required';
    error.priceChanged = data?.message === 'Product price or availability changed';
    throw error;
  }
  return data;
}

async function refreshMenu() {
  products = await api('/rest/v1/chalawan_products?active=eq.true&order=name');
  if (selectedCategory && !products.some(p => p.category === selectedCategory)) selectedCategory = '';
  renderCategories();
  renderProducts();
}

function renderCategories() {
  const categories = [...new Set(products.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
  const buttons = categories.map(category => {
    const item = button(category, () => {
      selectedCategory = selectedCategory === category ? '' : category;
      renderCategories();
      renderProducts();
    });
    item.className = selectedCategory === category ? 'active' : '';
    item.setAttribute('aria-pressed', String(selectedCategory === category));
    return item;
  });
  $('categories').replaceChildren(...buttons);
}

function renderProducts() {
  const query = $('search').value.trim().toLowerCase();
  const visible = products.filter(p => (!selectedCategory || p.category === selectedCategory)
    && (p.name + ' ' + p.category).toLowerCase().includes(query));
  const cards = visible.map(p => {
    const card = node('article');
    card.className = 'card';
    const info = node('div');
    info.className = 'info';
    const add = button('เพิ่ม', () => {
      if (pending || cart.reduce((sum, item) => sum + (item.qty || 1), 0) >= cartCore.cart_capacity()) return;
      cart.push({ id: p.id, name: p.name, price: p.price_satang, sweet: 'normal', qty: 1 });
      renderCart();
    });
    add.disabled = Boolean(pending);
    info.append(node('strong', p.name), node('p', p.category + ' · ' + money(p.price_satang)), add);
    card.append(info);
    return card;
  });
  $('products').replaceChildren(...(cards.length ? cards : [node('p', 'ไม่พบสินค้า')]));
  $('inventory').replaceChildren(...(staff?.manager ? products.map(p => {
    const row = node('div');
    row.append(node('strong', p.name), button('แก้ไข', () => {
      const fields = $('product-form').elements;
      fields.id.value = p.id;
      fields.name.value = p.name;
      fields.category.value = p.category;
      fields.price.value = p.price_satang / 100;
      fields.name.focus();
    }), button('ลบจากเมนู', async () => {
      if (!confirm('ลบ ' + p.name + ' ออกจากเมนู? ประวัติยอดขายเดิมจะยังอยู่')) return;
      try {
        await changeProduct(p.id, { active: false });
      } catch (error) { report(error); }
    }));
    return row;
  }) : []));
}

function changeQty(index, value) {
  if (pending || !Number.isInteger(value) || value < 1 || value > 100) { renderCart(); return; }
  const items = cart;
  const other = items.reduce((sum, item, i) => sum + (i === index ? 0 : (item.qty || 1)), 0);
  if (other + value > cartCore.cart_capacity()) { status('ตะกร้าเต็มแล้ว'); renderCart(); return; }
  items[index].qty = value;
  renderCart();
}

function renderCart() {
  const items = pending?.p_items ?? cart;
  const rows = items.map((item, index) => {
    const row = node('div');
    row.className = 'line cart-item';
    const heading = node('div');
    heading.className = 'cart-item-heading';
    const price = node('span', money(item.price));
    price.className = 'cart-item-price';
    const select = node('select');
    select.setAttribute('aria-label', 'ความหวาน ' + item.name + ' รายการที่ ' + (index + 1));
    for (const [key, name] of Object.entries(levels)) {
      const option = node('option', name);
      option.value = key;
      select.append(option);
    }
    select.value = item.sweet;
    select.disabled = Boolean(pending);
    select.onchange = () => { item.sweet = select.value; };

    const qtyRow = node('div');
    qtyRow.className = 'cup-qty';
    const decrease = button('−', () => { changeQty(index, (item.qty || 1) - 1); });
    const increase = button('+', () => { changeQty(index, (item.qty || 1) + 1); });
    decrease.disabled = increase.disabled = Boolean(pending);
    const input = node('input');
    input.type = 'number';
    input.min = '1';
    input.max = '100';
    input.step = '1';
    input.value = String(item.qty || 1);
    input.setAttribute('aria-label', 'จำนวนแก้ว ' + item.name);
    input.disabled = Boolean(pending);
    input.onchange = () => { changeQty(index, Number(input.value)); };
    decrease.setAttribute('aria-label', 'ลดจำนวนแก้ว ' + item.name);
    increase.setAttribute('aria-label', 'เพิ่มจำนวนแก้ว ' + item.name);
    qtyRow.append(decrease, input, increase);

    const remove = button('×', () => { cart.splice(index, 1); renderCart(); });
    remove.className = 'cart-remove';
    remove.setAttribute('aria-label', 'ลบรายการ ' + item.name);
    remove.disabled = Boolean(pending);
    heading.append(node('b', item.name), price, remove);
    const controls = node('div');
    controls.className = 'cart-item-controls';
    controls.append(select, qtyRow);
    row.append(heading, controls);
    return row;
  });
  $('cart').replaceChildren(...(rows.length ? rows : [node('p', 'ยังไม่มีรายการ')]));
  const subtotal = cartTotal(items);
  $('total').textContent = subtotal < 0 ? 'ตรวจสอบรายการ' : money(subtotal);
  $('cart-jump').textContent = 'ตะกร้า · ' + $('total').textContent;
  $('checkout').textContent = pending && !saving ? 'ตรวจสอบและลองบันทึกอีกครั้ง' : 'ยืนยันรับเงิน';
  $('checkout').disabled = !items.length || subtotal < 0 || saving;
  $('payment').disabled = Boolean(pending);
  $('note').disabled = Boolean(pending);
}

async function changeProduct(id, values) {
  const query = id ? '?id=eq.' + id : '';
  const result = await api('/rest/v1/chalawan_products' + query, {
    method: id ? 'PATCH' : 'POST', body: values, Prefer: 'return=representation'
  });
  if (result?.length !== 1) throw new Error('ไม่พบสินค้า หรือบัญชีนี้ไม่มีสิทธิ์จัดการ');
  await refreshMenu();
  status('บันทึกสินค้าแล้ว');
}

$('product-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  try {
    await changeProduct(values.get('id'), {
      name: values.get('name').trim(), category: values.get('category').trim(),
      price_satang: Math.round(Number(values.get('price')) * 100)
    });
    form.reset();
  } catch (error) { report(error); }
};

async function history() {
  const sales = await api('/rest/v1/chalawan_sales?order=sold_at.desc&limit=100');
  $('history').replaceChildren(...(sales.length ? sales.map(sale => {
    const row = node('article');
    const paidAt = new Date(sale.sold_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
    row.append(node('strong', paidAt + ' · ' + money(sale.total_satang)),
      node('p', sale.payment === 'cash' ? 'เงินสด' : 'เงินโอน'),
      ...sale.items.map(item => node('p', item.name + ' · ' + (item.qty || 1) + ' แก้ว · ' + levels[item.sweet] + ' · ' + money(item.price * (item.qty || 1)))),
      node('small', sale.note || ''));
    return row;
  }) : [node('p', 'ยังไม่มีประวัติขาย')]));
}

function newSaleId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function readPendingSale() {
  const raw = sessionStorage.getItem(pendingKey());
  if (raw === null) return undefined;
  const order = JSON.parse(raw);
  if (typeof order?.p_id !== 'string' || !order.p_id ||
      !['cash', 'transfer'].includes(order.p_payment) ||
      !Array.isArray(order.p_items) || !order.p_items.length || cartTotal(order.p_items) < 0) {
    throw new Error('Invalid pending sale');
  }
  return order;
}

const pendingReadError = 'อ่านบิลค้างไม่ได้ กรุณาตรวจประวัติขายและแจ้งผู้ดูแลก่อนรับเงินรายการใหม่';

$('checkout').onclick = async () => {
  if (unreadablePending) { status(pendingReadError); return; }
  if (saving || cartTotal(pending?.p_items ?? cart) < 0) return;
  const retry = Boolean(pending);
  if (!pending) {
    const method = $('payment').value === 'cash' ? 'รับเงินสดแล้ว' : 'ตรวจยอดโอนเข้าบัญชีร้านแล้ว';
    if (!confirm('ยืนยันว่า' + method + ' จำนวน ' + $('total').textContent + '?')) return;
    const order = {
      p_id: newSaleId(), p_payment: $('payment').value,
      p_note: $('note').value, p_items: cart.map(item => ({ ...item }))
    };
    try { sessionStorage.setItem(pendingKey(), JSON.stringify(order)); }
    catch { status('เบราว์เซอร์บันทึกสถานะรายการไม่ได้ กรุณาเปิดสิทธิ์จัดเก็บข้อมูลก่อน'); return; }
    pending = order;
  }
  saving = true;
  renderCart();
  renderProducts();
  try {
    const sale = await api('/rest/v1/rpc/chalawan_confirm_sale', { method: 'POST', body: pending });
    sessionStorage.removeItem(pendingKey());
    pending = undefined;
    cart = [];
    $('note').value = '';
    status('บันทึกยอดขายแล้ว ' + money(sale.total_satang));
    if (!$('history-panel').hidden) history().catch(report);
    if (!$('finance-panel').hidden) loadFinance();
  } catch (error) {
    if (!retry && error.rejected) {
      try {
        sessionStorage.removeItem(pendingKey());
      } catch {
        status('ล้างสถานะบิลไม่ได้ กรุณาตรวจประวัติขายและลองบันทึกบิลเดิมอีกครั้ง');
        return;
      }
      cart = pending.p_items;
      pending = undefined;
      if (error.priceChanged) {
        status('ราคาหรือสถานะสินค้าเปลี่ยน กรุณาตรวจยอดที่รับแล้ว และปรับตะกร้าก่อนบันทึกใหม่');
        refreshMenu().catch(report);
      } else report(error);
    } else {
      status('ยังยืนยันการบันทึกไม่ได้ กรุณาลองบันทึกรายการเดิมอีกครั้งโดยไม่รับเงินซ้ำ');
    }
  } finally {
    saving = false;
    renderCart();
    renderProducts();
  }
};

async function openRegister() {
  [staff] = await api('/rest/v1/chalawan_staff?select=user_id,manager');
  if (!staff) {
    saveSession(undefined);
    throw new Error('บัญชีนี้ยังไม่ได้รับสิทธิ์พนักงานของร้าน');
  }
  pending = undefined;
  unreadablePending = false;
  try {
    pending = readPendingSale();
  } catch {
    unreadablePending = true;
  }
  if (pending) {
    $('payment').value = pending.p_payment;
    $('note').value = pending.p_note;
  }
  await refreshMenu();
  $('staff').hidden = false;
  for (const panelId of ['product-panel', 'personnel-panel', 'finance-panel']) {
    document.querySelector(`.staff-menu [aria-controls="${panelId}"]`).hidden = !staff.manager;
  }
  $('sales').hidden = false;
  $('login').hidden = true;
  renderCart();
  status(unreadablePending ? pendingReadError
    : pending ? 'พบรายการที่ยังยืนยันการบันทึกไม่ได้ กรุณาตรวจสอบรายการเดิม' : '');
}

async function restoreRegister() {
  session = readSession(false);
  if (!session) {
    session = readSession(true);
    rememberSession = Boolean(session);
  }
  const submit = $('login').querySelector('button');
  if (!session) return;
  submit.disabled = true;
  status('กำลังเข้าสู่ระบบจากสถานะเดิม กรุณารอสักครู่…');
  try {
    await openRegister();
  } catch (error) {
    const offline = error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
    if (offline) {
      report(new Error('เชื่อมต่อระบบไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วกดเข้าสู่ระบบอีกครั้ง (ข้อมูลเข้าสู่ระบบยังเก็บไว้)'));
    } else {
      if (error.httpStatus === 401) saveSession(undefined);
      session = staff = undefined;
      report(error);
    }
  } finally {
    submit.disabled = false;
  }
}

$('login').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  submit.disabled = true;
  status('กำลังเข้าสู่ระบบ…');
  try {
    const values = new FormData(form);
    session = normalizeSession(await api('/auth/v1/token?grant_type=password', { method: 'POST', body: {
      email: values.get('email').trim(), ['password']: values.get('password')
    } }));
    rememberSession = values.has('remember');
    saveSession(session);
    await openRegister();
  } catch (error) {
    session = staff = undefined;
    report(error instanceof TypeError ? new Error('เชื่อมต่อระบบไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่') : error);
  } finally {
    form.elements.namedItem('password').value = '';
    submit.disabled = false;
  }
};

$('logout').onclick = async () => {
  if (saving) return;
  $('logout').disabled = true;
  try {
    await sessionLock(async () => {
      const active = readSession(rememberSession) || session;
      saveSession(undefined);
      if (active) {
        await fetch(config.url.replace(/\/$/, '') + '/auth/v1/logout?scope=local', {
          method: 'POST',
          headers: { apikey: config.publishableKey, Authorization: 'Bearer ' + active.access_token },
          signal: AbortSignal.timeout(3000)
        }).catch(() => {});
      }
    });
  } finally {
    location.reload();
  }
};
window.addEventListener('storage', event => {
  if (!rememberSession || event.key !== sessionKey || !session) return;
  const saved = readSession(rememberSession);
  if (!saved || saved.user_id !== session.user_id) location.reload();
});
$('search').oninput = renderProducts;
if (!config.url || !config.publishableKey) {
  $('login').hidden = true;
  status('ยังไม่ได้ตั้งค่าเชื่อมต่อฐานข้อมูล');
}


else {
  $('login').querySelector('button').disabled = false;
  status('');
}

const personnelForm = $('personnel-form');
const personnelStatus = message => { $('personnel-status').textContent = message; };
let personnelBusy = false;

async function loadPersonnel() {
  const directory = await api('/rest/v1/rpc/chalawan_staff_directory', { method: 'POST', body: {} });
  const rows = directory.map(person => {
    const row = node('li');
    const label = [person.email, person.manager ? 'ผู้จัดการ' : 'พนักงานขาย'];
    if (!person.confirmed) label.push('รอเปิดใช้งาน');
    if (person.user_id === staff.user_id) label.push('บัญชีของคุณ');
    row.append(node('span', label.join(' · ')));
    if (person.user_id !== staff.user_id) {
      const nextRole = person.manager ? 'cashier' : 'manager';
      const roleLabel = person.manager ? 'เปลี่ยนเป็นพนักงานขาย' : 'เปลี่ยนเป็นผู้จัดการ';
      row.append(button(roleLabel, () => {
        if (confirm(roleLabel + ' สำหรับ ' + person.email + '?')) changePersonnel(person.email, nextRole);
      }), button('ยกเลิกสิทธิ์', () => {
        if (confirm('ยกเลิกสิทธิ์เข้าระบบของ ' + person.email + '?')) changePersonnel(person.email, 'remove');
      }));
    }
    return row;
  });
  $('personnel-list').replaceChildren(...rows);
}

async function changePersonnel(email, action) {
  if (personnelBusy) return false;
  personnelBusy = true;
  const submit = personnelForm.querySelector('button');
  submit.disabled = true;
  try {
    await api('/rest/v1/rpc/chalawan_staff_manage', {
      method: 'POST', body: { p_email: email, p_action: action }
    });
    personnelStatus('ปรับสิทธิ์แล้ว');
    await loadPersonnel().catch(() => personnelStatus('ปรับสิทธิ์แล้ว แต่โหลดรายชื่อใหม่ไม่สำเร็จ'));
    return true;
  } catch (error) {
    personnelStatus(error.accountUnverified ? 'อีเมลนี้ต้องเปิดใช้บัญชีชาละวันก่อนจึงจะเพิ่มสิทธิ์ได้' : error.message);
    return false;
  } finally {
    submit.disabled = false;
    personnelBusy = false;
  }
}

function showPersonnel() {
  personnelStatus('กำลังโหลดรายชื่อ…');
  loadPersonnel().then(() => personnelStatus('')).catch(error => personnelStatus(error.message));
}

const loadFinance = setupAccounting({ api, money, newSaleId, isManager: () => Boolean(staff?.manager) });
const staffMenu = $('staff-menu');
const staffMenuToggle = $('staff-menu-toggle');
const compactMenu = matchMedia('(max-width: 1024px), (max-width: 1366px) and (pointer: coarse)');

function closeStaffMenu(restoreFocus = false) {
  staffMenuToggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) staffMenuToggle.focus();
}

function placeStaffMenu() {
  closeStaffMenu();
  if (compactMenu.matches) staffMenuToggle.after(staffMenu);
  else $('staff').prepend(staffMenu);
}

compactMenu.addEventListener('change', placeStaffMenu);
placeStaffMenu();
staffMenuToggle.onclick = () => {
  const open = staffMenuToggle.getAttribute('aria-expanded') === 'true';
  staffMenuToggle.setAttribute('aria-expanded', String(!open));
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && staffMenuToggle.getAttribute('aria-expanded') === 'true') closeStaffMenu(true);
});
document.addEventListener('click', event => {
  if (!staffMenu.contains(event.target) && !staffMenuToggle.contains(event.target)) closeStaffMenu();
});

const menuButtons = staffMenu.querySelectorAll('button');
for (const button of menuButtons) {
  button.onclick = () => {
    const panelId = button.getAttribute('aria-controls');
    const opening = button.getAttribute('aria-expanded') === 'false';
    for (const item of menuButtons) {
      const expanded = item === button && opening;
      item.setAttribute('aria-expanded', String(expanded));
      $(item.getAttribute('aria-controls')).hidden = !expanded;
    }
    if (compactMenu.matches) {
      closeStaffMenu(!opening);
      if (opening) {
        const panel = $(panelId);
        panel.tabIndex = -1;
        panel.focus({ preventScroll: true });
        $('staff').scrollIntoView({ block: 'start' });
      }
    }
    if (!opening) return;
    if (panelId === 'finance-panel' && staff?.manager) loadFinance();
    if (panelId === 'history-panel') history().catch(report);
    if (panelId === 'personnel-panel' && staff?.manager) showPersonnel();
  };
}

personnelForm.onsubmit = async event => {
  event.preventDefault();
  const values = new FormData(personnelForm);
  const email = values.get('email').trim();
  const role = values.get('role');
  if (role === 'manager' && !confirm('กำหนดสิทธิ์ผู้จัดการให้ ' + email + '?')) return;
  if (await changePersonnel(email, role)) personnelForm.reset();
};

if (config.url && config.publishableKey) restoreRegister();

const financeMonth = $('finance-month');
const financeForm = $('finance-form');
const thaiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok' });
const financeDate = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'UTC' });
financeMonth.value = thaiDate.format(new Date()).slice(0, 7);
financeForm.elements.namedItem('entry_date').value = thaiDate.format(new Date());
let financeRequest = 0;
let financeDraft;

function renderFinance({ days, entries }) {
  const sales = days.reduce((sum, day) => sum + day.sales, 0);
  const other = days.reduce((sum, day) => sum + day.income, 0);
  const expenses = days.reduce((sum, day) => sum + day.expenses, 0);
  const bills = days.reduce((sum, day) => sum + day.bills, 0);
  $('finance-summary').replaceChildren(...[
    ['ยอดขาย', money(sales)], ['รายรับอื่น', money(other)], ['รายรับรวม', money(sales + other)],
    ['รายจ่าย', money(expenses)], ['เงินรับสุทธิ', money(sales + other - expenses)],
    ['จำนวนบิล', bills.toLocaleString('th-TH')]
  ].map(([label, value]) => {
    const card = node('div');
    card.append(node('dt', label), node('dd', value));
    return card;
  }));
  const max = Math.max(1, ...days.map(day => Math.max(day.sales + day.income, day.expenses)));
  $('finance-days').replaceChildren(...(days.length ? days.map(day => {
    const row = node('article');
    row.append(node('strong', financeDate.format(new Date(day.date))));
    for (const [caption, value] of [['รายรับ', day.sales + day.income], ['รายจ่าย', day.expenses]]) {
      const label = node('label', caption + ' ' + money(value));
      const bar = node('meter');
      bar.max = max;
      bar.value = value;
      label.append(bar);
      row.append(label);
    }
    return row;
  }) : [node('p', 'เดือนนี้ยังไม่มีรายการ')]));
  $('finance-entries').replaceChildren(...(entries.length ? entries.map(entry =>
    node('li', financeDate.format(new Date(entry.entry_date)) + ' · ' +
      (entry.kind === 'income' ? 'รายรับอื่น' : 'รายจ่าย') + ' · ' +
      money(entry.amount_satang) + ' · ' + entry.description)
  ) : [node('li', 'ยังไม่มีรายการที่บันทึกในเดือนนี้')]));
}

async function loadFinance() {
  const request = ++financeRequest;
  $('finance-results').hidden = true;
  $('finance-status').textContent = 'กำลังโหลดบัญชี…';
  if (!/^\d{4}-\d{2}$/.test(financeMonth.value)) {
    $('finance-status').textContent = 'กรุณาเลือกเดือน';
    return;
  }
  try {
    const data = await api('/rest/v1/rpc/chalawan_finance_month', {
      method: 'POST', body: { p_month: financeMonth.value + '-01' }
    });
    if (request !== financeRequest) return;
    renderFinance(data);
    $('finance-results').hidden = false;
    $('finance-status').textContent = '';
  } catch (error) {
    if (request === financeRequest) $('finance-status').textContent = 'โหลดบัญชีไม่สำเร็จ · ' + error.message;
  }
}

financeMonth.onchange = loadFinance;
financeForm.onsubmit = async event => {
  event.preventDefault();
  const submit = financeForm.querySelector('button');
  if (submit.disabled || !staff?.manager) return;
  const values = new FormData(financeForm);
  const entry = {
    entry_date: values.get('entry_date'),
    kind: values.get('kind'),
    amount_satang: Math.round(Number(values.get('amount')) * 100),
    description: values.get('description').trim()
  };
  if (!entry.description || !Number.isSafeInteger(entry.amount_satang) || entry.amount_satang < 1 || entry.amount_satang > 99999999) {
    $('finance-status').textContent = 'กรุณากรอกจำนวนเงินและรายละเอียดให้ครบ';
    return;
  }
  const payload = JSON.stringify(entry);
  if (financeDraft && financeDraft.payload !== payload) {
    $('finance-status').textContent = 'รายการก่อนหน้ายังไม่ยืนยัน กรุณาลองบันทึกข้อมูลชุดเดิมอีกครั้ง';
    return;
  }
  financeDraft ??= { payload, id: newSaleId() };
  submit.disabled = true;
  try {
    await api('/rest/v1/chalawan_ledger?on_conflict=id', {
      method: 'POST', body: { ...entry, id: financeDraft.id }, Prefer: 'resolution=ignore-duplicates'
    });
    financeDraft = undefined;
    financeForm.reset();
    financeForm.elements.namedItem('entry_date').value = thaiDate.format(new Date());
    financeMonth.value = entry.entry_date.slice(0, 7);
    await loadFinance();
  } catch (error) {
    if ([400, 403, 404, 422].includes(error.httpStatus)) financeDraft = undefined;
    $('finance-status').textContent = 'บันทึกบัญชีไม่สำเร็จ · ' + error.message;
  } finally {
    submit.disabled = false;
  }
};

