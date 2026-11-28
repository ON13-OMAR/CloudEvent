// Venue address, with an OpenStreetMap map when the coordinates are known.
export default function VenueMap({ venue }) {
  if (!venue) return null;
  const { latitude, longitude } = venue;
  const hasLocation = latitude !== null && longitude !== null;
  // The area shown around the marker: left, bottom, right, top.
  const area = hasLocation
    ? [longitude - 0.005, latitude - 0.003, longitude + 0.005, latitude + 0.003].join(',')
    : '';

  return (
    <section className="box">
      <h2>Venue</h2>
      <p>
        <strong>{venue.name}</strong>
        <br />
        {venue.address}, {venue.city}
      </p>
      {hasLocation ? (
        <iframe
          className="map"
          title={`Map of ${venue.name}`}
          src={`https://www.openstreetmap.org/export/embed.html?bbox=${area}&marker=${latitude},${longitude}`}
        />
      ) : (
        <p>No map available for this venue.</p>
      )}
    </section>
  );
}
