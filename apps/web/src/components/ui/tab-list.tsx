import { useState, type KeyboardEvent } from "react";

export function TabList<T extends string>({
  id,
  label,
  className,
  options,
  selected,
  onSelect,
  disabled,
}: {
  id: string;
  label: string;
  className: string;
  options: readonly { value: T; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
  disabled?: boolean;
}) {
  const [focused, setFocused] = useState<T | null>(null);

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
    )
      return;
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'button[role="tab"]:enabled',
      ),
    );
    const current = tabs.findIndex((tab) => tab === event.target);
    if (current === -1) return;
    const forward = getComputedStyle(event.currentTarget).direction !== "rtl";
    const step = (event.key === "ArrowRight") === forward ? 1 : -1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (current + step + tabs.length) % tabs.length;
    event.preventDefault();
    tabs[next].focus();
  }

  return (
    <div
      className={className}
      role="tablist"
      aria-label={label}
      onKeyDown={moveFocus}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocused(null);
      }}
    >
      {options.map(({ value, label }) => (
        <button
          key={value}
          id={`${id}-${value}-tab`}
          type="button"
          role="tab"
          aria-selected={value === selected}
          tabIndex={value === (focused ?? selected) ? 0 : -1}
          disabled={disabled}
          onFocus={() => setFocused(value)}
          onClick={() => onSelect(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
