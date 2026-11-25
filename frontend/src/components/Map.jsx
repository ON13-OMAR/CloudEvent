import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * OpenStreetMap view of a venue. The marker is a vector circle (no image assets to bundle) and the
 * popup is built from a text node, so a venue name can never inject markup.
 */
export default function Map({ lat, lng, label }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!ref.current) return undefined;
    const map = L.map(ref.current, { scrollWheelZoom: false }).setView([lat, lng], 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const popup = document.createElement('strong');
    popup.textContent = label;
    L.circleMarker([lat, lng], {
      radius: 10,
      color: '#1f3a5f',
      weight: 3,
      fillColor: '#e8590c',
      fillOpacity: 0.95,
    })
      .addTo(map)
      .bindPopup(popup);
    return () => map.remove();
  }, [lat, lng, label]);

  return <div ref={ref} className="map" role="img" aria-label={`Map showing ${label}`} />;
}
