import { describe, expect, it } from 'vitest';
import { orderFields, purchaseAccuracy, readSnapshot, saleCzk } from '@/lib/radar/bought';

describe('Koupil jsem → Flip zakázka', () => {
  it('značka, model a kalibr z rozpoznaného modelu; bez řady zůstane název inzerátu', () => {
    expect(orderFields({ model_znacka: 'seiko', model_rada: 'king seiko', model_kalibr: '45-7001', znacka_zdroj: null, nazev: 'x' }))
      .toEqual({ znacka: 'Seiko', model: 'King Seiko', kalibr: '45-7001' });
    expect(orderFields({ model_znacka: 'glashutte', model_rada: null, model_kalibr: null, znacka_zdroj: null, nazev: '  GUB Spezimatic nefunkční  ' }))
      .toEqual({ znacka: 'Glashütte', model: 'GUB Spezimatic nefunkční', kalibr: null });
    expect(orderFields({ model_znacka: null, model_rada: null, model_kalibr: null, znacka_zdroj: '', nazev: 'Hodinky' }).znacka).toBe('Neznámá');
  });

  it('odhad z okamžiku nákupu: čte payload, poškozený payload nevadí', () => {
    const p = JSON.stringify({ nabidka: 1, odhad: { prodejNizky: 1800, prodejStred: 2200, prodejVysoky: 2600, nakup: 500, ziskNizky: 300, verdikt: 'VYHODNE', jistota: 55 } });
    expect(readSnapshot(p)).toEqual({ prodejNizky: 1800, prodejStred: 2200, prodejVysoky: 2600, nakup: 500, ziskNizky: 300, verdikt: 'VYHODNE', jistota: 55 });
    // Starší payload bez prodejVysoky → null jen u toho pole.
    expect(readSnapshot(JSON.stringify({ odhad: { prodejStred: 2000 } }))?.prodejVysoky).toBeNull();
    expect(readSnapshot('{nečitelné')).toBeNull();
    expect(readSnapshot(JSON.stringify({ nabidka: 1 }))).toBeNull();
    expect(readSnapshot(null)).toBeNull();
    expect(readSnapshot(JSON.stringify({ odhad: { prodejStred: 'hodně' } }))?.prodejStred).toBeNull();
  });

  it('skutečná prodejní cena: jen prodané, EUR jen s kurzem', () => {
    expect(saleCzk({ stav: 'Prodáno', prodano_za: 3000, prodano_mena: 'CZK', prodano_kurz: null })).toBe(3000);
    expect(saleCzk({ stav: 'Prodáno', prodano_za: 100, prodano_mena: 'EUR', prodano_kurz: 25 })).toBe(2500);
    expect(saleCzk({ stav: 'Prodáno', prodano_za: 100, prodano_mena: 'EUR', prodano_kurz: null })).toBeNull();
    expect(saleCzk({ stav: 'Přijato', prodano_za: 3000, prodano_mena: 'CZK', prodano_kurz: null })).toBeNull();
    expect(saleCzk({ stav: 'Prodáno', prodano_za: 0, prodano_mena: 'CZK', prodano_kurz: null })).toBeNull();
  });

  it('přesnost odhadu prodeje: medián absolutní chyby, neúplné kusy se nepočítají', () => {
    expect(purchaseAccuracy([])).toEqual({ prodano: 0, medianChybaPct: null });
    expect(purchaseAccuracy([{ odhad: 2000, prodej: null }, { odhad: null, prodej: 2000 }])).toEqual({ prodano: 0, medianChybaPct: null });
    // chyby 10 %, 20 %, 50 % → medián 20 %
    expect(purchaseAccuracy([{ odhad: 2200, prodej: 2000 }, { odhad: 1600, prodej: 2000 }, { odhad: 3000, prodej: 2000 }])).toEqual({ prodano: 3, medianChybaPct: 20 });
    // sudý počet: (10 + 20) / 2 = 15
    expect(purchaseAccuracy([{ odhad: 2200, prodej: 2000 }, { odhad: 1600, prodej: 2000 }])).toEqual({ prodano: 2, medianChybaPct: 15 });
  });
});
