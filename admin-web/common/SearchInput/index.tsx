import type { ChangeEvent } from "react";
import { Icon } from "../Icon";

type SearchInputProps = {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
};

export function SearchInput({ onChange, placeholder, value }: SearchInputProps) {
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value);
  }

  return (
    <label className="search-input">
      <Icon className="search-input__icon" name="search" />
      <input value={value} onChange={handleChange} placeholder={placeholder} />
    </label>
  );
}
