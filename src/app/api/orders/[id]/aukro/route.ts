import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildAukroListing, listingAsText } from '@/lib/aukro';
import { queryLLM, LLMUnavailableError } from '@/lib/llm';
import { recordOrderEvent } from '@/lib/orderEvents';

export const dynamic = 'force-dynamic';

const parseId = (raw: string) => { const id = Number(raw); return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null; };

async function load(id: number) {
  return prisma.zakazka.findUnique({ where: { id }, include: { fotky: true, dily: { include: { dil: true } } } });
}

function state(o: { aukro_vystaveno: boolean; aukro_url: string | null; aukro_vystaveno_kdy: Date | null; aukro_stazeno_kdy: Date | null; stav: string }) {
  return { vystaveno: o.aukro_vystaveno, url: o.aukro_url, vystavenoKdy: o.aukro_vystaveno_kdy, stazenoKdy: o.aukro_stazeno_kdy, stav: o.stav };
}

/** Hotový inzerát pro Aukro (jen z dat zakázky) + stav „je na Aukru". */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const o = await load(id);
  if (!o) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
  const listing = buildAukroListing(o);
  return NextResponse.json({ listing, text: listing.ready ? listingAsText(listing) : '', state: state(o) }, { headers: { 'Cache-Control': 'no-store' } });
}

const numbersOf = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)?/g) || []).map(n => n.replace(',', '.')));

/**
 * mark (je na Aukru, volitelně odkaz) · unmark · delisted (stáhnuto po prodeji) · refine (volitelné
 * doladění popisu přes AI — zamítne se, když AI přidá číslo, které v podkladu není).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const body = await request.json().catch(() => ({})) as { action?: string; url?: string };
  const o = await load(id);
  if (!o) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });

  if (body.action === 'mark') {
    const listing = buildAukroListing(o);
    if (!listing.ready) return NextResponse.json({ error: `Inzerát není kompletní — chybí: ${listing.missing.join(', ')}` }, { status: 400 });
    const url = (typeof body.url === 'string' ? body.url : '').trim();
    if (url && (url.length > 500 || !/^https:\/\/(www\.)?aukro\.cz\/[^\s"'<>]*$/i.test(url))) return NextResponse.json({ error: 'Odkaz musí vést na aukro.cz (https://aukro.cz/…)' }, { status: 400 });
    // Žádné dvojí vystavení: označit jde jen jednou (dokud se nestáhne / neodznačí).
    const res = await prisma.zakazka.updateMany({
      where: { id, aukro_vystaveno: false },
      data: { aukro_vystaveno: true, aukro_url: url || null, aukro_vystaveno_kdy: new Date(), aukro_stazeno_kdy: null },
    });
    if (!res.count) {
      if (url && url !== o.aukro_url) {
        await prisma.zakazka.update({ where: { id }, data: { aukro_url: url } });
        return NextResponse.json({ ok: true, updatedUrl: true });
      }
      return NextResponse.json({ error: 'Hodinky už jsou na Aukru označené jako vystavené' }, { status: 409 });
    }
    await recordOrderEvent(id, 'AUKRO_LISTED', null, null, { url: url || null });
    return NextResponse.json({ ok: true });
  }
  if (body.action === 'unmark' || body.action === 'delisted') {
    if (!o.aukro_vystaveno) return NextResponse.json({ ok: true });
    await prisma.zakazka.update({ where: { id }, data: { aukro_vystaveno: false, aukro_stazeno_kdy: new Date() } });
    await recordOrderEvent(id, body.action === 'delisted' ? 'AUKRO_DELISTED' : 'AUKRO_UNMARKED', null, null, { url: o.aukro_url });
    return NextResponse.json({ ok: true });
  }
  if (body.action === 'refine') {
    const listing = buildAukroListing(o);
    if (!listing.ready) return NextResponse.json({ error: `Chybí: ${listing.missing.join(', ')}` }, { status: 400 });
    const prompt = `Uprav následující popis inzerátu hodinek pro Aukro do čtivé, věcné češtiny (2–4 krátké odstavce + odrážky parametrů).
PRAVIDLA: Nepřidávej žádná fakta, čísla, roky, původ ani tvrzení, která v textu nejsou. Nic nevynechávej z naměřených hodnot a provedeného servisu. Bez emoji, bez HTML, bez klišé („skvělá příležitost", „neváhejte"). Vrať jen hotový text.

PODKLAD:
${listing.description}`;
    try {
      const { text, source } = await queryLLM(prompt, { temperature: 0.3, timeoutMs: 25_000 });
      const refined = text.trim();
      const allowed = numbersOf(listing.description + ' ' + listing.title);
      const extra = [...numbersOf(refined)].filter(n => !allowed.has(n));
      if (!refined || extra.length) {
        return NextResponse.json({ error: `AI přidala údaje, které v zakázce nejsou (${extra.slice(0, 3).join(', ')}) — ponechán původní text.` }, { status: 422 });
      }
      return NextResponse.json({ description: refined, source });
    } catch (err) {
      if (err instanceof LLMUnavailableError) return NextResponse.json({ error: 'AI teď není dostupná (denní limit Gemini / Ollama vypnutá) — původní text je hotový k použití.' }, { status: 503 });
      console.error('[Aukro refine]', err);
      return NextResponse.json({ error: 'Doladění se nepovedlo — původní text je hotový k použití.' }, { status: 500 });
    }
  }
  return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
}
