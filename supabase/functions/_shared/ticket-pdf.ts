import { PDFDocument, StandardFonts, rgb, type PDFImage, type PDFPage } from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';
import QRCode from 'npm:qrcode@1.5.4';

let devanagariFontBytes: Promise<Uint8Array> | null = null;

type TicketPage = {
  token: string;
  code: string;
  partySize: number;
};

type TicketDetails = {
  bookingReference: string;
  customerName: string;
  packageName: string;
  eventName: string;
  eventDate: string;
  venue: string;
  brandLogo?: { bytes: Uint8Array; contentType: string } | null;
  artwork?: { bytes: Uint8Array; contentType: string } | null;
  tickets: TicketPage[];
};

async function embedGraphic(pdf: PDFDocument, graphic: TicketDetails['brandLogo']) {
  if (!graphic) return null;
  return graphic.contentType === 'image/png'
    ? await pdf.embedPng(graphic.bytes)
    : await pdf.embedJpg(graphic.bytes);
}

function formatEventDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  const monthName = [
    'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
    'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
  ][month - 1];
  return `${String(day).padStart(2, '0')} ${monthName} ${year}`;
}

async function loadDevanagariFont(): Promise<Uint8Array> {
  if (!devanagariFontBytes) {
    devanagariFontBytes = fetch(
      'https://raw.githubusercontent.com/google/fonts/731277002495d04cd9790f1ae3eddd88ec55a887/ofl/notosansdevanagari/NotoSansDevanagari%5Bwdth%2Cwght%5D.ttf',
      { redirect: 'error' }
    ).then(async (response) => {
      if (!response.ok) throw new Error('Could not load the Unicode ticket font');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > 2 * 1024 * 1024) throw new Error('Unicode ticket font is unexpectedly large');
      return bytes;
    });
  }
  try {
    return await devanagariFontBytes;
  } catch (error) {
    devanagariFontBytes = null;
    throw error;
  }
}

function drawContainedImage(
  page: PDFPage,
  image: PDFImage,
  bounds: { x: number; y: number; width: number; height: number }
): void {
  const scale = Math.min(bounds.width / image.width, bounds.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height,
  });
}

export async function createTicketPdf(details: TicketDetails): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  let unicodeNameFont = sans;
  if (/[^\u0000-\u00ff]/.test(details.customerName)) {
    pdf.registerFontkit(fontkit);
    unicodeNameFont = await pdf.embedFont(await loadDevanagariFont(), { subset: true });
  }
  const logo = await embedGraphic(pdf, details.brandLogo);
  const artwork = await embedGraphic(pdf, details.artwork);
  const burgundy = rgb(0.39, 0.12, 0.2);
  const brown = rgb(0.35, 0.21, 0.12);
  const muted = rgb(0.38, 0.32, 0.3);

  for (const ticket of details.tickets) {
    const page = pdf.addPage([595, 842]);
    page.drawRectangle({
      x: 24,
      y: 24,
      width: 547,
      height: 794,
      borderColor: burgundy,
      borderWidth: 1.5,
    });
    if (logo) {
      drawContainedImage(page, logo, { x: 58, y: 746, width: 86, height: 42 });
    }
    page.drawText('BROTHERS EVENT & ART', {
      x: logo ? 158 : 58,
      y: 755,
      size: 15,
      font: sans,
      color: burgundy,
      characterSpacing: 1.2,
    });
    const eventTitle = details.eventName.toUpperCase();
    const eventTitleSize = Math.min(29, 479 / serif.widthOfTextAtSize(eventTitle, 1));
    page.drawText(eventTitle, {
      x: 58,
      y: 690,
      size: eventTitleSize,
      font: serif,
      color: brown,
    });
    const eventLabel = `${formatEventDate(details.eventDate)}  ·  ${details.venue.toUpperCase()}`;
    const eventLabelSize = Math.min(10, 479 / sans.widthOfTextAtSize(eventLabel, 1));
    page.drawText(eventLabel, {
      x: 58,
      y: 660,
      size: eventLabelSize,
      font: sans,
      color: muted,
    });
    page.drawLine({
      start: { x: 58, y: 638 },
      end: { x: 537, y: 638 },
      color: burgundy,
      thickness: 1,
    });
    page.drawText('ENTRY PASS', {
      x: 58,
      y: 598,
      size: 15,
      font: sans,
      color: burgundy,
      characterSpacing: 1,
    });

    const fields = [
      ['Name', details.customerName],
      ['Ticket ID', ticket.code],
      ['Booking', details.bookingReference],
      ['Package', details.packageName],
      ['Admits', `${ticket.partySize} ${ticket.partySize === 1 ? 'person' : 'people'}`],
    ];
    let fieldY = 552;
    for (const [label, value] of fields) {
      const valueFont = label === 'Name' ? unicodeNameFont : sans;
      const nameWidthAtUnitSize = label === 'Name'
        ? valueFont.widthOfTextAtSize(value, 1)
        : 0;
      const valueSize = nameWidthAtUnitSize > 0
        ? Math.min(11, 370 / nameWidthAtUnitSize)
        : 11;
      page.drawText(`${label}:`, {
        x: 58,
        y: fieldY,
        size: 10,
        font: sans,
        color: muted,
      });
      page.drawText(value, {
        x: 150,
        y: fieldY,
        size: valueSize,
        font: valueFont,
        color: brown,
      });
      fieldY -= 28;
    }

    if (artwork) {
      drawContainedImage(page, artwork, { x: 58, y: 392, width: 479, height: 48 });
    }

    const qrDataUrl = await QRCode.toDataURL(ticket.token, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 280,
    });
    const qrBytes = Uint8Array.from(
      atob(qrDataUrl.slice(qrDataUrl.indexOf(',') + 1)),
      (character) => character.charCodeAt(0)
    );
    const qrImage = await pdf.embedPng(qrBytes);
    page.drawImage(qrImage, { x: 190, y: 170, width: 215, height: 215 });
    page.drawText('SCAN FOR ENTRY', {
      x: 240,
      y: 145,
      size: 10,
      font: sans,
      color: burgundy,
      characterSpacing: 1,
    });
    page.drawText('Celebrate  ·  Dine  ·  Dance  ·  Countdown', {
      x: 159,
      y: 82,
      size: 11,
      font: serif,
      color: brown,
    });
    page.drawText('Present this QR at the entrance. One scan admits the guest(s) shown above.', {
      x: 91,
      y: 59,
      size: 8,
      font: sans,
      color: muted,
    });
  }

  return await pdf.save();
}
