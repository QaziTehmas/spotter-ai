import { useEffect, useId, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { suggestLocations } from "../api";
import type { LocationSuggestion } from "../api";

interface AddressAutocompleteProps {
  id: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}

export default function AddressAutocomplete({
  id,
  value,
  placeholder,
  onChange,
}: AddressAutocompleteProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const listboxId = useId();
  const query = value.trim();
  const canSearch = isFocused && query.length >= 3;

  useEffect(() => {
    setSuggestions([]);
    setActiveIndex(-1);
    setErrorMessage("");
    if (!isFocused || query.length < 3) {
      setStatus("idle");
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus("loading");
      try {
        const results = await suggestLocations(query, controller.signal);
        setSuggestions(results);
        setStatus("ready");
      } catch (error) {
        if (controller.signal.aborted) return;
        setStatus("error");
        setErrorMessage(error instanceof Error ? error.message : "Location search failed.");
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isFocused, query]);

  function chooseSuggestion(suggestion: LocationSuggestion) {
    onChange(suggestion.label);
    setIsFocused(false);
    setSuggestions([]);
    setActiveIndex(-1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!canSearch || suggestions.length === 0) {
      if (event.key === "Escape") setIsFocused(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, suggestions.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      chooseSuggestion(suggestions[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setIsFocused(false);
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value);
  }

  return (
    <div className="autocomplete">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={canSearch && status !== "idle"}
        aria-controls={canSearch && suggestions.length > 0 ? listboxId : undefined}
        aria-activedescendant={activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        required
        maxLength={200}
        onChange={handleInputChange}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        onKeyDown={handleKeyDown}
      />
      <span className="autocomplete-hint">Type 3 or more characters for suggestions.</span>
      {canSearch && (status === "loading" || status === "error" || status === "ready") && (
        <div className="autocomplete-menu">
          {status === "loading" && <div className="autocomplete-message" role="status">Searching locations…</div>}
          {status === "error" && (
            <div className="autocomplete-message autocomplete-error" role="alert">
              Suggestions unavailable: {errorMessage}
            </div>
          )}
          {status === "ready" && suggestions.length === 0 && (
            <div className="autocomplete-message" role="status">No matches. You can still use this location.</div>
          )}
          {status === "ready" && suggestions.length > 0 && (
            <ul className="autocomplete-list" id={listboxId} role="listbox" aria-label="Location suggestions">
              {suggestions.map((suggestion, index) => (
                <li
                  className="autocomplete-option"
                  id={`${listboxId}-${index}`}
                  key={`${suggestion.label}-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseSuggestion(suggestion)}
                >
                  {suggestion.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
