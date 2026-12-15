const monthFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
});
const dateFormatter = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'UTC', day: 'numeric', month: 'short'
});

function currentDate() {
  const parts = Object.fromEntries(monthFormatter.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-');
}

export function monthBounds(month) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, number] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { p_from: month + '-01', p_to: month + '-' + lastDay };
}

export function satang(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export function totals(days) {
  return days.reduce((total, day) => {
    total.income += Number(day.sales_satang) + Number(day.income_satang);
    total.expense += Number(day.expense_satang);
    total.sales += Number(day.sales_satang);
    total.cash += Number(day.cash_satang);
    total.transfer += Number(day.transfer_satang);
    total.bills += Number(day.bills);
    return total;
  }, { income: 0, expense: 0, sales: 0, cash: 0, transfer: 0, bills: 0 });
}

export function setupAccounting({ api, money, newSaleId, isManager }) {
  const $ = id => document.getElementById(id);
  const make = (tag, text) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const month = $('finance-month');
  const form = $('finance-form');
  const results = $('finance-results');
  const submit = form.querySelector('button[type="submit"]');
  const feedback = make('p');
  feedback.setAttribute('role', 'status');
  form.after(feedback);
  let request = 0;
  let draft;
  month.value = currentDate().slice(0, 7);
  form.elements.entry_date.value = currentDate();

  function render({ daily, entries }) {
    const total = totals(daily);
    const metrics = [
      ['เงินรับรวม', money(total.income)], ['เงินจ่ายรวม', money(total.expense)],
      ['รับสุทธิ', money(total.income - total.expense)], ['ยอดขาย', money(total.sales)],
      ['ยอดขายเงินสด', money(total.cash)], ['ยอดขายเงินโอน', money(total.transfer)],
      ['บิลขาย', total.bills.toLocaleString('th-TH')]
    ];
    $('finance-summary').replaceChildren(...metrics.map(([label, value]) => {
      const tile = make('div');
      tile.append(make('dt', label), make('dd', value));
      return tile;
    }));

    const activity = daily.map(day => ({
      day: day.day, income: Number(day.sales_satang) + Number(day.income_satang), expense: Number(day.expense_satang)
    })).filter(day => day.income || day.expense);
    const maximum = Math.max(1, ...activity.flatMap(day => [day.income, day.expense]));
    $('finance-days').replaceChildren(...(activity.length ? activity.map(day => {
      const row = make('article');
      row.append(make('strong', dateFormatter.format(new Date(day.day))));
      for (const [label, value] of [['รับ', day.income], ['จ่าย', day.expense]]) {
        const caption = label + ' ' + money(value);
        const meter = make('meter');
        meter.max = maximum;
        meter.value = value;
        meter.setAttribute('aria-label', caption);
        row.append(make('span', caption), meter);
      }
      return row;
    }) : [make('p', 'ยังไม่มีรายการในเดือนนี้')]));
    $('finance-entries').replaceChildren(...(entries.length ? entries.map(entry => make('li',
      [dateFormatter.format(new Date(entry.entry_date)), entry.direction === 'income' ? 'รายรับอื่น' : 'รายจ่าย',
        entry.description, money(Number(entry.amount_satang))].join(' · ')
    )) : [make('li', 'ยังไม่มีรายการที่บันทึกเอง')]));
    results.hidden = false;
  }

  async function load() {
    if (!isManager()) return;
    const id = ++request;
    const status = $('finance-status');
    const range = monthBounds(month.value);
    results.hidden = true;
    if (!range) {
      status.textContent = 'กรุณาเลือกเดือน';
      return;
    }
    status.textContent = 'กำลังโหลดข้อมูลบัญชี…';
    try {
      const overview = await api('/rest/v1/rpc/chalawan_account_overview', { method: 'POST', body: range });
      if (id !== request) return;
      render(overview);
      status.textContent = '';
    } catch (error) {
      if (id === request) status.textContent = error.message;
    }
  }

  month.addEventListener('change', load);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!isManager() || submit.disabled) return;
    const data = new FormData(form);
    const entry = {
      entry_date: data.get('entry_date'),
      direction: data.get('kind'),
      amount_satang: satang(data.get('amount')),
      description: data.get('description').trim()
    };
    if (!entry.description || !Number.isSafeInteger(entry.amount_satang) ||
        entry.amount_satang < 1 || entry.amount_satang > 99999999) {
      feedback.textContent = 'กรุณากรอกจำนวนเงินและรายละเอียดให้ถูกต้อง';
      return;
    }
    const signature = JSON.stringify(entry);
    if (draft?.signature !== signature) draft = { signature, id: newSaleId() };
    submit.disabled = true;
    feedback.textContent = 'กำลังบันทึก…';
    try {
      await api('/rest/v1/chalawan_ledger?on_conflict=id', {
        method: 'POST', body: { id: draft.id, ...entry }, Prefer: 'resolution=ignore-duplicates,return=minimal'
      });
      draft = undefined;
      form.reset();
      form.elements.entry_date.value = currentDate();
      feedback.textContent = 'บันทึกรายการแล้ว';
      month.value = entry.entry_date.slice(0, 7);
      await load();
    } catch (error) {
      feedback.textContent = error.message + ' หากยังไม่แน่ใจว่าบันทึกสำเร็จ ให้ลองอีกครั้งด้วยข้อมูลเดิม';
    } finally {
      submit.disabled = false;
    }
  });
  return load;
}