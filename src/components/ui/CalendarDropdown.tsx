import type { ChangeEvent } from 'react';
import { Select } from 'radix-ui';
import type { DropdownProps } from 'react-day-picker';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';

/**
 * Zamjena za izvorni <select> u zaglavlju react-day-pickera (mjesec / godina),
 * stilizirana kao ostatak aplikacije. DayPicker čita samo `e.target.value`.
 */
export function CalendarDropdown({ options = [], value, onChange, disabled, 'aria-label': ariaLabel }: DropdownProps) {
  const current = options.find(o => o.value === Number(value));

  const change = (v: string) => onChange?.({ target: { value: v } } as unknown as ChangeEvent<HTMLSelectElement>);

  return (
    <Select.Root value={String(value)} onValueChange={change} disabled={disabled}>
      <Select.Trigger
        aria-label={ariaLabel}
        className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-900 capitalize hover:bg-slate-50 data-[state=open]:bg-slate-100 data-[state=open]:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <Select.Value>{current?.label}</Select.Value>
        <Select.Icon><ChevronDown size={14} className="text-slate-500" aria-hidden="true" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          collisionPadding={12}
          className="z-[70] min-w-[var(--radix-select-trigger-width)] max-h-[min(18rem,var(--radix-select-content-available-height))] overflow-hidden bg-white border border-slate-200 rounded-xl shadow-xl"
        >
          <Select.ScrollUpButton className="flex justify-center py-1 text-slate-500">
            <ChevronUp size={14} aria-hidden="true" />
          </Select.ScrollUpButton>
          <Select.Viewport className="p-1">
            {options.map(o => (
              <Select.Item
                key={o.value}
                value={String(o.value)}
                disabled={o.disabled}
                className="relative flex items-center gap-2 pl-7 pr-3 py-1.5 rounded-lg text-sm text-slate-700 capitalize tabular-nums cursor-pointer select-none outline-none data-[highlighted]:bg-blue-50 data-[highlighted]:text-blue-900 data-[state=checked]:font-semibold data-[state=checked]:text-blue-700 data-[disabled]:opacity-35 data-[disabled]:cursor-not-allowed"
              >
                <Select.ItemIndicator className="absolute left-2 inline-flex">
                  <Check size={14} aria-hidden="true" />
                </Select.ItemIndicator>
                <Select.ItemText>{o.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
          <Select.ScrollDownButton className="flex justify-center py-1 text-slate-500">
            <ChevronDown size={14} aria-hidden="true" />
          </Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
