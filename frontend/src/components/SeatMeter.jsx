/** Capacity bar: green while seats remain, amber when nearly full, red when full. */
export default function SeatMeter({ capacity, seatsTaken }) {
  const ratio = capacity ? Math.min(seatsTaken / capacity, 1) : 0;
  const tone = ratio >= 1 ? 'full' : ratio >= 0.8 ? 'warn' : '';
  const left = Math.max(capacity - seatsTaken, 0);
  return (
    <div>
      <div
        className={`meter ${tone}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={capacity}
        aria-valuenow={seatsTaken}
      >
        <span style={{ width: `${ratio * 100}%` }} />
      </div>
      <div className="small muted" style={{ marginTop: 4 }}>
        {left === 0 ? 'Fully booked' : `${left} of ${capacity} seats left`}
      </div>
    </div>
  );
}
