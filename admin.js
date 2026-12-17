(() => {
  const config = window.EVENT_SUPABASE_CONFIG || {};
  const loginPanel = document.getElementById('adminLoginPanel');
  const dashboard = document.getElementById('adminDashboard');
  const loginForm = document.getElementById('adminLoginForm');
  const mfaForm = document.getElementById('mfaForm');
  const loginMessage = document.getElementById('adminLoginMessage');
  const adminMessage = document.getElementById('adminMessage');
  const bookingList = document.getElementById('bookingList');
  const settingsForm = document.getElementById('eventSettingsForm');
  const packagesForm = document.getElementById('packagesForm');
  const packageList = document.getElementById('adminPackageList');
  const eventSelect = document.getElementById('adminEventSelect');
  const scanResult = document.getElementById('scanResult');
  let supabaseClient = null;
  let currentSession = null;
  let scanner = null;
  let bookingOffset = 0;
  let selectedEventKey = '';
  let pendingMfaChallenge = null;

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
      if (type === 'url') input.maxLength = 2048;
      if (type === 'url') input.pattern = 'https://.*';
      input.value = String(value ?? options.defaultValue ?? '');
      field.append(label, input);
      row.append(field);
      return input;
    }

    addInput('Package key *', 'text', ticketPackage.package_key, 'key', { defaultValue: '' });
    addInput('Display name *', 'text', ticketPackage.display_name, 'name', { defaultValue: '' });
    addInput('Price in INR *', 'number', ticketPackage.price_inr, 'price', { defaultValue: '' });
    addInput('Admits *', 'select', ticketPackage.party_size, 'partySize', { defaultValue: '1' });
    addInput('Hosted payment URL (required to open sales)', 'url', ticketPackage.payment_url, 'paymentUrl', { defaultValue: '' });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-outline btn-sm package-remove';
    remove.textContent = 'Remove package';
    remove.addEventListener('click', () => row.remove());
    row.append(remove);
    packageList.append(row);
  }

  function renderPackageRows(packages) {
    packageList.replaceChildren();
    packages.forEach((ticketPackage) => addPackageRow(ticketPackage));
  }

  async function api(endpoint, options = {}) {
    if (!currentSession?.access_token) throw new Error('Your session expired. Please sign in again.');
    const headers = new Headers(options.headers || {});
    headers.set('apikey', config.anonKey);
    headers.set('Authorization', `Bearer ${currentSession.access_token}`);
    const response = await fetch(`${config.url.replace(/\/$/, '')}/functions/v1/${endpoint}`, {
      ...options,
      headers,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The admin request failed.');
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
    header.append(
      makeTextElement('span', booking.booking_reference, 'booking-reference'),
      makeTextElement('span', booking.status, `booking-status ${booking.status}`)
    );
    card.append(header);

    const packageData = Array.isArray(booking.ticket_packages)
      ? booking.ticket_packages[0]
      : booking.ticket_packages;
    const packageName = packageData?.display_name || booking.package_key;
    const details = document.createElement('div');
    details.className = 'booking-details';
    [
      `Customer: ${booking.customer_name}`,
      `Mobile: ${booking.customer_phone}`,
      `Email: ${booking.customer_email}`,
      `Package: ${packageName} × ${booking.quantity}`,
      `Attendees: ${booking.attendee_count}`,
      `Amount: ₹${Number(booking.total_amount_inr).toLocaleString('en-IN')}`,
      `Submitted: ${new Date(booking.submitted_at).toLocaleString()}`,
      `Payment: verify the transaction in the provider account`,
    ].forEach((detail) => details.append(makeTextElement('span', detail)));
    card.append(details);

    const evidence = document.createElement('div');
    evidence.className = 'booking-evidence';
    addEvidenceLink(evidence, 'ID document', booking.identityUrl);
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

  async function loadDashboard(append = false) {
    showMessage(adminMessage, 'Loading booking records…');
    try {
      const offset = append ? bookingOffset : 0;
      const eventQuery = selectedEventKey
        ? `&eventKey=${encodeURIComponent(selectedEventKey)}`
        : '';
      const data = await api(`admin-bookings?offset=${offset}${eventQuery}`, { method: 'GET' });
      selectedEventKey = data.settings?.event_key || '';
      document.getElementById('adminIdentity').textContent =
        `${currentSession.user.email} · ${data.adminRole}`;
      const ownerCanEdit = data.adminRole === 'owner';
      settingsForm.closest('.admin-card').hidden = !ownerCanEdit;
      document.getElementById('packageSettingsCard').hidden = !ownerCanEdit;
      document.getElementById('newEventButton').hidden = !ownerCanEdit;
      document.getElementById('addPackageButton').disabled = !ownerCanEdit || !data.settings;
      document.getElementById('savePackagesButton').disabled = !ownerCanEdit || !data.settings;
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
        adminMessage.hidden = true;
        return;
      }
      document.getElementById('pendingTotal').textContent = String(data.totals.pending);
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
      document.getElementById('capacitySummary').textContent = data.availability
        ? `Capacity: ${settings.capacity_attendees} attendees · ${data.availability.availableAttendees} places remain. Pending and approved bookings reserve places.`
        : `Capacity: ${settings.capacity_attendees || 'not set'} attendees. Sales are paused unless the event is published with package payment links.`;
      renderPackageRows(data.packages || []);

      if (!append) bookingList.replaceChildren();
      if (!data.bookings.length && !append) {
        bookingList.append(makeTextElement('p', 'No bookings have been submitted yet.'));
      } else {
        data.bookings.forEach((booking) => bookingList.append(buildBookingCard(booking)));
      }
      bookingOffset = data.nextOffset ?? 0;
      document.getElementById('loadOlderBookings').hidden = data.nextOffset === null;
      adminMessage.hidden = true;
    } catch (error) {
      showMessage(
        adminMessage,
        error instanceof Error ? error.message : 'Could not load the dashboard.',
        true
      );
    }
  }

  async function beginAdminSession(session) {
    const { data: assurance, error: assuranceError } =
      await supabaseClient.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError) throw new Error('Could not verify admin multi-factor authentication.');

    if (assurance.currentLevel === 'aal2') {
      currentSession = session;
      loginPanel.hidden = true;
      dashboard.hidden = false;
      await loadDashboard();
      return;
    }

    const { data: factors, error: factorsError } = await supabaseClient.auth.mfa.listFactors();
    if (factorsError) throw new Error('Could not load the admin authenticator factor.');
    let factor = factors.totp.find((candidate) => candidate.status === 'verified');
    let enrollment = null;
    if (!factor) {
      const unfinishedFactor = factors.totp.find((candidate) => candidate.status === 'unverified');
      if (unfinishedFactor) {
        const { error: removeError } = await supabaseClient.auth.mfa.unenroll({
          factorId: unfinishedFactor.id,
        });
        if (removeError) throw new Error('Could not restart authenticator enrollment. Contact the event owner.');
      }
      const { data: newFactor, error: enrollError } = await supabaseClient.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Brothers Event admin authenticator',
      });
      if (enrollError || !newFactor?.totp?.qr_code || !newFactor.totp.secret) {
        throw new Error('Could not set up an authenticator for this admin account.');
      }
      factor = { id: newFactor.id };
      enrollment = newFactor.totp;
    }
    const { data: challenge, error: challengeError } = await supabaseClient.auth.mfa.challenge({
      factorId: factor.id,
    });
    if (challengeError || !challenge) {
      throw new Error('Could not start the authenticator challenge.');
    }

    currentSession = session;
    pendingMfaChallenge = { factorId: factor.id, challengeId: challenge.id };
    loginForm.hidden = true;
    mfaForm.hidden = false;
    const enrollmentPanel = document.getElementById('mfaEnrollment');
    enrollmentPanel.hidden = !enrollment;
    if (enrollment) {
      document.getElementById('mfaQrCode').src =
        `data:image/svg+xml;utf8,${encodeURIComponent(enrollment.qr_code)}`;
      document.getElementById('mfaSetupSecret').textContent = enrollment.secret;
    }
    showMessage(
      loginMessage,
      enrollment
        ? 'Scan the setup code, then enter the authenticator code.'
        : 'Enter the six-digit code from your authenticator app.'
    );
    document.getElementById('mfaCode').focus();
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
      } else if (result.result === 'already_used') {
        showMessage(scanResult, `ALREADY USED · ${result.ticketCode} was scanned previously.`);
        scanResult.className = 'scan-result denied';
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
      document.getElementById('startScanner').textContent = 'Scanner running';
    } catch (error) {
      scanner = null;
      showMessage(
        scanResult,
        error instanceof Error ? `Camera unavailable: ${error.message}` : 'Camera scanner could not start.',
        true
      );
    }
  }

  if (!config.url || !config.anonKey || !window.supabase?.createClient) {
    showMessage(loginMessage, 'Admin service is not configured. See the secure setup guide.', true);
    document.getElementById('adminLoginButton').disabled = true;
  } else {
    supabaseClient = window.supabase.createClient(config.url, config.anonKey);
    supabaseClient.auth.getSession().then(({ data, error }) => {
      if (error) {
        showMessage(loginMessage, 'Could not restore the admin session. Please sign in again.', true);
        return;
      }
      if (data.session) {
        void beginAdminSession(data.session).catch(async (sessionError) => {
          await supabaseClient.auth.signOut();
          showMessage(
            loginMessage,
            sessionError instanceof Error ? sessionError.message : 'Admin sign-in could not be completed.',
            true
          );
        });
      }
    });
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!supabaseClient) return;
    const button = document.getElementById('adminLoginButton');
    button.disabled = true;
    try {
      const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: document.getElementById('adminEmail').value.trim(),
        password: document.getElementById('adminPassword').value,
      });
      if (error || !data.session) throw new Error('Sign-in failed. Check your credentials and invited admin access.');
      await beginAdminSession(data.session);
    } catch (error) {
      showMessage(loginMessage, error instanceof Error ? error.message : 'Sign-in failed.', true);
    } finally {
      button.disabled = false;
    }
  });

  mfaForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!pendingMfaChallenge) {
      showMessage(loginMessage, 'The authenticator challenge expired. Sign in again.', true);
      return;
    }
    const button = document.getElementById('mfaVerifyButton');
    button.disabled = true;
    try {
      const { data, error } = await supabaseClient.auth.mfa.verify({
        factorId: pendingMfaChallenge.factorId,
        challengeId: pendingMfaChallenge.challengeId,
        code: document.getElementById('mfaCode').value.trim(),
      });
      if (error || !data.session) throw new Error('Authenticator verification failed. Check the code and retry.');
      const { data: assurance, error: assuranceError } =
        await supabaseClient.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assuranceError || assurance.currentLevel !== 'aal2') {
        throw new Error('Multi-factor verification did not reach the required assurance level.');
      }
      pendingMfaChallenge = null;
      currentSession = data.session;
      document.getElementById('mfaEnrollment').hidden = true;
      loginPanel.hidden = true;
      dashboard.hidden = false;
      await loadDashboard();
    } catch (error) {
      showMessage(loginMessage, error instanceof Error ? error.message : 'Authenticator verification failed.', true);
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
    eventSelect.value = '';
    eventSelect.disabled = true;
    settingsForm.reset();
    document.getElementById('eventKey').readOnly = false;
    document.getElementById('addPackageButton').disabled = true;
    document.getElementById('savePackagesButton').disabled = true;
    packageList.replaceChildren(
      makeTextElement('p', 'Save the event details before adding ticket packages.')
    );
    ['eventLogoPreview', 'eventArtworkPreview'].forEach((id) => {
      const preview = document.getElementById(id);
      preview.hidden = true;
      preview.removeAttribute('src');
    });
    document.getElementById('pendingTotal').textContent = '0';
    document.getElementById('approvedTotal').textContent = '0';
    document.getElementById('rejectedTotal').textContent = '0';
    document.getElementById('capacitySummary').textContent =
      'Save the event details before adding package payment links.';
    document.getElementById('adminEventTitle').textContent = 'Create event details';
    bookingList.replaceChildren(makeTextElement('p', 'Save the event details to view its bookings.'));
    document.getElementById('loadOlderBookings').hidden = true;
    showMessage(adminMessage, 'Enter the new event details, save, then add ticket packages and payment links.');
  });
  document.getElementById('adminSignOut').addEventListener('click', async () => {
    await stopScanner();
    await supabaseClient?.auth.signOut();
    currentSession = null;
    pendingMfaChallenge = null;
    dashboard.hidden = true;
    loginPanel.hidden = false;
    mfaForm.hidden = true;
    document.getElementById('mfaEnrollment').hidden = true;
    loginForm.hidden = false;
  });
  document.getElementById('startScanner').addEventListener('click', () => void startScanner());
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
    showMessage(adminMessage, 'Saving package details and payment links…');
    try {
      const packages = Array.from(packageList.querySelectorAll('.admin-package-row'), (row) => ({
        key: row.querySelector('[data-package-field="key"]').value.trim(),
        name: row.querySelector('[data-package-field="name"]').value.trim(),
        price: Number(row.querySelector('[data-package-field="price"]').value),
        partySize: Number(row.querySelector('[data-package-field="partySize"]').value),
        paymentUrl: row.querySelector('[data-package-field="paymentUrl"]').value.trim(),
      }));
      await api('admin-bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'savePackages', eventKey: selectedEventKey, packages }),
      });
      showMessage(adminMessage, 'Ticket packages and payment links saved.');
      await loadDashboard();
    } catch (error) {
      showMessage(adminMessage, error instanceof Error ? error.message : 'Could not save ticket packages.', true);
    } finally {
      saveButton.disabled = false;
    }
  });
})();
