'use strict';

const form = document.querySelector('#admin-login-form');
const error = document.querySelector('#admin-error');

form.addEventListener('submit', async event => {
  event.preventDefault();
  error.textContent = '';
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(form));
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Login failed.');
    location.assign('/admin');
  } catch (loginError) {
    error.textContent = loginError.message;
    submit.disabled = false;
  }
});
