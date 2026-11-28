// A labelled drop-down. "anyLabel" adds an empty first choice, used by filters.
import { readable } from '../utils/format';

export default function Select({ label, options, anyLabel, ...props }) {
  return (
    <label>
      {label}
      <select {...props}>
        {anyLabel && <option value="">{anyLabel}</option>}
        {options.map((option) => (
          <option key={option} value={option}>
            {readable(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
