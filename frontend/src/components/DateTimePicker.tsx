import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

interface DateTimePickerProps {
  value: Date;
  minDate?: Date;
  onChange: (value: Date) => void;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const HOURS = Array.from({ length: 12 }, (_, index) => 12 - index);
const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5);

function isBeforeDate(first: Date, second: Date): boolean {
  return new Date(first.getFullYear(), first.getMonth(), first.getDate()).getTime()
    < new Date(second.getFullYear(), second.getMonth(), second.getDate()).getTime();
}

function dateTimeLabel(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const year = date.getFullYear();
  const hour = String(date.getHours() % 12 || 12).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  const period = date.getHours() >= 12 ? "PM" : "AM";
  return `${month}/${day}/${year} ${hour}:${minute} ${period}`;
}

function calendarDays(month: Date): Date[] {
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const startDay = new Date(
    firstDay.getFullYear(),
    firstDay.getMonth(),
    firstDay.getDate() - firstDay.getDay(),
  );
  return Array.from({ length: 42 }, (_, index) => (
    new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate() + index)
  ));
}

function timeFor(value: Date, hour: number, minute: number, isPm: boolean): Date {
  const candidate = new Date(value);
  candidate.setHours((hour % 12) + (isPm ? 12 : 0), minute, 0, 0);
  return candidate;
}

export default function DateTimePicker({ value, minDate = new Date(), onChange }: DateTimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(
    () => new Date(value.getFullYear(), value.getMonth(), 1),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const currentHour = value.getHours() % 12 || 12;
  const isPm = value.getHours() >= 12;

  useEffect(() => {
    if (!isOpen) return undefined;

    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  function updateTime(hour: number, minute: number, pm: boolean) {
    onChange(timeFor(value, hour, minute, pm));
  }

  function selectDate(date: Date) {
    if (isBeforeDate(date, minDate)) return;
    const updated = new Date(value);
    updated.setFullYear(date.getFullYear(), date.getMonth(), date.getDate());
    onChange(updated);
    setVisibleMonth(new Date(date.getFullYear(), date.getMonth(), 1));
  }

  const days = calendarDays(visibleMonth);
  const monthLabel = visibleMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="date-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        id="departure-picker"
        className="date-picker-trigger"
        type="button"
        aria-label={`Departure date and time: ${dateTimeLabel(value)}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        onClick={() => setIsOpen((open) => !open)}
      >
        <span>{dateTimeLabel(value)}</span>
        <CalendarDays size={17} aria-hidden="true" />
      </button>
      {isOpen && (
        <div
          className="date-picker-popover"
          id={popoverId}
          role="dialog"
          aria-label="Choose departure date and time"
        >
          <div className="calendar-panel">
            <div className="calendar-header">
              <button
                type="button"
                className="calendar-nav"
                aria-label="Previous month"
                onClick={() => setVisibleMonth(new Date(
                  visibleMonth.getFullYear(),
                  visibleMonth.getMonth() - 1,
                  1,
                ))}
              >
                <ChevronLeft size={17} />
              </button>
              <strong>{monthLabel}</strong>
              <button
                type="button"
                className="calendar-nav"
                aria-label="Next month"
                onClick={() => setVisibleMonth(new Date(
                  visibleMonth.getFullYear(),
                  visibleMonth.getMonth() + 1,
                  1,
                ))}
              >
                <ChevronRight size={17} />
              </button>
            </div>
            <div className="calendar-grid" aria-label={`Calendar for ${monthLabel}`}>
              {WEEKDAYS.map((day) => (
                <span className="calendar-weekday" key={day} aria-hidden="true">{day}</span>
              ))}
              {days.map((day) => {
                const isSelected = day.toDateString() === value.toDateString();
                const isCurrentMonth = day.getMonth() === visibleMonth.getMonth();
                const isDisabled = isBeforeDate(day, minDate);
                return (
                  <button
                    className={`calendar-day ${isSelected ? "is-selected" : ""} ${isCurrentMonth ? "" : "is-outside"}`}
                    type="button"
                    key={day.toISOString()}
                    aria-label={day.toLocaleDateString(undefined, {
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                      year: "numeric",
                    })}
                    aria-pressed={isSelected}
                    disabled={isDisabled}
                    onClick={() => selectDate(day)}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="time-picker-columns" aria-label="Time">
            <div className="time-picker-column" aria-label="Hour">
              {HOURS.map((hour) => (
                <button
                  type="button"
                  key={hour}
                  className={currentHour === hour ? "is-selected" : ""}
                  aria-pressed={currentHour === hour}
                  disabled={timeFor(value, hour, value.getMinutes(), isPm) < minDate}
                  onClick={() => updateTime(hour, value.getMinutes(), isPm)}
                >
                  {hour}
                </button>
              ))}
            </div>
            <div className="time-picker-column" aria-label="Minute">
              {MINUTES.map((minute) => (
                <button
                  type="button"
                  key={minute}
                  className={value.getMinutes() === minute ? "is-selected" : ""}
                  aria-pressed={value.getMinutes() === minute}
                  disabled={timeFor(value, currentHour, minute, isPm) < minDate}
                  onClick={() => updateTime(currentHour, minute, isPm)}
                >
                  {String(minute).padStart(2, "0")}
                </button>
              ))}
            </div>
            <div className="time-picker-column" aria-label="AM or PM">
              {(["AM", "PM"] as const).map((period) => {
                const periodIsPm = period === "PM";
                return (
                  <button
                    type="button"
                    key={period}
                    className={isPm === periodIsPm ? "is-selected" : ""}
                    aria-pressed={isPm === periodIsPm}
                    disabled={timeFor(value, currentHour, value.getMinutes(), periodIsPm) < minDate}
                    onClick={() => updateTime(currentHour, value.getMinutes(), periodIsPm)}
                  >
                    {period}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="date-picker-footer">
            <span>Times shown in your local timezone</span>
            <button type="button" onClick={() => setIsOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
