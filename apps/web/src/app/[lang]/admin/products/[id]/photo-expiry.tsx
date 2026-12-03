'use client';

// The admin's signed photo links last 10 minutes. Shortly before they run out, the photos and their
// ticks are replaced by a line to open the page again, so nobody approves a photo they can no longer see.
import { useEffect, useState, type ReactNode } from 'react';

export function PhotoExpiry({ seconds, expiredText, children }: { seconds: number; expiredText: string; children: ReactNode }) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, seconds - 30) * 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  if (expired) return <p role="alert" className="mt-2 rounded-[5px] bg-sand p-3 text-sm">{expiredText}</p>;
  return <>{children}</>;
}
