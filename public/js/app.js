(function () {
  'use strict';

  /* mobile nav */
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  /* current page highlight */
  var here = location.pathname.replace(/\/+$/, '') || '/';
  document.querySelectorAll('#site-nav a:not(.nav-cta)').forEach(function (a) {
    var href = a.getAttribute('href');
    if (href.indexOf('#') === -1 && href === here) a.setAttribute('aria-current', 'page');
  });

  var MAX_PHOTO = 5 * 1024 * 1024;
  var TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  function showError(el, msg) { el.textContent = msg; el.hidden = false; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }

  /* ---------------- order form ---------------- */
  var form = document.getElementById('order-form');
  if (form) {
    var product = document.getElementById('product');
    var occasion = document.getElementById('occasion');
    var hint = document.getElementById('product-hint');
    var msg = document.getElementById('message');
    var count = document.getElementById('msg-count');
    var photo = document.getElementById('photo');
    var preview = document.getElementById('photo-preview');
    var err = document.getElementById('form-error');
    var btn = document.getElementById('submit-btn');

    function onProduct() {
      var o = product.options[product.selectedIndex];
      if (!o || !o.value) { hint.textContent = ''; return; }
      hint.textContent = o.dataset.desc + ' Price: $' + o.dataset.price + ' USD.';
      if (o.dataset.occasion && !occasion.value) occasion.value = o.dataset.occasion;
    }
    product.addEventListener('change', onProduct);
    onProduct();

    msg.addEventListener('input', function () { count.textContent = msg.value.length; });
    count.textContent = msg.value.length;

    function clearPhoto() { photo.value = ''; preview.hidden = true; }
    document.getElementById('photo-clear').addEventListener('click', clearPhoto);
    photo.addEventListener('change', function () {
      err.hidden = true;
      var f = photo.files[0];
      if (!f) { preview.hidden = true; return; }
      if (TYPES.indexOf(f.type) === -1) { clearPhoto(); return showError(err, 'Photos must be JPG, PNG or WebP images.'); }
      if (f.size > MAX_PHOTO) { clearPhoto(); return showError(err, 'That photo is larger than 5 MB. Please choose a smaller one.'); }
      var img = preview.querySelector('img');
      img.src = URL.createObjectURL(f);
      preview.hidden = false;
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.hidden = true;
      if (!form.reportValidity()) return;
      btn.disabled = true;
      var label = btn.textContent;
      btn.textContent = 'Sending...';
      fetch('/api/orders', { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Unexpected response.' }; }); })
        .then(function (d) {
          if (!d.ok) throw new Error(d.error || 'Something went wrong.');
          document.getElementById('c-name').textContent = form.customerName.value.trim();
          document.getElementById('c-id').textContent = d.orderId;
          document.getElementById('c-product').textContent = d.productName || '';
          document.getElementById('c-price').textContent = d.price != null ? '$' + d.price : '';
          document.getElementById('c-email').textContent = form.email.value.trim();
          form.hidden = true;
          var c = document.getElementById('confirmation');
          c.hidden = false;
          c.focus();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        })
        .catch(function (ex) {
          showError(err, ex.message === 'Failed to fetch' ? 'Could not reach the server. Please check your connection and try again.' : ex.message);
        })
        .then(function () { btn.disabled = false; btn.textContent = label; });
    });
  }

  /* ---------------- contact form ---------------- */
  var cform = document.getElementById('contact-form');
  if (cform) {
    var cerr = document.getElementById('contact-error');
    cform.addEventListener('submit', function (e) {
      e.preventDefault();
      cerr.hidden = true;
      if (!cform.reportValidity()) return;
      var body = {};
      new FormData(cform).forEach(function (v, k) { body[k] = v; });
      fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.ok) throw new Error(d.error || 'Something went wrong.');
          cform.hidden = true;
          var done = document.getElementById('contact-done');
          done.hidden = false; done.focus();
        })
        .catch(function (ex) { showError(cerr, ex.message); });
    });
  }
})();
