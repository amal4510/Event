(() => {
  const config = window.EVENT_SUPABASE_CONFIG;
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
  const paymentLink = document.getElementById('eventPaymentLink');
  const packageKeyInput = document.getElementById('bookingPackageKey');
  const bookingTotal = document.getElementById('bookingTotal');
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
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && Boolean(url.hostname);
    } catch {
      return false;
    }
  }

  function selectPackage(ticketPackage, button) {
    selectedPackage = ticketPackage;
    packageKeyInput.value = ticketPackage.key;
    bookingSubmit.disabled = false;
    bookingTotal.textContent = formatPrice(ticketPackage.price);
    paymentLink.href = ticketPackage.paymentUrl;
    paymentLink.textContent = `Pay ${formatPrice(ticketPackage.price)} · ${ticketPackage.name}`;
    paymentLink.hidden = false;
    document.getElementById('paymentInstructions').textContent =
      `Selected: ${ticketPackage.name}. Open the secure payment link, then return here to submit your application.`;
    packageGrid.querySelectorAll('.ticket-package-card').forEach((card) => {
      const selected = card.contains(button);
      card.classList.toggle('is-selected', selected);
      card.querySelector('.ticket-select-button')?.setAttribute('aria-pressed', String(selected));
    });
    document.getElementById('eventBookingForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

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
      button.textContent = bookingOpen ? 'Choose & view payment link' : 'Bookings not open';
      const enoughCapacity = availableAttendees === null || availableAttendees >= ticketPackage.partySize;
      button.disabled =
        !bookingOpen ||
        !enoughCapacity ||
        !validPaymentUrl(ticketPackage.paymentUrl || '');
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
        ? 'Select one of the ticket packages to continue. VIP cottage enquiries are handled separately.'
        : 'Ticket sales open when the event is published and secure payment links are configured for every package. VIP cottage enquiries are handled separately.'
      : bookingOpen
        ? 'Select a package to continue to its secure payment link.'
        : 'Ticket sales open when the event is published and secure payment links are configured for every package.';
    const poster = document.getElementById('eventPoster');
    if (typeof event.ticketArtworkUrl === 'string' && event.ticketArtworkUrl.startsWith('https://')) {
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
      ? 'Select a ticket package, pay using its link, then return and submit this application.'
      : 'Ticket sales are paused until the event is published and a secure payment link is configured for every package.';
    bookingSubmit.disabled = !bookingOpen || !selectedPackage;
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
    if (!config?.url || !config.anonKey) {
      if (fallbackEvents[eventKey]) {
        renderEvent(fallbackEvents[eventKey]);
        return;
      }
      pageMessage.textContent = 'Event details are not available while the event service is being configured.';
      return;
    }

    try {
      const response = await fetch(
        `${config.url.replace(/\/$/, '')}/functions/v1/event-config?eventKey=${encodeURIComponent(eventKey)}`,
        { headers: { apikey: config.anonKey } }
      );
      const event = await response.json();
      if (!response.ok || !event) throw new Error(event.error || 'This event is not available.');
      renderEvent(event);
    } catch (error) {
      console.error('Event details failed to load:', error);
      pageMessage.textContent = error instanceof Error ? error.message : 'Event details could not be loaded.';
    }
  }

  bookingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    bookingMessage.hidden = true;
    if (!bookingOpen || !selectedPackage || packageKeyInput.value !== selectedPackage.key) {
      showMessage('Choose a package and complete its payment before submitting your application.', true);
      return;
    }
    if (!config?.url || !config.anonKey) {
      showMessage('Online booking is not configured yet. Please contact the event organizer.', true);
      return;
    }

    const formData = new FormData(bookingForm);
    const phoneDigits = String(formData.get('phone') || '').replace(/\D/g, '');
    const identity = formData.get('identityDocument');
    const paymentProof = formData.get('paymentProof');
    const allowedTypes = new Set(['image/jpeg', 'image/png', 'application/pdf']);
    const maxFileSize = 8 * 1024 * 1024;
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      showMessage('Enter a valid mobile number with 10 to 15 digits.', true);
      return;
    }
    if (!(identity instanceof File) || !(paymentProof instanceof File)) {
      showMessage('Upload both your ID document and payment screenshot.', true);
      return;
    }
    if (
      !allowedTypes.has(identity.type) ||
      !allowedTypes.has(paymentProof.type) ||
      identity.size > maxFileSize ||
      paymentProof.size > maxFileSize
    ) {
      showMessage('Each upload must be a JPG, PNG, or PDF no larger than 8 MB.', true);
      return;
    }

    bookingSubmit.disabled = true;
    bookingSubmit.textContent = 'Submitting securely…';
    try {
      const response = await fetch(`${config.url.replace(/\/$/, '')}/functions/v1/submit-booking`, {
        method: 'POST',
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${config.anonKey}`,
        },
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
      packageGrid.querySelectorAll('.ticket-package-card').forEach((card) => {
        card.classList.remove('is-selected');
        card.querySelector('.ticket-select-button')?.setAttribute('aria-pressed', 'false');
      });
      paymentLink.hidden = true;
      paymentLink.removeAttribute('href');
      document.getElementById('paymentInstructions').textContent =
        'Choose a package above to show its payment link.';
      bookingTotal.textContent = 'Choose a package';
      showMessage(
        `Application ${result.reference} received. Payment is pending verification; this is not yet a valid entry ticket.`
      );
    } catch (error) {
      console.error('Booking submission failed:', error);
      showMessage(error instanceof Error ? error.message : 'Booking submission failed. Try again later.', true);
    } finally {
      bookingSubmit.disabled = !bookingOpen || !selectedPackage;
      bookingSubmit.textContent = bookingOpen ? 'Submit booking application' : 'Bookings are not open';
    }
  });

  void loadEvent();
})();
