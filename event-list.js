(() => {
  const config = window.EVENT_SUPABASE_CONFIG;
  const grid = document.getElementById('upcomingEventsGrid');
  const message = document.getElementById('upcomingEventsMessage');
  if (!grid || !config?.url || !config.anonKey) return;

  function formatEventDate(value) {
    const date = new Date(`${value}T00:00:00.000Z`);
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date).toUpperCase();
  }

  function createEventCard(event) {
    const link = document.createElement('a');
    link.className = 'upcoming-event-card';
    link.href = `event.html?event=${encodeURIComponent(event.key)}`;

    if (typeof event.ticketArtworkUrl === 'string' && event.ticketArtworkUrl.startsWith('https://')) {
      const image = document.createElement('img');
      image.className = 'upcoming-event-card-image';
      image.src = event.ticketArtworkUrl;
      image.alt = '';
      image.loading = 'lazy';
      link.append(image);
    }

    const date = document.createElement('span');
    date.className = 'upcoming-event-card-date';
    date.textContent = formatEventDate(event.date);
    link.append(date);

    const title = document.createElement('h3');
    title.textContent = event.name;
    link.append(title);

    const venue = document.createElement('p');
    venue.textContent = event.venue;
    link.append(venue);

    if (Number.isInteger(event.minimumPrice) && event.minimumPrice > 0) {
      const price = document.createElement('span');
      price.className = 'upcoming-event-card-price';
      price.textContent = `Tickets from ₹${event.minimumPrice.toLocaleString('en-IN')}`;
      link.append(price);
    }

    const more = document.createElement('span');
    more.className = 'upcoming-event-card-link';
    more.textContent = 'View event & tickets →';
    link.append(more);
    return link;
  }

  async function loadEvents() {
    try {
      const response = await fetch(
        `${config.url.replace(/\/$/, '')}/functions/v1/event-config`,
        { headers: { apikey: config.anonKey } }
      );
      const data = await response.json();
      if (!response.ok || !Array.isArray(data)) {
        throw new Error(data.error || 'Could not load upcoming events.');
      }

      if (data.length === 0) {
        grid.replaceChildren();
        message.textContent = 'There are no upcoming events at the moment. Please check back soon.';
        message.hidden = false;
        return;
      }

      grid.replaceChildren(...data.map(createEventCard));
      message.hidden = true;
    } catch (error) {
      console.error('Upcoming event list failed to load:', error);
      message.textContent = 'Upcoming events could not be refreshed. Please try again later.';
      message.hidden = false;
    }
  }

  void loadEvents();
})();
