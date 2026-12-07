import { useState } from 'react';
import { Popover } from 'radix-ui';
import { DayPicker } from 'react-day-picker';
import { hr } from 'react-day-picker/locale/hr';
import 'react-day-picker/style.css';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { addYears, parseISO } from 'date-fns';
import type { Period, PeriodView } from '../hooks/usePeriod';
import { capitalize, monthName, toISODate } from '../lib/format-date';
import { todayISO } from '../lib/utils';
import { cn } from '../lib/utils';
import { CalendarDropdown } from './ui/CalendarDropdown';

const VIEW_LABEL: Record<PeriodView, string> = { week: 'Tjedan', month: 'Mjesec', custom: 'Prilagođeno' };
const PREV_LABEL = { week: 'Prethodni tjedan', month: 'Prethodni mjesec' } as const;
const NEXT_LABEL = { week: 'Sljedeći tjedan', month: 'Sljedeći mjesec' } as const;

/** Segmentirani odabir prikaza (Tjedan / Mjesec / Prilagođeno). */
export function ViewToggle({ period, views }: { period: Period; views: PeriodView[] }) {
  return (
    <div role="group" aria-label="Prikaz perioda" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
      {views.map(v => {
        const active = period.view === v;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={active}
            onClick={() => !active && period.setView(v)}
            className={cn(
              'min-h-10 sm:min-h-0 px-3 py-1.5 font-medium rounded-md transition-colors',
              active ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100',
            )}
          >
            {VIEW_LABEL[v]}
          </button>
        );
      })}
    </div>
  );
}

/** ‹ [2. – 8. studenoga 2026. ▾] › [Danas] – klik na oznaku otvara kalendar. */
export function PeriodStepper({ period, className }: { period: Period; className?: string }) {
  const [open, setOpen] = useState(false);
  if (period.view === 'custom') return null;
  const v = period.view;

  const pick = (day: string) => {
    period.goTo(day);
    setOpen(false);
  };

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className="flex items-center bg-white border border-slate-200 rounded-lg text-sm flex-1 sm:flex-none">
        <button
          type="button"
          onClick={() => period.shift(-1)}
          aria-label={PREV_LABEL[v]}
          className="p-2.5 sm:p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 rounded-l-lg"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <Popover.Root open={open} onOpenChange={setOpen} modal>
          <Popover.Trigger
            type="button"
            aria-label={`${period.label} – odaberi ${v === 'month' ? 'mjesec' : 'tjedan'} u kalendaru`}
            className="flex-1 sm:flex-none self-stretch inline-flex items-center justify-center gap-1 px-2 sm:px-3 font-medium text-slate-800 sm:min-w-44 text-xs sm:text-sm tabular-nums hover:bg-slate-50 data-[state=open]:bg-slate-100"
          >
            <span aria-live="polite">{period.label}</span>
            <ChevronDown size={14} className="text-slate-500 shrink-0" aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="center"
              sideOffset={6}
              collisionPadding={12}
              className="z-60 bg-white border border-slate-200 rounded-xl shadow-xl p-3 rdp-hvac"
            >
              {v === 'month'
                ? <MonthGrid period={period} onPick={pick} />
                : <WeekCalendar period={period} onPick={pick} />}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {/* Disabled gumb ne prima hover u svim preglednicima → tooltip na omotaču */}
        <span title={period.canGoNext ? undefined : 'Ne može se ići u budućnost'} className="inline-flex">
          <button
            type="button"
            onClick={() => period.shift(1)}
            disabled={!period.canGoNext}
            aria-label={period.canGoNext ? NEXT_LABEL[v] : `${NEXT_LABEL[v]} (ne može se ići u budućnost)`}
            className="p-2.5 sm:p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent rounded-r-lg"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </span>
      </div>
      {!period.isCurrent && (
        <button
          type="button"
          onClick={period.goToday}
          className="min-h-10 sm:min-h-0 px-3 py-1.5 text-sm font-medium text-blue-700 bg-white border border-slate-200 hover:bg-blue-50 rounded-lg"
        >
          Danas
        </button>
      )}
    </div>
  );
}

/** Godina ‹ 2026 › + mreža 12 mjeseci. */
function MonthGrid({ period, onPick }: { period: Period; onPick: (day: string) => void }) {
  const selYear = Number(period.start.slice(0, 4));
  const selMonth = Number(period.start.slice(5, 7)) - 1;
  const [year, setYear] = useState(selYear);
  const today = todayISO();
  const curYear = Number(today.slice(0, 4));
  const curMonth = Number(today.slice(5, 7)) - 1;
  const maxYear = period.max ? Number(period.max.slice(0, 4)) : Infinity;
  const maxMonth = period.max ? Number(period.max.slice(5, 7)) - 1 : 11;

  return (
    <div className="w-64">
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={() => setYear(y => y - 1)} aria-label="Prethodna godina"
          className="p-2 rounded-lg text-slate-600 hover:bg-slate-100">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="text-sm font-semibold text-slate-900 tabular-nums" aria-live="polite">{year}.</span>
        <button type="button" onClick={() => setYear(y => y + 1)} disabled={year >= maxYear} aria-label="Sljedeća godina"
          className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent">
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {Array.from({ length: 12 }, (_, m) => {
          const selected = year === selYear && m === selMonth;
          const current = year === curYear && m === curMonth;
          const disabled = year > maxYear || (year === maxYear && m > maxMonth);
          return (
            <button
              key={m}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onPick(`${year}-${String(m + 1).padStart(2, '0')}-01`)}
              className={cn(
                'min-h-10 px-2 py-2 text-sm rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed',
                selected ? 'bg-blue-600 text-white font-semibold'
                  : current ? 'text-blue-700 font-semibold ring-1 ring-blue-200 hover:bg-blue-50'
                  : 'text-slate-700 hover:bg-slate-100',
              )}
            >
              {capitalize(monthName(m))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Kalendar s padajućim mjesecom/godinom; odabrani tjedan je označen, klik na dan bira njegov tjedan. */
function WeekCalendar({ period, onPick }: { period: Period; onPick: (day: string) => void }) {
  const start = parseISO(period.start);
  const end = parseISO(period.end);
  const max = period.max ? parseISO(period.max) : undefined;

  return (
    <DayPicker
      mode="single"
      locale={hr}
      weekStartsOn={1}
      showWeekNumber
      captionLayout="dropdown"
      components={{ Dropdown: CalendarDropdown }}
      startMonth={new Date(2015, 0)}
      endMonth={max ?? addYears(new Date(), 2)}
      defaultMonth={start}
      selected={undefined}
      onSelect={d => d && onPick(toISODate(d))}
      modifiers={{ inWeek: { from: start, to: end } }}
      modifiersClassNames={{ inWeek: 'rdp-in-week' }}
      disabled={max ? [{ after: max }] : undefined}
      autoFocus
    />
  );
}
