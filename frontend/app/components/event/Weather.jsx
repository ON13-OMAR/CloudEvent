// Forecast for the event day (the backend asks Open-Meteo).
import { getWeather } from '../../api/eventsApi';
import useFetch from '../../hooks/useFetch';

export default function Weather({ eventId, date }) {
  const request = useFetch(() => getWeather(eventId), [eventId, date]);
  const forecast = request.data;

  return (
    <section className="box">
      <h2>Weather</h2>
      {request.loading && <p>Loading...</p>}
      {/* Not an error for the user: e.g. the date is too far away for a forecast. */}
      {request.error && <p>{request.error}</p>}
      {forecast && (
        <p>
          {forecast.summary}, {forecast.tempMin}°C to {forecast.tempMax}°C
          {forecast.precipitationProbability !== null &&
            `, ${forecast.precipitationProbability}% chance of rain`}
        </p>
      )}
    </section>
  );
}
