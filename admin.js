(() => {
  const loginPanel = document.getElementById('adminLoginPanel');
  const dashboard = document.getElementById('adminDashboard');
  const loginForm = document.getElementById('adminLoginForm');
  const loginMessage = document.getElementById('adminLoginMessage');
  const adminMessage = document.getElementById('adminMessage');
  const bookingList = document.getElementById('bookingList');
  const entryList = document.getElementById('entryList');
  const entrySearch = document.getElementById('entrySearch');
  const entryEventStatusBanner = document.getElementById('entryEventStatusBanner');
  const deleteEventButton = document.getElementById('deleteEventButton');
  const deleteEventModal = document.getElementById('deleteEventModal');
  const deleteEventModalTitle = document.getElementById('deleteEventModalTitle');
  const deleteEventModalMeta = document.getElementById('deleteEventModalMeta');
  const deleteEventModalWarning = document.getElementById('deleteEventModalWarning');
  const cancelDeleteEvent = document.getElementById('cancelDeleteEvent');
  const confirmDeleteEvent = document.getElementById('confirmDeleteEvent');
  const settingsForm = document.getElementById('eventSettingsForm');
  const packagesForm = document.getElementById('packagesForm');
  const packageList = document.getElementById('adminPackageList');
  const eventSelect = document.getElementById('adminEventSelect');
  const scanResult = document.getElementById('scanResult');
  const bookingSearch = document.getElementById('bookingSearch');
  const viewLiveEventLink = document.getElementById('viewLiveEventLink');
  const tabButtons = Array.from(document.querySelectorAll('.admin-tab'));
  const tabPanels = {
    bookings: document.getElementById('tabBookings'),
    entries: document.getElementById('tabEntries'),
    scanner: document.getElementById('tabScanner'),
    event: document.getElementById('tabEvent'),
    packages: document.getElementById('tabPackages'),
  };
  let currentUser = null;
  let scanner = null;
  let bookingOffset = 0;
  let selectedEventKey = '';
  let currentSettings = null;
  let currentTotals = { pending: 0, approved: 0, rejected: 0 };
  let currentAdminRole = '';
  let pendingDelete = null;
  let isDeletingEvent = false;
  let activeTab = 'bookings';
  let loadedBookings = [];
  let loadedEntries = [];
  let statusFilter = 'all';
  let entryFilter = 'all';

  function switchTab(nextTab) {
    if (!tabPanels[nextTab]) return;
    if (activeTab === 'scanner' && nextTab !== 'scanner') {
      void stopScanner();
    }
    activeTab = nextTab;
    tabButtons.forEach((button) => {
      const selected = button.dataset.tab === nextTab;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
    Object.entries(tabPanels).forEach(([key, panel]) => {
      if (panel) panel.hidden = key !== nextTab;
    });
  }

  function applyBookingFilters() {
    const query = (bookingSearch?.value || '').trim().toLowerCase();
    const filtered = loadedBookings.filter((booking) => {
      if (statusFilter !== 'all' && booking.status !== statusFilter) return false;
      if (!query) return true;
      const haystack = [
        booking.booking_reference,
        booking.customer_name,
        booking.customer_phone,
        booking.customer_email,
        booking.package_key,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
    bookingList.replaceChildren();
    if (!filtered.length) {
      const emptyText = loadedBookings.length
        ? 'No bookings match your current filter or search.'
        : 'No bookings have been submitted yet.';
      bookingList.append(makeTextElement('p', emptyText, 'booking-empty'));
      return;
    }
    filtered.forEach((booking) => bookingList.append(buildBookingCard(booking)));
  }

  function updateEntrySummary(summary = {}) {
    const totalTickets = Number(summary.totalTickets || 0);
    const doneTickets = Number(summary.doneTickets || 0);
    const pendingTickets = Number(summary.pendingTickets || 0);
    const totalAttendees = Number(summary.totalAttendees || 0);
    const doneAttendees = Number(summary.doneAttendees || 0);
    const pendingAttendees = Number(summary.pendingAttendees || 0);

    document.getElementById('entryTabBadge').textContent = `${doneTickets}/${totalTickets}`;
    document.getElementById('entryApprovedCount').textContent = String(totalTickets);
    document.getElementById('entryApprovedMeta').textContent =
      `${totalAttendees} attendee(s) approved`;
    document.getElementById('entryDoneCount').textContent = String(doneTickets);
    document.getElementById('entryDoneMeta').textContent =
      `${doneAttendees} attendee(s) entry done`;
    document.getElementById('entryPendingCount').textContent = String(pendingTickets);
    document.getElementById('entryPendingMeta').textContent =
      `${pendingAttendees} attendee(s) not done`;
  }

  function updateEntryEventBanner(settings, istToday) {
    if (!entryEventStatusBanner) return;
    if (!settings) {
      entryEventStatusBanner.hidden = true;
      return;
    }
    entryEventStatusBanner.hidden = false;
    entryEventStatusBanner.classList.remove('is-live', 'is-past');
    if (istToday && settings.event_date === istToday) {
      entryEventStatusBanner.textContent =
        'Event is live today — approved guests move from "Not done" to "Entry done" as tickets are scanned.';
      entryEventStatusBanner.classList.add('is-live');
    } else if (istToday && settings.event_date < istToday) {
      entryEventStatusBanner.textContent =
        `Event date (${settings.event_date}) has passed — showing final recorded entry status.`;
      entryEventStatusBanner.classList.add('is-past');
    } else {
      entryEventStatusBanner.textContent =
        `Event scheduled for ${settings.event_date} — all approved guests appear below and update live once gate check-in starts.`;
    }
  }

  function buildEntryCard(entry) {
    const isDone = entry.ticket_status === 'used';
    const card = document.createElement('article');
    card.className = `entry-card ${isDone ? 'is-done' : 'is-pending'}`;

    const guestCol = document.createElement('div');
    guestCol.append(
      makeTextElement('h3', entry.customer_name || 'Guest', 'entry-guest-name'),
      makeTextElement(
        'p',
        [entry.customer_phone, entry.customer_email].filter(Boolean).join(' · '),
        'entry-guest-meta'
      )
    );

    const ticketCol = document.createElement('div');
    ticketCol.className = 'entry-ticket-meta';
    const codeLine = document.createElement('span');
    codeLine.append(
      document.createTextNode('Ticket: '),
      makeTextElement('strong', entry.ticket_code || '—')
    );
    const pkgLine = document.createElement('span');
    const admitsLabel = entry.party_size === 1 ? '1 person' : `${entry.party_size} people`;
    pkgLine.append(
      document.createTextNode(`${entry.package_name || entry.package_key} · ${admitsLabel} · `),
      makeTextElement('strong', entry.booking_reference || '—')
    );
    ticketCol.append(codeLine, pkgLine);

    const stateCol = document.createElement('div');
    stateCol.className = 'entry-state-col';
    stateCol.append(
      makeTextElement(
        'span',
        isDone ? 'Entry done' : 'Not done',
        `entry-badge ${isDone ? 'is-done' : 'is-pending'}`
      )
    );
    if (isDone && entry.used_at) {
      const scanTime = new Date(entry.used_at).toLocaleString();
      stateCol.append(
        makeTextElement(
          'span',
          entry.used_by_email ? `${scanTime} · ${entry.used_by_email}` : scanTime,
          'entry-time'
        )
      );
    } else {
      stateCol.append(makeTextElement('span', 'Awaiting gate scan', 'entry-time'));
    }

    card.append(guestCol, ticketCol, stateCol);
    return card;
  }

  function applyEntryFilters() {
    if (!entryList) return;
    const query = (entrySearch?.value || '').trim().toLowerCase();
    const filtered = loadedEntries.filter((entry) => {
      if (entryFilter === 'done' && entry.ticket_status !== 'used') return false;
      if (entryFilter === 'not_done' && entry.ticket_status !== 'valid') return false;
      if (!query) return true;
      const haystack = [
        entry.customer_name,
        entry.customer_phone,
        entry.customer_email,
        entry.booking_reference,
        entry.ticket_code,
        entry.package_name,
        entry.package_key,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
    entryList.replaceChildren();
    if (!filtered.length) {
      const emptyText = loadedEntries.length
        ? 'No approved guests match your current entry filter or search.'
        : 'No approved guests with issued tickets yet for this event.';
      entryList.append(makeTextElement('p', emptyText, 'booking-empty'));
      return;
    }
    filtered.forEach((entry) => entryList.append(buildEntryCard(entry)));
  }

  function openDeleteEventModal() {
    if (!currentSettings || !selectedEventKey) return;
    pendingDelete = { type: 'event' };
    deleteEventModalTitle.textContent = `Delete "${currentSettings.event_name}"?`;
    deleteEventModalMeta.textContent =
      `Event slug: ${currentSettings.event_key} · Date: ${currentSettings.event_date}`;
    const totalBookings =
      Number(currentTotals.pending || 0) +
      Number(currentTotals.approved || 0) +
      Number(currentTotals.rejected || 0);
    deleteEventModalWarning.textContent = totalBookings > 0
      ? `This event has ${totalBookings} booking(s) (${currentTotals.pending} pending, ${currentTotals.approved} approved, ${currentTotals.rejected} rejected). Deleting it will permanently remove all packages, bookings, issued QR tickets, and uploaded images. This cannot be undone.`
      : 'Deleting this event will permanently remove all its ticket packages and uploaded images. This cannot be undone.';
    confirmDeleteEvent.disabled = false;
    confirmDeleteEvent.textContent = 'Delete event';
    cancelDeleteEvent.disabled = false;
    deleteEventModal.hidden = false;
    cancelDeleteEvent.focus();
  }

  function openDeleteBookingModal(booking) {
    if (!booking?.id) return;
    pendingDelete = { type: 'booking', booking };
    deleteEventModalTitle.textContent = `Delete booking "${booking.booking_reference}"?`;
    deleteEventModalMeta.textContent =
      `Customer: ${booking.customer_name || 'Guest'} · Status: ${String(booking.status || '').toUpperCase()} · ₹${Number(booking.total_amount_inr || 0).toLocaleString('en-IN')}`;
    const ticketCount = Array.isArray(booking.tickets) ? booking.tickets.length : 0;
    deleteEventModalWarning.textContent = ticketCount > 0
      ? `This will permanently delete the booking, its payment screenshot, and ${ticketCount} issued QR ticket(s). Those tickets will immediately stop working at the gate. This cannot be undone.`
      : 'This will permanently delete this booking and its payment screenshot. This cannot be undone.';
    confirmDeleteEvent.disabled = false;
    confirmDeleteEvent.textContent = 'Delete booking';
    cancelDeleteEvent.disabled = false;
    deleteEventModal.hidden = false;
    cancelDeleteEvent.focus();
  }

  function closeDeleteEventModal(force = false) {
    if (isDeletingEvent && !force) return;
    pendingDelete = null;
    deleteEventModal.hidden = true;
  }

  async function executeDeleteEvent() {
    if (!pendingDelete || isDeletingEvent) return;
    const target = pendingDelete;
    isDeletingEvent = true;
    confirmDeleteEvent.disabled = true;
    cancelDeleteEvent.disabled = true;
    confirmDeleteEvent.textContent = 'Deleting…';
    try {
      if (target.type === 'booking') {
        const booking = target.booking;
        await api('admin-bookings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'deleteBooking', bookingId: booking.id }),
        });
        closeDeleteEventModal(true);
        await loadDashboard();
        showMessage(adminMessage, `Deleted booking ${booking.booking_reference}.`);
        return;
      }

      if (!selectedEventKey) {
        closeDeleteEventModal(true);
        return;
      }
      const deletedKey = selectedEventKey;
      const deletedName = currentSettings?.event_name || deletedKey;
      await api('admin-bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'deleteEvent', eventKey: deletedKey }),
      });
      closeDeleteEventModal(true);
      selectedEventKey = '';
      currentSettings = null;
      bookingOffset = 0;
      loadedBookings = [];
      loadedEntries = [];
      await loadDashboard();
      if (!currentSettings) {
        bookingList.replaceChildren(makeTextElement('p', 'No events yet. Click "+ New event" to create one.', 'booking-empty'));
        entryList?.replaceChildren(makeTextElement('p', 'No events yet.', 'booking-empty'));
        document.getElementById('capacitySummary').textContent = 'No events configured yet.';
        document.getElementById('pendingTotal').textContent = '0';
        document.getElementById('pendingTabBadge').textContent = '0';
        document.getElementById('approvedTotal').textContent = '0';
        document.getElementById('rejectedTotal').textContent = '0';
        updateEntrySummary({});
        updateEntryEventBanner(null, '');
        packageList.replaceChildren();
        eventSelect.disabled = true;
        if (viewLiveEventLink) viewLiveEventLink.href = 'index.html';
      }
      showMessage(adminMessage, `Deleted event "${deletedName}".`);
    } catch (error) {
      closeDeleteEventModal(true);
      showMessage(
        adminMessage,
        error instanceof Error ? error.message : 'Could not complete deletion.',
        true
      );
    } finally {
      isDeletingEvent = false;
      confirmDeleteEvent.disabled = false;
      cancelDeleteEvent.disabled = false;
      confirmDeleteEvent.textContent = target.type === 'booking' ? 'Delete booking' : 'Delete event';
    }
  }

  function showMessage(element, message, isError = false) {
    if (!element) return;
    element.textContent = message;
    element.hidden = false;
    element.classList.toggle('denied', isError);
  }

  function makeTextElement(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function isValidPackagePaymentUrl(value) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (!trimmed || /\s/.test(trimmed)) return false;
    try {
      const url = new URL(trimmed);
      if (url.protocol === 'https:') {
        return Boolean(url.hostname) && !url.username && !url.password;
      }
      if (url.protocol === 'upi:') {
        const pa = (url.searchParams.get('pa') || '').trim();
        return (
          url.hostname.toLowerCase() === 'pay' &&
          !url.username &&
          !url.password &&
          /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(pa)
        );
      }
      return false;
    } catch {
      return false;
    }
  }

  function addPackageRow(ticketPackage = {}) {
    const row = document.createElement('div');
    row.className = 'admin-package-row';
    const rowId = crypto.randomUUID();

    function addInput(labelText, type, value, suffix, options = {}) {
      const field = document.createElement('div');
      field.className = 'field';
      const inputId = `package-${rowId}-${suffix}`;
      const label = makeTextElement('label', labelText);
      label.htmlFor = inputId;
      const input = document.createElement(type === 'select' ? 'select' : 'input');
      input.id = inputId;
      input.dataset.packageField = suffix;
      if (type !== 'select') input.type = type;
      if (suffix === 'key') input.maxLength = 60;
      if (suffix === 'name') input.maxLength = 100;
      if (['key', 'name', 'price'].includes(suffix)) input.required = true;
      if (type === 'select') {
        [
          ['1', '1 person'],
          ['2', '2 people'],
        ].forEach(([optionValue, optionLabel]) => {
          const option = document.createElement('option');
          option.value = optionValue;
          option.textContent = optionLabel;
          input.append(option);
        });
      }
      if (type === 'number') {
        input.min = '1';
        input.max = '10000000';
        input.step = '1';
      }
      if (options.maxLength) input.maxLength = options.maxLength;
      if (options.inputMode) input.inputMode = options.inputMode;
      if (options.placeholder) input.placeholder = options.placeholder;
      input.value = String(value ?? options.defaultValue ?? '');
      field.append(label, input);
      if (options.helpText) field.append(makeTextElement('small', options.helpText));
      row.append(field);
      return input;
    }

    addInput('Package key *', 'text', ticketPackage.package_key, 'key', { defaultValue: '' });
    addInput('Display name *', 'text', ticketPackage.display_name, 'name', { defaultValue: '' });
    addInput('Price in INR *', 'number', ticketPackage.price_inr, 'price', { defaultValue: '' });
    addInput('Admits *', 'select', ticketPackage.party_size, 'partySize', { defaultValue: '1' });
    const paymentInput = addInput(
      'Payment / UPI link (https:// or upi://pay?...)',
      'text',
      ticketPackage.payment_url,
      'paymentUrl',
      {
        defaultValue: '',
        maxLength: 2048,
        inputMode: 'url',
        placeholder: 'https://... or upi://pay?pa=name@upi&pn=Name&am=899&cu=INR',
        helpText: 'Shown as a clickable pay button during checkout. Supports HTTPS links and UPI deep links.',
      }
    );

    const qrBox = document.createElement('div');
    qrBox.className = 'admin-package-qr-box';

    const qrControls = document.createElement('div');
    qrControls.className = 'admin-package-qr-controls';
    const qrFileId = `package-${rowId}-paymentQrFile`;
    const qrLabel = makeTextElement('label', 'Payment QR code image (for this package)');
    qrLabel.htmlFor = qrFileId;
    const qrFileInput = document.createElement('input');
    qrFileInput.id = qrFileId;
    qrFileInput.type = 'file';
    qrFileInput.accept = 'image/jpeg,image/png';
    qrFileInput.dataset.packageField = 'paymentQrFile';
    const qrHelp = makeTextElement(
      'small',
      'Upload a unique JPG or PNG QR image (max 8 MB). Customers see it right next to the UPI link when purchasing this package.'
    );
    const qrUrlInput = document.createElement('input');
    qrUrlInput.type = 'hidden';
    qrUrlInput.dataset.packageField = 'paymentQrUrl';
    qrUrlInput.value = String(ticketPackage.payment_qr_url || '');
    qrControls.append(qrLabel, qrFileInput, qrHelp, qrUrlInput);

    const qrPreviewWrap = document.createElement('div');
    qrPreviewWrap.className = 'admin-package-qr-preview-wrap';
    const qrPreview = document.createElement('img');
    qrPreview.className = 'admin-package-qr-thumb';
    qrPreview.alt = 'Package payment QR preview';
    const qrRemove = document.createElement('button');
    qrRemove.type = 'button';
    qrRemove.className = 'btn btn-outline admin-package-qr-remove';
    qrRemove.textContent = 'Remove QR';
    qrPreviewWrap.append(qrPreview, qrRemove);
    qrBox.append(qrControls, qrPreviewWrap);
    row.append(qrBox);

    const footer = document.createElement('div');
    footer.className = 'admin-package-footer';
    const linkBadge = makeTextElement('span', '', 'package-link-badge');

    const syncQrPreview = () => {
      const hasSavedQr = Boolean(qrUrlInput.value.trim());
      const hasPendingQr = Boolean(qrFileInput.files?.[0]);
      const hasAnyQr = hasSavedQr || hasPendingQr;
      if (!hasPendingQr) {
        if (qrPreview.dataset.objectUrl) {
          URL.revokeObjectURL(qrPreview.dataset.objectUrl);
          delete qrPreview.dataset.objectUrl;
        }
        qrPreview.src = hasSavedQr ? qrUrlInput.value.trim() : '';
      }
      qrPreview.hidden = !hasAnyQr;
      qrRemove.hidden = !hasAnyQr;
    };

    const syncBadge = () => {
      const rawUrl = paymentInput.value.trim();
      const hasLink = isValidPackagePaymentUrl(rawUrl);
      const isUpi = hasLink && /^upi:/i.test(rawUrl);
      const hasQr = Boolean(qrUrlInput.value.trim() || qrFileInput.files?.[0]);
      if (hasLink && hasQr) {
        linkBadge.textContent = isUpi ? 'UPI link + QR ready' : 'Link + QR ready';
      } else if (hasLink) {
        linkBadge.textContent = isUpi ? 'UPI link ready (add QR optionally)' : 'Payment link ready (add QR optionally)';
      } else if (hasQr) {
        linkBadge.textContent = 'QR ready (add UPI link optionally)';
      } else {
        linkBadge.textContent = 'Missing payment/UPI link or QR';
      }
      linkBadge.classList.toggle('is-ok', hasLink || hasQr);
    };

    qrFileInput.addEventListener('change', () => {
      const file = qrFileInput.files?.[0];
      if (!file) {
        syncQrPreview();
        syncBadge();
        return;
      }
      if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 8 * 1024 * 1024) {
        showMessage(adminMessage, 'Package QR image must be a JPG or PNG no larger than 8 MB.', true);
        qrFileInput.value = '';
        syncQrPreview();
        syncBadge();
        return;
      }
      if (qrPreview.dataset.objectUrl) URL.revokeObjectURL(qrPreview.dataset.objectUrl);
      qrPreview.dataset.objectUrl = URL.createObjectURL(file);
      qrPreview.src = qrPreview.dataset.objectUrl;
      qrPreview.hidden = false;
      qrRemove.hidden = false;
      syncBadge();
    });

    qrRemove.addEventListener('click', () => {
      if (qrPreview.dataset.objectUrl) {
        URL.revokeObjectURL(qrPreview.dataset.objectUrl);
        delete qrPreview.dataset.objectUrl;
      }
      qrFileInput.value = '';
      qrUrlInput.value = '';
      syncQrPreview();
      syncBadge();
    });

    syncQrPreview();
    syncBadge();
    paymentInput.addEventListener('input', syncBadge);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-outline btn-sm package-remove';
    remove.textContent = 'Remove package';
    remove.addEventListener('click', () => {
      if (qrPreview.dataset.objectUrl) {
        URL.revokeObjectURL(qrPreview.dataset.objectUrl);
        delete qrPreview.dataset.objectUrl;
      }
      row.remove();
    });
    footer.append(linkBadge, remove);
    row.append(footer);
    packageList.append(row);
  }

  function renderPackageRows(packages) {
    packageList.replaceChildren();
    packages.forEach((ticketPackage) => addPackageRow(ticketPackage));
  }

  async function signOutServer() {
    try {
      await fetch('/api/admin-auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
    } catch {
      // Clear local UI state even if network logout fails.
    }
  }

  async function resetToLogin(message, isError = false) {
    await stopScanner();
    closeDeleteEventModal(true);
    currentUser = null;
    selectedEventKey = '';
    currentSettings = null;
    currentTotals = { pending: 0, approved: 0, rejected: 0 };
    currentAdminRole = '';
    bookingOffset = 0;
    loadedBookings = [];
    loadedEntries = [];
    statusFilter = 'all';
    entryFilter = 'all';
    if (bookingSearch) bookingSearch.value = '';
    if (entrySearch) entrySearch.value = '';
    document.querySelectorAll('.booking-filter-btn:not(.entry-filter-btn)').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.statusFilter === 'all');
    });
    document.querySelectorAll('.entry-filter-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.entryFilter === 'all');
    });
    document.getElementById('pendingTabBadge').textContent = '0';
    updateEntrySummary({});
    updateEntryEventBanner(null, '');
    if (deleteEventButton) deleteEventButton.hidden = true;
    switchTab('bookings');
    bookingList.replaceChildren();
    entryList?.replaceChildren();
    packageList.replaceChildren();
    eventSelect.replaceChildren();
    scanResult.hidden = true;
    scanResult.textContent = '';
    document.getElementById('adminIdentity').textContent = '';
    document.getElementById('adminPassword').value = '';
    dashboard.hidden = true;
    loginPanel.hidden = false;
    loginForm.hidden = false;
    if (message) {
      showMessage(loginMessage, message, isError);
    } else {
      loginMessage.hidden = true;
    }
  }

  async function api(endpoint, options = {}) {
    const response = await fetch(`/api/${endpoint}`, {
      credentials: 'same-origin',
      ...options,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || data.message || 'The admin request failed.');
      error.status = response.status;
      if (response.status === 401 || response.status === 403) {
        if (!dashboard.hidden) {
          await resetToLogin(error.message, true);
        }
      }
      throw error;
    }
    return data;
  }

  function addEvidenceLink(container, label, url) {
    if (!url) {
      container.append(makeTextElement('span', `${label}: deleted or unavailable`));
      return;
    }
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `View ${label}`;
    container.append(link);
  }

  function buildBookingCard(booking) {
    const card = document.createElement('article');
    card.className = 'booking-card';

    const header = document.createElement('div');
    header.className = 'booking-card-header';
    const headLeft = document.createElement('div');
    headLeft.className = 'booking-head-left';
    headLeft.append(
      makeTextElement('span', booking.booking_reference, 'booking-reference'),
      makeTextElement('span', booking.status, `booking-status ${booking.status}`)
    );
    const amount = makeTextElement(
      'span',
      `₹${Number(booking.total_amount_inr).toLocaleString('en-IN')}`,
      'booking-amount'
    );
    header.append(headLeft, amount);
    card.append(header);

    const packageData = Array.isArray(booking.ticket_packages)
      ? booking.ticket_packages[0]
      : booking.ticket_packages;
    const packageName = packageData?.display_name || booking.package_key;
    const details = document.createElement('div');
    details.className = 'booking-details';
    [
      ['Customer', booking.customer_name],
      ['Mobile', booking.customer_phone],
      ['Email', booking.customer_email],
      ['Package', `${packageName} × ${booking.quantity}`],
      ['Attendees', String(booking.attendee_count)],
      ['Submitted', new Date(booking.submitted_at).toLocaleString()],
    ].forEach(([label, value]) => {
      const cell = document.createElement('div');
      cell.append(document.createTextNode(label), makeTextElement('strong', value || '—'));
      details.append(cell);
    });
    card.append(details);

    const evidence = document.createElement('div');
    evidence.className = 'booking-evidence';
    if (booking.identityUrl) addEvidenceLink(evidence, 'ID document', booking.identityUrl);
    addEvidenceLink(evidence, 'payment screenshot', booking.paymentUrl);
    if (booking.ticketUrl) addEvidenceLink(evidence, 'issued ticket PDF', booking.ticketUrl);
    card.append(evidence);

    if (Array.isArray(booking.tickets) && booking.tickets.length > 0) {
      const ticketList = document.createElement('div');
      ticketList.className = 'booking-ticket-list';
      booking.tickets.forEach((ticket) => {
        ticketList.append(
          makeTextElement('span', `${ticket.ticket_code} · ${ticket.party_size} attendee(s) · ${ticket.status}`)
        );
      });
      card.append(ticketList);
    }

    const delivery = booking.notification_status || {};
    if (booking.status === 'approved') {
      card.append(
        makeTextElement(
          'p',
          `Ticket delivery — email: ${delivery.email || 'not sent'}; WhatsApp: ${delivery.whatsapp || 'not sent'}`,
          'booking-note'
        )
      );
    }

    const actions = document.createElement('div');
    actions.className = 'booking-actions';
    if (currentAdminRole === 'owner') {
      const removeBooking = document.createElement('button');
      removeBooking.type = 'button';
      removeBooking.className = 'btn-danger-subtle';
      removeBooking.textContent = 'Delete booking';
      removeBooking.addEventListener('click', () => openDeleteBookingModal(booking));
      actions.append(removeBooking);
    }
    if (booking.status === 'pending') {
      const approve = document.createElement('button');
      approve.type = 'button';
      approve.className = 'btn btn-primary btn-sm';
      approve.textContent = 'Approve & issue tickets';
      approve.addEventListener('click', () => approveBooking(booking.id));
      actions.append(approve);

      const reject = document.createElement('button');
      reject.type = 'button';
      reject.className = 'btn btn-outline btn-sm';
      reject.textContent = 'Reject';
      reject.addEventListener('click', () => rejectBooking(booking.id));
      actions.append(reject);
    } else if (booking.status === 'approved') {
      const resend = document.createElement('button');
      resend.type = 'button';
      resend.className = 'btn btn-outline btn-sm';
      resend.textContent = 'Retry WhatsApp & email delivery';
      resend.addEventListener('click', () => resendTicket(booking.id));
      actions.append(resend);
    }
    if (actions.childElementCount) card.append(actions);
    return card;
  }

  async function loadDashboard(append = false, throwOnError = false, silent = false) {
    if (!silent) showMessage(adminMessage, 'Loading booking records…');
    try {
      const offset = append ? bookingOffset : 0;
      const eventQuery = selectedEventKey
        ? `&eventKey=${encodeURIComponent(selectedEventKey)}`
        : '';
      const data = await api(`admin-bookings?offset=${offset}${eventQuery}`, { method: 'GET' });
      currentSettings = data.settings || null;
      currentTotals = data.totals || { pending: 0, approved: 0, rejected: 0 };
      currentAdminRole = data.adminRole || '';
      selectedEventKey = data.settings?.event_key || '';
      document.getElementById('adminIdentity').textContent =
        `${currentUser?.email || 'admin'} · ${data.adminRole}`;
      const ownerCanEdit = data.adminRole === 'owner';
      document.getElementById('tabBtnEvent').hidden = !ownerCanEdit;
      document.getElementById('tabBtnPackages').hidden = !ownerCanEdit;
      if (!ownerCanEdit && (activeTab === 'event' || activeTab === 'packages')) {
        switchTab('bookings');
      }
      document.getElementById('newEventButton').hidden = !ownerCanEdit;
      if (deleteEventButton) deleteEventButton.hidden = !ownerCanEdit || !data.settings;
      document.getElementById('addPackageButton').disabled = !ownerCanEdit || !data.settings;
      document.getElementById('savePackagesButton').disabled = !ownerCanEdit || !data.settings;
      if (viewLiveEventLink) {
        viewLiveEventLink.href = selectedEventKey
          ? `event.html?event=${encodeURIComponent(selectedEventKey)}`
          : 'index.html';
      }
      eventSelect.replaceChildren();
      (data.events || []).forEach((event) => {
        const option = document.createElement('option');
        option.value = event.event_key;
        option.textContent = `${event.event_name} · ${event.event_date}`;
        eventSelect.append(option);
      });
      eventSelect.disabled = data.events.length < 2;
      eventSelect.value = selectedEventKey;
      document.getElementById('adminEventTitle').textContent =
        data.settings?.event_name || 'Create event details';
      if (!data.settings) {
        updateEntrySummary({});
        updateEntryEventBanner(null, '');
        loadedEntries = [];
        applyEntryFilters();
        if (!silent) adminMessage.hidden = true;
        return;
      }
      document.getElementById('pendingTotal').textContent = String(data.totals.pending);
      document.getElementById('pendingTabBadge').textContent = String(data.totals.pending);
      document.getElementById('approvedTotal').textContent = String(data.totals.approved);
      document.getElementById('rejectedTotal').textContent = String(data.totals.rejected);

      const settings = data.settings;
      document.getElementById('eventKey').value = settings.event_key;
      document.getElementById('eventKey').readOnly = true;
      document.getElementById('eventNameInput').value = settings.event_name || '';
      document.getElementById('eventDateInput').value = settings.event_date || '';
      document.getElementById('eventVenueInput').value = settings.venue || '';
      document.getElementById('eventDescriptionInput').value = settings.description || '';
      document.getElementById('eventCapacity').value = settings.capacity_attendees || '';
      document.getElementById('eventLogoUrl').value = settings.brand_logo_url || '';
      document.getElementById('eventArtworkUrl').value = settings.ticket_artwork_url || '';
      document.getElementById('eventBookingsEnabled').checked = settings.bookings_enabled;
      document.getElementById('eventPublished').checked = settings.is_published;
      const logoPreview = document.getElementById('eventLogoPreview');
      logoPreview.src = settings.brand_logo_url || '';
      logoPreview.hidden = !settings.brand_logo_url;
      const artworkPreview = document.getElementById('eventArtworkPreview');
      artworkPreview.src = settings.ticket_artwork_url || '';
      artworkPreview.hidden = !settings.ticket_artwork_url;
      const capacitySummary = document.getElementById('capacitySummary');
      if (settings.capacity_attendees === null) {
        capacitySummary.textContent = data.availability?.bookingOpen
          ? 'Capacity: Unlimited. Bookings are open.'
          : 'Capacity: Unlimited. Sales are paused until the event is published and every active package has a payment/UPI link or QR code.';
      } else if (data.availability) {
        capacitySummary.textContent = `Capacity: ${settings.capacity_attendees} attendees · ${data.availability.availableAttendees} places remain. Pending and approved bookings reserve places.`;
      } else {
        capacitySummary.textContent = `Capacity: ${settings.capacity_attendees} attendees. Sales are paused unless the event is published with package payment options.`;
      }
      renderPackageRows(data.packages || []);

      loadedBookings = append ? [...loadedBookings, ...(data.bookings || [])] : [...(data.bookings || [])];
      applyBookingFilters();
      loadedEntries = Array.isArray(data.entryList) ? data.entryList : [];
      updateEntrySummary(data.entrySummary || {});
      updateEntryEventBanner(settings, data.istToday || '');
      applyEntryFilters();
      bookingOffset = data.nextOffset ?? 0;
      document.getElementById('loadOlderBookings').hidden = data.nextOffset === null;
      if (!silent) adminMessage.hidden = true;
    } catch (error) {
      if (throwOnError) throw error;
      showMessage(
        adminMessage,
        error instanceof Error ? error.message : 'Could not load the dashboard.',
        true
      );
    }
  }

  async function beginAdminSession(user) {
    currentUser = user;
    await loadDashboard(false, true);
    loginMessage.hidden = true;
    loginPanel.hidden = true;
    dashboard.hidden = false;
  }

  async function approveBooking(bookingId) {
    if (!window.confirm('Approve only after independently verifying the payment with the payment provider. Continue?')) {
      return;
    }
    try {
      const result = await api('approve-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId }),
      });
      const delivery = result.notifications || {};
      showMessage(
        adminMessage,
        `Approved and issued ${result.ticketCount} ticket(s). Email: ${delivery.email?.status || 'unknown'}; WhatsApp: ${delivery.whatsapp?.status || 'unknown'}.`
      );
      await loadDashboard();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not approve booking.';
      await loadDashboard();
      showMessage(adminMessage, message, true);
    }
  }

  async function rejectBooking(bookingId) {
    const reason = window.prompt('Reason for rejection (recorded in the audit log):');
    if (reason === null) return;
    try {
      await api('admin-bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', bookingId, reason }),
      });
      showMessage(adminMessage, 'Booking rejected.');
      await loadDashboard();
    } catch (error) {
      showMessage(adminMessage, error instanceof Error ? error.message : 'Could not reject booking.', true);
    }
  }

  async function resendTicket(bookingId) {
    try {
      const result = await api('deliver-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId }),
      });
      showMessage(
        adminMessage,
        `Delivery attempt completed. Email: ${result.notifications.email.status}; WhatsApp: ${result.notifications.whatsapp.status}.`
      );
      await loadDashboard();
    } catch (error) {
      showMessage(adminMessage, error instanceof Error ? error.message : 'Could not resend ticket.', true);
    }
  }

  async function verifyTicket(token) {
    const normalizedToken = token.trim();
    if (!normalizedToken) {
      showMessage(scanResult, 'Scan or enter a ticket QR token first.', true);
      return;
    }
    showMessage(scanResult, 'Checking ticket with the live database…');
    try {
      const result = await api('scan-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: normalizedToken }),
      });
      if (result.result === 'accepted') {
        showMessage(
          scanResult,
          `VALID · Entry permitted for ${result.partySize} attendee(s) · ${result.customerName} · ${result.ticketCode}`
        );
        scanResult.className = 'scan-result accepted';
        void loadDashboard(false, false, true);
      } else if (result.result === 'already_used') {
        showMessage(scanResult, `ALREADY USED · ${result.ticketCode} was scanned previously.`);
        scanResult.className = 'scan-result denied';
        void loadDashboard(false, false, true);
      } else if (result.result === 'event_not_today') {
        showMessage(scanResult, 'TICKET SCANNING IS ONLY OPEN ON THE EVENT DATE.');
        scanResult.className = 'scan-result denied';
      } else {
        showMessage(scanResult, 'INVALID OR UNAPPROVED TICKET · Entry denied.');
        scanResult.className = 'scan-result denied';
      }
      document.getElementById('manualTicketToken').value = '';
    } catch (error) {
      showMessage(
        scanResult,
        error instanceof Error ? `${error.message} — do not admit the ticket offline.` : 'Could not verify ticket.',
        true
      );
      scanResult.className = 'scan-result denied';
    }
  }

  async function stopScanner() {
    if (!scanner) return;
    try {
      await scanner.stop();
    } catch (error) {
      console.error('Could not stop the QR scanner cleanly:', error);
    }
    scanner.clear();
    scanner = null;
    document.getElementById('startScanner').textContent = 'Start camera scanner';
  }

  async function startScanner() {
    if (!window.Html5Qrcode) {
      showMessage(scanResult, 'Camera scanner library did not load. Use a QR scanner keyboard or enter the token.', true);
      return;
    }
    try {
      scanner = new window.Html5Qrcode('qrReader');
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 230, height: 230 } },
        async (decodedText) => {
          await stopScanner();
          await verifyTicket(decodedText);
        },
        () => {}
      );
      document.getElementById('startScanner').textContent = 'Stop camera scanner';
    } catch (error) {
      scanner = null;
      showMessage(
        scanResult,
        error instanceof Error ? `Camera unavailable: ${error.message}` : 'Camera scanner could not start.',
        true
      );
    }
  }

  fetch('/api/admin-auth', { credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) return;
      const data = await response.json();
      if (data?.user) {
        await beginAdminSession(data.user);
      }
    })
    .catch((error) => {
      console.error('Could not check existing admin session:', error);
    });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('adminLoginButton');
    button.disabled = true;
    loginMessage.hidden = true;
    try {
      const response = await fetch('/api/admin-auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          email: document.getElementById('adminEmail').value.trim(),
          password: document.getElementById('adminPassword').value,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.user) {
        throw new Error(data.error || 'Sign-in failed.');
      }
      await beginAdminSession(data.user);
    } catch (error) {
      currentUser = null;
      showMessage(loginMessage, error instanceof Error ? error.message : 'Sign-in failed.', true);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('refreshDashboard').addEventListener('click', () => void loadDashboard());
  document.getElementById('loadOlderBookings').addEventListener('click', () => void loadDashboard(true));
  eventSelect.addEventListener('change', () => {
    selectedEventKey = eventSelect.value;
    bookingOffset = 0;
    void loadDashboard();
  });
  document.getElementById('newEventButton').addEventListener('click', () => {
    selectedEventKey = '';
    currentSettings = null;
    currentTotals = { pending: 0, approved: 0, rejected: 0 };
    if (deleteEventButton) deleteEventButton.hidden = true;
    eventSelect.value = '';
    eventSelect.disabled = true;
    settingsForm.reset();
    document.getElementById('eventKey').readOnly = false;
    document.getElementById('eventLogoUrl').value = '';
    document.getElementById('eventArtworkUrl').value = '';
    document.getElementById('eventLogoFile').value = '';
    document.getElementById('eventArtworkFile').value = '';
    document.getElementById('addPackageButton').disabled = true;
    document.getElementById('savePackagesButton').disabled = true;
    packageList.replaceChildren(
      makeTextElement('p', 'Save the event details before adding ticket packages.')
    );
    ['eventLogoPreview', 'eventArtworkPreview'].forEach((id) => {
      const preview = document.getElementById(id);
      if (preview.dataset.objectUrl) {
        URL.revokeObjectURL(preview.dataset.objectUrl);
        delete preview.dataset.objectUrl;
      }
      preview.hidden = true;
      preview.removeAttribute('src');
    });
    document.getElementById('pendingTotal').textContent = '0';
    document.getElementById('pendingTabBadge').textContent = '0';
    document.getElementById('approvedTotal').textContent = '0';
    document.getElementById('rejectedTotal').textContent = '0';
    document.getElementById('capacitySummary').textContent =
      'Save the event details before adding package payment links.';
    document.getElementById('adminEventTitle').textContent = 'Create event details';
    loadedBookings = [];
    loadedEntries = [];
    bookingList.replaceChildren(makeTextElement('p', 'Save the event details to view its bookings.', 'booking-empty'));
    entryList?.replaceChildren(makeTextElement('p', 'Save the event details to view its entry list.', 'booking-empty'));
    updateEntrySummary({});
    updateEntryEventBanner(null, '');
    document.getElementById('loadOlderBookings').hidden = true;
    switchTab('event');
    showMessage(adminMessage, 'Enter the new event details, save, then add ticket packages and payment links.');
  });
  document.getElementById('adminSignOut').addEventListener('click', async () => {
    await signOutServer();
    await resetToLogin();
  });
  tabButtons.forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  });
  document.querySelectorAll('.booking-filter-btn:not(.entry-filter-btn)').forEach((button) => {
    button.addEventListener('click', () => {
      statusFilter = button.dataset.statusFilter || 'all';
      document.querySelectorAll('.booking-filter-btn:not(.entry-filter-btn)').forEach((btn) => {
        btn.classList.toggle('is-active', btn === button);
      });
      applyBookingFilters();
    });
  });
  document.querySelectorAll('.entry-filter-btn').forEach((button) => {
    button.addEventListener('click', () => {
      entryFilter = button.dataset.entryFilter || 'all';
      document.querySelectorAll('.entry-filter-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn === button);
      });
      applyEntryFilters();
    });
  });
  bookingSearch?.addEventListener('input', applyBookingFilters);
  entrySearch?.addEventListener('input', applyEntryFilters);
  document.getElementById('refreshEntryList')?.addEventListener('click', () => void loadDashboard());
  deleteEventButton?.addEventListener('click', openDeleteEventModal);
  cancelDeleteEvent?.addEventListener('click', () => closeDeleteEventModal());
  confirmDeleteEvent?.addEventListener('click', () => void executeDeleteEvent());
  deleteEventModal?.addEventListener('click', (event) => {
    if (event.target === deleteEventModal) closeDeleteEventModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && deleteEventModal && !deleteEventModal.hidden) {
      closeDeleteEventModal();
    }
  });
  document.getElementById('startScanner').addEventListener('click', () => {
    if (scanner) {
      void stopScanner();
    } else {
      void startScanner();
    }
  });
  document.getElementById('manualScanForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void verifyTicket(document.getElementById('manualTicketToken').value);
  });

  [
    ['eventLogoFile', 'eventLogoPreview', 'Brand logo'],
    ['eventArtworkFile', 'eventArtworkPreview', 'Ticket artwork'],
  ].forEach(([inputId, previewId, label]) => {
    document.getElementById(inputId).addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 8 * 1024 * 1024) {
        showMessage(adminMessage, `${label} must be a JPG or PNG no larger than 8 MB.`, true);
        event.target.value = '';
        return;
      }
      const preview = document.getElementById(previewId);
      if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
      preview.dataset.objectUrl = URL.createObjectURL(file);
      preview.src = preview.dataset.objectUrl;
      preview.hidden = false;
    });
  });

  settingsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById('saveEventSettings');
    saveButton.disabled = true;
    showMessage(adminMessage, 'Saving event settings…');
    try {
      const assets = [
        ['eventLogoFile', 'eventLogoUrl', 'brand-logo'],
        ['eventArtworkFile', 'eventArtworkUrl', 'ticket-artwork'],
      ];
      const eventKey = document.getElementById('eventKey').value.trim();
      for (const [fileId, urlId, kind] of assets) {
        const file = document.getElementById(fileId).files?.[0];
        if (!file) continue;
        const upload = new FormData();
        upload.set('action', 'uploadEventAsset');
        upload.set('kind', kind);
        upload.set('eventKey', eventKey);
        upload.set('asset', file);
        const uploaded = await api('admin-bookings', { method: 'POST', body: upload });
        document.getElementById(urlId).value = uploaded.assetUrl;
      }

      await api('admin-bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'saveEvent',
          eventKey,
          eventName: document.getElementById('eventNameInput').value.trim(),
          eventDate: document.getElementById('eventDateInput').value,
          venue: document.getElementById('eventVenueInput').value.trim(),
          description: document.getElementById('eventDescriptionInput').value.trim(),
          capacity:
            document.getElementById('eventCapacity').value === ''
              ? null
              : Number(document.getElementById('eventCapacity').value),
          bookingsEnabled: document.getElementById('eventBookingsEnabled').checked,
          isPublished: document.getElementById('eventPublished').checked,
          brandLogoUrl: document.getElementById('eventLogoUrl').value.trim(),
          ticketArtworkUrl: document.getElementById('eventArtworkUrl').value.trim(),
        }),
      });
      selectedEventKey = eventKey;
      assets.forEach(([fileId]) => {
        document.getElementById(fileId).value = '';
      });
      showMessage(adminMessage, 'Event details saved.');
      await loadDashboard();
    } catch (error) {
      showMessage(adminMessage, error instanceof Error ? error.message : 'Could not save event settings.', true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById('addPackageButton').addEventListener('click', () => {
    if (packageList.children.length >= 12) {
      showMessage(adminMessage, 'An event can have up to 12 ticket packages.', true);
      return;
    }
    addPackageRow();
  });

  packagesForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selectedEventKey) {
      showMessage(adminMessage, 'Save the event details before saving its packages.', true);
      return;
    }
    const saveButton = document.getElementById('savePackagesButton');
    saveButton.disabled = true;
    showMessage(adminMessage, 'Uploading QR images and saving packages…');
    try {
      const rows = Array.from(packageList.querySelectorAll('.admin-package-row'));
      for (const row of rows) {
        const paymentUrl = row.querySelector('[data-package-field="paymentUrl"]').value.trim();
        if (paymentUrl && !isValidPackagePaymentUrl(paymentUrl)) {
          throw new Error('Payment link must be a valid https:// URL or upi://pay?pa=... link.');
        }
      }
      for (const row of rows) {
        const qrFileInput = row.querySelector('[data-package-field="paymentQrFile"]');
        const qrUrlInput = row.querySelector('[data-package-field="paymentQrUrl"]');
        const file = qrFileInput?.files?.[0];
        if (!file) continue;
        const upload = new FormData();
        upload.set('action', 'uploadEventAsset');
        upload.set('kind', 'package-qr');
        upload.set('eventKey', selectedEventKey);
        upload.set('asset', file);
        const uploaded = await api('admin-bookings', { method: 'POST', body: upload });
        qrUrlInput.value = uploaded.assetUrl;
        qrFileInput.value = '';
      }
      const packages = rows.map((row) => ({
        key: row.querySelector('[data-package-field="key"]').value.trim(),
        name: row.querySelector('[data-package-field="name"]').value.trim(),
        price: Number(row.querySelector('[data-package-field="price"]').value),
        partySize: Number(row.querySelector('[data-package-field="partySize"]').value),
        paymentUrl: row.querySelector('[data-package-field="paymentUrl"]').value.trim(),
        paymentQrUrl: row.querySelector('[data-package-field="paymentQrUrl"]').value.trim(),
      }));
      await api('admin-bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'savePackages', eventKey: selectedEventKey, packages }),
      });
      showMessage(adminMessage, 'Ticket packages, payment links, and QR codes saved.');
      await loadDashboard();
    } catch (error) {
      showMessage(adminMessage, error instanceof Error ? error.message : 'Could not save ticket packages.', true);
    } finally {
      saveButton.disabled = false;
    }
  });
})();
