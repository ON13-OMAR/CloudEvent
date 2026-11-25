import { useFetch } from '../hooks/useFetch.js';
import { eventsApi } from '../api/services.js';

const REASONS = {
  BEYOND_FORECAST_WINDOW: 'Forecast available 5 days before the event.',
  EVENT_PAST: 'This event is over.',
  NO_FORECAST_FOR_TIME: 'No forecast for the event time yet.',
};

/** Forecast at the event time, with a prominent warning for outdoor venues when rain is likely. */
export default function WeatherBadge({ eventId }) {
  const { data, loading, error } = useFetch(() => eventsApi.weather(eventId), [eventId]);

  if (loading) return <p className="small muted">Checking the weather…</p>;
  if (error) {
    return (
      <p className="small muted">
        Weather is temporarily unavailable{error.status === 503 ? ' (not configured)' : ''}.
      </p>
    );
  }
  if (!data.available)
    return <p className="small muted">🌤️ {REASONS[data.reason] || 'No forecast available.'}</p>;

  return (
    <div>
      <div className="row" style={{ gap: 8 }}>
        <span style={{ fontSize: '1.8rem' }} aria-hidden="true">
          {data.rainProbability >= 0.5 ? '🌧️' : '⛅'}
        </span>
        <div>
          <strong>{Math.round(data.temperatureC)}°C</strong> ·{' '}
          <span style={{ textTransform: 'capitalize' }}>{data.description}</span>
          <div className="small muted">
            Rain chance {Math.round(data.rainProbability * 100)}% · wind{' '}
            {Math.round(data.windSpeedMs)} m/s
          </div>
        </div>
      </div>
      {data.warning === 'OUTDOOR_RAIN_RISK' && (
        <div className="alert warn" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
          <strong>Rain risk at an outdoor venue.</strong> Bring a jacket or umbrella — organizers
          may adjust plans.
        </div>
      )}
    </div>
  );
}
