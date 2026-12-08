import { classNames } from "../../utils/className";

export type SegmentOption<TValue extends string> = {
  label: string;
  value: TValue;
};

type SegmentedControlProps<TValue extends string> = {
  options: Array<SegmentOption<TValue>>;
  value: TValue;
  onChange: (value: TValue) => void;
};

export function SegmentedControl<TValue extends string>({
  onChange,
  options,
  value
}: SegmentedControlProps<TValue>) {
  return (
    <div className="segmented-control" role="tablist">
      {options.map((option) => (
        <button
          className={classNames("segmented-control__item", option.value === value && "is-active")}
          key={option.value}
          onClick={() => onChange(option.value)}
          role="tab"
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
