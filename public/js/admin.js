(function () {
  'use strict';
  var state = { orders: [], messages: [], statuses: [] };
  var $ = function (id) { return document.getElementById(id); };
  var LABEL = { new: 'New', confirmed: 'Confirmed (awaiting payment)', paid: 'Paid', in_progress: 'In progress', delivered: 'Delivered', cancelled: 'Cancelled' };

  function api(url, body) {
    var opts = { credentials: 'same-origin', headers: { 'X-Requested-With': 'wishcraft', 'Content-Type': 'application/json' } };
    if (body !== undefined) { opts.method = 'POST'; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d.error || 'Request failed (' + r.status + ')');
        return d;
      });
    });
  }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k]; else if (k === 'class') n.className = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function fmt(iso) { try { return new Date(iso).toLocaleString(); } catch (e) { return iso; } }
  function showErr(m) { var e = $('adm-error'); e.textContent = m; e.hidden = !m; }

  function load() {
    return api('/admin/api/orders').then(function (d) {
      state = d;
      var f = $('status-filter');
      if (f.options.length === 1) d.statuses.forEach(function (s) { var o = el('option', { value: s, text: LABEL[s] || s }); f.appendChild(o); });
      render();
    }).catch(function (e) { showErr(e.message); });
  }

  function renderStats() {
    var box = $('stats'); box.textContent = '';
    var counts = {}; state.orders.forEach(function (o) { counts[o.status] = (counts[o.status] || 0) + 1; });
    var items = [['Total', state.orders.length], ['New', counts.new || 0], ['Awaiting payment', counts.confirmed || 0], ['Paid', counts.paid || 0], ['In progress', counts.in_progress || 0], ['Delivered', counts.delivered || 0]];
    items.forEach(function (i) { box.appendChild(el('div', { class: 'stat' }, [el('b', { text: String(i[1]) }), el('span', { text: i[0] })])); });
    $('msg-badge').textContent = state.messages.length ? String(state.messages.length) : '';
  }

  function dl(rows) {
    var d = el('dl');
    rows.forEach(function (r) { d.appendChild(el('dt', { text: r[0] })); d.appendChild(el('dd', { text: r[1] })); });
    return d;
  }

  function orderCard(o) {
    var statusSel = el('select', { 'aria-label': 'Status for ' + o.id });
    state.statuses.forEach(function (s) { var opt = el('option', { value: s, text: LABEL[s] || s }); if (s === o.status) opt.selected = true; statusSel.appendChild(opt); });
    var notes = el('textarea', { 'aria-label': 'Private notes for ' + o.id, placeholder: 'Private notes (only you can see these)' });
    notes.value = o.notes || '';
    var saved = el('span', { class: 'saved', 'aria-live': 'polite' });
    var save = el('button', { type: 'button', class: 'btn btn-gold btn-sm', text: 'Save' });
    save.addEventListener('click', function () {
      save.disabled = true;
      api('/admin/api/orders/' + encodeURIComponent(o.id), { status: statusSel.value, notes: notes.value })
        .then(function (d) { Object.assign(o, d.order); saved.textContent = 'Saved'; renderStats(); setTimeout(function () { saved.textContent = ''; }, 2000); })
        .catch(function (e) { showErr(e.message); })
        .then(function () { save.disabled = false; });
    });
    var del = el('button', { type: 'button', class: 'btn btn-danger btn-sm', text: 'Delete order' });
    del.addEventListener('click', function () {
      if (!confirm('Permanently delete ' + o.id + ' and its photo? This cannot be undone.')) return;
      api('/admin/api/orders/' + encodeURIComponent(o.id) + '/delete', {}).then(load).catch(function (e) { showErr(e.message); });
    });
    var subject = 'Your WishCraft AI order ' + o.id;
    var mail = el('a', { class: 'btn btn-ghost btn-sm', href: 'mailto:' + o.email + '?subject=' + encodeURIComponent(subject), text: 'Email customer' });

    var children = [
      el('div', { class: 'order-head' }, [
        el('h3', { text: o.id + ' - ' + o.product.name + ' ($' + o.product.price + ')' }),
        el('span', {}, [el('span', { class: 'badge ' + o.status, text: LABEL[o.status] || o.status }), el('small', { text: '  ' + fmt(o.createdAt) })])
      ]),
      dl([['Customer', o.customerName], ['Email', o.email], ['Gift receiver', o.receiverName], ['Occasion', o.occasion]]),
      el('div', { class: 'msgbox', text: o.message })
    ];
    if (o.photo) {
      var url = '/admin/photo/' + encodeURIComponent(o.photo);
      children.push(el('a', { class: 'thumb', href: url, target: '_blank', rel: 'noopener', title: 'Open full size' }, [el('img', { src: url, alt: 'Photo uploaded by customer for ' + o.id })]));
    }
    children.push(el('div', { class: 'order-actions' }, [statusSel, notes]));
    children.push(el('div', { class: 'row-btns' }, [save, mail, del, saved]));
    return el('article', { class: 'order' }, children);
  }

  function render() {
    renderStats();
    var q = $('q').value.trim().toLowerCase(), st = $('status-filter').value;
    var list = state.orders.filter(function (o) {
      if (st && o.status !== st) return false;
      if (!q) return true;
      return [o.id, o.customerName, o.email, o.receiverName, o.product.name].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    var box = $('orders'); box.textContent = '';
    if (!list.length) box.appendChild(el('div', { class: 'empty', text: state.orders.length ? 'No orders match your filters.' : 'No orders yet. New orders will appear here.' }));
    list.forEach(function (o) { box.appendChild(orderCard(o)); });

    var mbox = $('messages'); mbox.textContent = '';
    if (!state.messages.length) mbox.appendChild(el('div', { class: 'empty', text: 'No contact messages.' }));
    state.messages.forEach(function (m) {
      var del = el('button', { type: 'button', class: 'btn btn-danger btn-sm', text: 'Delete' });
      del.addEventListener('click', function () {
        if (!confirm('Delete this message?')) return;
        api('/admin/api/messages/' + encodeURIComponent(m.id) + '/delete', {}).then(load).catch(function (e) { showErr(e.message); });
      });
      mbox.appendChild(el('article', { class: 'order' }, [
        el('div', { class: 'order-head' }, [el('h3', { text: m.name + ' <' + m.email + '>' }), el('small', { text: fmt(m.createdAt) })]),
        el('div', { class: 'msgbox', text: m.message }),
        el('div', { class: 'row-btns' }, [el('a', { class: 'btn btn-ghost btn-sm', href: 'mailto:' + m.email + '?subject=' + encodeURIComponent('Re: your message to WishCraft AI'), text: 'Reply by email' }), del])
      ]));
    });
  }

  function tab(which) {
    var o = which === 'orders';
    $('orders-view').hidden = !o; $('messages-view').hidden = o;
    $('tab-orders').classList.toggle('active', o); $('tab-messages').classList.toggle('active', !o);
    $('tab-orders').setAttribute('aria-selected', o); $('tab-messages').setAttribute('aria-selected', !o);
  }
  $('tab-orders').addEventListener('click', function () { tab('orders'); });
  $('tab-messages').addEventListener('click', function () { tab('messages'); });
  $('q').addEventListener('input', render);
  $('status-filter').addEventListener('change', render);
  load();
})();
