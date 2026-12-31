{
  // The "Ask about this unit" form on the unit pages.
  const form = document.getElementById('ask');
  const say = form.querySelector('.message');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    const missing = [...form.querySelectorAll('[required]')].find((f) => !f.value.trim());
    if (missing) { say.textContent = 'Please fill in your name and phone number.'; missing.focus(); return; }
    button.disabled = true;
    say.textContent = 'Sending.';
    try {
      const res = await fetch('api/enquiries', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FloraVillas': '1' }, body: JSON.stringify(Object.fromEntries(new FormData(form))), signal: AbortSignal.timeout(30000) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '');
      window.dataLayer?.push({ event: 'enquiry' }); // counts the question, without who asked or what
      form.replaceChildren(Object.assign(document.createElement('p'), { className: 'lead', textContent: 'Thank you. We have your question, and someone will call you back.', tabIndex: -1 }));
      form.firstChild.focus();
    } catch (err) {
      button.disabled = false;
      say.textContent = err.message && err.name === 'Error' ? err.message : 'That did not send. Please call or email us instead.';
    }
  });
}
