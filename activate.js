import { config } from './config.js?v=5';

const params = new URLSearchParams(location.hash.slice(1));
let accessToken = ['invite', 'recovery'].includes(params.get('type')) ? params.get('access_token') : null;
if (location.hash) history.replaceState(null, '', location.pathname);
const form = document.getElementById('setup');
const status = document.getElementById('status');

if (params.has('error')) status.textContent = 'ลิงก์ใช้ไม่ได้หรือหมดอายุ กรุณาขอลิงก์ใหม่';
if (accessToken) {
  form.hidden = false;
  status.textContent = 'ตั้งรหัสผ่านอย่างน้อย 12 ตัวอักษร';
  form.onsubmit = async event => {
    event.preventDefault();
    const { password, confirmation } = form.elements;
    if (password.value !== confirmation.value) {
      status.textContent = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
      return;
    }
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      const response = await fetch(new URL('/auth/v1/user', config.url), {
        method: 'PUT',
        headers: {
          apikey: config.publishableKey, Authorization: ['Bearer', accessToken].join(' '),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ ['password']: password.value })
      });
      if (!response.ok) {
        status.textContent = response.status === 401 || response.status === 403
          ? 'ลิงก์ใช้ไม่ได้หรือหมดอายุ กรุณาขอลิงก์ใหม่'
          : 'บันทึกไม่ได้ กรุณาลองใช้รหัสผ่านที่คาดเดายากขึ้น';
        return;
      }
      accessToken = null;
      form.reset();
      form.hidden = true;
      status.textContent = 'ตั้งรหัสผ่านแล้ว เปิดหน้าขายและเข้าสู่ระบบด้วยอีเมลของคุณ';
    } catch {
      status.textContent = 'เชื่อมต่อไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง';
    } finally {
      submit.disabled = false;
    }
  };
}
