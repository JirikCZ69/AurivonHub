/** Tichá oprava diakritiky po opuštění pole; bez AI zůstane text, jak ho hodinář napsal. */
export const autoFixField = async (value: string, setter: (update: (current: string) => string) => void) => {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length < 2) return;
  const needsFix = !/[áčďéěíňóřšťúůýž]/i.test(trimmed) || /^[a-z]/.test(trimmed);
  if (!needsFix) return;
  try {
    const res = await fetch('/api/ai/fix-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: trimmed }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.text && data.text !== trimmed) {
        // Jen když hodinář mezitím nepsal dál.
        setter(current => (current.trim() === trimmed ? data.text : current));
      }
    }
  } catch { /* tichý fallback */ }
};
