import { toast } from 'sonner';
import { formatNumeric, formatDateTime } from './format-date';
import { formatHours } from './utils';
import type { WorkLog, Profile, ClientWithSites, WorkLogWithEmployee } from '../types';
import { deviceKindLabel, siteAddress, CLIENT_KIND_LABEL } from './clients';
import { KIND_KEYS, KIND_KEY_LABEL, flattenBreakdown, nodeRate, type Breakdown } from './hoursBreakdown';
import { formatEur, formatRate } from './money';
import { CREDIT_HOURS, type WorkCalendar } from './workCalendar';
import type { AbsenceKind } from '../types';

// ─── Shared helpers ────────────────────────────────────────────────────────

/** HTML escaping – vrijednosti iz baze (opis, lokacija, ime) ne smiju se ubaciti kao markup. */
function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Izvješća idu kronološki (baza vraća od najnovijeg): datum, pa vrijeme unosa. */
function chrono<T extends Pick<WorkLog, 'log_date' | 'created_at'>>(logs: T[]): T[] {
  return [...logs].sort((a, b) =>
    a.log_date.localeCompare(b.log_date) || (a.created_at ?? '').localeCompare(b.created_at ?? ''));
}

// ─── PDF: HTML predložak → A4 datoteka koja se odmah preuzima ──────────────

const A4_W_MM = 210;
const A4_H_MM = 297;
const MARGIN_MM = 8;
/** Širina sadržaja u CSS px (A4 bez margina, 96 dpi) – predložak se iscrtava točno u toj širini. */
const CONTENT_W_PX = Math.round(((A4_W_MM - 2 * MARGIN_MM) / 25.4) * 96);
/** Elementi koji se ne smiju prelomiti između dvije stranice. */
const ATOMIC = 'tr, .stat, .header, h2, p, .empty';

/** "HVAC Izvješće — Boris Rajher — Studeni 2026." → "HVAC-Izvjesce-Boris-Rajher-Studeni-2026.pdf" */
function pdfFileName(title: string): string {
  const base = title
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${base || 'izvjesce'}.pdf`;
}

interface PdfPage {
  top: number;
  bottom: number;
  /** Zaglavlje tablice koje se ponavlja na vrhu stranice koja počinje usred tablice */
  head?: { top: number; h: number };
}

/**
 * Raspored stranica (u px od vrha sadržaja): stranica završava prije elementa koji bi bio presječen,
 * naslov sekcije ne ostaje sam na dnu, `.emp-section` uvijek počinje novu stranicu,
 * a stranica koja počinje usred tablice dobiva ponovljeno zaglavlje tablice.
 */
function layoutPages(doc: Document, pageH: number, totalH: number): PdfPage[] {
  const bodyTop = doc.body.getBoundingClientRect().top;
  const rel = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { top: r.top - bodyTop, bottom: r.bottom - bodyTop };
  };
  const boxes = [...doc.body.querySelectorAll<HTMLElement>(ATOMIC)].map(el => ({ ...rel(el), heading: el.tagName === 'H2' }));
  const forced = [...doc.body.querySelectorAll<HTMLElement>('.emp-section')].map(el => rel(el).top).filter(y => y > 0);
  const tables = [...doc.body.querySelectorAll('table')].flatMap(t => {
    const head = t.tHead;
    if (!head) return [];
    const h = rel(head);
    return [{ bottom: rel(t).bottom, head: { top: h.top, h: h.bottom - h.top } }];
  });
  const headAt = (y: number) => tables.find(t => y >= t.head.top + t.head.h - 1 && y < t.bottom - 1)?.head;

  const pages: PdfPage[] = [];
  let start = 0;
  while (start < totalH - 1) {
    const head = start > 0 ? headAt(start) : undefined;
    let end = start + pageH - (head?.h ?? 0);
    const f = forced.find(y => y > start + 1 && y <= end);
    if (f !== undefined) {
      end = f;
    } else if (end < totalH) {
      // Element presječen granicom → stranica završava iznad njega
      const cut = boxes.filter(b => b.top < end && b.bottom > end && b.top > start + 1);
      if (cut.length) end = Math.min(...cut.map(b => b.top));
      // Naslov sekcije u zadnjih 60 px → seli na sljedeću stranicu zajedno sa sadržajem
      const orphan = boxes.find(b => b.heading && b.top > end - 60 && b.top < end && b.top > start + 1);
      if (orphan) end = orphan.top;
    }
    end = Math.min(end, totalH);
    pages.push({ top: start, bottom: end, head });
    start = end;
  }
  return pages;
}

/** Iscrtava HTML predložak u skrivenom iframeu i preuzima ga kao PDF. */
async function downloadPdf(html: string): Promise<boolean> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${CONTENT_W_PX}px;height:1000px;border:0;`;
  document.body.appendChild(iframe);
  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);

    const doc = iframe.contentDocument!;
    doc.open();
    doc.write(html.replace('</head>', '<style>body{padding:0!important;margin:0!important;background:#fff}</style></head>'));
    doc.close();
    await doc.fonts?.ready;

    const totalH = Math.ceil(doc.body.scrollHeight);
    iframe.style.height = `${totalH}px`;

    const pxPerMm = CONTENT_W_PX / (A4_W_MM - 2 * MARGIN_MM);
    const pageH = Math.floor((A4_H_MM - 2 * MARGIN_MM) * pxPerMm);
    const pages = layoutPages(doc, pageH, totalH);

    const scale = 2;
    const canvas = await html2canvas(doc.body, {
      scale, logging: false, backgroundColor: '#ffffff', width: CONTENT_W_PX, height: totalH, windowWidth: CONTENT_W_PX, windowHeight: totalH,
    });

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    // Isječak [top, top+h) iz velikog canvasa → JPEG na poziciji y (mm) na trenutnoj stranici
    const place = (top: number, h: number, yMm: number) => {
      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = Math.max(1, Math.round(h * scale));
      const ctx = slice.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, Math.round(top * scale), canvas.width, slice.height, 0, 0, slice.width, slice.height);
      pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', MARGIN_MM, yMm, A4_W_MM - 2 * MARGIN_MM, h / pxPerMm);
    };
    pages.forEach((p, i) => {
      if (i > 0) pdf.addPage();
      let y = MARGIN_MM;
      if (p.head) {
        place(p.head.top, p.head.h, y);
        y += p.head.h / pxPerMm;
      }
      place(p.top, p.bottom - p.top, y);
      pdf.setFontSize(8);
      pdf.setTextColor(148, 163, 184);
      pdf.text(`${i + 1}/${pages.length}`, A4_W_MM - MARGIN_MM, A4_H_MM - 3, { align: 'right' });
    });

    pdf.save(pdfFileName(doc.title));
    return true;
  } catch (e) {
    console.error('PDF export failed', e);
    return false;
  } finally {
    iframe.remove();
  }
}

const baseStyles = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; color: #1e293b; font-size: 13px; }
  @media screen { body { padding: 32px; } }
  .header { margin-bottom: 24px; border-bottom: 2px solid #3b82f6; padding-bottom: 16px; }
  .header h1 { font-size: 22px; font-weight: 700; }
  .header p { color: #64748b; margin-top: 4px; }
  .summary { display: flex; gap: 16px; margin-bottom: 24px; }
  .stat { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; flex: 1; }
  .stat-label { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
  .stat-value { font-size: 22px; font-weight: 700; margin-top: 2px; }
  h2 { font-size: 14px; font-weight: 600; margin: 24px 0 10px; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #3b82f6; color: white; text-align: left; padding: 8px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
  td { padding: 8px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  tr:last-child td { border-bottom: none; }
  tr:nth-child(even) td { background: #f8fafc; }
  .hours { font-weight: 600; color: #2563eb; white-space: nowrap; }
  .generated { color: #94a3b8; font-size: 11px; margin-top: 32px; border-top: 1px solid #f1f5f9; padding-top: 12px; }
  .empty { color: #94a3b8; padding: 16px 0; }
  .note { color: #64748b; font-size: 11px; margin-top: 8px; }
  /* Ispis: uska margina stranice umjesto margine preglednika + paddinga → sadržaj od ruba do ruba */
  @page { size: A4; margin: 10mm 8mm; }
  @media print {
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    tr { break-inside: avoid; }
    thead { display: table-header-group; }
  }
  .summary { flex-wrap: wrap; }
  .summary .stat { min-width: 120px; }
`;

// ─── 1. All employees — selected period ────────────────────────────────────

export function exportDashboardPdf(
  logs: WorkLog[],
  employees: Profile[],
  periodLabel: string
): Promise<boolean> {
  const totalHours = logs.reduce((s, l) => s + Number(l.hours_worked), 0);

  const empRows = employees
    .map(emp => {
      const empLogs = logs.filter(l => l.employee_id === emp.id);
      return { emp, empLogs, hours: empLogs.reduce((s, l) => s + Number(l.hours_worked), 0) };
    })
    .filter(({ empLogs }) => empLogs.length > 0);

  const html = `<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8">
  <title>HVAC Izvješće — ${esc(periodLabel)}</title>
  <style>${baseStyles}</style>
</head>
<body>
  <div class="header">
    <h1>HVAC Dashboard — Izvješće</h1>
    <p>Period: <strong>${esc(periodLabel)}</strong></p>
    <p>Generirano: ${formatDateTime(new Date())}</p>
  </div>

  <div class="summary">
    <div class="stat">
      <div class="stat-label">Ukupni sati</div>
      <div class="stat-value">${formatHours(totalHours)}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Ukupni unosi</div>
      <div class="stat-value">${logs.length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Aktivnih zaposlenika</div>
      <div class="stat-value">${empRows.length}</div>
    </div>
  </div>

  <h2>Pregled po zaposleniku</h2>
  <table>
    <thead>
      <tr>
        <th>Zaposlenik</th><th>E-mail</th><th>Sati</th><th>Unosi</th>
      </tr>
    </thead>
    <tbody>
      ${empRows.map(({ emp, empLogs, hours }) => `<tr>
        <td>${esc(emp.full_name)}</td>
        <td>${esc(emp.email)}</td>
        <td class="hours">${formatHours(hours)}</td>
        <td>${empLogs.length}</td>
      </tr>`).join('')}
    </tbody>
  </table>

  <h2>Detalji radnih zapisa</h2>
  <table>
    <thead>
      <tr>
        <th>Datum</th><th>Zaposlenik</th><th>Opis zadatka</th><th>Lokacija</th><th>Napomena</th><th>Sati</th>
      </tr>
    </thead>
    <tbody>
      ${chrono(logs).map(log => {
        const emp = (log as Record<string, unknown> & { profiles?: { full_name?: string } }).profiles;
        return `<tr>
          <td style="white-space:nowrap">${formatNumeric(log.log_date)}</td>
          <td>${esc(emp?.full_name ?? '—')}</td>
          <td>${esc(log.task_description)}</td>
          <td>${esc(log.location)}</td>
          <td style="color:#64748b">${esc(log.notes ?? '')}</td>
          <td class="hours">${formatHours(Number(log.hours_worked))}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>

  <p class="generated">Izvješće generirano automatski — HVAC Dashboard</p>
</body>
</html>`;

  return downloadPdf(html);
}

// ─── 2. Single employee — selected period ──────────────────────────────────

type OffKind = AbsenceKind | 'praznik';

const OFF_LABEL: Record<OffKind, string> = {
  godisnji: 'Godišnji odmor (GO)',
  bolovanje: 'Bolovanje (BO)',
  slobodan: 'Slobodan dan (SD)',
  praznik: 'Praznik',
};
const OFF_STAT: Record<OffKind, string> = {
  godisnji: 'Godišnji',
  bolovanje: 'Bolovanje',
  slobodan: 'Slobodni dani',
  praznik: 'Praznici',
};

interface OffRow { kind: OffKind; from: string; to: string; workdays: number; label: string; note: string }

/**
 * Odobrene odsutnosti i praznici zaposlenika u periodu, spojeni u raspone.
 * Broje se samo dani pon–pet; praznik ima prednost pred odsutnošću (ne troši dan godišnjeg).
 */
function offDays(employeeId: string, days: string[], cal: WorkCalendar): OffRow[] {
  const rows: OffRow[] = [];
  let lastKey: string | null = null;
  for (const day of days) {
    const info = cal.dayInfo(day);
    if (info.type === 'weekend') continue;
    let key: string | null = null;
    let row: Omit<OffRow, 'from' | 'to' | 'workdays'> | null = null;
    if (info.type === 'holiday') {
      const label = info.label ?? 'Neradni dan';
      key = `praznik:${label}`;
      row = { kind: 'praznik', label: info.company ? label : `${OFF_LABEL.praznik}: ${label}`, note: '' };
    } else {
      const a = cal.absenceOf(employeeId, day);
      if (a) {
        key = `abs:${a.id}`;
        row = { kind: a.kind, label: OFF_LABEL[a.kind], note: a.note ?? '' };
      }
    }
    const prev = rows[rows.length - 1];
    if (key && key === lastKey && prev) {
      prev.to = day;
      prev.workdays++;
    } else if (key && row) {
      rows.push({ ...row, from: day, to: day, workdays: 1 });
    }
    lastKey = key;
  }
  return rows;
}

const pluralDan = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'dan' : 'dana'}`;

export function exportEmployeePdf(
  logs: WorkLog[],
  employee: Profile,
  periodLabel: string,
  /** Dani perioda + radni kalendar → odsutnosti i praznici u izvješću */
  calendar?: { days: string[]; cal: WorkCalendar },
): Promise<boolean> {
  const empLogs = chrono(logs.filter(l => l.employee_id === employee.id));
  const totalHours = empLogs.reduce((s, l) => s + Number(l.hours_worked), 0);

  const off = calendar ? offDays(employee.id, calendar.days, calendar.cal) : [];
  const offTotals = (['godisnji', 'bolovanje', 'slobodan', 'praznik'] as OffKind[])
    .map(kind => ({ kind, n: off.filter(r => r.kind === kind).reduce((s, r) => s + r.workdays, 0) }))
    .filter(t => t.n > 0);
  const creditHours = off.reduce((s, r) => s + r.workdays, 0) * CREDIT_HOURS;

  const html = `<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8">
  <title>HVAC Izvješće — ${esc(employee.full_name)} — ${esc(periodLabel)}</title>
  <style>${baseStyles}</style>
</head>
<body>
  <div class="header">
    <h1>HVAC Dashboard — Izvješće zaposlenika</h1>
    <p>Zaposlenik: <strong>${esc(employee.full_name)}</strong></p>
    <p>E-mail: ${esc(employee.email)}</p>
    <p>Period: <strong>${esc(periodLabel)}</strong></p>
    <p>Generirano: ${formatDateTime(new Date())}</p>
  </div>

  <div class="summary">
    <div class="stat">
      <div class="stat-label">Ukupni sati</div>
      <div class="stat-value">${formatHours(totalHours)}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Ukupni unosi</div>
      <div class="stat-value">${empLogs.length}</div>
    </div>
    ${offTotals.map(t => `<div class="stat">
      <div class="stat-label">${OFF_STAT[t.kind]}</div>
      <div class="stat-value">${pluralDan(t.n)}</div>
    </div>`).join('')}
  </div>

  ${calendar ? `<h2>Odsutnosti i praznici</h2>
  ${off.length === 0
    ? '<p class="empty">U ovom periodu nema godišnjeg, bolovanja, slobodnih dana ni praznika.</p>'
    : `<table>
    <thead>
      <tr><th>Datum</th><th>Vrsta</th><th>Napomena</th><th>Radnih dana</th><th>Priznato</th></tr>
    </thead>
    <tbody>
      ${off.map(r => `<tr>
        <td style="white-space:nowrap">${r.from === r.to ? formatNumeric(r.from) : `${formatNumeric(r.from)} – ${formatNumeric(r.to)}`}</td>
        <td>${esc(r.label)}</td>
        <td style="color:#64748b">${esc(r.note)}</td>
        <td>${r.workdays}</td>
        <td class="hours">${formatHours(r.workdays * CREDIT_HOURS)}</td>
      </tr>`).join('')}
    </tbody>
  </table>
  <p class="note">Broje se samo radni dani (pon–pet). Za praznik i odobrenu odsutnost priznaje se ${formatHours(CREDIT_HOURS)} po danu – ukupno ${formatHours(creditHours)}.</p>`}` : ''}

  <h2>Radni zapisi</h2>
  ${empLogs.length === 0
    ? '<p class="empty">Nema radnih zapisa u ovom periodu.</p>'
    : `<table>
    <thead>
      <tr>
        <th>Datum</th><th>Opis zadatka</th><th>Lokacija</th><th>Napomena</th><th>Sati</th>
      </tr>
    </thead>
    <tbody>
      ${empLogs.map(log => `<tr>
        <td style="white-space:nowrap">${formatNumeric(log.log_date)}</td>
        <td>${esc(log.task_description)}</td>
        <td>${esc(log.location)}</td>
        <td style="color:#64748b">${esc(log.notes ?? '')}</td>
        <td class="hours">${formatHours(Number(log.hours_worked))}</td>
      </tr>`).join('')}
    </tbody>
  </table>`}

  <p class="generated">Izvješće generirano automatski — HVAC Dashboard</p>
</body>
</html>`;

  return downloadPdf(html);
}

// ─── 3. Per-employee sections — full month (page break between employees) ──

export function exportMonthPerEmployeePdf(
  logs: WorkLog[],
  employees: Profile[],
  monthLabel: string
): Promise<boolean> {
  const totalHours = logs.reduce((s, l) => s + Number(l.hours_worked), 0);
  const activeEmployees = employees.filter(emp => logs.some(l => l.employee_id === emp.id));

  const employeeSections = activeEmployees.map((emp, idx) => {
    const empLogs = chrono(logs.filter(l => l.employee_id === emp.id));
    const empHours = empLogs.reduce((s, l) => s + Number(l.hours_worked), 0);

    return `<div class="${idx === 0 ? 'first-section' : 'emp-section'}">
      <div class="header">
        <h1>${esc(emp.full_name)}</h1>
        <p>E-mail: ${esc(emp.email)}</p>
        <p>Period: <strong>${esc(monthLabel)}</strong></p>
      </div>
      <div class="summary">
        <div class="stat">
          <div class="stat-label">Ukupni sati</div>
          <div class="stat-value">${formatHours(empHours)}</div>
        </div>
        <div class="stat">
          <div class="stat-label">Ukupni unosi</div>
          <div class="stat-value">${empLogs.length}</div>
        </div>
      </div>
      <h2>Radni zapisi</h2>
      ${empLogs.length === 0
        ? '<p class="empty">Nema radnih zapisa u ovom periodu.</p>'
        : `<table>
        <thead>
          <tr>
            <th>Datum</th><th>Opis zadatka</th><th>Lokacija</th><th>Napomena</th><th>Sati</th>
          </tr>
        </thead>
        <tbody>
          ${empLogs.map(log => `<tr>
            <td style="white-space:nowrap">${formatNumeric(log.log_date)}</td>
            <td>${esc(log.task_description)}</td>
            <td>${esc(log.location)}</td>
            <td style="color:#64748b">${esc(log.notes ?? '')}</td>
            <td class="hours">${formatHours(Number(log.hours_worked))}</td>
          </tr>`).join('')}
        </tbody>
      </table>`}
    </div>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8">
  <title>HVAC Izvješće po zaposlenicima — ${esc(monthLabel)}</title>
  <style>
    ${baseStyles}
    .emp-section { page-break-before: always; break-before: page; padding-top: 32px; }
    .first-section { padding-top: 0; }
  </style>
</head>
<body>
  <!-- Cover summary -->
  <div class="header">
    <h1>HVAC Dashboard — Mjesečno izvješće po zaposlenicima</h1>
    <p>Period: <strong>${esc(monthLabel)}</strong></p>
    <p>Generirano: ${formatDateTime(new Date())}</p>
  </div>

  <div class="summary">
    <div class="stat">
      <div class="stat-label">Ukupni sati</div>
      <div class="stat-value">${formatHours(totalHours)}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Aktivnih zaposlenika</div>
      <div class="stat-value">${activeEmployees.length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Ukupni unosi</div>
      <div class="stat-value">${logs.length}</div>
    </div>
  </div>

  <h2>Pregled po zaposleniku</h2>
  <table>
    <thead>
      <tr>
        <th>Zaposlenik</th><th>E-mail</th><th>Sati</th><th>Unosi</th>
      </tr>
    </thead>
    <tbody>
      ${activeEmployees.map(emp => {
        const empLogs = logs.filter(l => l.employee_id === emp.id);
        const empHours = empLogs.reduce((s, l) => s + Number(l.hours_worked), 0);
        return `<tr>
          <td>${esc(emp.full_name)}</td>
          <td>${esc(emp.email)}</td>
          <td class="hours">${formatHours(empHours)}</td>
          <td>${empLogs.length}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>

  ${employeeSections}

  <p class="generated">Izvješće generirano automatski — HVAC Dashboard</p>
</body>
</html>`;

  return downloadPdf(html);
}

// ─── 4. Izvješće za klijenta – posjeti, sati i servisirani uređaji ──────────

export function exportClientPdf(
  client: ClientWithSites,
  logs: WorkLogWithEmployee[],
  periodLabel: string,
  logDevices: Record<string, string[]>,
): Promise<boolean> {
  const totalHours = logs.reduce((s, l) => s + Number(l.hours_worked), 0);
  const visits = new Set(logs.map(l => l.log_date)).size;
  const siteById = new Map(client.sites.map(s => [s.id, s]));
  const deviceById = new Map(client.sites.flatMap(s => s.devices.map(d => [d.id, d] as const)));
  const deviceName = (id: string) => {
    const d = deviceById.get(id);
    if (!d) return '';
    return [[d.brand, d.model].filter(Boolean).join(' ') || deviceKindLabel(d), d.serial_number ? `(S/N ${d.serial_number})` : '']
      .filter(Boolean).join(' ');
  };
  const multiSite = client.sites.length > 1;

  const html = `<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8">
  <title>Izvješće – ${esc(client.name)} – ${esc(periodLabel)}</title>
  <style>${baseStyles}</style>
</head>
<body>
  <div class="header">
    <h1>${esc(client.name)}</h1>
    <p>${esc(CLIENT_KIND_LABEL[client.kind])}${client.oib ? ` · OIB ${esc(client.oib)}` : ''}</p>
    <p>${client.sites.filter(s => !s.archived_at).map(s => esc(siteAddress(s))).join('<br>')}</p>
    <p>Period: <strong>${esc(periodLabel)}</strong></p>
    <p>Generirano: ${formatDateTime(new Date())}</p>
  </div>

  <div class="summary">
    <div class="stat"><div class="stat-label">Ukupni sati</div><div class="stat-value">${formatHours(totalHours)}</div></div>
    <div class="stat"><div class="stat-label">Posjeti</div><div class="stat-value">${visits}</div></div>
    <div class="stat"><div class="stat-label">Unosi</div><div class="stat-value">${logs.length}</div></div>
  </div>

  <h2>Obavljeni radovi</h2>
  ${logs.length === 0 ? '<p class="empty">U ovom periodu nije bilo posjeta.</p>' : `<table>
    <thead><tr><th>Datum</th>${multiSite ? '<th>Objekt</th>' : ''}<th>Opis</th><th>Uređaji</th><th>Tehničar</th><th>Sati</th></tr></thead>
    <tbody>
      ${[...logs].sort((a, b) => a.log_date.localeCompare(b.log_date)).map(l => {
        const site = l.site_id ? siteById.get(l.site_id) : undefined;
        return `<tr>
          <td style="white-space:nowrap">${formatNumeric(l.log_date)}</td>
          ${multiSite ? `<td>${esc(site ? siteAddress(site) : l.location)}</td>` : ''}
          <td>${esc(l.task_description)}${l.notes ? `<br><span style="color:#64748b">${esc(l.notes)}</span>` : ''}</td>
          <td>${(logDevices[l.id] ?? []).map(id => esc(deviceName(id))).join('<br>')}</td>
          <td>${esc(l.profiles?.full_name ?? '—')}</td>
          <td class="hours">${formatHours(Number(l.hours_worked))}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>`}

  <p class="generated">Izvješće generirano automatski — HVAC Dashboard</p>
</body>
</html>`;

  return downloadPdf(html);
}

// ─── Povratna informacija korisniku ─────────────────────────────────────────

/** Toast dok se PDF izrađuje, zatim potvrda preuzimanja ili greška. */
export function reportExport(job: Promise<boolean>) {
  toast.promise(job.then(ok => { if (!ok) throw new Error(); }), {
    loading: 'Izrađujem PDF…',
    success: 'PDF je preuzet',
    error: 'PDF nije izrađen – pokušajte ponovno.',
  });
}

// ─── 5. Sati i vrijednost – gdje je otišlo vrijeme ──────────────────────────

export function exportHoursValuePdf(
  b: Breakdown,
  periodLabel: string,
  groupLabel: string,
  filterLabel: string | null,
  showValue: boolean,
): Promise<boolean> {
  const t = b.total;
  const rate = nodeRate(t);
  const flat = flattenBreakdown(b.rows);
  const html = `<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8">
  <title>Sati i vrijednost – ${esc(periodLabel)}</title>
  <style>${baseStyles}
    td.num, th.num { text-align: right; white-space: nowrap; }
    tr.d0 td { font-weight: 600; }
    tr.d1 td:first-child { padding-left: 28px; }
    tr.d2 td:first-child { padding-left: 48px; color: #475569; }
    tfoot td { font-weight: 700; border-top: 2px solid #cbd5e1; }
  </style>
</head>
<body>
  <div class="header">
    <h1>Sati i vrijednost</h1>
    <p>Period: <strong>${esc(periodLabel)}</strong> · Grupirano po: ${esc(groupLabel)}${filterLabel ? ` · Filtar: ${esc(filterLabel)}` : ''}</p>
    <p>Generirano: ${formatDateTime(new Date())}</p>
  </div>

  <div class="summary">
    <div class="stat"><div class="stat-label">Ukupni sati</div><div class="stat-value">${formatHours(t.hours)}</div></div>
    <div class="stat"><div class="stat-label">Bez naloga</div><div class="stat-value">${formatHours(t.byKind.none)}</div></div>
    ${showValue ? `<div class="stat"><div class="stat-label">Vrijednost</div><div class="stat-value">${formatEur(t.value)}</div></div>
    <div class="stat"><div class="stat-label">Prosjek</div><div class="stat-value">${rate !== null ? formatRate(rate) : '—'}</div></div>` : ''}
  </div>

  <h2>Po vrsti posla</h2>
  <table>
    <thead><tr><th>Vrsta posla</th><th class="num">Sati</th><th class="num">Udio</th></tr></thead>
    <tbody>
      ${KIND_KEYS.filter(k => t.byKind[k] > 0).map(k => `<tr><td>${esc(KIND_KEY_LABEL[k])}</td><td class="num">${formatHours(t.byKind[k])}</td><td class="num">${Math.round((t.byKind[k] / t.hours) * 100)} %</td></tr>`).join('')}
    </tbody>
  </table>

  <h2>Po ${esc(groupLabel.toLowerCase())}</h2>
  ${flat.length === 0 ? '<p class="empty">U ovom periodu nema upisanih sati.</p>' : `<table>
    <thead><tr><th>Naziv</th><th class="num">Sati</th><th class="num">Plan</th>${showValue ? '<th class="num">Vrijednost</th><th class="num">€/h</th>' : ''}</tr></thead>
    <tbody>
      ${flat.map(({ node: n, depth }) => {
        const r = nodeRate(n);
        return `<tr class="d${Math.min(depth, 2)}">
          <td>${esc(n.label)}${n.sublabel && depth > 0 ? ` <span style="color:#64748b;font-weight:400">· ${esc(n.sublabel)}</span>` : ''}</td>
          <td class="num">${formatHours(n.hours)}</td>
          <td class="num">${n.plan > 0 ? formatHours(n.plan) : '—'}</td>
          ${showValue ? `<td class="num">${n.value > 0 ? formatEur(n.value) : '—'}</td><td class="num">${r !== null ? formatRate(r) : '—'}</td>` : ''}
        </tr>`;
      }).join('')}
    </tbody>
    <tfoot><tr><td>Ukupno</td><td class="num">${formatHours(t.hours)}</td><td class="num">${t.plan > 0 ? formatHours(t.plan) : '—'}</td>${showValue ? `<td class="num">${formatEur(t.value)}</td><td class="num">${rate !== null ? formatRate(rate) : '—'}</td>` : ''}</tr></tfoot>
  </table>`}

  <p class="generated">Vrijednost = sati u periodu × (cijena naloga / svi sati na nalogu). Nalozi bez cijene i rad bez naloga nemaju vrijednost.</p>
</body>
</html>`;

  return downloadPdf(html);
}
