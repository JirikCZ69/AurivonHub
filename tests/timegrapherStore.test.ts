/** Zápis měření z timegrapheru: aliasy poloh, sloučení s uloženým měřením, posun stavu. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  row: null as null | { id: number; stav: string; timegrapher_in: string | null; timegrapher_out: string | null },
  updates: [] as unknown[],
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    zakazka: {
      findUnique: vi.fn(async () => (db.row ? { ...db.row } : null)),
      update: vi.fn(async ({ data }: { data: Record<string, string> }) => {
        db.updates.push(data);
        db.row = { ...db.row!, ...data };
        return { id: db.row.id, timegrapher_in: db.row.timegrapher_in, timegrapher_out: db.row.timegrapher_out };
      }),
      findMany: vi.fn(async () => []),
    },
  },
}));
const advance = vi.hoisted(() => vi.fn(async () => null as string | null));
vi.mock('@/lib/autoAdvance', () => ({ autoAdvance: advance }));

import { canonTgPosition, canonicalizeTgPositions, mergeTgPositions, saveTimegrapher } from '@/lib/timegrapherStore';
import { formatTgEntry } from '@/lib/tgRecord';

describe('aliasy poloh', () => {
  it('staré názvy → klíče formuláře', () => {
    expect(['CH', 'CB', 'H9', 'h3', 'H12', 'H6', 'du', 'CR', 'XY'].map(canonTgPosition)).toEqual(['DU', 'DD', 'CL', 'CR', 'CU', 'CD', 'DU', 'CR', 'XY']);
  });
  it('hodnoty jako text, prázdné polohy vypadnou', () => {
    expect(canonicalizeTgPositions({ ch: { d: 3.1, a: 271, b: '0.40' }, DD: null, H6: { d: '-2.0' } }))
      .toEqual({ DU: { d: '3.1', a: '271', b: '0.40' }, CD: { d: '-2.0', a: '', b: '' } });
  });
});

describe('formát jako AurivonTG', () => {
  it('znaménko, desetinná místa, prázdno', () => {
    expect(formatTgEntry(3.14, 271.4, 0.4)).toEqual({ d: '+3.1', a: '271', b: '0.40' });
    expect(formatTgEntry(-12.06, 199.6, 1.234)).toEqual({ d: '-12.1', a: '200', b: '1.23' });
    expect(formatTgEntry(0, null, null)).toEqual({ d: '+0.0', a: '', b: '' });
    expect(formatTgEntry(null, null, 0)).toEqual({ d: '', a: '', b: '0.00' });
  });
});

describe('sloučení', () => {
  it('nové polohy přepíšou, ostatní zůstanou', () => {
    const prev = JSON.stringify({ DU: { d: '+1.0', a: '280', b: '0.30' }, DD: { d: '+2.0', a: '275', b: '0.20' } });
    expect(mergeTgPositions(prev, { DU: { d: '+3.1', a: '271', b: '0.40' } })).toEqual({
      DU: { d: '+3.1', a: '271', b: '0.40' }, DD: { d: '+2.0', a: '275', b: '0.20' },
    });
  });
  it('starý alias nepřepíše vyplněný kanonický klíč, prázdný ano', () => {
    expect(mergeTgPositions(JSON.stringify({ DU: { d: '1' }, CH: { d: '9' } }), {}).DU.d).toBe('1');
    expect(mergeTgPositions(JSON.stringify({ DU: { d: '' }, CH: { d: '9' } }), {}).DU.d).toBe('9');
  });
  it('poškozené nebo prázdné uložené měření', () => {
    for (const bad of [null, '', 'není json', '5', '"text"', '[]', '{"DU":7}']) expect(mergeTgPositions(bad, { CL: { d: '1', a: '', b: '' } })).toEqual({ CL: { d: '1', a: '', b: '' } });
  });
});

describe('saveTimegrapher', () => {
  beforeEach(() => {
    db.row = { id: 5, stav: 'Přijato', timegrapher_in: JSON.stringify({ DD: { d: '+2.0', a: '275', b: '0.20' } }), timegrapher_out: null };
    db.updates = [];
    advance.mockClear();
  });
  it('neexistující zakázka', async () => {
    db.row = null;
    expect(await saveTimegrapher(9, 'in', { DU: { d: '1' } }, { merge: true })).toBeNull();
  });
  it('merge zapíše jen poslanou polohu a posune stav vstupního měření', async () => {
    advance.mockResolvedValueOnce('Diagnostika');
    const r = await saveTimegrapher(5, 'in', { CH: { d: '+3.1', a: '271', b: '0.40' } }, { merge: true });
    expect(JSON.parse(r!.order.timegrapher_in!)).toEqual({ DD: { d: '+2.0', a: '275', b: '0.20' }, DU: { d: '+3.1', a: '271', b: '0.40' } });
    expect(r!.stav).toBe('Diagnostika');
    expect(advance).toHaveBeenCalledWith(5, 'Diagnostika', ['Přijato'], 'TG_VSTUP');
  });
  it('bez merge nahradí fázi, po servisu → Seřizování', async () => {
    const r = await saveTimegrapher(5, 'out', { CR: { d: '-1.0', a: '250', b: '0.10' } }, { merge: false });
    expect(db.updates).toEqual([{ timegrapher_out: '{"CR":{"d":"-1.0","a":"250","b":"0.10"}}' }]);
    expect(r!.stav).toBeNull();
    expect(advance).toHaveBeenCalledWith(5, 'Seřizování', ['Přijato', 'Diagnostika', 'Opravuje se'], 'TG_VYSTUP');
  });
});

describe('proxy na měřicí jádro', () => {
  const call = async (method: 'GET' | 'POST' | 'DELETE', path: string[], body?: string) => {
    const mod = await import('@/app/api/tg/engine/[...path]/route');
    const req = new Request(`http://localhost/api/tg/engine/${path.join('/')}`, { method, body });
    return mod[method](req, { params: Promise.resolve({ path }) });
  };
  it('jen cesty z kontraktu, žádné procházení složek', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    for (const [m, p] of [['GET', ['..', 'etc']], ['GET', ['recordings', '..%2F.env.wav']], ['GET', ['recordings', 'a.json']], ['GET', ['recordings', '.x.wav']], ['POST', ['status']],
      ['DELETE', ['recordings']], ['GET', ['start']], ['POST', ['recordings', 'a.wav', 'delete']], ['GET', ['settings', 'x']]] as const) {
      expect((await call(m, [...p])).status, `${m} ${p.join('/')}`).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await call('GET', ['recordings', '20261212-143000_z36.wav'])).status).toBe(200);
    expect((await call('POST', ['recordings', 'a.wav', 'analyze'], '{"liftAngle":52}')).status).toBe(200);
    const [url, init] = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8302/recordings/a.wav/analyze');
    expect((init.headers as Record<string, string>)['x-aurivon-agent-key']).toBe(process.env.HUB_AGENT_KEY);
    vi.unstubAllGlobals();
  });
  it('velké nebo rozbité tělo, jádro neběží', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect((await call('POST', ['settings'], 'x'.repeat(17_000))).status).toBe(413);
    expect((await call('POST', ['settings'], '{nejson')).status).toBe(400);
    const r = await call('GET', ['status']);
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('Měřicí jádro neběží');
    vi.unstubAllGlobals();
  });
});

describe('uložení polohy z Hubu', () => {
  const post = async (body: unknown) => {
    const { POST } = await import('@/app/api/tg/save/route');
    const r = await POST(new Request('http://localhost/api/tg/save', { method: 'POST', body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  beforeEach(() => {
    db.row = { id: 5, stav: 'Přijato', timegrapher_in: null, timegrapher_out: null };
    advance.mockClear();
  });
  it('rozsahy a poloha', async () => {
    const ok = { orderId: 5, stage: 'in', position: 'DU', rate: 3.14, amplitude: 271.4, beatError: 0.4 };
    for (const bad of [{ rate: 1000 }, { amplitude: 401 }, { amplitude: -1 }, { beatError: 21 }, { position: 'H9' }, { stage: 'x' }, { orderId: 0 }, { rate: '3' }, { rate: null, amplitude: null, beatError: null }]) {
      expect((await post({ ...ok, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    const r = await post({ ...ok, amplitude: null });
    expect(r.status).toBe(200);
    expect(r.body.timegrapher_in).toEqual({ DU: { d: '+3.1', a: '', b: '0.40' } });
  });
});
