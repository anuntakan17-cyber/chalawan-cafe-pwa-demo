import { config } from './config.js?v=7';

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
let session;
let staff;
let products = [];
let cart = [];
let pending;
let saving = false;
const status = message => { $('status').textContent = message; };
const report = error => status(error.message);
const pendingKey = () => 'chalawan-pending:' + staff.user_id;

async function api(path, { method = 'GET', body, ...extraHeaders } = {}) {
  const response = await fetch(config.url.replace(/\/$/, '') + path, {
    method,
    headers: {
      apikey: config.publishableKey,
      ...(session ? { Authorization: ['Bearer', session.access_token].join(' ') } : {}),
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const loginFailure = path.startsWith('/auth/v1/token') && [400, 401, 403].includes(response.status);
    const error = new Error(loginFailure ? 'เข้าสู่ระบบไม่ได้ กรุณาตรวจอีเมล รหัสผ่าน และการเปิดใช้งานบัญชีจากอีเมลคำเชิญ'
      : response.status === 401 ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'
      : response.status === 429 ? 'มีคำขอมากเกินไป โปรดลองใหม่'
      : response.status >= 500 ? 'เซิร์ฟเวอร์ขัดข้อง โปรดลองใหม่' : 'บันทึกหรือโหลดข้อมูลไม่สำเร็จ กรุณาตรวจข้อมูลและสิทธิ์');
    error.rejected = [400, 403, 409, 422].includes(response.status);
    error.priceChanged = data?.message === 'Product price or availability changed';
    throw error;
  }
  return data;
}

async function refreshMenu() {
  products = await api('/rest/v1/chalawan_products?active=eq.true&order=name');
  renderProducts();
}

function renderProducts() {
  const query = $('search').value.trim().toLowerCase();
  const cards = products.filter(p => (p.name + ' ' + p.category).toLowerCase().includes(query)).map(p => {
    const card = node('article');
    card.className = 'card';
    const info = node('div');
    info.className = 'info';
    const add = button('เพิ่ม', () => {
      if (pending || cart.length >= 100) return;
      cart.push({ id: p.id, name: p.name, price: p.price_satang, sweet: 'normal' });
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

function renderCart() {
  const items = pending?.p_items ?? cart;
  const rows = items.map((item, index) => {
    const row = node('div');
    row.className = 'line';
    const details = node('div');
    const label = node('label', 'ความหวานแก้วที่ ' + (index + 1));
    const select = node('select');
    for (const [key, name] of Object.entries(levels)) {
      const option = node('option', name);
      option.value = key;
      select.append(option);
    }
    select.value = item.sweet;
    select.disabled = Boolean(pending);
    select.onchange = () => { item.sweet = select.value; };
    label.append(select);
    details.append(node('b', item.name), node('p', money(item.price)), label);
    const remove = button('ลบแก้ว', () => { cart.splice(index, 1); renderCart(); });
    remove.disabled = Boolean(pending);
    row.append(details, remove);
    return row;
  });
  $('cart').replaceChildren(...(rows.length ? rows : [node('p', 'ยังไม่มีรายการ')]));
  $('total').textContent = money(items.reduce((total, item) => total + item.price, 0));
  $('cart-jump').textContent = 'ตะกร้า · ' + $('total').textContent;
  $('checkout').textContent = pending && !saving ? 'ตรวจสอบและลองบันทึกอีกครั้ง' : 'ยืนยันรับเงิน';
  $('checkout').disabled = !items.length || saving;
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
      ...sale.items.map(item => node('p', item.name + ' · ' + levels[item.sweet] + ' · ' + money(item.price))),
      node('small', sale.note || ''));
    return row;
  }) : [node('p', 'ยังไม่มีประวัติขาย')]));
}

$('checkout').onclick = async () => {
  if (saving) return;
  if (!pending) {
    const method = $('payment').value === 'cash' ? 'รับเงินสดแล้ว' : 'ตรวจยอดโอนเข้าบัญชีร้านแล้ว';
    if (!confirm('ยืนยันว่า' + method + ' จำนวน ' + $('total').textContent + '?')) return;
    const order = {
      p_id: crypto.randomUUID(), p_payment: $('payment').value,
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
    if ($('history-panel').open) history().catch(report);
  } catch (error) {
    if (error.rejected) {
      sessionStorage.removeItem(pendingKey());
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

$('login').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  submit.disabled = true;
  status('กำลังเข้าสู่ระบบ…');
  try {
    const values = new FormData(form);
    session = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: {
      email: values.get('email').trim(), ['password']: values.get('password')
    } });
    [staff] = await api('/rest/v1/chalawan_staff?select=user_id,manager');
    if (!staff) throw new Error('บัญชีนี้ยังไม่ได้รับสิทธิ์พนักงานของร้าน');
    pending = JSON.parse(sessionStorage.getItem(pendingKey()) || 'null');
    if (pending) {
      $('payment').value = pending.p_payment;
      $('note').value = pending.p_note;
    }
    await refreshMenu();
    $('staff').hidden = false;
    $('product-form').parentElement.hidden = !staff.manager;
    $('sales').hidden = false;
    $('login').hidden = true;
    renderCart();
    status(pending ? 'พบรายการที่ยังยืนยันการบันทึกไม่ได้ กรุณาตรวจสอบรายการเดิม' : '');
  } catch (error) {
    session = staff = undefined;
    report(error instanceof TypeError ? new Error('เชื่อมต่อระบบไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่') : error);
  } finally {
    form.elements.namedItem('password').value = '';
    submit.disabled = false;
  }
};

$('logout').onclick = () => {
  if (!saving) location.reload();
};
$('history-panel').ontoggle = () => {
  if ($('history-panel').open) history().catch(report);
};
$('search').oninput = renderProducts;
if (!config.url || !config.publishableKey) {
  $('login').hidden = true;
  status('ยังไม่ได้ตั้งค่าเชื่อมต่อฐานข้อมูล');
}


else {
  $('login').querySelector('button').disabled = false;
  status('');
}

$('recover').onclick = async () => {
  const email = $('login').elements.namedItem('email');
  if (!email.reportValidity()) return;
  const control = $('recover');
  control.disabled = true;
  status('กำลังขอลิงก์ตั้งรหัสผ่านใหม่…');
  try {
    await api('/auth/v1/recover', { method: 'POST', body: { email: email.value.trim() } });
    status('หากอีเมลนี้มีบัญชี ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ กรุณาตรวจกล่องจดหมายและจดหมายขยะ');
  } catch {
    status('ขอลิงก์ไม่สำเร็จ กรุณารอสักครู่แล้วลองอีกครั้ง');
  } finally {
    control.disabled = false;
  }
};
if (config.url && config.publishableKey) $('recover').disabled = false;
