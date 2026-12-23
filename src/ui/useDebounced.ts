import { useEffect, useState } from 'react';

/** The value, once it has stayed the same for `ms`; an empty value applies at once. */
export function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (!value) { setSettled(''); return undefined; }
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return value ? settled : '';
}
