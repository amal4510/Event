(() => {
  const SERVICES = [
    'Wedding Ceremony',
    'Balloons Decorations',
    'Theme Decor',
    'Special Entry',
    'Back Stage Mines (SFX)',
    'Date Planning',
    'Artist - Singers & Musician',
    'Catering & Beverage',
    'DJ & Music / Generators',
    'Events Concept & Design',
    'Venue Selection & Booking',
    'Entertainment & Activities',
    'Budget Planning & Management',
  ];

  const WHATSAPP_NUMBER = '917559304423';
  const selectedServices = new Set();

  // DOM Elements
  const menuToggle = document.getElementById('menuToggle');
  const mobileDrawer = document.getElementById('mobileDrawer');
  const siteHeader = document.querySelector('.site-header');
  const formServiceTags = document.getElementById('formServiceTags');
  const quickWhatsappBtn = document.getElementById('quickWhatsappBtn');

  const quoteForm = document.getElementById('quoteForm');
  const formError = document.getElementById('formError');

  const lightboxModal = document.getElementById('lightboxModal');
  const lightboxImg = document.getElementById('lightboxImg');
  const lightboxTitle = document.getElementById('lightboxTitle');
  const lightboxCaption = document.getElementById('lightboxCaption');
  const lightboxClose = document.getElementById('lightboxClose');

  const proposalModal = document.getElementById('proposalModal');
  const proposalSummary = document.getElementById('proposalSummary');
  const proposalWhatsappLink = document.getElementById('proposalWhatsappLink');
  const copySummaryBtn = document.getElementById('copySummaryBtn');
  const proposalClose = document.getElementById('proposalClose');
  const eventPromoModal = document.getElementById('eventPromoModal');
  const eventPromoClose = document.getElementById('eventPromoClose');

  // Hero Carousel
  const heroSlides = Array.from(document.querySelectorAll('#heroCarousel .hero-slide'));
  const heroDotsWrap = document.getElementById('heroDots');
  const heroPrevBtn = document.getElementById('heroPrev');
  const heroNextBtn = document.getElementById('heroNext');
  const heroSlideTag = document.getElementById('heroSlideTag');
  const heroSection = document.querySelector('.hero');

  if (heroSlides.length > 0 && heroDotsWrap) {
    let activeSlide = 0;
    let autoPlayTimer = null;

    const dotButtons = heroSlides.map((slide, idx) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `carousel-dot${idx === 0 ? ' active' : ''}`;
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
      dot.setAttribute('aria-label', `Slide ${idx + 1}: ${slide.dataset.slideLabel || ''}`);
      dot.addEventListener('click', () => {
        goToSlide(idx);
        restartAutoPlay();
      });
      heroDotsWrap.appendChild(dot);
      return dot;
    });

    function goToSlide(index) {
      activeSlide = (index + heroSlides.length) % heroSlides.length;
      heroSlides.forEach((slide, idx) => {
        slide.classList.toggle('active', idx === activeSlide);
      });
      dotButtons.forEach((dot, idx) => {
        const isCurrent = idx === activeSlide;
        dot.classList.toggle('active', isCurrent);
        dot.setAttribute('aria-selected', String(isCurrent));
      });
      if (heroSlideTag) {
        heroSlideTag.textContent = heroSlides[activeSlide].dataset.slideLabel || '';
      }
    }

    function startAutoPlay() {
      stopAutoPlay();
      autoPlayTimer = window.setInterval(() => {
        goToSlide(activeSlide + 1);
      }, 3000);
    }

    function stopAutoPlay() {
      if (autoPlayTimer !== null) {
        window.clearInterval(autoPlayTimer);
        autoPlayTimer = null;
      }
    }

    function restartAutoPlay() {
      startAutoPlay();
    }

    heroPrevBtn?.addEventListener('click', () => {
      goToSlide(activeSlide - 1);
      restartAutoPlay();
    });

    heroNextBtn?.addEventListener('click', () => {
      goToSlide(activeSlide + 1);
      restartAutoPlay();
    });

    if (heroSection) {
      let touchStartX = 0;
      heroSection.addEventListener(
        'touchstart',
        (e) => {
          touchStartX = e.changedTouches[0]?.clientX || 0;
        },
        { passive: true }
      );
      heroSection.addEventListener(
        'touchend',
        (e) => {
          const touchEndX = e.changedTouches[0]?.clientX || 0;
          const deltaX = touchEndX - touchStartX;
          if (Math.abs(deltaX) > 45) {
            goToSlide(deltaX < 0 ? activeSlide + 1 : activeSlide - 1);
            restartAutoPlay();
          }
        },
        { passive: true }
      );
    }

    startAutoPlay();
  }

  // Set current copyright year
  const yearNow = document.getElementById('yearNow');
  if (yearNow) {
    yearNow.textContent = String(new Date().getFullYear());
  }

  // Mobile Menu Drawer
  if (menuToggle && mobileDrawer) {
    menuToggle.addEventListener('click', () => {
      const isOpen = !mobileDrawer.hidden;
      mobileDrawer.hidden = isOpen;
      menuToggle.setAttribute('aria-expanded', String(!isOpen));
    });

    mobileDrawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        mobileDrawer.hidden = true;
        menuToggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Keep the navigation state in sync with the section currently in view.
  const navLinks = Array.from(document.querySelectorAll('.nav-link, .mobile-link'));
  const navSections = [
    { id: 'top', element: document.querySelector('.hero') },
    { id: 'services-overview', element: document.getElementById('services-overview') },
    { id: 'sfx', element: document.getElementById('sfx') },
    { id: 'about', element: document.getElementById('about') },
    { id: 'upcoming-event', element: document.getElementById('upcoming-event') },
    { id: 'portfolio', element: document.getElementById('portfolio') },
    { id: 'contact', element: document.getElementById('contact') },
  ].filter((section) => section.element);
  let navbarUpdateQueued = false;

  function updateNavbar() {
    siteHeader?.classList.toggle('is-scrolled', window.scrollY > 24);

    const activationPoint = window.scrollY + (siteHeader?.offsetHeight || 0) + window.innerHeight * 0.25;
    let activeSection = navSections[0];
    navSections.forEach((section) => {
      if (section.element.getBoundingClientRect().top + window.scrollY <= activationPoint) {
        activeSection = section;
      }
    });

    navLinks.forEach((link) => {
      const isActive = link.getAttribute('href') === `#${activeSection.id}`;
      link.classList.toggle('active', isActive);
      if (isActive) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    });
  }

  function queueNavbarUpdate() {
    if (navbarUpdateQueued) return;
    navbarUpdateQueued = true;
    window.requestAnimationFrame(() => {
      navbarUpdateQueued = false;
      updateNavbar();
    });
  }

  window.addEventListener('scroll', queueNavbarUpdate, { passive: true });
  window.addEventListener('resize', queueNavbarUpdate);
  window.addEventListener('hashchange', queueNavbarUpdate);
  updateNavbar();

  const serviceOverviewCards = document.querySelectorAll('.service-overview-card');
  if ('IntersectionObserver' in window) {
    const serviceCardObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            serviceCardObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.14 }
    );
    serviceOverviewCards.forEach((card) => serviceCardObserver.observe(card));
  }

  // Render Form Service Toggle Pills
  const formTagButtons = new Map();
  if (formServiceTags) {
    SERVICES.forEach((service) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-toggle';
      btn.textContent = service;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => toggleService(service));
      formServiceTags.appendChild(btn);
      formTagButtons.set(service, btn);
    });
  }

  function syncSelectionUI() {
    // Sync form toggle pills
    formTagButtons.forEach((btn, service) => {
      const isSelected = selectedServices.has(service);
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
    });

    const count = selectedServices.size;
    // Update quick WhatsApp URL with selected functions
    if (quickWhatsappBtn) {
      const baseMsg = 'Hello Mahesh Bari, I would like to enquire about Brothers Events and Arts.';
      const listMsg =
        count > 0
          ? `${baseMsg} Selected functions: ${Array.from(selectedServices).join(', ')}.`
          : baseMsg;
      quickWhatsappBtn.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(listMsg)}`;
    }
  }

  function toggleService(serviceName) {
    if (selectedServices.has(serviceName)) {
      selectedServices.delete(serviceName);
    } else {
      selectedServices.add(serviceName);
    }
    syncSelectionUI();
  }

  // Portfolio Lightbox
  function openLightbox(img, title, caption) {
    if (!lightboxModal || !lightboxImg) return;
    lightboxImg.src = img;
    lightboxImg.alt = title;
    lightboxTitle.textContent = title;
    lightboxCaption.textContent = caption;
    lightboxModal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModals() {
    if (lightboxModal) lightboxModal.hidden = true;
    if (proposalModal) proposalModal.hidden = true;
    if (eventPromoModal) eventPromoModal.hidden = true;
    document.body.style.overflow = '';
  }

  if (eventPromoModal) {
    eventPromoModal.hidden = false;
    document.body.style.overflow = 'hidden';
    eventPromoClose?.focus();
  }

  document.querySelectorAll('[data-lightbox]').forEach((trigger) => {
    trigger.addEventListener('click', () => {
      openLightbox(trigger.dataset.img, trigger.dataset.title, trigger.dataset.caption);
    });
  });

  if (lightboxClose) lightboxClose.addEventListener('click', closeModals);
  if (proposalClose) proposalClose.addEventListener('click', closeModals);
  if (eventPromoClose) eventPromoClose.addEventListener('click', closeModals);

  [lightboxModal, proposalModal, eventPromoModal].forEach((modal) => {
    if (!modal) return;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModals();
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModals();
      if (mobileDrawer && !mobileDrawer.hidden) {
        mobileDrawer.hidden = true;
        menuToggle?.setAttribute('aria-expanded', 'false');
      }
    }
  });

  // Event Quote Form Submission
  if (quoteForm) {
    quoteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!formError) return;

      const name = document.getElementById('clientName').value.trim();
      const phone = document.getElementById('clientPhone').value.trim();
      const email = document.getElementById('clientEmail').value.trim();
      const eventType = document.getElementById('eventType').value || 'To be discussed';
      const eventDate = document.getElementById('eventDate').value;
      const guestCount = document.getElementById('guestCount').value.trim();
      const notes = document.getElementById('eventNotes').value.trim();

      const digitsOnly = phone.replace(/\D/g, '');
      if (!name || digitsOnly.length < 10) {
        formError.textContent =
          'Please enter your name and a valid 10-digit phone or WhatsApp number.';
        formError.hidden = false;
        return;
      }

      if (!eventDate) {
        formError.textContent = 'Please select your event date.';
        formError.hidden = false;
        return;
      }

      formError.hidden = true;
      const chosenServices =
        selectedServices.size > 0
          ? Array.from(selectedServices).map((s) => `  • ${s}`).join('\n')
          : '  • Full Event Consultation (All Functions)';

      const briefText = [
        'BROTHERS EVENTS AND ARTS — EVENT INQUIRY',
        '----------------------------------------',
        `Client Name: ${name}`,
        `Contact Phone: ${phone}`,
        `Email Address: ${email || 'Not provided'}`,
        `Event Type: ${eventType}`,
        `Target Date: ${eventDate || 'Flexible / To be discussed'}`,
        `Estimated Guests: ${guestCount || 'To be discussed'}`,
        '',
        'Requested Functions / Services:',
        chosenServices,
        '',
        `Notes / Vision: ${notes || 'None provided'}`,
      ].join('\n');

      proposalSummary.textContent = briefText;
      proposalWhatsappLink.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(briefText)}`;
      copySummaryBtn.textContent = 'Copy Summary';
      window.open(proposalWhatsappLink.href, '_blank', 'noopener,noreferrer');
      proposalModal.hidden = false;
      document.body.style.overflow = 'hidden';
    });
  }

  if (copySummaryBtn) {
    copySummaryBtn.addEventListener('click', async () => {
      const text = proposalSummary?.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        copySummaryBtn.textContent = '✓ Copied!';
      } catch {
        copySummaryBtn.textContent = 'Select & Copy Above';
      }
    });
  }

  syncSelectionUI();
})();
