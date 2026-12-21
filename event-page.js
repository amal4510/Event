(() => {
  const query = new URLSearchParams(window.location.search);
  const eventKey = query.get('event') || '';
  const pageMessage = document.getElementById('eventPageMessage');
  const pageContent = document.getElementById('eventPageContent');
  const packageGrid = document.getElementById('eventPackages');
  const cottageCard = document.getElementById('nyeVipCard');
  const bookingForm = document.getElementById('eventBookingForm');
  const bookingSubmit = document.getElementById('bookingSubmit');
  const bookingMessage = document.getElementById('bookingMessage');
  const bookingConfigNotice = document.getElementById('bookingConfigNotice');
  const bookingDetailsStep = document.getElementById('bookingDetailsStep');
  const bookingContinue = document.getElementById('bookingContinue');
  const bookingBack = document.getElementById('bookingBack');
  const paymentLink = document.getElementById('eventPaymentLink');
  const paymentDivider = document.getElementById('eventPaymentDivider');
  const paymentQrBox = document.getElementById('eventPaymentQrBox');
  const paymentQrImage = document.getElementById('eventPaymentQrImage');
  const paymentQrCaption = document.getElementById('eventPaymentQrCaption');
  const paymentQrOpen = document.getElementById('eventPaymentQrOpen');
  const paymentPanel = document.getElementById('eventPaymentPanel');
  const packageKeyInput = document.getElementById('bookingPackageKey');
  const bookingTotal = document.getElementById('bookingTotal');
  const paymentProofInput = document.getElementById('paymentProof');
  const bookingConsent = document.getElementById('bookingConsent');
  const revealObserver =
    'IntersectionObserver' in window &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? new IntersectionObserver(
          (entries, observer) => {
            entries.forEach((entry) => {
              if (!entry.isIntersecting) return;
              entry.target.classList.add('is-visible');
              observer.unobserve(entry.target);
            });
          },
          { threshold: 0.12, rootMargin: '0px 0px -24px 0px' }
        )
      : null;
  let bookingOpen = false;
  let availableAttendees = null;
  let selectedPackage = null;

  const fallbackEvents = {
    'nye-2027': {
      eventKey: 'nye-2027',
      eventName: 'New Year Eve 2027',
      eventDate: '2026-12-31',
      venue: 'Sayli Resort, Boisar',
      description: 'Celebrate, dine, dance and count down to 2027 with Brothers Event & Art.',
      bookingOpen: false,
      packages: [
        { key: 'single-entry', name: 'Single Entry', price: 899, partySize: 1 },
        { key: 'single-starters', name: 'Single + Starters', price: 1199, partySize: 1 },
        { key: 'couple-entry', name: 'Couple Entry', price: 1699, partySize: 2 },
        { key: 'couple-starters', name: 'Couple + Starters', price: 2027, partySize: 2 },
        { key: 'vip-cottage', name: 'Private cottage package', price: 5999, partySize: 2 },
      ],
    },
  };

  function showMessage(text, isError = false) {
    bookingMessage.textContent = text;
    bookingMessage.classList.toggle('denied', isError);
    bookingMessage.hidden = false;
  }

  function formatDate(value) {
    const date = new Date(`${value}T00:00:00.000Z`);
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  }

  function formatPrice(value) {
    return `₹${value.toLocaleString('en-IN')}`;
  }

  function observeRevealElements(root) {
    if (!revealObserver) return;
    root.classList.add('event-motion-enabled');
    root
      .querySelectorAll(
        '.event-hero-copy > *, .event-highlight, .ticket-package-card, .vip-cottage-card, ' +
          '.event-cottage-intro, .event-cottage-photo, .event-cottage-inclusions, ' +
          '.event-dining-content, .event-facilities-section .event-section-heading, ' +
          '.event-facilities-grid > div, .event-flow-list > li, .event-booking-cta-inner > *, ' +
          '.event-venue-copy, .event-map-frame, .event-payment-panel, .event-booking-panel, ' +
          '.event-footer-inner > *'
      )
      .forEach((element) => {
        element.classList.add('event-reveal');
        revealObserver.observe(element);
      });
  }

  function validPaymentUrl(value) {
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

  function validPaymentQrUrl(value) {
    return (
      typeof value === 'string' &&
      /^\/api\/asset\?key=[a-z0-9-]+\/[a-z0-9-]+\.(jpg|png)$/.test(value)
    );
  }

  function isUpiLink(value) {
    try {
      return new URL(value).protocol === 'upi:';
    } catch {
      return false;
    }
  }

  function resetPaymentDisplay() {
    paymentLink.hidden = true;
    paymentLink.removeAttribute('href');
    paymentLink.setAttribute('target', '_blank');
    paymentLink.setAttribute('rel', 'noopener noreferrer');
    paymentDivider.hidden = true;
    paymentQrBox.hidden = true;
    paymentQrImage.removeAttribute('src');
    paymentQrOpen.removeAttribute('href');
    document.getElementById('paymentInstructions').textContent =
      'Choose a package above to show its UPI link and payment QR code.';
  }

  function selectPackage(ticketPackage, button) {
    selectedPackage = ticketPackage;
    packageKeyInput.value = ticketPackage.key;
    bookingDetailsStep.hidden = false;
    paymentPanel.hidden = true;
    paymentProofInput.required = false;
    paymentProofInput.value = '';
    bookingConsent.required = false;
    bookingConsent.checked = false;
    bookingSubmit.disabled = true;
    bookingContinue.disabled = !bookingOpen;
    bookingTotal.textContent = formatPrice(ticketPackage.price);
    bookingMessage.hidden = true;

    const hasLink = validPaymentUrl(ticketPackage.paymentUrl || '');
    const hasQr = validPaymentQrUrl(ticketPackage.paymentQrUrl || '');

    if (hasLink) {
      const upi = isUpiLink(ticketPackage.paymentUrl);
      paymentLink.href = ticketPackage.paymentUrl;
      if (upi) {
        paymentLink.removeAttribute('target');
        paymentLink.removeAttribute('rel');
        paymentLink.textContent = `Pay ${formatPrice(ticketPackage.price)} via UPI app`;
      } else {
        paymentLink.setAttribute('target', '_blank');
        paymentLink.setAttribute('rel', 'noopener noreferrer');
        paymentLink.textContent = `Pay ${formatPrice(ticketPackage.price)} · ${ticketPackage.name}`;
      }
      paymentLink.hidden = false;
    } else {
      paymentLink.hidden = true;
      paymentLink.removeAttribute('href');
    }

    if (hasQr) {
      paymentQrImage.src = ticketPackage.paymentQrUrl;
      paymentQrImage.alt = `Payment QR code for ${ticketPackage.name} (${formatPrice(ticketPackage.price)})`;
      paymentQrCaption.textContent =
        `Scan with GPay, PhonePe, Paytm or any UPI app · ${formatPrice(ticketPackage.price)}`;
      paymentQrOpen.href = ticketPackage.paymentQrUrl;
      paymentQrBox.hidden = false;
    } else {
      paymentQrBox.hidden = true;
      paymentQrImage.removeAttribute('src');
      paymentQrOpen.removeAttribute('href');
    }

    paymentDivider.hidden = !(hasLink && hasQr);

    let instructions = `Selected: ${ticketPackage.name} (${formatPrice(ticketPackage.price)}).`;
    if (hasLink && hasQr) {
      instructions += ' Pay using the UPI / payment link or scan the QR code below, then upload your payment screenshot.';
    } else if (hasLink) {
      instructions += ' Open the payment link below, then return here to upload your payment screenshot and submit.';
    } else {
      instructions += ' Scan the QR code below with any UPI app, then upload your payment screenshot and submit.';
    }
    document.getElementById('paymentInstructions').textContent = instructions;

    packageGrid.querySelectorAll('.ticket-package-card').forEach((card) => {
      const selected = card.contains(button);
      card.classList.toggle('is-selected', selected);
      card.querySelector('.ticket-select-button')?.setAttribute('aria-pressed', String(selected));
    });
    bookingForm.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  bookingContinue.addEventListener('click', () => {
    bookingMessage.hidden = true;
    if (!bookingOpen || !selectedPackage || packageKeyInput.value !== selectedPackage.key) {
      showMessage('Choose an available package before continuing to payment.', true);
      return;
    }
    if (!bookingForm.reportValidity()) return;

    const phoneDigits = document.getElementById('bookingPhone').value.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      showMessage('Enter a valid mobile number with 10 to 15 digits.', true);
      document.getElementById('bookingPhone').focus();
      return;
    }

    paymentProofInput.required = true;
    bookingConsent.required = true;
    bookingDetailsStep.hidden = true;
    paymentPanel.hidden = false;
    bookingSubmit.disabled = false;
    paymentPanel.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  });

  bookingBack.addEventListener('click', () => {
    paymentProofInput.required = false;
    bookingConsent.required = false;
    paymentPanel.hidden = true;
    bookingDetailsStep.hidden = false;
    bookingSubmit.disabled = true;
    bookingMessage.hidden = true;
    bookingDetailsStep.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  });

  function renderPackages(packages) {
    packageGrid.replaceChildren();

    packages.forEach((ticketPackage, index) => {
      if (
        typeof ticketPackage.key !== 'string' ||
        typeof ticketPackage.name !== 'string' ||
        !Number.isInteger(ticketPackage.price) ||
        ![1, 2].includes(ticketPackage.partySize)
      ) {
        throw new Error('An event ticket package has invalid details.');
      }
      const card = document.createElement('article');
      card.className = 'ticket-package-card event-package-card event-reveal';

      const number = document.createElement('span');
      number.className = 'ticket-package-number';
      number.textContent = String(index + 1).padStart(2, '0');
      card.append(number);

      const name = document.createElement('h3');
      name.textContent = ticketPackage.name;
      card.append(name);

      const price = document.createElement('p');
      price.className = 'ticket-price';
      price.textContent = formatPrice(ticketPackage.price);
      card.append(price);

      const inclusions = document.createElement('p');
      inclusions.className = 'ticket-inclusions';
      if (eventKey === 'nye-2027') {
        if (ticketPackage.key === 'vip-cottage') {
          inclusions.textContent = 'Per couple · Private cottage stay & dinner';
        } else {
          inclusions.textContent = ticketPackage.key.endsWith('-starters')
            ? 'Dinner included · Starters included'
            : 'Dinner included';
        }
      } else {
        inclusions.textContent = ticketPackage.partySize === 2 ? 'Admits two people' : 'Admits one person';
      }
      card.append(inclusions);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-primary ticket-select-button';
      button.textContent = bookingOpen ? 'Choose & pay' : 'Bookings not open';
      const enoughCapacity = availableAttendees === null || availableAttendees >= ticketPackage.partySize;
      const hasPaymentOption =
        validPaymentUrl(ticketPackage.paymentUrl || '') ||
        validPaymentQrUrl(ticketPackage.paymentQrUrl || '');
      button.disabled = !bookingOpen || !enoughCapacity || !hasPaymentOption;
      if (bookingOpen && !enoughCapacity) button.textContent = 'Not enough places remain';
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => selectPackage(ticketPackage, button));
      card.append(button);
      packageGrid.append(card);
    });

    const hasVipCottagePackage = packages.some((item) => item.key === 'vip-cottage');
    if (eventKey === 'nye-2027' && cottageCard && !hasVipCottagePackage) packageGrid.append(cottageCard);

    if (!packages.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Ticket packages have not been added for this event yet.';
      packageGrid.prepend(empty);
    }
  }

  function renderEvent(event) {
    if (!event || event.eventKey !== eventKey) throw new Error('This event could not be found.');
    bookingOpen = event.bookingOpen === true;
    availableAttendees = Number.isInteger(event.availableAttendees)
      ? event.availableAttendees
      : null;
    document.title = `${event.eventName} | Brothers Event & Art`;
    document.getElementById('eventName').textContent = event.eventName;
    document.getElementById('eventDate').textContent = formatDate(event.eventDate);
    document.getElementById('eventVenue').textContent = event.venue;
    document.getElementById('eventVenueDetail').textContent = event.venue;
    document.getElementById('eventDirections').href =
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.venue)}`;
    document.getElementById('eventMap').src =
      `https://maps.google.com/maps?q=${encodeURIComponent(event.venue)}&z=13&output=embed`;
    const description = typeof event.description === 'string' ? event.description.trim() : '';
    const descriptionElement = document.getElementById('eventDescription');
    descriptionElement.textContent = description;
    descriptionElement.hidden = !description;
    document.getElementById('bookingEventKey').value = eventKey;
    const isNewYearEvent = eventKey === 'nye-2027';
    document.querySelectorAll('.event-nye-only').forEach((section) => {
      section.hidden = !isNewYearEvent;
    });
    document.querySelectorAll('a[href="#eventGallery"]').forEach((link) => {
      link.hidden = !isNewYearEvent;
    });
    const scrollCue = document.querySelector('.event-scroll-cue');
    scrollCue.href = isNewYearEvent ? '#eventExperience' : '#eventPackagesSection';
    scrollCue.setAttribute(
      'aria-label',
      isNewYearEvent ? 'Scroll to event highlights' : 'Scroll to ticket packages'
    );
    const packages = Array.isArray(event.packages) ? event.packages : [];
    const hasVipCottagePackage = packages.some((item) => item.key === 'vip-cottage');
    document.getElementById('eventVenueRegion').hidden = !isNewYearEvent;
    document.getElementById('eventPackageNote').textContent = isNewYearEvent && !hasVipCottagePackage
      ? bookingOpen
        ? 'Choose a ticket package, then enter your details in the booking form to view its payment link and QR code. VIP cottage enquiries are handled separately.'
        : 'Ticket sales open when the event is published and payment options are configured for every package. VIP cottage enquiries are handled separately.'
      : bookingOpen
        ? 'Choose a ticket package, then enter your details in the booking form to view its UPI / payment link and QR code.'
        : 'Ticket sales open when the event is published and payment options are configured for every package.';
    const poster = document.getElementById('eventPoster');
    if (
      typeof event.ticketArtworkUrl === 'string' &&
      (event.ticketArtworkUrl.startsWith('https://') || event.ticketArtworkUrl.startsWith('/api/asset?key='))
    ) {
      poster.src = event.ticketArtworkUrl;
      poster.hidden = false;
    } else {
      poster.hidden = true;
      poster.removeAttribute('src');
    }

    const status = document.getElementById('eventStatus');
    status.textContent = bookingOpen
      ? `${typeof event.availableAttendees === 'number' ? event.availableAttendees + ' places · ' : ''}Bookings open`
      : 'Bookings not open';
    status.hidden = false;
    bookingConfigNotice.textContent = bookingOpen
      ? 'Choose a ticket package and enter your contact details first. Payment options appear in the next step.'
      : 'Ticket sales are paused until the event is published and payment options are configured for every package.';
    bookingContinue.disabled = !bookingOpen || !selectedPackage;
    bookingContinue.textContent = bookingOpen ? 'Continue to payment' : 'Bookings are not open';
    bookingSubmit.disabled = !bookingOpen || !selectedPackage || paymentPanel.hidden;
    bookingSubmit.textContent = bookingOpen ? 'Submit booking application' : 'Bookings are not open';
    if (cottageCard) cottageCard.hidden = eventKey !== 'nye-2027' || hasVipCottagePackage;
    renderPackages(packages);

    pageContent.hidden = false;
    pageMessage.hidden = true;
    observeRevealElements(pageContent);
  }

  async function loadEvent() {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(eventKey)) {
      pageMessage.textContent = 'The event link is invalid. Return to the upcoming events list and choose an event.';
      return;
    }
    try {
      const response = await fetch(`/api/event-config?eventKey=${encodeURIComponent(eventKey)}`);
      const event = await response.json();
      if (!response.ok || !event) throw new Error(event.error || 'This event is not available.');
      renderEvent(event);
    } catch (error) {
      console.error('Event details failed to load:', error);
      if (fallbackEvents[eventKey]) {
        renderEvent(fallbackEvents[eventKey]);
        return;
      }
      pageMessage.textContent = error instanceof Error ? error.message : 'Event details could not be loaded.';
    }
  }

  bookingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    bookingMessage.hidden = true;
    if (!bookingOpen || !selectedPackage || packageKeyInput.value !== selectedPackage.key) {
      showMessage('Choose a package and complete the payment step before submitting your application.', true);
      return;
    }
    if (paymentPanel.hidden) {
      showMessage('Enter your details and continue to payment before submitting your application.', true);
      return;
    }

    const formData = new FormData(bookingForm);
    const phoneDigits = String(formData.get('phone') || '').replace(/\D/g, '');
    const paymentProof = formData.get('paymentProof');
    const allowedTypes = new Set(['image/jpeg', 'image/png', 'application/pdf']);
    const maxFileSize = 8 * 1024 * 1024;
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      showMessage('Enter a valid mobile number with 10 to 15 digits.', true);
      return;
    }
    if (!(paymentProof instanceof File)) {
      showMessage('Upload the payment screenshot.', true);
      return;
    }
    if (!allowedTypes.has(paymentProof.type) || paymentProof.size > maxFileSize) {
      showMessage('The payment screenshot must be a JPG, PNG, or PDF no larger than 8 MB.', true);
      return;
    }

    bookingSubmit.disabled = true;
    bookingSubmit.textContent = 'Submitting securely…';
    try {
      const response = await fetch('/api/submit-booking', {
        method: 'POST',
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Booking could not be submitted. Please try again.');
      if (typeof result.reference !== 'string' || !result.reference) {
        throw new Error('The server did not confirm the booking reference. Contact the organizer before retrying.');
      }

      bookingForm.reset();
      document.getElementById('bookingEventKey').value = eventKey;
      packageKeyInput.value = '';
      selectedPackage = null;
      bookingDetailsStep.hidden = false;
      paymentPanel.hidden = true;
      paymentProofInput.required = false;
      bookingConsent.required = false;
      packageGrid.querySelectorAll('.ticket-package-card').forEach((card) => {
        card.classList.remove('is-selected');
        card.querySelector('.ticket-select-button')?.setAttribute('aria-pressed', 'false');
      });
      resetPaymentDisplay();
      bookingTotal.textContent = 'Choose a package';
      bookingContinue.disabled = !bookingOpen;
      showMessage(
        `Application ${result.reference} received. Payment is pending verification; this is not yet a valid entry ticket.`
      );
    } catch (error) {
      console.error('Booking submission failed:', error);
      showMessage(error instanceof Error ? error.message : 'Booking submission failed. Try again later.', true);
    } finally {
      bookingSubmit.disabled = !bookingOpen || !selectedPackage || paymentPanel.hidden;
      bookingSubmit.textContent = bookingOpen ? 'Submit booking application' : 'Bookings are not open';
    }
  });

  void loadEvent();
})();
