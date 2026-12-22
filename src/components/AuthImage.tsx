import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { getAdminToken } from '../lib/adminAuth';

interface AuthImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
}

/**
 * Loads protected screenshot images (/api/bot/screenshots/*) using the in-memory
 * Authorization: Bearer token and renders them via blob: URLs without exposing tokens in URLs.
 */
export function AuthImage({ src, alt, ...rest }: AuthImageProps) {
  const isProtected = src.startsWith('/api/bot/screenshots/');
  const [resolvedSrc, setResolvedSrc] = useState<string>(isProtected ? '' : src);

  useEffect(() => {
    if (!isProtected) {
      setResolvedSrc(src);
      return;
    }

    let cancelled = false;
    let objectUrl = '';

    const token = getAdminToken();
    void fetch(src, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setResolvedSrc('');
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, isProtected]);

  if (!resolvedSrc) {
    return (
      <div
        className={rest.className}
        aria-label={alt || 'Protected screenshot'}
        style={{ background: '#f1f5f9', minHeight: 80 }}
      />
    );
  }

  return <img {...rest} src={resolvedSrc} alt={alt} />;
}
