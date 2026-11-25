import { describe, expect, it } from 'vitest';
import {
  cap,
  errorMessage,
  formatRange,
  fromLocalInput,
  percent,
  toLocalInput,
} from '../utils/format.js';

describe('date helpers', () => {
  it('round-trips a UTC instant through the datetime-local input', () => {
    const iso = '2030-03-05T10:30:00.000Z';
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
  });
  it('empty values stay empty', () => {
    expect(toLocalInput('')).toBe('');
    expect(fromLocalInput('')).toBe('');
  });
  it('formatRange shows the end date only when the event spans days', () => {
    const same = formatRange('2030-03-05T10:00:00Z', '2030-03-05T12:00:00Z');
    const multi = formatRange('2030-03-05T10:00:00Z', '2030-03-07T12:00:00Z');
    expect(multi.length).toBeGreaterThan(same.length);
    expect(formatRange(undefined)).toBe('-');
  });
});

describe('misc helpers', () => {
  it('percent', () => {
    expect(percent(0.756)).toBe('76%');
    expect(percent(0)).toBe('0%');
    expect(percent(null)).toBe('-');
  });
  it('cap + errorMessage', () => {
    expect(cap('workshop')).toBe('Workshop');
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage(undefined)).toBe('Something went wrong');
  });
});
