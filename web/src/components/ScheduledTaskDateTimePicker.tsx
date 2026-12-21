import { SectionSelectTrigger as SelectTrigger } from "@/components/SectionForm";
import { useState } from "react";
import { enUS, zhCN, zhTW, ja, ko, es, de, fr } from "react-day-picker/locale";

import { CalendarDays } from "@/components/icons";
import { AppPopoverContent } from "@/components/AppPopover";
import { AppSelectItem as SelectItem, AppSelectContent } from "@/components/AppSelectContent";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/i18n";

const calendarLocales = { "zh-CN": zhCN, "zh-TW": zhTW, en: enUS, ja, ko, es, de, fr };
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const minutes = Array.from({ length: 60 }, (_, i) =>
  String(i).padStart(2, "0"),
);

type PickerProps = {
  id: string;
  value: string;
  onChange: (value: string) => void;
};

export function ScheduledTaskTimePicker({ id, value, onChange }: PickerProps) {
  const { t } = useI18n();
  const [hour, minute] = value.split(":");

  return (
    <div className="flex items-center gap-1.5">
      <Select
        value={hour}
        onValueChange={(next) => onChange(`${next}:${minute}`)}
      >
        <SelectTrigger
          id={id}
          className="w-20 tabular-nums"
          aria-label={t("schedule.hour")}
        >
          <SelectValue />
        </SelectTrigger>
        <AppSelectContent className="min-w-20 max-h-56" collisionPadding={12}>
          {hours.map((item) => (
            <SelectItem key={item} value={item}>
              {item}
            </SelectItem>
          ))}
        </AppSelectContent>
      </Select>
      <span className="text-muted-foreground" aria-hidden>
        :
      </span>
      <Select
        value={minute}
        onValueChange={(next) => onChange(`${hour}:${next}`)}
      >
        <SelectTrigger
          className="w-20 tabular-nums"
          aria-label={t("schedule.minute")}
        >
          <SelectValue />
        </SelectTrigger>
        <AppSelectContent className="min-w-20 max-h-56" collisionPadding={12}>
          {minutes.map((item) => (
            <SelectItem key={item} value={item}>
              {item}
            </SelectItem>
          ))}
        </AppSelectContent>
      </Select>
    </div>
  );
}

export function ScheduledTaskDateTimePicker({
  id,
  value,
  onChange,
}: PickerProps) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [date, time] = value.split("T");
  const selected = new Date(`${date}T12:00:00`);
  const formattedDate = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(selected);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            className="pudding-custom-radius h-9 min-w-44 flex-1 justify-start rounded-lg bg-background px-3 font-normal shadow-none"
            aria-label={`${t("schedule.date")} · ${formattedDate}`}
          >
            <CalendarDays className="text-muted-foreground" />
            {formattedDate}
          </Button>
        </PopoverTrigger>
        <AppPopoverContent
          align="start"
          collisionPadding={12}
          className="no-drag-region w-auto max-h-(--radix-popover-content-available-height) overflow-y-auto p-0"
        >
          <Calendar
            mode="single"
            required
            autoFocus
            fixedWeeks
            defaultMonth={selected}
            selected={selected}
            locale={calendarLocales[locale]}
            className="p-3 [--cell-size:--spacing(8)]"
            onSelect={(next) => {
              const day = [
                next.getFullYear(),
                String(next.getMonth() + 1).padStart(2, "0"),
                String(next.getDate()).padStart(2, "0"),
              ].join("-");
              onChange(`${day}T${time}`);
              setOpen(false);
            }}
          />
        </AppPopoverContent>
      </Popover>
      <ScheduledTaskTimePicker
        id={`${id}-hour`}
        value={time}
        onChange={(next) => onChange(`${date}T${next}`)}
      />
    </div>
  );
}
