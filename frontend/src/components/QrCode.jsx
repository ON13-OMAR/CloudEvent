import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** QR code of a ticket code, generated in the browser (nothing is sent anywhere). */
export default function QrCode({ value, size = 150 }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M' })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(''));
    return () => {
      alive = false;
    };
  }, [value, size]);
  if (!src) return null;
  return (
    <img className="qr" width={size} height={size} src={src} alt={`QR code for ticket ${value}`} />
  );
}
