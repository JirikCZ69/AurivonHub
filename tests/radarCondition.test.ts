import { describe, expect, it } from 'vitest';
import { aukroCondition, aukroConditionStored, conditionFromText } from '@/lib/radar/normalize';

// Nálezy 2026-12-15: popis s frází „do sbírky nebo na renovaci" / „nejde o novou věc" přebíjel „FUNKČNÍ" v názvu.
describe('stav: název má přednost před popisem', () => {
  it('„funkční" v názvu vyhrává nad boilerplatem v popisu', () => {
    expect(aukroCondition([], 'Hodinky PRIM „Televize" (1978) – kal. 68, FUNKČNÍ', 'skvělý kousek pro sběratele nebo k renovaci').kod).toBe('POUZITE');
    expect(aukroCondition([], 'Hodinky Prim - funkční!', 'funkční po opravě ve značkové prodejně, na opravu je záruka').kod).toBe('POUZITE');
  });
  it('název bez informace → rozhoduje popis', () => {
    expect(aukroCondition([], 'Prim Sport', 'hodinky nejdou, na díly').kod).toBe('NEFUNKCNI');
    expect(aukroCondition([], 'Prim Sport', 'krásný stav, chodí').kod).toBe('POUZITE');
    expect(aukroCondition([], 'Prim Sport', '').kod).toBe('NEZNAMY');
  });
  it('„funkční" v názvu + „po servisu" v popisu = opravené', () => {
    expect(aukroCondition([], 'Prim 66 funkční', 'po servisu, jde přesně').kod).toBe('OPRAVENE');
  });
  it('nefunkční v názvu i parametr prodejce platí dál', () => {
    expect(aukroCondition([], 'Prim nefunkční', 'jinak pěkný stav, funkční korunka').kod).toBe('NEFUNKCNI');
    expect(aukroCondition([{ attributeId: 48, attributeValueId: 4 }], 'Prim funkční').kod).toBe('NEFUNKCNI');
  });
  it('„nejde o …" není nefunkčnost; slovenské „funkčné"', () => {
    expect(conditionFromText('původní stav, nejde o novou věc')).toBe(null);
    expect(conditionFromText('Hodinky PRIM ŠPORT II plne funkčné')).toBe('POUZITE');
    expect(conditionFromText('Hodinky nejdú, stav viď foto')).toBe('NEFUNKCNI');
  });
  it('přepočet z uloženého textu stavu', () => {
    expect(aukroConditionStored('Použité', 'Omega Geneve Funkcni!', 'vhodné do sbírky nebo na renovaci')).toBe('POUZITE');
    expect(aukroConditionStored('Nefunkční / na díly', 'Prim', null)).toBe('NEFUNKCNI');
    expect(aukroConditionStored(null, 'Prim Sport', 'na ND')).toBe('NEFUNKCNI');
  });
});

describe('repliky', () => {
  it('replika / homage / kopie = mimo', async () => {
    const { druhOf } = await import('@/lib/radar/model');
    expect(druhOf('ADDIESDIVE MY-H3D NH35 - Rolex Submariner Homage')).toBe('REPLIKA');
    expect(druhOf('Hodinky Majetek Lemania vojensky letecke reprodukce mechanický')).toBe('REPLIKA');
    expect(druhOf('Prim Sport, kopie záručního listu')).toBe('HODINKY'); // kopie papírů není replika
    expect(druhOf('Automatické hodinky BVLGARI ( kopie) nerezové pouzdro')).toBe('REPLIKA');
    expect(druhOf('Prim Sport 66')).toBe('HODINKY');
  });
});
